"use server";

import { revalidatePath } from "next/cache";
import { getLocale } from "@/i18n/server";
import { freeInviteCompAppliedEmail, freeInviteInvitationEmail } from "@/lib/free-invite-emails";
import { sendEmail } from "@/lib/email";
import { requireAdmin } from "@/lib/auth";
import { getSiteUrl } from "@/lib/supabase/env";
import {
  applyFreeInviteToExisting,
  createFreeInvite,
  endFreeInviteEarly,
  lookupFreeInviteAccount,
  resendFreeInvite,
  revokeFreeInvite,
  type FreeInviteAccountLookup,
  type FreeInviteDuration,
  type FreeInviteListRow,
  type FreeInviteResult,
  type FreeInviteRole,
  type FreeInviteSecretResult,
} from "@/lib/free-invites";

type SafeInviteResult =
  | { ok: true; data: { invite: FreeInviteListRow } }
  | { ok: false; error: string; code?: string };

const ROLES: readonly FreeInviteRole[] = [
  "member",
  "coach",
  "nutritionist",
  "coach_nutritionist",
];

function isRole(value: unknown): value is FreeInviteRole {
  return typeof value === "string" && ROLES.includes(value as FreeInviteRole);
}

function readDuration(value: unknown): FreeInviteDuration | null {
  if (value === "lifetime") return value;
  if (value === "1" || value === 1) return 1;
  if (value === "3" || value === 3) return 3;
  if (value === "6" || value === 6) return 6;
  if (value === "12" || value === 12) return 12;
  return null;
}

function readString(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string" || value.length > maxLength) return null;
  return value.trim();
}

function validId(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function sendInvitation(result: FreeInviteSecretResult, personalNote?: string | null) {
  return sendEmail(
    result.invite.email,
    freeInviteInvitationEmail({
      invite: result.invite,
      plaintextCode: result.plaintextCode,
      deferred: result.deferred,
      personalNote: personalNote ?? result.personalNote,
      siteUrl: getSiteUrl(),
      locale: result.locale,
    }),
    {
      idempotencyKey: `free-invite:${result.invite.id}:${result.invite.updatedAt}`,
      sensitive: true,
    },
  );
}

export async function lookupFreeInviteAccountAction(input: {
  email?: unknown;
  role?: unknown;
}): Promise<FreeInviteResult<FreeInviteAccountLookup>> {
  await requireAdmin();
  const email = readString(input?.email, 254);
  if (!email || !isRole(input?.role))
    return { ok: false, error: "Enter a valid email address and role." };
  return lookupFreeInviteAccount(email, input.role);
}

export async function createFreeInviteAction(input: {
  email?: unknown;
  firstName?: unknown;
  lastName?: unknown;
  role?: unknown;
  duration?: unknown;
  personalNote?: unknown;
  confirmClosedAccount?: unknown;
}): Promise<SafeInviteResult> {
  await requireAdmin();
  const email = readString(input?.email, 254);
  const firstName = readString(input?.firstName ?? "", 80);
  const lastName = readString(input?.lastName ?? "", 80);
  const personalNote = readString(input?.personalNote ?? "", 1000);
  const duration = readDuration(input?.duration);
  if (!email || firstName === null || lastName === null || personalNote === null || !isRole(input?.role) || !duration)
    return { ok: false, error: "Check the invite details and try again." };

  const created = await createFreeInvite({
    email,
    firstName: firstName || undefined,
    lastName: lastName || undefined,
    role: input.role,
    duration,
    personalNote: personalNote || undefined,
    confirmClosedAccount: input.confirmClosedAccount === true,
  });
  if (!created.ok) return created;

  let delivered = false;
  try {
    delivered = await sendInvitation(created.data, personalNote || null);
  } catch {
    // Never include the invitation code or provider details in action errors.
  }
  revalidatePath("/admin/invites");
  if (!delivered)
    return { ok: false, error: "The invite was created, but email delivery failed. Use Resend to issue a fresh code." };
  return { ok: true, data: { invite: created.data.invite } };
}

export async function resendFreeInviteAction(id: unknown): Promise<SafeInviteResult> {
  await requireAdmin();
  if (!validId(id)) return { ok: false, error: "This invite could not be found." };
  const resent = await resendFreeInvite(id);
  if (!resent.ok) return resent;
  let delivered = false;
  try {
    delivered = await sendInvitation(resent.data);
  } catch {
    // Never include the invitation code or provider details in action errors.
  }
  revalidatePath("/admin/invites");
  if (!delivered)
    return { ok: false, error: "A new code was issued, but email delivery failed. Try Resend again." };
  return { ok: true, data: { invite: resent.data.invite } };
}

export async function applyFreeInviteAction(input: {
  email?: unknown;
  role?: unknown;
  duration?: unknown;
  personalNote?: unknown;
  confirmClosedAccount?: unknown;
}): Promise<SafeInviteResult> {
  await requireAdmin();
  const email = readString(input?.email, 254);
  const personalNote = readString(input?.personalNote ?? "", 1000);
  const duration = readDuration(input?.duration);
  if (!email || personalNote === null || !isRole(input?.role) || !duration)
    return { ok: false, error: "Check the comp details and try again." };

  const applied = await applyFreeInviteToExisting({
    email,
    role: input.role,
    duration,
    personalNote: personalNote || undefined,
    confirmClosedAccount: input.confirmClosedAccount === true,
  });
  if (!applied.ok) {
    if (applied.code === "invite_payment_method_required") {
      revalidatePath("/admin/invites");
      revalidatePath("/admin/revenue");
    }
    return applied;
  }
  let delivered = false;
  try {
    const locale = await getLocale();
    delivered = await sendEmail(
      applied.data.invite.email,
      freeInviteCompAppliedEmail({
        invite: applied.data.invite,
        locale,
        accountUrl: new URL("/membership", getSiteUrl()).toString(),
        personalNote: personalNote || null,
      }),
      {
        idempotencyKey: `free-invite-applied:${applied.data.invite.id}:${applied.data.invite.updatedAt}`,
        sensitive: true,
      },
    );
  } catch {
    // The comp mutation remains in place if email delivery fails.
  }
  revalidatePath("/admin/invites");
  revalidatePath("/admin/revenue");
  if (!delivered)
    return { ok: false, error: "The comp was applied, but the confirmation email could not be delivered." };
  return { ok: true, data: { invite: applied.data.invite } };
}

export async function revokeFreeInviteAction(id: unknown): Promise<SafeInviteResult> {
  await requireAdmin();
  if (!validId(id)) return { ok: false, error: "This invite could not be found." };
  const revoked = await revokeFreeInvite(id);
  if (revoked.ok) {
    revalidatePath("/admin/invites");
    return { ok: true, data: { invite: revoked.data.invite } };
  }
  return revoked;
}

export async function endFreeInviteEarlyAction(id: unknown): Promise<SafeInviteResult> {
  await requireAdmin();
  if (!validId(id)) return { ok: false, error: "This comp could not be found." };
  const ended = await endFreeInviteEarly(id);
  if (ended.ok) {
    revalidatePath("/admin/invites");
    revalidatePath("/admin/revenue");
    return { ok: true, data: { invite: ended.data.invite } };
  }
  return ended;
}
