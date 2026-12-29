import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  attributeSignup: vi.fn(),
  cookies: vi.fn(),
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  memberBegin: vi.fn(),
  memberComplete: vi.fn(),
  memberClear: vi.fn(),
  authResend: vi.fn(),
  validateInvite: vi.fn(),
  reserveInvite: vi.fn(),
  getInviteRedemption: vi.fn(),
  configuredInvitePrice: vi.fn(),
  createInviteSetup: vi.fn(),
  getInviteSetupContext: vi.fn(),
  provisionInvite: vi.fn(),
  statusRpc: vi.fn(),
  getSiteUrl: vi.fn(() => "https://gymx2.test"),
  redirect: vi.fn((path: string) => {
    throw new Error(`redirect:${path}`);
  }),
  rememberLocale: vi.fn(),
}));

vi.mock("next/headers", () => ({ cookies: mocks.cookies }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/affiliate-server", () => ({ attributeSignup: mocks.attributeSignup }));
vi.mock("@/i18n/actions", () => ({ rememberLocale: mocks.rememberLocale }));
vi.mock("@/lib/supabase/env", () => ({ getSiteUrl: mocks.getSiteUrl }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock("@/lib/member-registration-server", () => ({
  beginMemberRegistration: mocks.memberBegin,
  clearMemberRegistrationCookie: mocks.memberClear,
  completeMemberRegistration: mocks.memberComplete,
}));
vi.mock("@/lib/free-invites", () => ({
  FREE_INVITE_ROLES: ["member", "coach", "nutritionist", "coach_nutritionist"],
  validateFreeInviteCode: mocks.validateInvite,
  reserveFreeInviteSignup: mocks.reserveInvite,
  getFreeInviteRedemption: mocks.getInviteRedemption,
  freeInviteConfiguredPriceId: mocks.configuredInvitePrice,
}));
vi.mock("@/lib/free-invite-lifecycle", () => ({
  createFreeInviteSetupCheckout: mocks.createInviteSetup,
  getFreeInviteSetupContext: mocks.getInviteSetupContext,
  provisionFreeInviteSignup: mocks.provisionInvite,
}));

import { finishMemberRegistration, resendSignupCode, signUp } from "./actions";

const ACCOUNT_ID = "f133f673-44c2-46e5-8db7-7e3bc644822d";

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

function pathAwareCookieJar(initial: Array<{ name: string; value: string; path: string }>) {
  const entries = new Map(initial.map(cookie => [`${cookie.name}|${cookie.path}`, cookie.value]));
  const get = vi.fn((name: string) => {
    const value = entries.get(`${name}|/signup`) ?? entries.get(`${name}|/`);
    return value === undefined ? undefined : { value };
  });
  const set = vi.fn((name: string, value: string, options: { path?: string; maxAge?: number }) => {
    const key = `${name}|${options.path ?? "/"}`;
    if (options.maxAge === 0) entries.delete(key);
    else entries.set(key, value);
  });
  return { get, set, delete: vi.fn((name: string) => entries.delete(`${name}|/`)), read: (name: string, path: string) => entries.get(`${name}|${path}`) };
}

function provider(overrides: {
  signUp?: (...args: unknown[]) => unknown;
  verifyOtp?: (...args: unknown[]) => unknown;
  resend?: (...args: unknown[]) => unknown;
} = {}) {
  const client = {
    auth: {
      signUp: overrides.signUp ?? vi.fn(async () => ({
        data: { user: { id: ACCOUNT_ID, identities: [{ id: ACCOUNT_ID }] }, session: null },
        error: null,
      })),
      verifyOtp: overrides.verifyOtp ?? vi.fn(async () => ({ data: { session: { user: { id: ACCOUNT_ID } } }, error: null })),
      resend: overrides.resend ?? mocks.authResend,
    },
  };
  mocks.createClient.mockResolvedValue(client);
  return client;
}

describe("invite and preverification Member actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.cookies.mockResolvedValue({ get: vi.fn(() => undefined), delete: vi.fn() });
    mocks.createAdminClient.mockReturnValue({ rpc: mocks.statusRpc, auth: { admin: { createUser: vi.fn(), getUserById: vi.fn() } } });
    mocks.statusRpc.mockResolvedValue({ data: "not_registration", error: null });
    mocks.authResend.mockResolvedValue({ data: {}, error: null });
    mocks.memberBegin.mockResolvedValue({ ok: true, data: { checkoutUrl: "https://checkout.test/member" } });
    mocks.memberComplete.mockResolvedValue({ ok: true, data: { userId: ACCOUNT_ID, email: "jen@example.com", next: "/dashboard", locale: "en" } });
    mocks.memberClear.mockResolvedValue(undefined);
    mocks.validateInvite.mockResolvedValue({ ok: false, error: "invalid" });
    mocks.reserveInvite.mockResolvedValue({ ok: false, error: "invalid" });
    mocks.getInviteRedemption.mockResolvedValue(null);
    mocks.configuredInvitePrice.mockReturnValue("price_invite");
    mocks.createInviteSetup.mockResolvedValue({ url: "https://checkout.test/setup" });
    mocks.getInviteSetupContext.mockResolvedValue(null);
    mocks.provisionInvite.mockResolvedValue({ ok: true });
  });

  it("starts ordinary Member checkout without creating Auth or sending verification", async () => {
    const client = provider();
    const result = await signUp({}, form({ display_name: "Jen", email: "jen@example.com", password: "not-returned-123", membership_consent: "on" }));
    expect(result).toEqual({ checkout: { url: "https://checkout.test/member" } });
    expect(mocks.memberBegin).toHaveBeenCalledWith(expect.objectContaining({ email: "jen@example.com", billingConsent: true }));
    expect(client.auth.signUp).not.toHaveBeenCalled();
    expect(client.auth.resend).not.toHaveBeenCalled();
  });

  it("does not fall through to Member checkout when an invite code is invalid", async () => {
    const client = provider();
    const result = await signUp({}, form({ display_name: "Jen", email: "jen@example.com", password: "not-returned-123", account_type: "member", invite_code: "INVALIDCODE1234", invite_billing_consent: "on", membership_consent: "on" }));
    expect(result.error).toBe("invalid");
    expect(mocks.memberBegin).not.toHaveBeenCalled();
    expect(client.auth.signUp).not.toHaveBeenCalled();
    expect(client.auth.resend).not.toHaveBeenCalled();
  });

  it("creates only the matching confirmed-offer Coach account without Stripe and sends verification", async () => {
    const deferredClaim = { id: ACCOUNT_ID, generation: 2 };
    const createUser = vi.fn().mockResolvedValue({ data: { user: { id: ACCOUNT_ID } }, error: null });
    mocks.createAdminClient.mockReturnValue({ auth: { admin: { createUser } } });
    const client = provider();
    const signup = { display_name: "Coach", email: "coach@example.com", password: "local-example-123",
      account_type: "coach", invite_code: "ABCDEFGH23456789", invite_billing_consent: "on" };
    mocks.validateInvite.mockResolvedValue({ ok: true, data: {
      email: signup.email, role: "coach", duration: 6, requiresCard: false, deferredClaim,
    } });
    for (const change of [{ email: "other@example.com" }, { account_type: "member" }, { invite_billing_consent: "" }]) {
      expect((await signUp({}, form({ ...signup, ...change }))).error).toBeTruthy();
    }
    expect(createUser).not.toHaveBeenCalled();
    const result = await signUp({}, form(signup));
    expect(createUser).toHaveBeenCalledWith(expect.objectContaining({
      email: signup.email, email_confirm: false, app_metadata: { gymx2_deferred_coach: deferredClaim },
    }));
    expect(result.verification).toMatchObject({ email: signup.email, next: "/join" });
    expect(client.auth.resend).toHaveBeenCalledOnce();
    expect(mocks.reserveInvite).not.toHaveBeenCalled();
    expect(mocks.createInviteSetup).not.toHaveBeenCalled();
    expect(mocks.provisionInvite).not.toHaveBeenCalled();
  });

  it("starts timed invite card setup before creating Auth", async () => {
    const redemptionId = ACCOUNT_ID;
    const store = { get: vi.fn(() => undefined), delete: vi.fn(), set: vi.fn() };
    mocks.cookies.mockResolvedValue(store);
    mocks.validateInvite.mockResolvedValue({ ok: true, data: { email: "jen@example.com", role: "member", duration: 3, expiresAt: "2027-01-01T00:00:00Z", requiresCard: true } });
    mocks.reserveInvite.mockResolvedValue({ ok: true, data: { redemptionId, inviteId: redemptionId, email: "jen@example.com", role: "member", duration: 3, lifetime: false, setupSessionId: null, setupSessionExpiresAt: null, state: "reserved" } });
    mocks.getInviteRedemption.mockResolvedValue({ redemptionId, inviteId: redemptionId, email: "jen@example.com", role: "member", duration: 3, state: "reserved", setupSessionId: null, paymentMethodId: null, customerId: null, subscriptionId: null, authUserId: null, couponId: "coupon_invite", priceId: "price_invite" });
    const client = provider();
    const result = await signUp({}, form({ display_name: "Jen", email: "jen@example.com", password: "not-returned-123", account_type: "member", invite_code: "ABCDEFGH23456789", invite_billing_consent: "on" }));
    expect(result).toEqual({ checkout: { url: "https://checkout.test/setup" } });
    expect(store.set).toHaveBeenCalledWith("gymx2_free_invite_redemption", redemptionId, expect.objectContaining({ httpOnly: true, sameSite: "lax", path: "/signup" }));
    expect(mocks.createInviteSetup).toHaveBeenCalledWith(expect.objectContaining({ redemptionId, email: "jen@example.com", priceId: "price_invite" }));
    expect(client.auth.signUp).not.toHaveBeenCalled();
    expect(client.auth.resend).not.toHaveBeenCalled();
    expect(mocks.memberBegin).not.toHaveBeenCalled();
  });

  it("expires an invite reservation cookie at its original signup path", async () => {
    const store = pathAwareCookieJar([{ name: "gymx2_free_invite_redemption", value: ACCOUNT_ID, path: "/signup" }]);
    mocks.cookies.mockResolvedValue(store);
    mocks.getInviteRedemption.mockResolvedValue({ redemptionId: ACCOUNT_ID, inviteId: ACCOUNT_ID, email: "jen@example.com", role: "member", duration: 3, state: "active_comp", setupSessionId: "cs_setup_complete", paymentMethodId: "pm_setup_complete", customerId: "cus_invite", subscriptionId: "sub_invite", authUserId: ACCOUNT_ID, couponId: "coupon_invite", priceId: "price_invite" });
    mocks.getInviteSetupContext.mockResolvedValue({ paymentReady: true });
    provider();
    const result = await signUp({}, form({ display_name: "Jen", email: "jen@example.com", password: "not-returned-123", account_type: "member", invite_billing_consent: "on", membership_consent: "on" }));
    expect(result.verification?.email).toBe("jen@example.com");
    expect(store.read("gymx2_free_invite_redemption", "/signup")).toBeUndefined();
    expect(store.set).toHaveBeenCalledWith("gymx2_free_invite_redemption", "", expect.objectContaining({ path: "/signup", maxAge: 0 }));
  });

  it("blocks resend before a Member registration has paid and allows it after payment", async () => {
    const client = provider();
    mocks.statusRpc.mockResolvedValue({ data: "payment_pending", error: null });
    const blocked = await resendSignupCode({}, form({ email: "jen@example.com" }));
    expect(blocked.message).toContain("If an account");
    expect(client.auth.resend).not.toHaveBeenCalled();
    mocks.statusRpc.mockResolvedValue({ data: "paid", error: null });
    const allowed = await resendSignupCode({}, form({ email: "jen@example.com" }));
    expect(allowed.message).toContain("If an account");
    expect(client.auth.resend).toHaveBeenCalledOnce();
  });

  it("sends Member verification only after paid proof and clears its registration cookie last", async () => {
    const store = { get: vi.fn((name: string) => name === "gymx2_ref" ? { value: "coach-referral" } : undefined), delete: vi.fn() };
    mocks.cookies.mockResolvedValue(store);
    provider();
    const result = await finishMemberRegistration("cs_test_session1");
    expect(result.verification).toMatchObject({ email: "jen@example.com", next: "/dashboard" });
    expect(mocks.memberComplete.mock.invocationCallOrder[0]).toBeLessThan(mocks.authResend.mock.invocationCallOrder[0]);
    expect(mocks.authResend.mock.invocationCallOrder[0]).toBeLessThan(mocks.attributeSignup.mock.invocationCallOrder[0]);
    expect(mocks.attributeSignup).toHaveBeenCalledWith(ACCOUNT_ID, "coach-referral");
    expect(mocks.memberClear.mock.invocationCallOrder[0]).toBeGreaterThan(mocks.attributeSignup.mock.invocationCallOrder[0]);
  });

  it("does not send Member verification or attribute signup when paid proof fails", async () => {
    mocks.memberComplete.mockResolvedValue({ ok: false, error: "payment pending" });
    const result = await finishMemberRegistration("cs_test_session1");
    expect(result.error).toBe("payment pending");
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.attributeSignup).not.toHaveBeenCalled();
    expect(mocks.memberClear).not.toHaveBeenCalled();
  });
});
