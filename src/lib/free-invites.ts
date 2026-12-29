import "server-only";
import { createHash, randomInt } from "node:crypto";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { platformPlan, type PlatformTier } from "@/lib/platform-memberships";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const FREE_INVITE_ROLES = [
  "member",
  "coach",
  "nutritionist",
  "coach_nutritionist",
] as const;
export type FreeInviteRole = (typeof FREE_INVITE_ROLES)[number];

export const FREE_INVITE_DURATIONS = [1, 3, 6, 12, "lifetime"] as const;
export type FreeInviteDuration = (typeof FREE_INVITE_DURATIONS)[number];

export const FREE_INVITE_STATUSES = [
  "pending",
  "accepted",
  "expired",
  "revoked",
  "active_comp",
  "converted",
  "ended",
] as const;
export type FreeInviteStatus = (typeof FREE_INVITE_STATUSES)[number];

export type FreeInviteListRow = {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  role: FreeInviteRole;
  duration: FreeInviteDuration;
  status: FreeInviteStatus;
  sentByEmail: string | null;
  sentAt: string | null;
  expiresAt: string | null;
  compStartedAt: string | null;
  compEndsAt: string | null;
  earlyEndAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type FreeInviteFilters = {
  role?: FreeInviteRole;
  duration?: FreeInviteDuration;
  status?: FreeInviteStatus;
  sentBy?: string;
  fromDate?: string;
  toDate?: string;
};

export type FreeInviteResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: "invite_payment_method_required" };

export type FreeInviteAccountLookup = {
  kind: "not_found" | "same_role" | "can_add_role" | "unrelated_role" | "closed_or_rejected" | "invalid";
  accountId?: string;
  displayName?: string;
  existingRole?: string;
  message?: string;
};

export type FreeInviteSecretResult = {
  invite: FreeInviteListRow;
  plaintextCode: string;
  deferred?: boolean;
  personalNote: string | null;
  locale: "en" | "es";
};

export type FreeInviteRedemptionSnapshot = {
  redemptionId: string;
  inviteId: string;
  email: string;
  role: FreeInviteRole;
  duration: FreeInviteDuration;
  state: string;
  setupSessionId: string | null;
  paymentMethodId: string | null;
  customerId: string | null;
  subscriptionId: string | null;
  authUserId: string | null;
  couponId: string | null;
  priceId: string | null;
};

export type FreeInviteRevenueSummary = {
  activeComps: number;
  forgoneValueCents: number;
  lifetimeMonthlyForgoneCents: number;
  conversionCount: number;
  conversionRate: number | null;
};

export type FreeInviteRoleAdditionState =
  | "needs_applicant_input"
  | "pending_review"
  | "approved"
  | "rejected"
  | "revoked";

export type FreeInviteRoleAddition = {
  inviteId: string;
  userId: string | null;
  email: string;
  missingCapability: "fitness_training" | "nutrition_education";
  state: FreeInviteRoleAdditionState;
  classification: string | null;
  region: string | null;
  createdAt: string;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  reviewNote: string;
};

export type FreeInviteInput = {
  email: string;
  firstName?: string;
  lastName?: string;
  role: FreeInviteRole;
  duration: FreeInviteDuration;
  personalNote?: string;
  confirmClosedAccount?: boolean;
};

export type ApplyFreeInviteInput = {
  email: string;
  role: FreeInviteRole;
  duration: FreeInviteDuration;
  personalNote?: string;
  confirmClosedAccount?: boolean;
};

type RpcResponse = { data: unknown; error: { code?: string; message?: string } | null };
type RpcClient = {
  rpc: (name: string, args?: Record<string, unknown>) => Promise<RpcResponse>;
};

function asRpcClient(value: unknown): RpcClient {
  return value as RpcClient;
}

const roleSchema = z.enum(FREE_INVITE_ROLES);
const durationSchema = z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(12), z.literal("lifetime")]);
const emailSchema = z.string().trim().email().max(320);
const createInputSchema = z.object({
  email: emailSchema,
  firstName: z.string().trim().max(100).optional(),
  lastName: z.string().trim().max(100).optional(),
  role: roleSchema,
  duration: durationSchema,
  personalNote: z.string().trim().max(1000).optional(),
  confirmClosedAccount: z.boolean().optional(),
});
const applyInputSchema = z.object({
  email: emailSchema,
  role: roleSchema,
  duration: durationSchema,
  personalNote: z.string().trim().max(1000).optional(),
  confirmClosedAccount: z.boolean().optional(),
});
const roleAdditionInputSchema = z.object({
  inviteId: z.string().uuid(),
  classification: z.string().optional(),
  region: z.string().optional(),
});
const roleAdditionReviewSchema = z.object({
  inviteId: z.string().uuid(),
  approve: z.boolean(),
  reviewNote: z.string().max(500).optional(),
});

const ROLE_TO_TIER: Record<FreeInviteRole, PlatformTier> = {
  member: "regular",
  coach: "coach",
  nutritionist: "nutritionist",
  coach_nutritionist: "coach_nutritionist",
};
const PRICE_ENV: Record<FreeInviteRole, string> = {
  member: "STRIPE_PLATFORM_REGULAR_PRICE_ID",
  coach: "STRIPE_PLATFORM_COACH_PRICE_ID",
  nutritionist: "STRIPE_PLATFORM_NUTRITIONIST_PRICE_ID",
  coach_nutritionist: "STRIPE_PLATFORM_COACH_NUTRITIONIST_PRICE_ID",
};

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 16;

export function normalizeFreeInviteEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function hashFreeInviteCode(code: string): string {
  return createHash("sha256").update(code.trim().toUpperCase(), "utf8").digest("hex");
}

function generateFreeInviteCode(): string {
  return Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
}

function roleDuration(value: { duration_months?: unknown; is_lifetime?: unknown }): FreeInviteDuration {
  if (value.is_lifetime === true) return "lifetime";
  const months = Number(value.duration_months);
  if (months === 1 || months === 3 || months === 6 || months === 12) return months;
  return 1;
}

function toInviteRow(value: unknown): FreeInviteListRow | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const role = roleSchema.safeParse(row.role);
  const status = z.enum(FREE_INVITE_STATUSES).safeParse(row.status);
  if (!role.success || !status.success || typeof row.id !== "string" || typeof row.email !== "string") return null;
  return {
    id: row.id,
    email: row.email,
    firstName: typeof row.first_name === "string" ? row.first_name : null,
    lastName: typeof row.last_name === "string" ? row.last_name : null,
    role: role.data,
    duration: roleDuration(row),
    status: status.data,
    sentByEmail: typeof row.sent_by_email === "string" ? row.sent_by_email : null,
    sentAt: typeof row.sent_at === "string" ? row.sent_at : null,
    expiresAt: typeof row.expires_at === "string" ? row.expires_at : null,
    compStartedAt: typeof row.comp_started_at === "string" ? row.comp_started_at : null,
    compEndsAt: typeof row.comp_ends_at === "string" ? row.comp_ends_at : null,
    earlyEndAt: typeof row.early_end_at === "string" ? row.early_end_at : null,
    createdAt: typeof row.created_at === "string" ? row.created_at : new Date(0).toISOString(),
    updatedAt: typeof row.updated_at === "string" ? row.updated_at : new Date(0).toISOString(),
  };
}

function errorText(error: RpcResponse["error"], fallback: string): string {
  if (error?.code === "P0001" && error.message) return error.message;
  if (error?.code === "42501" && error.message) return error.message;
  return fallback;
}

async function userRpc(name: string, args: Record<string, unknown>): Promise<RpcResponse> {
  await requireAdmin();
  return asRpcClient(await createClient()).rpc(name, args);
}

function toRoleAddition(value: unknown): FreeInviteRoleAddition | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const capability = row.missing_capability;
  const states: readonly FreeInviteRoleAdditionState[] = [
    "needs_applicant_input", "pending_review", "approved", "rejected", "revoked",
  ];
  if (
    typeof row.invite_id !== "string" || typeof row.email !== "string" ||
    (capability !== "fitness_training" && capability !== "nutrition_education") ||
    !states.includes(row.state as FreeInviteRoleAdditionState) || typeof row.created_at !== "string"
  ) return null;
  return {
    inviteId: row.invite_id,
    userId: typeof row.user_id === "string" ? row.user_id : null,
    email: row.email,
    missingCapability: capability,
    state: row.state as FreeInviteRoleAdditionState,
    classification: typeof row.classification === "string" ? row.classification : null,
    region: typeof row.region === "string" ? row.region : null,
    createdAt: row.created_at,
    submittedAt: typeof row.submitted_at === "string" ? row.submitted_at : null,
    reviewedAt: typeof row.reviewed_at === "string" ? row.reviewed_at : null,
    reviewedBy: typeof row.reviewed_by === "string" ? row.reviewed_by : null,
    reviewNote: typeof row.review_note === "string" ? row.review_note : "",
  };
}

function roleAdditionRows(value: unknown): FreeInviteRoleAddition[] {
  if (!Array.isArray(value)) return [];
  return value.map(toRoleAddition).filter((row): row is FreeInviteRoleAddition => row !== null);
}

export async function getFreeInviteRoleAdditions(): Promise<FreeInviteResult<FreeInviteRoleAddition[]>> {
  const { data, error } = await asRpcClient(await createClient()).rpc("get_my_free_invite_role_additions", {});
  if (error) return { ok: false, error: errorText(error, "Your professional application could not be loaded.") };
  return { ok: true, data: roleAdditionRows(data) };
}

export async function submitFreeInviteRoleAddition(input: {
  inviteId: string;
  classification?: string;
  region?: string;
}): Promise<FreeInviteResult<FreeInviteRoleAddition>> {
  const parsed = roleAdditionInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Check the professional application details and try again." };
  const { data, error } = await asRpcClient(await createClient()).rpc("submit_free_invite_role_addition", {
    target_invite_id: parsed.data.inviteId,
    target_classification: parsed.data.classification ?? null,
    target_region: parsed.data.region ?? null,
  });
  const row = toRoleAddition(data);
  if (error || !row) return { ok: false, error: errorText(error, "The professional application could not be saved.") };
  return { ok: true, data: row };
}

export async function listFreeInviteRoleAdditions(): Promise<FreeInviteResult<FreeInviteRoleAddition[]>> {
  const { data, error } = await userRpc("admin_list_free_invite_role_additions", {});
  if (error) return { ok: false, error: errorText(error, "Professional applications could not be loaded.") };
  return { ok: true, data: roleAdditionRows(data) };
}

export async function reviewFreeInviteRoleAddition(input: {
  inviteId: string;
  approve: boolean;
  reviewNote?: string;
}): Promise<FreeInviteResult<FreeInviteRoleAddition>> {
  const parsed = roleAdditionReviewSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Check the review details and try again." };
  const { data, error } = await userRpc("admin_review_free_invite_role_addition", {
    target_invite_id: parsed.data.inviteId,
    target_approve: parsed.data.approve,
    target_review_note: parsed.data.reviewNote ?? "",
  });
  const row = toRoleAddition(data);
  if (error || !row) return { ok: false, error: errorText(error, "The professional application could not be reviewed.") };
  return { ok: true, data: row };
}

async function serviceRpc(name: string, args: Record<string, unknown>): Promise<RpcResponse> {
  return asRpcClient(createAdminClient()).rpc(name, args);
}

function durationParts(duration: FreeInviteDuration) {
  return duration === "lifetime"
    ? { months: null, lifetime: true }
    : { months: duration, lifetime: false };
}

function configuredPriceId(role: FreeInviteRole): string {
  const value = process.env[PRICE_ENV[role]]?.trim();
  if (!value || !/^price_[A-Za-z0-9]+$/.test(value)) {
    throw new Error("The configured plan price is unavailable.");
  }
  return value;
}

export function freeInviteConfiguredPriceId(role: FreeInviteRole): string {
  return configuredPriceId(role);
}

async function lifecycle() {
  return import("@/lib/free-invite-lifecycle");
}

export async function getAdminFreeInvitePermissions(): Promise<{ isOwner: boolean }> {
  const { data, error } = await userRpc("admin_free_invite_permissions", {});
  if (error || !data || typeof data !== "object") return { isOwner: false };
  return { isOwner: (data as Record<string, unknown>).is_owner === true };
}

export async function listFreeInvites(filters: FreeInviteFilters = {}): Promise<FreeInviteResult<FreeInviteListRow[]>> {
  const { data, error } = await userRpc("admin_list_free_invites", {
    target_role: filters.role ?? null,
    target_duration: filters.duration == null ? null : String(filters.duration),
    target_status: filters.status ?? null,
    target_sent_by: filters.sentBy ?? null,
    target_from: filters.fromDate ? new Date(filters.fromDate).toISOString() : null,
    target_to: filters.toDate ? new Date(filters.toDate).toISOString() : null,
  });
  if (error) return { ok: false, error: errorText(error, "Invites could not be loaded.") };
  const rows = Array.isArray(data) ? data : data && typeof data === "object" ? data as unknown[] : [];
  return { ok: true, data: rows.map(toInviteRow).filter((row): row is FreeInviteListRow => row !== null) };
}

export async function lookupFreeInviteAccount(
  email: string,
  role: FreeInviteRole,
): Promise<FreeInviteResult<FreeInviteAccountLookup>> {
  const checkedEmail = emailSchema.safeParse(email);
  const checkedRole = roleSchema.safeParse(role);
  if (!checkedEmail.success || !checkedRole.success) {
    return { ok: false, error: "Enter a valid email and role." };
  }
  const { data, error } = await userRpc("admin_lookup_free_invite_account", {
    target_email: normalizeFreeInviteEmail(checkedEmail.data),
    target_role: checkedRole.data,
  });
  if (error || !data || typeof data !== "object") {
    return { ok: false, error: errorText(error, "The account could not be checked.") };
  }
  const row = data as Record<string, unknown>;
  const kinds = ["not_found", "same_role", "can_add_role", "unrelated_role", "closed_or_rejected", "invalid"] as const;
  const kind = kinds.find((candidate) => candidate === row.kind) ?? "invalid";
  return {
    ok: true,
    data: {
      kind,
      accountId: typeof row.accountId === "string" ? row.accountId : undefined,
      displayName: typeof row.displayName === "string" ? row.displayName : undefined,
      existingRole: typeof row.existingRole === "string" ? row.existingRole : undefined,
      message: typeof row.message === "string" ? row.message : undefined,
    },
  };
}

function secretResult(rowValue: unknown, code: string, personalNote: string | null, locale: unknown): FreeInviteResult<FreeInviteSecretResult> {
  const invite = toInviteRow(rowValue);
  if (!invite) return { ok: false, error: "The invite was saved but could not be displayed." };
  return {
    ok: true,
    data: {
      invite,
      plaintextCode: code,
      personalNote,
      locale: locale === "es" ? "es" : "en",
    },
  };
}

export async function createFreeInvite(input: FreeInviteInput): Promise<FreeInviteResult<FreeInviteSecretResult>> {
  await requireAdmin();
  const parsed = createInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Check the invite details and try again." };
  const { email, firstName, lastName, role, duration, personalNote, confirmClosedAccount } = parsed.data;
  const { months, lifetime } = durationParts(duration);
  let priceId: string;
  try {
    priceId = configuredPriceId(role);
  } catch {
    return { ok: false, error: "The configured plan price is unavailable." };
  }
  const code = generateFreeInviteCode();
  const monthlyPriceCents = platformPlan(ROLE_TO_TIER[role]).priceCents;
  const { data, error } = await asRpcClient(await createClient()).rpc("admin_create_free_invite", {
    target_email: normalizeFreeInviteEmail(email),
    target_first_name: firstName?.trim() || null,
    target_last_name: lastName?.trim() || null,
    target_role: role,
    target_duration_months: months,
    target_is_lifetime: lifetime,
    target_personal_note: personalNote?.trim() || null,
    target_code_hash: hashFreeInviteCode(code),
    target_monthly_price_cents: monthlyPriceCents,
    target_confirm_closed_account: confirmClosedAccount === true,
  });
  if (error || !data || typeof data !== "object") {
    return { ok: false, error: errorText(error, "The invite could not be created.") };
  }
  const invite = toInviteRow(data);
  if (!invite) return { ok: false, error: "The invite could not be created." };
  try {
    const { createFreeInviteCoupon } = await lifecycle();
    const { couponId } = await createFreeInviteCoupon({
      inviteId: invite.id,
      role,
      durationMonths: months,
      priceId,
    });
    void couponId;
  } catch {
    // Supabase RPC builders are thenable but do not implement .catch().
    try {
      const revoked = await asRpcClient(await createClient()).rpc("admin_revoke_free_invite", { target_invite_id: invite.id });
      if (revoked.error) throw new Error();
    } catch {
      return { ok: false, error: "The discount could not be prepared. No email was sent. Review the pending invitation." };
    }
    return { ok: false, error: "The plan discount could not be prepared. The invite was invalidated; try again." };
  }
  return secretResult(data, code, personalNote?.trim() || null, "en");
}

async function deliveryDetails(inviteId: string): Promise<{ personalNote: string | null; locale: "en" | "es" }> {
  const { data, error } = await userRpc("admin_get_free_invite_delivery_details", { target_invite_id: inviteId });
  if (error || !data || typeof data !== "object") return { personalNote: null, locale: "en" };
  const row = data as Record<string, unknown>;
  return {
    personalNote: typeof row.personal_note === "string" ? row.personal_note : null,
    locale: row.notification_locale === "es" ? "es" : "en",
  };
}

export async function resendFreeInvite(inviteId: string): Promise<FreeInviteResult<FreeInviteSecretResult>> {
  await requireAdmin();
  const code = generateFreeInviteCode();
  const { data, error } = await asRpcClient(await createClient()).rpc("admin_rotate_free_invite_code", {
    target_invite_id: inviteId,
    target_code_hash: hashFreeInviteCode(code),
  });
  if (error || !data || typeof data !== "object") {
    return { ok: false, error: errorText(error, "The invite could not be resent.") };
  }
  const details = await deliveryDetails(inviteId);
  const result = secretResult(data, code, details.personalNote, details.locale);
  if (result.ok && result.data.invite.role === "coach" && result.data.invite.duration === 6) {
    const claim = await deferredCoachClaim(code);
    if (claim === undefined || (claim && claim.id !== inviteId)) {
      return { ok: false, error: "Could not verify the invitation terms. No email was sent." };
    }
    if (claim) result.data.deferred = true;
  }
  return result;
}

export async function revokeFreeInvite(inviteId: string): Promise<FreeInviteResult<{ invite: FreeInviteListRow }>> {
  await requireAdmin();
  const { data, error } = await asRpcClient(await createClient()).rpc("admin_revoke_free_invite", {
    target_invite_id: inviteId,
  });
  if (error || data !== true) return { ok: false, error: errorText(error, "The invite could not be revoked.") };
  const list = await listFreeInvites();
  const invite = list.ok ? list.data.find((row) => row.id === inviteId) : null;
  return invite ? { ok: true, data: { invite } } : { ok: false, error: "The invite was revoked but could not be refreshed." };
}

export async function applyFreeInviteToExisting(input: ApplyFreeInviteInput): Promise<FreeInviteResult<{ invite: FreeInviteListRow }>> {
  await requireAdmin();
  const parsed = applyInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Check the comp details and try again." };
  const { email, role, duration, personalNote, confirmClosedAccount } = parsed.data;
  const lookup = await lookupFreeInviteAccount(email, role);
  if (!lookup.ok) return lookup;
  const account = lookup.data;
  if (!account.accountId) return { ok: false, error: account.message ?? "An existing account could not be found." };
  if (account.kind === "unrelated_role" || account.kind === "not_found" || account.kind === "invalid") {
    return { ok: false, error: account.message ?? "This email belongs to an unrelated role. Use a separate email address." };
  }
  if (account.kind === "closed_or_rejected" && confirmClosedAccount !== true) {
    return { ok: false, error: account.message ?? "Confirm before reopening this closed account." };
  }
  const { months, lifetime } = durationParts(duration);
  let priceId: string;
  try {
    priceId = configuredPriceId(role);
  } catch {
    return { ok: false, error: "The configured plan price is unavailable." };
  }
  try {
    const { preflightFreeInviteExistingSubscription } = await lifecycle();
    const preflight = await preflightFreeInviteExistingSubscription(account.accountId);
    if (!preflight.ok) {
      return { ok: false, error: "This account's current membership cannot be safely changed for a comp. Resolve its billing status and try again." };
    }
  } catch {
    return { ok: false, error: "The account's current membership could not be verified. No comp was created." };
  }
  const { data, error } = await asRpcClient(await createClient()).rpc("admin_apply_free_invite_existing", {
    target_email: normalizeFreeInviteEmail(email),
    target_user_id: account.accountId,
    target_role: role,
    target_duration_months: months,
    target_is_lifetime: lifetime,
    target_personal_note: personalNote?.trim() || null,
    target_monthly_price_cents: platformPlan(ROLE_TO_TIER[role]).priceCents,
    target_confirm_closed_account: confirmClosedAccount === true,
  });
  if (error || !data || typeof data !== "object") {
    return { ok: false, error: errorText(error, "The comp could not be applied.") };
  }
  const invite = toInviteRow(data);
  if (!invite) return { ok: false, error: "The comp was saved but could not be displayed." };
  try {
    const { createFreeInviteCoupon, applyFreeInviteCompToExisting, reopenFreeInviteAccountAfterConfirmation } = await lifecycle();
    const { couponId } = await createFreeInviteCoupon({ inviteId: invite.id, role, durationMonths: months, priceId });
    void couponId;
    if (account.kind === "closed_or_rejected") {
      const reopened = await reopenFreeInviteAccountAfterConfirmation({ inviteId: invite.id, userId: account.accountId });
      if (!reopened.ok) return { ok: false, error: reopened.error };
    }
    const applied = await applyFreeInviteCompToExisting({ inviteId: invite.id, userId: account.accountId });
    if (!applied.ok) {
      if (applied.error === "invite_payment_method_required") {
        return {
          ok: false,
          code: "invite_payment_method_required",
          error: "Comp saved. The account holder must sign in and add a card at Membership to activate it.",
        };
      }
      return { ok: false, error: applied.error };
    }
  } catch {
    return { ok: false, error: "The comp could not be attached to billing yet. It is saved for a safe retry." };
  }
  const refreshed = await listFreeInvites();
  const activeInvite = refreshed.ok ? refreshed.data.find((row) => row.id === invite.id) : null;
  return activeInvite
    ? { ok: true, data: { invite: activeInvite } }
    : { ok: false, error: "The comp was applied but its latest billing status could not be refreshed." };
}

export async function endFreeInviteEarly(inviteId: string): Promise<FreeInviteResult<{ invite: FreeInviteListRow }>> {
  await requireAdmin();
  const { data, error } = await asRpcClient(await createClient()).rpc("admin_schedule_free_invite_early_end", {
    target_invite_id: inviteId,
  });
  const invite = toInviteRow(data);
  if (error || !invite) return { ok: false, error: errorText(error, "The comp could not be scheduled to end early.") };
  return { ok: true, data: { invite } };
}

export async function getFreeInviteRevenueSummary(): Promise<FreeInviteResult<FreeInviteRevenueSummary>> {
  const { data, error } = await userRpc("admin_free_invite_revenue_summary", {});
  if (error || !data || typeof data !== "object") {
    return { ok: false, error: errorText(error, "The comps summary could not be loaded.") };
  }
  const rowValue = Array.isArray(data) ? data[0] : data;
  if (!rowValue || typeof rowValue !== "object") {
    return { ok: false, error: "The comps summary could not be loaded." };
  }
  const row = rowValue as Record<string, unknown>;
  return {
    ok: true,
    data: {
      activeComps: Number(row.active_comps ?? 0),
      forgoneValueCents: Number(row.forgone_value_cents ?? 0),
      lifetimeMonthlyForgoneCents: Number(row.lifetime_monthly_forgone_cents ?? 0),
      conversionCount: Number(row.conversion_count ?? 0),
      conversionRate: typeof row.conversion_rate === "number" ? row.conversion_rate : null,
    },
  };
}

type DeferredClaim = { id: string; generation: number };

// Only the service can determine the terms. Never infer them from a form flag,
// a person's email, a missing coupon, or the length of the free period.
async function deferredCoachClaim(code: string): Promise<DeferredClaim | null | undefined> {
  const { data, error } = await serviceRpc("service_deferred_coach_claim", {
    target_code_hash: hashFreeInviteCode(code),
  });
  if (error) return undefined;
  if (data === null) return null;
  const parsed = z.object({ id: z.string().uuid(), generation: z.number().int().positive() }).safeParse(data);
  return parsed.success ? parsed.data : undefined;
}

export async function validateFreeInviteCode(code: string): Promise<FreeInviteResult<{
  email: string;
  role: FreeInviteRole;
  duration: FreeInviteDuration;
  expiresAt: string;
  requiresCard: boolean;
  deferredClaim?: DeferredClaim;
}>> {
  const normalizedCode = code.trim().toUpperCase();
  if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10,40}$/.test(normalizedCode)) {
    return { ok: false, error: "That invite code is not valid." };
  }
  const { headers } = await import("next/headers");
  const headerList = await headers();
  const ip = headerList.get("x-forwarded-for")?.split(",")[0]?.trim()
    ?? headerList.get("x-real-ip")?.trim()
    ?? "unknown";
  const pepper = process.env.FREE_INVITE_RATE_LIMIT_SECRET ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (pepper.length < 16) return { ok: false, error: "Invite verification is temporarily unavailable." };
  const ipHash = createHash("sha256").update(`${pepper}:${ip}`).digest("hex");
  const { data, error } = await serviceRpc("service_validate_free_invite_code", {
    target_code_hash: hashFreeInviteCode(normalizedCode),
    target_ip_hash: ipHash,
  });
  if (error) return { ok: false, error: "Invite verification is temporarily unavailable." };
  const rows = Array.isArray(data) ? data : data ? [data] : [];
  const row = rows[0] as Record<string, unknown> | undefined;
  if (!row || row.outcome !== "valid") {
    const messages: Record<string, string> = {
      rate_limited: "Too many attempts. Please try again later.",
      expired: "This invite has expired. Ask the Admin to resend it.",
      revoked: "This invite was revoked.",
      used: "This invite has already been used.",
    };
    return { ok: false, error: messages[String(row?.outcome)] ?? "That invite code is not valid." };
  }
  const role = roleSchema.safeParse(row.role);
  if (!role.success || typeof row.email !== "string" || typeof row.expires_at !== "string") {
    return { ok: false, error: "That invite code is not valid." };
  }
  const duration = roleDuration(row);
  const claim = role.data === "coach" && duration === 6 ? await deferredCoachClaim(normalizedCode) : null;
  if (claim === undefined) return { ok: false, error: "Invite verification is temporarily unavailable." };
  return {
    ok: true,
    data: {
      email: row.email,
      role: role.data,
      duration,
      expiresAt: row.expires_at,
      requiresCard: row.is_lifetime !== true && !claim,
      ...(claim ? { deferredClaim: claim } : {}),
    },
  };
}

export async function reserveFreeInviteSignup(input: {
  code: string;
  email: string;
  role: FreeInviteRole;
  billingConsent: boolean;
}): Promise<FreeInviteResult<{
  redemptionId: string;
  inviteId: string;
  email: string;
  role: FreeInviteRole;
  duration: FreeInviteDuration;
  lifetime: boolean;
  setupSessionId: string | null;
  setupSessionExpiresAt: string | null;
  state: string;
}>> {
  if (!input.billingConsent) return { ok: false, error: "Please confirm the billing terms before continuing." };
  const normalizedEmail = normalizeFreeInviteEmail(input.email);
  const parsedRole = roleSchema.safeParse(input.role);
  if (!emailSchema.safeParse(normalizedEmail).success || !parsedRole.success) {
    return { ok: false, error: "The invite email and role do not match." };
  }
  const { headers } = await import("next/headers");
  const headerList = await headers();
  const ip = headerList.get("x-forwarded-for")?.split(",")[0]?.trim()
    ?? headerList.get("x-real-ip")?.trim()
    ?? "unknown";
  const pepper = process.env.FREE_INVITE_RATE_LIMIT_SECRET ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (pepper.length < 16) return { ok: false, error: "Invite verification is temporarily unavailable." };
  const ipHash = createHash("sha256").update(`${pepper}:${ip}`).digest("hex");
  const codeHash = hashFreeInviteCode(input.code);
  const { data, error } = await serviceRpc("service_reserve_free_invite_redemption", {
    target_code_hash: codeHash,
    target_email: normalizedEmail,
    target_role: parsedRole.data,
    target_ip_hash: ipHash,
    target_billing_consent: true,
  });
  if (error) return { ok: false, error: "This invite could not be reserved. Please try again." };
  const rows = Array.isArray(data) ? data : data ? [data] : [];
  const row = rows[0] as Record<string, unknown> | undefined;
  if (!row || row.outcome !== "reserved" || typeof row.redemption_id !== "string" || typeof row.invite_id !== "string" || typeof row.role !== "string") {
    const messages: Record<string, string> = {
      email_mismatch: "Use the invited email address to sign up.",
      role_mismatch: "Choose the role on the invite.",
      expired: "This invite has expired. Ask the Admin to resend it.",
      revoked: "This invite was revoked.",
      used: "This invite has already been used.",
      rate_limited: "Too many attempts. Please try again later.",
      consent_required: "Please confirm the billing terms before continuing.",
    };
    return { ok: false, error: messages[String(row?.outcome)] ?? "This invite code is not valid." };
  }
  const role = roleSchema.safeParse(row.role);
  if (!role.success) return { ok: false, error: "This invite code is not valid." };
  return {
    ok: true,
    data: {
      redemptionId: row.redemption_id,
      inviteId: row.invite_id,
      email: String(row.email),
      role: role.data,
      duration: roleDuration(row),
      lifetime: row.is_lifetime === true,
      setupSessionId: typeof row.setup_session_id === "string" ? row.setup_session_id : null,
      setupSessionExpiresAt: typeof row.setup_session_expires_at === "string" ? row.setup_session_expires_at : null,
      state: typeof row.state === "string" ? row.state : "reserved",
    },
  };
}

export async function serviceMarkFreeInvitePaymentReady(
  redemptionId: string,
  paymentMethodId: string,
  customerId: string,
): Promise<boolean> {
  const { data, error } = await serviceRpc("service_mark_free_invite_payment_ready", {
    target_redemption_id: redemptionId,
    target_payment_method_id: paymentMethodId,
    target_customer_id: customerId,
  });
  return !error && data === true;
}

export async function serviceAttachFreeInviteSetupSession(
  redemptionId: string,
  sessionId: string,
  expiresAt: string,
): Promise<boolean> {
  const { data, error } = await serviceRpc("service_attach_free_invite_setup_session", {
    target_redemption_id: redemptionId,
    target_session_id: sessionId,
    target_expires_at: expiresAt,
  });
  return !error && data === true;
}

export async function getFreeInviteRedemption(
  redemptionId: string,
): Promise<FreeInviteRedemptionSnapshot | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(redemptionId)) {
    return null;
  }
  const { data, error } = await serviceRpc("service_get_free_invite_redemption", {
    target_redemption_id: redemptionId,
  });
  if (error || !data || typeof data !== "object") return null;
  const rowValue = Array.isArray(data) ? data[0] : data;
  if (!rowValue || typeof rowValue !== "object") return null;
  const row = rowValue as Record<string, unknown>;
  const role = roleSchema.safeParse(row.role);
  if (
    !role.success || typeof row.redemption_id !== "string" ||
    typeof row.invite_id !== "string" || typeof row.email !== "string" ||
    typeof row.state !== "string"
  ) return null;
  return {
    redemptionId: row.redemption_id,
    inviteId: row.invite_id,
    email: row.email,
    role: role.data,
    duration: roleDuration(row),
    state: row.state,
    setupSessionId: typeof row.setup_session_id === "string" ? row.setup_session_id : null,
    paymentMethodId: typeof row.payment_method_id === "string" ? row.payment_method_id : null,
    customerId: typeof row.stripe_customer_id === "string" ? row.stripe_customer_id : null,
    subscriptionId: typeof row.stripe_subscription_id === "string" ? row.stripe_subscription_id : null,
    authUserId: typeof row.auth_user_id === "string" ? row.auth_user_id : null,
    couponId: typeof row.coupon_id === "string" ? row.coupon_id : null,
    priceId: typeof row.price_id === "string" ? row.price_id : null,
  };
}
