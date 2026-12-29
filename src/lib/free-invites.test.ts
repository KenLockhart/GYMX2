import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { platformPlan } from "@/lib/platform-memberships";

type RpcReply = { data: unknown; error: { code?: string; message?: string } | null };

const mocks = vi.hoisted(() => ({
  userResponses: {} as Record<string, RpcReply[]>,
  serviceResponses: {} as Record<string, RpcReply[]>,
  userCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  serviceCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  lifecycleCalls: [] as Array<{ name: string; input: unknown }>,
  requireAdmin: vi.fn(),
  userRpc: vi.fn(),
  serviceRpc: vi.fn(),
  createCoupon: vi.fn(),
  applyComp: vi.fn(),
  reopenAccount: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: mocks.userRpc }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: mocks.serviceRpc }) }));
vi.mock("next/headers", () => ({
  headers: async () => ({
    get: (name: string) => name === "x-forwarded-for" ? "198.51.100.12, 10.0.0.1" : null,
  }),
}));
vi.mock("@/lib/free-invite-lifecycle", () => ({
  preflightFreeInviteExistingSubscription: async () => ({ ok: true }),
  createFreeInviteCoupon: (input: unknown) => {
    mocks.lifecycleCalls.push({ name: "createCoupon", input });
    return mocks.createCoupon(input);
  },
  applyFreeInviteCompToExisting: (input: unknown) => {
    mocks.lifecycleCalls.push({ name: "applyComp", input });
    return mocks.applyComp(input);
  },
  reopenFreeInviteAccountAfterConfirmation: (input: unknown) => {
    mocks.lifecycleCalls.push({ name: "reopenAccount", input });
    return mocks.reopenAccount(input);
  },
}));

import {
  applyFreeInviteToExisting,
  createFreeInvite,
  freeInviteConfiguredPriceId,
  getAdminFreeInvitePermissions,
  getFreeInviteRedemption,
  getFreeInviteRevenueSummary,
  hashFreeInviteCode,
  listFreeInvites,
  lookupFreeInviteAccount,
  normalizeFreeInviteEmail,
  reserveFreeInviteSignup,
  resendFreeInvite,
  revokeFreeInvite,
  serviceAttachFreeInviteSetupSession,
  serviceMarkFreeInvitePaymentReady,
  validateFreeInviteCode,
} from "./free-invites";

const INVITE_ID = "00000000-0000-4000-8000-000000000002";
const REDEMPTION_ID = "00000000-0000-4000-8000-000000000003";
const USER_ID = "00000000-0000-4000-8000-000000000004";
const EMAIL = "member@example.test";
const CODE = "ABCDEFGHJKLMNPQR";

function projection(overrides: Record<string, unknown> = {}) {
  return {
    id: INVITE_ID,
    email: EMAIL,
    first_name: "Member",
    last_name: null,
    role: "member",
    duration_months: 3,
    is_lifetime: false,
    status: "pending",
    sent_by_email: "admin@example.test",
    sent_at: "2026-12-19T12:00:00.000Z",
    expires_at: "2027-01-02T12:00:00.000Z",
    comp_started_at: null,
    comp_ends_at: null,
    early_end_at: null,
    created_at: "2026-12-19T12:00:00.000Z",
    updated_at: "2026-12-19T12:00:00.000Z",
    ...overrides,
  };
}

function queueUser(name: string, reply: RpcReply) {
  mocks.userResponses[name] ??= [];
  mocks.userResponses[name].push(reply);
}

function queueService(name: string, reply: RpcReply) {
  mocks.serviceResponses[name] ??= [];
  mocks.serviceResponses[name].push(reply);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.userResponses = {};
  mocks.serviceResponses = {};
  mocks.userCalls.length = 0;
  mocks.serviceCalls.length = 0;
  mocks.lifecycleCalls.length = 0;
  vi.stubEnv("FREE_INVITE_RATE_LIMIT_SECRET", "free-invite-rate-limit-test-secret");
  vi.stubEnv("STRIPE_PLATFORM_REGULAR_PRICE_ID", "price_regular123");
  vi.stubEnv("STRIPE_PLATFORM_COACH_PRICE_ID", "price_coach123");
  vi.stubEnv("STRIPE_PLATFORM_NUTRITIONIST_PRICE_ID", "price_nutrition123");
  vi.stubEnv("STRIPE_PLATFORM_COACH_NUTRITIONIST_PRICE_ID", "price_combined123");
  mocks.requireAdmin.mockResolvedValue(undefined);
  mocks.userRpc.mockImplementation(async (name: string, args: Record<string, unknown> = {}) => {
    mocks.userCalls.push({ name, args });
    return mocks.userResponses[name]?.shift() ?? { data: null, error: null };
  });
  mocks.serviceRpc.mockImplementation(async (name: string, args: Record<string, unknown> = {}) => {
    mocks.serviceCalls.push({ name, args });
    return mocks.serviceResponses[name]?.shift() ?? { data: null, error: null };
  });
  mocks.createCoupon.mockResolvedValue({ couponId: "coupon_free_invite" });
  mocks.applyComp.mockResolvedValue({ ok: true });
  mocks.reopenAccount.mockResolvedValue({ ok: true });
});

afterEach(() => vi.unstubAllEnvs());

describe("Free Invite RPC wrappers", () => {
  it("normalizes email addresses consistently", () => {
    expect(normalizeFreeInviteEmail("  MEMBER@Example.Test ")).toBe("member@example.test");
  });

  it("rejects malformed create, validation, and lookup input before side effects", async () => {
    expect(await createFreeInvite({ email: "bad", role: "member", duration: 3 })).toMatchObject({ ok: false });
    expect(await validateFreeInviteCode("I0O-INVALID-CODE")).toMatchObject({ ok: false });
    expect(await lookupFreeInviteAccount("bad", "member")).toMatchObject({ ok: false });
    expect(mocks.userCalls).toHaveLength(0);
    expect(mocks.serviceCalls).toHaveLength(0);
    expect(mocks.lifecycleCalls).toHaveLength(0);
  });

  it("creates a 16-character unambiguous code, stores only its SHA-256 hash, and derives price from platformPlan", async () => {
    queueUser("admin_create_free_invite", { data: projection({ role: "coach", duration_months: 6 }), error: null });
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const result = await createFreeInvite({
      email: "  MEMBER@Example.Test ",
      firstName: "Test",
      role: "coach",
      duration: 6,
      personalNote: "Welcome aboard",
    });
    log.mockRestore();

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const code = result.data.plaintextCode;
    expect(code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{16}$/);
    expect(result.data.invite.id).toBe(INVITE_ID);
    expect(result.data.personalNote).toBe("Welcome aboard");
    const rpc = mocks.userCalls.find((call) => call.name === "admin_create_free_invite");
    expect(rpc?.args).toEqual({
      target_email: EMAIL,
      target_first_name: "Test",
      target_last_name: null,
      target_role: "coach",
      target_duration_months: 6,
      target_is_lifetime: false,
      target_personal_note: "Welcome aboard",
      target_code_hash: hashFreeInviteCode(code),
      target_monthly_price_cents: platformPlan("coach").priceCents,
      target_confirm_closed_account: false,
    });
    expect(rpc?.args.target_code_hash).not.toBe(code);
    expect(JSON.stringify(mocks.userCalls)).not.toContain(code);
    expect(log).not.toHaveBeenCalled();
    expect(mocks.lifecycleCalls).toEqual([{
      name: "createCoupon",
      input: { inviteId: INVITE_ID, role: "coach", durationMonths: 6, priceId: "price_coach123" },
    }]);
    expect(freeInviteConfiguredPriceId("coach")).toBe("price_coach123");
  });

  it("uses SQL-enforced permissions for owner-only Lifetime creation", async () => {
    queueUser("admin_create_free_invite", {
      data: null,
      error: { code: "42501", message: "Only the GYMX2 site owner can create a Lifetime invite" },
    });
    const denied = await createFreeInvite({ email: EMAIL, role: "member", duration: "lifetime" });
    expect(denied).toMatchObject({ ok: false, error: "Only the GYMX2 site owner can create a Lifetime invite" });
    expect(mocks.userCalls[0]?.name).toBe("admin_create_free_invite");
    expect(mocks.userCalls[0]?.args.target_is_lifetime).toBe(true);
    expect(mocks.userCalls[0]?.args.target_duration_months).toBeNull();
    expect(mocks.lifecycleCalls).toHaveLength(0);

    queueUser("admin_free_invite_permissions", { data: null, error: { code: "42501", message: "Admin access required" } });
    expect(await getAdminFreeInvitePermissions()).toEqual({ isOwner: false });
  });

  it("invalidates a created invite if coupon preparation fails without revealing the code", async () => {
    queueUser("admin_create_free_invite", { data: projection(), error: null });
    queueUser("admin_revoke_free_invite", { data: true, error: null });
    mocks.createCoupon.mockRejectedValueOnce(new Error("private Stripe response"));
    const result = await createFreeInvite({ email: EMAIL, role: "member", duration: 3 });
    expect(result).toEqual({ ok: false, error: "The plan discount could not be prepared. The invite was invalidated; try again." });
    expect(mocks.userCalls.map((call) => call.name)).toEqual(["admin_create_free_invite", "admin_revoke_free_invite"]);
    expect(mocks.userCalls[1]?.args).toEqual({ target_invite_id: INVITE_ID });
    expect(JSON.stringify(result)).not.toContain("private Stripe response");
  });

  it("maps SQL list filters and JSON projection rows", async () => {
    queueUser("admin_list_free_invites", { data: [projection({ status: "expired" })], error: null });
    const result = await listFreeInvites({
      role: "member",
      duration: 3,
      status: "expired",
      sentBy: "ADMIN@Example.Test",
      fromDate: "2026-12-01",
      toDate: "2026-12-19",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data[0]).toMatchObject({
      id: INVITE_ID,
      email: EMAIL,
      role: "member",
      duration: 3,
      status: "expired",
      sentByEmail: "admin@example.test",
    });
    expect(mocks.userCalls[0]?.args).toEqual({
      target_role: "member",
      target_duration: "3",
      target_status: "expired",
      target_sent_by: "ADMIN@Example.Test",
      target_from: "2026-12-01T00:00:00.000Z",
      target_to: "2026-12-19T00:00:00.000Z",
    });
  });

  it("maps an account lookup outcome and does not query for invalid input", async () => {
    queueUser("admin_lookup_free_invite_account", {
      data: { kind: "can_add_role", accountId: USER_ID, displayName: "Casey", existingRole: "coach" },
      error: null,
    });
    const result = await lookupFreeInviteAccount(" Member@Example.Test ", "coach_nutritionist");
    expect(result).toEqual({
      ok: true,
      data: { kind: "can_add_role", accountId: USER_ID, displayName: "Casey", existingRole: "coach", message: undefined },
    });
    expect(mocks.userCalls[0]?.args).toEqual({ target_email: EMAIL, target_role: "coach_nutritionist" });
    const callCount = mocks.userCalls.length;
    expect(await lookupFreeInviteAccount("invalid", "member")).toMatchObject({ ok: false });
    expect(mocks.userCalls).toHaveLength(callCount);
  });

  it("rotates an expired code and reloads email delivery details without exposing the old code", async () => {
    queueUser("admin_rotate_free_invite_code", { data: projection({ status: "pending" }), error: null });
    queueUser("admin_get_free_invite_delivery_details", {
      data: { personal_note: "Hello again", notification_locale: "es" },
      error: null,
    });
    const result = await resendFreeInvite(INVITE_ID);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.plaintextCode).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{16}$/);
    expect(result.data.personalNote).toBe("Hello again");
    expect(result.data.locale).toBe("es");
    expect(mocks.userCalls[0]).toMatchObject({
      name: "admin_rotate_free_invite_code",
      args: { target_invite_id: INVITE_ID, target_code_hash: hashFreeInviteCode(result.data.plaintextCode) },
    });
    expect(mocks.userCalls[1]).toEqual({ name: "admin_get_free_invite_delivery_details", args: { target_invite_id: INVITE_ID } });
    expect(JSON.stringify(mocks.userCalls)).not.toContain(result.data.plaintextCode);
  });

  it("revokes an unredeemed invite and refreshes the list projection", async () => {
    queueUser("admin_revoke_free_invite", { data: true, error: null });
    queueUser("admin_list_free_invites", { data: [projection({ status: "revoked" })], error: null });
    const result = await revokeFreeInvite(INVITE_ID);
    expect(result).toMatchObject({ ok: true, data: { invite: { id: INVITE_ID, status: "revoked" } } });
    expect(mocks.userCalls.map((call) => call.name)).toEqual(["admin_revoke_free_invite", "admin_list_free_invites"]);
    expect(mocks.userCalls[0]?.args).toEqual({ target_invite_id: INVITE_ID });
  });

  it("applies a same-role comp through the admin RPC then attaches the configured coupon", async () => {
    queueUser("admin_lookup_free_invite_account", { data: { kind: "same_role", accountId: USER_ID }, error: null });
    queueUser("admin_apply_free_invite_existing", { data: projection({ status: "accepted" }), error: null });
    queueUser("admin_list_free_invites", { data: [projection({ status: "active_comp" })], error: null });
    const result = await applyFreeInviteToExisting({
      email: " MEMBER@Example.Test ",
      role: "member",
      duration: 3,
      personalNote: "Thanks for joining",
    });
    expect(result).toMatchObject({ ok: true, data: { invite: { id: INVITE_ID, status: "active_comp" } } });
    expect(mocks.userCalls.map((call) => call.name)).toEqual([
      "admin_lookup_free_invite_account",
      "admin_apply_free_invite_existing",
      "admin_list_free_invites",
    ]);
    expect(mocks.userCalls[1]?.args).toEqual({
      target_email: EMAIL,
      target_user_id: USER_ID,
      target_role: "member",
      target_duration_months: 3,
      target_is_lifetime: false,
      target_personal_note: "Thanks for joining",
      target_monthly_price_cents: platformPlan("regular").priceCents,
      target_confirm_closed_account: false,
    });
    expect(mocks.lifecycleCalls).toEqual([
      { name: "createCoupon", input: { inviteId: INVITE_ID, role: "member", durationMonths: 3, priceId: "price_regular123" } },
      { name: "applyComp", input: { inviteId: INVITE_ID, userId: USER_ID } },
    ]);
  });

  it("blocks unrelated roles and closed accounts without explicit confirmation before mutation", async () => {
    queueUser("admin_lookup_free_invite_account", { data: { kind: "unrelated_role", accountId: USER_ID }, error: null });
    const unrelated = await applyFreeInviteToExisting({ email: EMAIL, role: "member", duration: 3 });
    expect(unrelated).toMatchObject({ ok: false });
    expect(mocks.userCalls.map((call) => call.name)).toEqual(["admin_lookup_free_invite_account"]);

    mocks.userCalls.length = 0;
    queueUser("admin_lookup_free_invite_account", { data: { kind: "closed_or_rejected", accountId: USER_ID }, error: null });
    const closed = await applyFreeInviteToExisting({ email: EMAIL, role: "member", duration: 3 });
    expect(closed).toMatchObject({ ok: false });
    expect(mocks.userCalls.map((call) => call.name)).toEqual(["admin_lookup_free_invite_account"]);
    expect(mocks.lifecycleCalls).toHaveLength(0);
  });

  it("reopens a closed account only after explicit confirmation and before attaching its comp", async () => {
    queueUser("admin_lookup_free_invite_account", { data: { kind: "closed_or_rejected", accountId: USER_ID }, error: null });
    queueUser("admin_apply_free_invite_existing", { data: projection({ status: "accepted" }), error: null });
    queueUser("admin_list_free_invites", { data: [projection({ role: "coach", is_lifetime: true, duration_months: null, status: "active_comp" })], error: null });
    const result = await applyFreeInviteToExisting({
      email: EMAIL,
      role: "coach",
      duration: "lifetime",
      confirmClosedAccount: true,
    });
    expect(result.ok).toBe(true);
    expect(mocks.userCalls[1]?.args).toMatchObject({
      target_user_id: USER_ID,
      target_role: "coach",
      target_duration_months: null,
      target_is_lifetime: true,
      target_confirm_closed_account: true,
    });
    expect(mocks.lifecycleCalls.map((call) => call.name)).toEqual(["createCoupon", "reopenAccount", "applyComp"]);
    expect(mocks.lifecycleCalls[1]?.input).toEqual({ inviteId: INVITE_ID, userId: USER_ID });
  });

  it("retries a durable existing-account apply against the same invite operation", async () => {
    queueUser("admin_lookup_free_invite_account", { data: { kind: "same_role", accountId: USER_ID }, error: null });
    queueUser("admin_lookup_free_invite_account", { data: { kind: "same_role", accountId: USER_ID }, error: null });
    queueUser("admin_apply_free_invite_existing", { data: projection({ status: "accepted" }), error: null });
    queueUser("admin_apply_free_invite_existing", { data: projection({ status: "active_comp" }), error: null });
    queueUser("admin_list_free_invites", { data: [projection({ status: "active_comp" })], error: null });
    mocks.applyComp
      .mockResolvedValueOnce({
        ok: false,
        error: "invite_payment_method_required",
      })
      .mockResolvedValueOnce({ ok: true });

    const input = { email: EMAIL, role: "member" as const, duration: 3 as const };
    expect(await applyFreeInviteToExisting(input)).toMatchObject({
      ok: false,
      code: "invite_payment_method_required",
      error: "Comp saved. The account holder must sign in and add a card at Membership to activate it.",
    });
    expect(await applyFreeInviteToExisting(input)).toMatchObject({ ok: true, data: { invite: { id: INVITE_ID } } });
    const applyCalls = mocks.userCalls.filter((call) => call.name === "admin_apply_free_invite_existing");
    expect(applyCalls).toHaveLength(2);
    expect(applyCalls[0]?.args).toEqual(applyCalls[1]?.args);
    expect(mocks.lifecycleCalls.filter((call) => call.name === "applyComp").map((call) => call.input)).toEqual([
      { inviteId: INVITE_ID, userId: USER_ID },
      { inviteId: INVITE_ID, userId: USER_ID },
    ]);
  });

  it("queues early comp ending through the admin RPC", async () => {
    queueUser("admin_schedule_free_invite_early_end", { data: projection({ status: "active_comp" }), error: null });
    const result = await (await import("./free-invites")).endFreeInviteEarly(INVITE_ID);
    expect(result).toMatchObject({ ok: true, data: { invite: { id: INVITE_ID } } });
    expect(mocks.userCalls[0]).toEqual({ name: "admin_schedule_free_invite_early_end", args: { target_invite_id: INVITE_ID } });
  });

  it("maps the operational comp summary without reading finance ledgers", async () => {
    queueUser("admin_free_invite_revenue_summary", {
      data: {
        active_comps: 4,
        forgone_value_cents: 9600,
        lifetime_monthly_forgone_cents: 1600,
        conversion_count: 2,
        conversion_rate: 0.5,
      },
      error: null,
    });
    const result = await getFreeInviteRevenueSummary();
    expect(result).toEqual({
      ok: true,
      data: { activeComps: 4, forgoneValueCents: 9600, lifetimeMonthlyForgoneCents: 1600, conversionCount: 2, conversionRate: 0.5 },
    });
    expect(mocks.userCalls).toEqual([{ name: "admin_free_invite_revenue_summary", args: {} }]);
    expect(mocks.serviceCalls).toHaveLength(0);
  });
});

describe("Free Invite redemption service wrappers", () => {
  it("requires a card on six-month Coach invitations unless the server confirms a specific grant", async () => {
    for (const claim of [null, { id: INVITE_ID, generation: 2 }]) {
      queueService("service_validate_free_invite_code", { data: [{ outcome: "valid", role: "coach",
        email: "coach@example.com", duration_months: 6, is_lifetime: false, expires_at: "2027-01-01" }], error: null });
      queueService("service_deferred_coach_claim", { data: claim, error: null });
      expect(await validateFreeInviteCode(CODE)).toMatchObject({ ok: true, data: { requiresCard: !claim } });
      expect(mocks.serviceCalls.at(-1)?.args.target_code_hash).toBe(hashFreeInviteCode(CODE));
    }
  });

  it("validates a code by its hash and a hashed client address, then maps the SQL table result", async () => {
    queueService("service_validate_free_invite_code", {
      data: [{
        outcome: "valid",
        email: EMAIL,
        role: "coach_nutritionist",
        duration_months: 12,
        is_lifetime: false,
        expires_at: "2027-01-02T00:00:00.000Z",
      }],
      error: null,
    });
    const result = await validateFreeInviteCode(CODE.toLowerCase());
    expect(result).toEqual({
      ok: true,
      data: {
        email: EMAIL,
        role: "coach_nutritionist",
        duration: 12,
        expiresAt: "2027-01-02T00:00:00.000Z",
        requiresCard: true,
      },
    });
    expect(mocks.serviceCalls[0]?.name).toBe("service_validate_free_invite_code");
    expect(mocks.serviceCalls[0]?.args.target_code_hash).toBe(hashFreeInviteCode(CODE));
    expect(mocks.serviceCalls[0]?.args.target_code_hash).not.toBe(CODE);
    expect(mocks.serviceCalls[0]?.args.target_ip_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(mocks.serviceCalls)).not.toContain(CODE);
  });

  it("maps invalid, expired, revoked, used, and rate-limited SQL outcomes to safe messages", async () => {
    const expected: Record<string, string> = {
      expired: "This invite has expired. Ask the Admin to resend it.",
      revoked: "This invite was revoked.",
      used: "This invite has already been used.",
      rate_limited: "Too many attempts. Please try again later.",
      invalid: "That invite code is not valid.",
    };
    for (const [outcome, message] of Object.entries(expected)) {
      queueService("service_validate_free_invite_code", { data: [{ outcome }], error: null });
      expect(await validateFreeInviteCode(CODE)).toEqual({ ok: false, error: message });
    }
    expect(mocks.serviceCalls).toHaveLength(Object.keys(expected).length);
  });

  it("rejects malformed codes and missing rate-limit secrets before calling the service RPC", async () => {
    expect(await validateFreeInviteCode("I0O" )).toMatchObject({ ok: false });
    vi.stubEnv("FREE_INVITE_RATE_LIMIT_SECRET", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(await validateFreeInviteCode(CODE)).toEqual({ ok: false, error: "Invite verification is temporarily unavailable." });
    expect(mocks.serviceCalls).toHaveLength(0);
  });

  it("reserves redemption using normalized email, role, consent, code hash, and rate-limit hash", async () => {
    queueService("service_reserve_free_invite_redemption", {
      data: [{
        outcome: "reserved",
        redemption_id: REDEMPTION_ID,
        invite_id: INVITE_ID,
        email: EMAIL,
        role: "member",
        duration_months: 3,
        is_lifetime: false,
        expires_at: "2027-01-02T00:00:00.000Z",
        setup_session_id: "cs_setup_12345678",
        setup_session_expires_at: "2026-12-20T12:00:00.000Z",
        state: "reserved",
      }],
      error: null,
    });
    const result = await reserveFreeInviteSignup({
      code: ` ${CODE.toLowerCase()} `,
      email: " MEMBER@Example.Test ",
      role: "member",
      billingConsent: true,
    });
    expect(result).toEqual({
      ok: true,
      data: {
        redemptionId: REDEMPTION_ID,
        inviteId: INVITE_ID,
        email: EMAIL,
        role: "member",
        duration: 3,
        lifetime: false,
        setupSessionId: "cs_setup_12345678",
        setupSessionExpiresAt: "2026-12-20T12:00:00.000Z",
        state: "reserved",
      },
    });
    expect(mocks.serviceCalls[0]?.name).toBe("service_reserve_free_invite_redemption");
    expect(mocks.serviceCalls[0]?.args).toMatchObject({
      target_code_hash: hashFreeInviteCode(CODE),
      target_email: EMAIL,
      target_role: "member",
      target_billing_consent: true,
    });
    expect(mocks.serviceCalls[0]?.args.target_ip_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(mocks.serviceCalls)).not.toContain(CODE);
  });

  it("rejects invite billing without consent and maps email, role, expiry, use, and rate-limit reserve failures", async () => {
    expect(await reserveFreeInviteSignup({ code: CODE, email: EMAIL, role: "member", billingConsent: false })).toMatchObject({ ok: false });
    expect(mocks.serviceCalls).toHaveLength(0);
    const expected: Record<string, string> = {
      email_mismatch: "Use the invited email address to sign up.",
      role_mismatch: "Choose the role on the invite.",
      expired: "This invite has expired. Ask the Admin to resend it.",
      revoked: "This invite was revoked.",
      used: "This invite has already been used.",
      rate_limited: "Too many attempts. Please try again later.",
      consent_required: "Please confirm the billing terms before continuing.",
    };
    for (const [outcome, message] of Object.entries(expected)) {
      queueService("service_reserve_free_invite_redemption", { data: [{ outcome }], error: null });
      expect(await reserveFreeInviteSignup({ code: CODE, email: EMAIL, role: "member", billingConsent: true })).toEqual({ ok: false, error: message });
    }
  });

  it("attaches only validated setup identifiers and records only payment-method/customer identifiers", async () => {
    queueService("service_attach_free_invite_setup_session", { data: true, error: null });
    queueService("service_mark_free_invite_payment_ready", { data: true, error: null });
    expect(await serviceAttachFreeInviteSetupSession(REDEMPTION_ID, "cs_setup_12345678", "2026-12-20T12:00:00.000Z")).toBe(true);
    expect(await serviceMarkFreeInvitePaymentReady(REDEMPTION_ID, "pm_12345678", "cus_12345678")).toBe(true);
    expect(mocks.serviceCalls).toEqual([
      { name: "service_attach_free_invite_setup_session", args: { target_redemption_id: REDEMPTION_ID, target_session_id: "cs_setup_12345678", target_expires_at: "2026-12-20T12:00:00.000Z" } },
      { name: "service_mark_free_invite_payment_ready", args: { target_redemption_id: REDEMPTION_ID, target_payment_method_id: "pm_12345678", target_customer_id: "cus_12345678" } },
    ]);
  });

  it("reads a redemption from SQL's service projection and rejects malformed redemption ids", async () => {
    queueService("service_get_free_invite_redemption", {
      data: {
        redemption_id: REDEMPTION_ID,
        invite_id: INVITE_ID,
        email: EMAIL,
        role: "coach",
        duration_months: 6,
        is_lifetime: false,
        state: "payment_ready",
        setup_session_id: "cs_setup_12345678",
        payment_method_id: "pm_12345678",
        stripe_customer_id: "cus_12345678",
        stripe_subscription_id: "sub_12345678",
        auth_user_id: USER_ID,
        coupon_id: "coupon_12345678",
        price_id: "price_coach123",
      },
      error: null,
    });
    expect(await getFreeInviteRedemption(REDEMPTION_ID)).toEqual({
      redemptionId: REDEMPTION_ID,
      inviteId: INVITE_ID,
      email: EMAIL,
      role: "coach",
      duration: 6,
      state: "payment_ready",
      setupSessionId: "cs_setup_12345678",
      paymentMethodId: "pm_12345678",
      customerId: "cus_12345678",
      subscriptionId: "sub_12345678",
      authUserId: USER_ID,
      couponId: "coupon_12345678",
      priceId: "price_coach123",
    });
    expect(mocks.serviceCalls[0]).toEqual({ name: "service_get_free_invite_redemption", args: { target_redemption_id: REDEMPTION_ID } });
    expect(await getFreeInviteRedemption("not-a-uuid")).toBeNull();
    expect(mocks.serviceCalls).toHaveLength(1);
  });
});
