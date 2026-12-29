import { beforeEach, describe, expect, it, vi } from "vitest";
import { createCoachRegistrationToken } from "./coach-registration-token";

const mocks = vi.hoisted(() => ({
  cookieValue: null as string | null,
  cookiePath: null as string | null,
  cookieJar: new Map<string, string>(),
  user: null as null | Record<string, unknown>,
  profileRole: "member",
  operations: [] as string[],
  cookieSet: vi.fn(),
  cookieDelete: vi.fn(),
  createUser: vi.fn(),
  getUserById: vi.fn(),
  createCheckout: vi.fn(),
  confirmPaid: vi.fn(),
  getBilling: vi.fn(),
  getEntitlement: vi.fn(),
  PlatformMembershipError: class extends Error {
    constructor(readonly code: string) { super(code); }
  },
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => mocks.cookieValue
      ? { value: mocks.cookieValue }
      : mocks.cookieJar.get(`${name}|/signup`)
        ? { value: mocks.cookieJar.get(`${name}|/signup`) as string }
        : undefined,
    set: (name: string, value: string, options: unknown) => {
      const cookieOptions = options as { path?: string; maxAge?: number };
      const path = cookieOptions.path ?? "/";
      const key = `${name}|${path}`;
      if (cookieOptions.maxAge === 0 && mocks.cookiePath === path) {
        mocks.cookieJar.delete(key);
        mocks.cookieValue = null;
        mocks.cookiePath = null;
      } else if (cookieOptions.maxAge !== 0) {
        mocks.cookieJar.set(key, value);
        mocks.cookieValue = value;
        mocks.cookiePath = path;
      }
      mocks.operations.push("cookie-set");
      mocks.cookieSet(name, value, options);
    },
    delete: (name: string, options?: { path?: string }) => {
      const path = options?.path ?? "/";
      const key = `${name}|${path}`;
      if (mocks.cookiePath === path) {
        mocks.cookieJar.delete(key);
        mocks.cookieValue = null;
        mocks.cookiePath = null;
      }
      mocks.cookieDelete(name);
    },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    auth: { admin: { createUser: mocks.createUser, getUserById: mocks.getUserById } },
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: { role: mocks.profileRole }, error: null }) }),
      }),
    }),
  }),
}));
vi.mock("@/lib/platform-membership-server", () => ({
  confirmPaidRegularMemberCheckout: mocks.confirmPaid,
  createPlatformCheckoutSession: mocks.createCheckout,
  getPlatformBillingState: mocks.getBilling,
  getPlatformEntitlement: mocks.getEntitlement,
  PlatformMembershipError: mocks.PlatformMembershipError,
}));

import {
  beginMemberRegistration,
  clearMemberRegistrationCookie,
  completeMemberRegistration,
  createMemberRegistrationToken,
  MEMBER_REGISTRATION_COOKIE,
  MEMBER_REGISTRATION_TTL_SECONDS,
  isMemberAuthEmailDeliveryReady,
  resumeMemberCheckout,
  verifyMemberRegistrationToken,
} from "./member-registration-server";

const SECRET = "member-test-secret-012345678901234567890123";
const USER_ID = "00000000-0000-4000-8000-000000000001";
const REGISTRATION_ID = "00000000-0000-4000-8000-000000000002";
const EMAIL = "member@example.test";

function pendingUser(registrationId = REGISTRATION_ID) {
  return {
    id: USER_ID,
    email: EMAIL,
    email_confirmed_at: null,
    user_metadata: { account_type: "member", locale: "en" },
    app_metadata: { gymx2_member_registration_id: registrationId },
  };
}

function setValidCookie() {
  mocks.user = pendingUser();
  mocks.cookieValue = createMemberRegistrationToken(USER_ID, REGISTRATION_ID, "/dashboard", SECRET);
  mocks.cookiePath = "/signup";
  mocks.cookieJar.set(`${MEMBER_REGISTRATION_COOKIE}|/signup`, mocks.cookieValue);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SUPABASE_SECRET_KEY", SECRET);
  vi.stubEnv("GYMX2_AUTH_EMAIL_HOOK_READY", "true");
  vi.stubEnv("SEND_EMAIL_HOOK_SECRET", "v1,whsec_test-hook-secret");
  vi.stubEnv("RESEND_API_KEY", "re_test_key");
  mocks.cookieValue = null;
  mocks.cookiePath = null;
  mocks.cookieJar.clear();
  mocks.user = null;
  mocks.profileRole = "member";
  mocks.operations.length = 0;
  mocks.createUser.mockImplementation(async (input: Record<string, unknown>) => {
    mocks.operations.push("create-user");
    mocks.user = {
      id: USER_ID,
      email: input.email,
      email_confirmed_at: null,
      user_metadata: input.user_metadata,
      app_metadata: input.app_metadata,
    };
    return { data: { user: mocks.user }, error: null };
  });
  mocks.getUserById.mockImplementation(async () => ({ data: { user: mocks.user }, error: null }));
  mocks.createCheckout.mockImplementation(async () => {
    mocks.operations.push("checkout");
    return "https://checkout.stripe.test/member";
  });
  mocks.confirmPaid.mockResolvedValue(true);
  mocks.getBilling.mockResolvedValue({
    ok: true,
    state: { activeSubscription: { tier: "regular", stripe_subscription_id: "sub_paid" } },
  });
  mocks.getEntitlement.mockResolvedValue({
    ok: true,
    entitlement: { tier: "regular", source: "stripe", currentPeriodEnd: "2027-01-01T00:00:00.000Z" },
  });
});

describe("member registration claim", () => {
  it("signs a purpose-bound claim and rejects tampering, another key, and expiry", () => {
    const now = Math.floor(Date.now() / 1000);
    const token = createMemberRegistrationToken(USER_ID, REGISTRATION_ID, "/membership?welcome=1", SECRET, now);
    expect(verifyMemberRegistrationToken(token, SECRET, now)).toEqual({
      userId: USER_ID,
      registrationId: REGISTRATION_ID,
      expiresAt: now + MEMBER_REGISTRATION_TTL_SECONDS,
      next: "/membership?welcome=1",
    });
    expect(verifyMemberRegistrationToken(token, "other-secret".repeat(4), now)).toBeNull();
    expect(verifyMemberRegistrationToken(`${token}x`, SECRET, now)).toBeNull();
    expect(verifyMemberRegistrationToken(token, SECRET, now + MEMBER_REGISTRATION_TTL_SECONDS)).toBeNull();
    expect(verifyMemberRegistrationToken(createCoachRegistrationToken(USER_ID, SECRET, now), SECRET, now)).toBeNull();
    expect(verifyMemberRegistrationToken(createMemberRegistrationToken(USER_ID, REGISTRATION_ID, "https://attacker.test", SECRET, now), SECRET, now)?.next).toBe("/dashboard");
    expect(() => createMemberRegistrationToken(USER_ID, REGISTRATION_ID, "/dashboard", "short", now)).toThrow();
  });

  it("creates an unconfirmed Member before opening the configured regular checkout and keeps passwords out of the cookie", async () => {
    const result = await beginMemberRegistration({
      email: EMAIL,
      password: "secret-password-1",
      displayName: "Test Member",
      locale: "en",
      next: "/dashboard",
      billingConsent: true,
    });

    expect(result).toEqual({ ok: true, data: { checkoutUrl: "https://checkout.stripe.test/member" } });
    expect(mocks.operations).toEqual(["create-user", "cookie-set", "checkout"]);
    expect(mocks.createUser).toHaveBeenCalledWith(expect.objectContaining({
      email: EMAIL,
      password: "secret-password-1",
      email_confirm: false,
      user_metadata: expect.objectContaining({ account_type: "member", coach_requested: "false" }),
      app_metadata: expect.objectContaining({ gymx2_member_registration_id: expect.any(String) }),
    }));
    expect(mocks.cookieSet).toHaveBeenCalledWith(
      MEMBER_REGISTRATION_COOKIE,
      expect.any(String),
      expect.objectContaining({ httpOnly: true, sameSite: "lax", path: "/signup", maxAge: MEMBER_REGISTRATION_TTL_SECONDS }),
    );
    expect(mocks.createCheckout).toHaveBeenCalledWith(
      { id: USER_ID, email: EMAIL },
      "regular",
      { memberConsent: true, mediaPlusConsent: false, memberRegistrationReturn: true },
    );
    const claim = verifyMemberRegistrationToken(mocks.cookieValue, SECRET);
    expect(claim?.userId).toBe(USER_ID);
    expect(claim?.registrationId).toBe((mocks.user?.app_metadata as Record<string, string>).gymx2_member_registration_id);
    expect(mocks.cookieValue).not.toContain("secret-password-1");
    expect(JSON.stringify(claim)).not.toContain("secret-password-1");
  });

  it("requires billing consent before creating an Auth user", async () => {
    const result = await beginMemberRegistration({
      email: EMAIL,
      password: "secret-password-1",
      displayName: "Test Member",
      locale: "en",
      next: "/dashboard",
      billingConsent: false,
    });
    expect(result.ok).toBe(false);
    expect(mocks.createUser).not.toHaveBeenCalled();
    expect(mocks.createCheckout).not.toHaveBeenCalled();
  });

  it("allows Supabase native confirmation after paid checkout when the optional send hook is unset", () => {
    vi.stubEnv("GYMX2_AUTH_EMAIL_HOOK_READY", undefined);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.example.test");
    vi.stubEnv("SUPABASE_SECRET_KEY", "synthetic-secret");
    expect(isMemberAuthEmailDeliveryReady()).toBe(true);
  });

  it("does not create an unconfirmed Member until the Auth Send Email Hook is ready", async () => {
    vi.stubEnv("GYMX2_AUTH_EMAIL_HOOK_READY", "false");
    expect(isMemberAuthEmailDeliveryReady()).toBe(false);
    const result = await beginMemberRegistration({
      email: EMAIL,
      password: "secret-password-1",
      displayName: "Test Member",
      locale: "en",
      next: "/dashboard",
      billingConsent: true,
    });

    expect(result).toMatchObject({ ok: false });
    expect(mocks.createUser).not.toHaveBeenCalled();
    expect(mocks.createCheckout).not.toHaveBeenCalled();
  });

  it("reuses the same unconfirmed account and regular reservation on same-browser retries", async () => {
    setValidCookie();
    const result = await beginMemberRegistration({
      email: EMAIL,
      password: "ignored-on-retry",
      displayName: "Test Member",
      locale: "en",
      next: "/dashboard",
      billingConsent: true,
    });

    expect(result.ok).toBe(true);
    expect(mocks.createUser).not.toHaveBeenCalled();
    expect(mocks.createCheckout).toHaveBeenCalledOnce();
    expect(mocks.createCheckout).toHaveBeenCalledWith(
      { id: USER_ID, email: EMAIL },
      "regular",
      { memberConsent: true, mediaPlusConsent: false, memberRegistrationReturn: true },
    );
    expect(await resumeMemberCheckout()).toEqual({ ok: true, data: { checkoutUrl: "https://checkout.stripe.test/member" } });
    expect(mocks.createCheckout).toHaveBeenCalledTimes(2);
    expect(mocks.createUser).not.toHaveBeenCalled();
  });

  it("does not start a different signup while this browser has a valid claim", async () => {
    setValidCookie();
    const result = await beginMemberRegistration({
      email: "other@example.test",
      password: "secret-password-1",
      displayName: "Other Member",
      locale: "en",
      next: "/dashboard",
      billingConsent: true,
    });
    expect(result).toMatchObject({ ok: false, canResume: true });
    expect(mocks.createUser).not.toHaveBeenCalled();
    expect(mocks.createCheckout).not.toHaveBeenCalled();
  });

  it("keeps the signed browser claim when checkout creation fails so the same reservation can be resumed", async () => {
    mocks.createCheckout.mockRejectedValueOnce(new Error("private Stripe details"));
    const first = await beginMemberRegistration({
      email: EMAIL,
      password: "secret-password-1",
      displayName: "Test Member",
      locale: "en",
      next: "/dashboard",
      billingConsent: true,
    });
    expect(first).toMatchObject({ ok: false, canResume: true });
    expect(first.ok ? "" : first.error).not.toContain("private Stripe details");
    expect(verifyMemberRegistrationToken(mocks.cookieValue, SECRET)).not.toBeNull();
    await expect(resumeMemberCheckout()).resolves.toEqual({ ok: true, data: { checkoutUrl: "https://checkout.stripe.test/member" } });
    expect(mocks.createUser).toHaveBeenCalledOnce();
    expect(mocks.createCheckout).toHaveBeenCalledTimes(2);
  });
});

describe("member payment confirmation", () => {
  it("rejects invalid, forged, expired, or account-mismatched session claims before payment checks", async () => {
    expect(await completeMemberRegistration({ sessionId: "https://attacker.test" })).toMatchObject({ ok: false });
    expect(mocks.confirmPaid).not.toHaveBeenCalled();

    setValidCookie();
    mocks.cookieValue = `${mocks.cookieValue}x`;
    expect(await completeMemberRegistration({ sessionId: "cs_test_12345678" })).toMatchObject({ ok: false });
    expect(mocks.confirmPaid).not.toHaveBeenCalled();

    mocks.cookieValue = createMemberRegistrationToken(
      USER_ID,
      REGISTRATION_ID,
      "/dashboard",
      SECRET,
      Math.floor(Date.now() / 1000) - MEMBER_REGISTRATION_TTL_SECONDS - 1,
    );
    expect(await completeMemberRegistration({ sessionId: "cs_test_12345678" })).toMatchObject({ ok: false });
    expect(mocks.confirmPaid).not.toHaveBeenCalled();

    setValidCookie();
    mocks.user = pendingUser("00000000-0000-4000-8000-000000000099");
    expect(await completeMemberRegistration({ sessionId: "cs_test_12345678" })).toMatchObject({ ok: false });
    expect(mocks.confirmPaid).not.toHaveBeenCalled();
  });

  it("does not complete a canceled, unpaid, or forged session", async () => {
    setValidCookie();
    mocks.confirmPaid.mockResolvedValue(false);
    const result = await completeMemberRegistration({ sessionId: "cs_test_12345678" });
    expect(result).toMatchObject({ ok: false });
    expect(mocks.getBilling).not.toHaveBeenCalled();
    expect(mocks.getEntitlement).not.toHaveBeenCalled();
  });

  it("returns signup verification context only after strict paid proof and regular Stripe billing", async () => {
    setValidCookie();
    const result = await completeMemberRegistration({ sessionId: "cs_test_paid12345678" });
    expect(mocks.confirmPaid).toHaveBeenCalledWith("cs_test_paid12345678", USER_ID);
    expect(mocks.getBilling).toHaveBeenCalledWith(USER_ID);
    expect(mocks.getEntitlement).toHaveBeenCalledWith(USER_ID);
    expect(result).toEqual({
      ok: true,
      data: { userId: USER_ID, email: EMAIL, next: "/dashboard", locale: "en" },
    });
  });

  it("rejects paid proof if the synchronized Member tier is wrong", async () => {
    setValidCookie();
    mocks.getBilling.mockResolvedValue({ ok: true, state: { activeSubscription: { tier: "coach" } } });
    const result = await completeMemberRegistration({ sessionId: "cs_test_paid12345678" });
    expect(result).toMatchObject({ ok: false });
  });

  it("does not accept an entitlement row tied to a comp", async () => {
    setValidCookie();
    mocks.getBilling.mockResolvedValue({
      ok: true,
      state: { activeSubscription: { tier: "regular", free_invite_id: REGISTRATION_ID } },
    });
    const result = await completeMemberRegistration({ sessionId: "cs_test_paid12345678" });
    expect(result).toMatchObject({ ok: false });
  });

  it("clears only the Member registration cookie", async () => {
    setValidCookie();
    mocks.cookieJar.set(`${MEMBER_REGISTRATION_COOKIE}|/`, "unrelated root-path cookie");
    await clearMemberRegistrationCookie();
    expect(mocks.cookieSet).toHaveBeenCalledWith(
      MEMBER_REGISTRATION_COOKIE,
      "",
      expect.objectContaining({ path: "/signup", maxAge: 0 }),
    );
    expect(mocks.cookieDelete).not.toHaveBeenCalled();
    expect(mocks.cookieValue).toBeNull();
    expect(mocks.cookiePath).toBeNull();
    expect(mocks.cookieJar.has(`${MEMBER_REGISTRATION_COOKIE}|/signup`)).toBe(false);
    expect(mocks.cookieJar.get(`${MEMBER_REGISTRATION_COOKIE}|/`)).toBe("unrelated root-path cookie");
  });
});
