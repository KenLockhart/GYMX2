import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  attributeSignup: vi.fn(),
  cookies: vi.fn(),
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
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

import { resendSignupCode, signUp, verifySignupEmail } from "./actions";

const ACCOUNT_ID = "f133f673-44c2-46e5-8db7-7e3bc644822d";

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

function provider(overrides: {
  signUp?: (...args: unknown[]) => unknown;
  verifyOtp?: (...args: unknown[]) => unknown;
  resend?: (...args: unknown[]) => unknown;
}) {
  const client = {
    auth: {
      signUp: overrides.signUp ?? vi.fn(async () => ({
        data: { user: { id: ACCOUNT_ID, identities: [{ id: ACCOUNT_ID }] }, session: null },
        error: null,
      })),
      verifyOtp: overrides.verifyOtp ?? vi.fn(async () => ({
        data: { session: { user: { id: ACCOUNT_ID } } },
        error: null,
      })),
      resend: overrides.resend ?? vi.fn(async () => ({ data: {}, error: null })),
    },
  };
  mocks.createClient.mockResolvedValue(client);
  return client;
}

describe("signup email verification actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.cookies.mockResolvedValue({
      get: vi.fn(() => undefined),
      delete: vi.fn(),
    });
    mocks.createAdminClient.mockReturnValue({ rpc: mocks.statusRpc });
    mocks.statusRpc.mockResolvedValue({ data: "not_registration", error: null });
  });

  it("returns a neutral verification step without exposing the password when signup has no session", async () => {
    const client = provider({});
    const result = await signUp({}, form({
      display_name: "Jen",
      email: "  JEN@example.com ",
      password: "not-returned-123",
      coach_requested: "on",
      locale: "es",
      next: "/membership?issue=required",
    }));

    // A Coach applicant never continues to the Member plan page, whatever "next" says.
    expect(result).toMatchObject({
      verification: {
        email: "jen@example.com",
        next: "/join",
        resendAfter: expect.any(Number),
      },
    });
    expect(JSON.stringify(result)).not.toContain("not-returned-123");
    expect(client.auth.signUp).toHaveBeenCalledWith(expect.objectContaining({
      email: "jen@example.com",
      options: expect.objectContaining({
        data: expect.objectContaining({
          account_type: "coach",
          coach_requested: "true",
          requested_professional_region: "",
          locale: "es",
        }),
        emailRedirectTo: "https://gymx2.test/auth/confirm?next=%2Fjoin",
      }),
    }));
    expect(mocks.rememberLocale).toHaveBeenCalledWith("es");
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("gives an existing account and a new pending account the same no-session response", async () => {
    const makeForm = () => form({
      display_name: "Jen",
      email: "jen@example.com",
      password: "not-returned-123",
      account_type: "coach",
      coach_requested: "on",
    });
    provider({});
    const newAccount = await signUp({}, makeForm());
    provider({ signUp: vi.fn(async () => ({
      data: { user: { id: ACCOUNT_ID, identities: [] }, session: null },
      error: null,
    })) });
    const existingAccount = await signUp({}, makeForm());

    expect(existingAccount.verification).toMatchObject({
      email: newAccount.verification?.email,
      next: newAccount.verification?.next,
      resendAfter: expect.any(Number),
    });
  });

  it("signs a same-browser Coach registration claim and sends a new Coach applicant to Coach payment", async () => {
    vi.stubEnv("COACH_REGISTRATION_SECRET", "s".repeat(40));
    const set = vi.fn();
    mocks.cookies.mockResolvedValue({ get: vi.fn(() => undefined), delete: vi.fn(), set });
    provider({});
    await expect(signUp({}, form({
      display_name: "Jen",
      email: "jen@example.com",
      password: "not-returned-123",
      account_type: "coach",
      next: "/membership?issue=required",
    }))).rejects.toThrow("redirect:/join");
    expect(mocks.redirect).toHaveBeenCalledWith("/join");
    expect(mocks.redirect).not.toHaveBeenCalledWith(expect.stringContaining("/membership"));
    expect(set).toHaveBeenCalledWith(
      "gymx2_coach_registration",
      expect.any(String),
      expect.objectContaining({ httpOnly: true, sameSite: "lax", path: "/join", maxAge: 86400 }),
    );
    vi.unstubAllEnvs();
  });

  it("sets no Coach registration claim for an email that already has an account", async () => {
    vi.stubEnv("COACH_REGISTRATION_SECRET", "s".repeat(40));
    const set = vi.fn();
    mocks.cookies.mockResolvedValue({ get: vi.fn(() => undefined), delete: vi.fn(), set });
    provider({ signUp: vi.fn(async () => ({
      data: { user: { id: ACCOUNT_ID, identities: [] }, session: null },
      error: null,
    })) });
    const result = await signUp({}, form({
      display_name: "Jen",
      email: "jen@example.com",
      password: "not-returned-123",
      account_type: "coach",
    }));
    expect(set).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(result).toMatchObject({ verification: { next: "/join" } });
    vi.unstubAllEnvs();
  });

  it.each([
    ["coach", "", true],
    ["nutritionist", "NY", true],
    ["coach_nutritionist", "CA", true],
  ] as const)("stores %s as validated pending professional signup intent", async (account_type, region, coach_requested) => {
    const client = provider({});
    await signUp({}, form({
      display_name: "Jen",
      email: "jen@example.com",
      password: "not-returned-123",
      account_type,
      requested_professional_region: region,
      coach_requested: coach_requested ? "" : "on",
    }));

    // Every professional account type continues in professional registration (/join).
    const defaultNext = "/join";
    expect(client.auth.signUp).toHaveBeenCalledWith(expect.objectContaining({
      options: expect.objectContaining({
        data: expect.objectContaining({
          account_type,
          requested_professional_region: region,
          coach_requested: String(coach_requested),
        }),
        emailRedirectTo: `https://gymx2.test/auth/confirm?next=${encodeURIComponent(defaultNext)}`,
      }),
    }));
  });

  it.each([
    { account_type: "admin", requested_professional_region: "" },
    { account_type: "nutritionist", requested_professional_region: "" },
    { account_type: "coach_nutritionist", requested_professional_region: "Ontario" },
  ])("rejects invalid signup intent before creating a provider client", async (extra) => {
    const client = provider({});
    const result = await signUp({}, form({
      display_name: "Jen",
      email: "jen@example.com",
      password: "not-returned-123",
      ...extra,
    }));

    expect(result.error).toBeTruthy();
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(client.auth.signUp).not.toHaveBeenCalled();
    expect(mocks.rememberLocale).not.toHaveBeenCalled();
  });

  it("rejects duplicate account choices before creating a provider client", async () => {
    const client = provider({});
    const data = form({
      display_name: "Jen",
      email: "jen@example.com",
      password: "not-returned-123",
      account_type: "nutritionist",
      requested_professional_region: "NY",
    });
    data.append("account_type", "coach");

    const result = await signUp({}, data);

    expect(result.error).toBeTruthy();
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(client.auth.signUp).not.toHaveBeenCalled();
  });

  it("keeps referral attribution on signup and does not repeat it during code verification", async () => {
    const store = { get: vi.fn((name: string) => name === "gymx2_ref" ? { value: "coach-referral" } : undefined), delete: vi.fn() };
    mocks.cookies.mockResolvedValue(store);
    provider({});
    await signUp({}, form({
      display_name: "Jen",
      email: "jen@example.com",
      password: "not-returned-123",
      account_type: "coach",
      coach_requested: "on",
    }));
    expect(mocks.attributeSignup).toHaveBeenCalledWith(ACCOUNT_ID, "coach-referral");
    expect(store.delete).toHaveBeenCalledOnce();

    mocks.attributeSignup.mockClear();
    provider({});
    await expect(verifySignupEmail({}, form({
      email: "jen@example.com",
      token: "012345",
    }))).rejects.toThrow("redirect:/dashboard");
    expect(mocks.attributeSignup).not.toHaveBeenCalled();
  });

  it("redirects only when signup already returned a confirmed session", async () => {
    provider({ signUp: vi.fn(async () => ({
      data: {
        user: { id: ACCOUNT_ID, identities: [], email_confirmed_at: "2026-12-01T12:00:00Z" },
        session: { user: { id: ACCOUNT_ID } },
      },
      error: null,
    })) });
    await expect(signUp({}, form({
      display_name: "Jen",
      email: "jen@example.com",
      password: "not-returned-123",
      account_type: "coach",
      coach_requested: "on",
      next: "/coaches/coach-a",
    }))).rejects.toThrow("redirect:/join");
    expect(mocks.redirect).toHaveBeenCalledWith("/join");

    vi.clearAllMocks();
    mocks.cookies.mockResolvedValue({ get: vi.fn(() => undefined), delete: vi.fn() });
    provider({ signUp: vi.fn(async () => ({
      data: {
        user: { id: ACCOUNT_ID, identities: [], email_confirmed_at: null },
        session: { user: { id: ACCOUNT_ID } },
      },
      error: null,
    })) });
    const pending = await signUp({}, form({
      display_name: "Jen",
      email: "jen@example.com",
      password: "not-returned-123",
      account_type: "coach",
      coach_requested: "on",
    }));
    expect(pending.verification?.email).toBe("jen@example.com");
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("keeps leading zeroes and redirects after a real verification session to a safe next path", async () => {
    const client = provider({});
    await expect(verifySignupEmail({}, form({
      email: "Jen@example.com",
      token: " 001234 ",
      next: "/membership?plan=premium",
    }))).rejects.toThrow("redirect:/membership?plan=premium");

    expect(client.auth.verifyOtp).toHaveBeenCalledWith({
      email: "jen@example.com",
      token: "001234",
      type: "email",
    });
  });

  it("falls back to the dashboard for an unsafe post-verification redirect", async () => {
    provider({});
    await expect(verifySignupEmail({}, form({
      email: "jen@example.com",
      token: "012345",
      next: "//outside.test/path",
    }))).rejects.toThrow("redirect:/dashboard");
    expect(mocks.redirect).toHaveBeenCalledWith("/dashboard");
  });

  it.each(["12ab56", "12345", "12345678901", "１２３４５６"]) (
    "rejects malformed code %s before calling Supabase",
    async (token) => {
      const client = provider({});
      const result = await verifySignupEmail({}, form({ email: "jen@example.com", token }));
      expect(result.error).toBeTruthy();
      expect(client.auth.verifyOtp).not.toHaveBeenCalled();
      expect(mocks.redirect).not.toHaveBeenCalled();
    },
  );

  it("stays on the verification step when the code is rejected or no session is returned", async () => {
    const rejected = provider({ verifyOtp: vi.fn(async () => ({ data: { session: null }, error: new Error("bad token") })) });
    const result = await verifySignupEmail({}, form({ email: "jen@example.com", token: "012345" }));
    expect(result.error).toContain("code");
    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(rejected.auth.verifyOtp).toHaveBeenCalledOnce();

    const noSession = provider({ verifyOtp: vi.fn(async () => ({ data: { session: null }, error: null })) });
    expect(await verifySignupEmail({}, form({ email: "jen@example.com", token: "012345" }))).toHaveProperty("error");
    expect(noSession.auth.verifyOtp).toHaveBeenCalledOnce();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("resends through signup-only resend with the safe link destination and neutral response", async () => {
    const client = provider({ resend: vi.fn(async () => ({ data: {}, error: new Error("rate limited") })) });
    const result = await resendSignupCode({}, form({
      email: "Jen@example.com",
      next: "/membership?plan=premium",
    }));

    expect(client.auth.resend).toHaveBeenCalledWith({
      type: "signup",
      email: "jen@example.com",
      options: {
        emailRedirectTo: "https://gymx2.test/auth/confirm?next=%2Fmembership%3Fplan%3Dpremium",
      },
    });
    expect(client.auth.signUp).not.toHaveBeenCalled();
    expect(result.message).toContain("If an account");
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});
