import { beforeEach, describe, expect, it, vi } from "vitest";
import { Webhook } from "standardwebhooks";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  sendEmail: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/email", () => ({ sendEmail: mocks.sendEmail }));

import { handleSupabaseAuthEmailHook } from "./auth-email-hook";

const rawSecret = `whsec_${Buffer.from("auth-hook-unit-test-secret-2026", "utf8").toString("base64")}`;
const hookSecret = `v1,${rawSecret}`;

function event(overrides: Record<string, unknown> = {}) {
  return {
    user: {
      id: "00000000-0000-4000-8000-000000000001",
      email: "Member@Example.Test",
      app_metadata: {},
      user_metadata: { account_type: "member", locale: "en" },
    },
    email_data: {
      email_action_type: "signup",
      token: "123456",
      token_hash: "0123456789abcdef0123456789abcdef",
      redirect_to: "https://gymx2.example/auth/confirm?next=%2Fdashboard",
      site_url: "https://untrusted.example",
      token_new: "",
      token_hash_new: "",
    },
    ...overrides,
  };
}

function signed(raw: string, options: { id?: string; ageMs?: number; signingSecret?: string } = {}) {
  const sentAt = new Date(Date.now() - (options.ageMs ?? 0));
  const id = options.id ?? "msg_auth_hook_123";
  const verifier = new Webhook(options.signingSecret ?? rawSecret);
  const signature = verifier.sign(id, sentAt, raw);
  const headers = new Headers({
    "webhook-id": id,
    "webhook-timestamp": String(Math.floor(sentAt.getTime() / 1000)),
    "webhook-signature": signature,
  });
  return headers;
}

async function deliver(input: unknown, options: { id?: string; ageMs?: number; signingSecret?: string } = {}) {
  const raw = JSON.stringify(input);
  return {
    raw,
    headers: signed(raw, options),
    result: await handleSupabaseAuthEmailHook(raw, signed(raw, options)),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SEND_EMAIL_HOOK_SECRET", hookSecret);
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://gymx2.example");
  vi.stubEnv("RESEND_API_KEY", "re_test_opaque");
  mocks.rpc.mockResolvedValue({ data: "paid", error: null });
  mocks.sendEmail.mockResolvedValue(true);
});

describe("Supabase Send Email Hook", () => {
  it("verifies the signed raw body before parsing, database lookup, or delivery", async () => {
    const invalidBody = "{not json";
    const result = await handleSupabaseAuthEmailHook(invalidBody, new Headers());
    expect(result).toEqual({ status: 401, accepted: false });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("rejects bad signatures and stale webhook timestamps before database or delivery", async () => {
    const body = JSON.stringify(event());
    const wrongKeyHeaders = signed(body, { signingSecret: `whsec_${Buffer.from("wrong-auth-hook-key").toString("base64")}` });
    const wrongKey = await handleSupabaseAuthEmailHook(body, wrongKeyHeaders);
    expect(wrongKey).toEqual({ status: 401, accepted: false });

    const staleHeaders = signed(body, { ageMs: 10 * 60 * 1000 });
    const stale = await handleSupabaseAuthEmailHook(body, staleHeaders);
    expect(stale).toEqual({ status: 401, accepted: false });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("blocks unpaid server-marked Member signup mail even when mutable account_type says coach or is absent", async () => {
    mocks.rpc.mockResolvedValue({ data: "payment_pending", error: null });
    for (const userMetadata of [{ account_type: "coach" }, {}]) {
      const input = event({
        user: {
          email: "Member@Example.Test",
          app_metadata: { gymx2_member_registration_id: "00000000-0000-4000-8000-000000000009" },
          user_metadata: userMetadata,
        },
      });
      const { result } = await deliver(input);
      expect(result).toEqual({ status: 403, accepted: false });
    }
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.rpc).toHaveBeenCalledWith("service_member_signup_verification_status", { target_email: "member@example.test" });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("allows marked Member signup mail only after the service status is paid", async () => {
    const { result } = await deliver(event({
      user: {
        email: "Member@Example.Test",
        app_metadata: { gymx2_member_registration_id: "00000000-0000-4000-8000-000000000009" },
        user_metadata: { account_type: "member" },
      },
    }));
    expect(result).toEqual({ status: 200, accepted: true });
    expect(mocks.rpc).toHaveBeenCalledWith("service_member_signup_verification_status", { target_email: "member@example.test" });
    expect(mocks.sendEmail).toHaveBeenCalledOnce();
    expect(mocks.sendEmail).toHaveBeenCalledWith(
      "member@example.test",
      expect.objectContaining({ subject: "Confirm your GYMX2 account" }),
      { sensitive: true, idempotencyKey: expect.stringMatching(/^auth-hook-[a-f0-9]{64}$/) },
    );
    expect(mocks.sendEmail.mock.calls[0]?.[2].idempotencyKey).not.toContain("member@example.test");
  });

  it("keeps an unmarked professional signup on the ordinary mail path", async () => {
    mocks.rpc.mockResolvedValue({ data: "not_registration", error: null });
    const { result } = await deliver(event({
      user: {
        email: "coach@example.test",
        app_metadata: {},
        user_metadata: { account_type: "coach" },
      },
    }));
    expect(result).toEqual({ status: 200, accepted: true });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenCalledWith("service_member_signup_verification_status", { target_email: "coach@example.test" });
    expect(mocks.sendEmail).toHaveBeenCalledOnce();
    expect(mocks.sendEmail.mock.calls[0]?.[0]).toBe("coach@example.test");
  });

  it("blocks an unmarked hook snapshot when the service database says the Member signup is pending payment", async () => {
    mocks.rpc.mockResolvedValue({ data: "payment_pending", error: null });
    const { result } = await deliver(event({
      user: {
        email: "member@example.test",
        app_metadata: {},
        user_metadata: { account_type: "member" },
      },
    }));
    expect(result).toEqual({ status: 403, accepted: false });
    expect(mocks.rpc).toHaveBeenCalledWith("service_member_signup_verification_status", { target_email: "member@example.test" });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("blocks a payload with the registration marker when the service database says not_registration", async () => {
    mocks.rpc.mockResolvedValue({ data: "not_registration", error: null });
    const { result } = await deliver(event({
      user: {
        email: "member@example.test",
        app_metadata: { gymx2_member_registration_id: "00000000-0000-4000-8000-000000000009" },
        user_metadata: { account_type: "member" },
      },
    }));
    expect(result).toEqual({ status: 403, accepted: false });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("keeps invite mail independent of Member signup payment gating", async () => {
    const { result } = await deliver(event({
      user: {
        email: "invitee@example.test",
        app_metadata: { gymx2_member_registration_id: "marked-but-not-signup" },
        user_metadata: { account_type: "member" },
      },
      email_data: {
        email_action_type: "invite",
        token: "123456",
        token_hash: "0123456789abcdef0123456789abcdef",
      },
    }));
    expect(result).toEqual({ status: 200, accepted: true });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.sendEmail).toHaveBeenCalledWith(
      "invitee@example.test",
      expect.objectContaining({ subject: "Your GYMX2 invitation" }),
      expect.objectContaining({ sensitive: true }),
    );
  });

  it("fails closed when unmarked signup status lookup fails or is malformed", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: "paid", error: { message: "db down" } });
    mocks.rpc.mockResolvedValueOnce({ data: "unknown", error: null });
    const input = event({ user: { email: "member@example.test", app_metadata: {}, user_metadata: { account_type: "coach" } } });
    expect((await deliver(input)).result).toEqual({ status: 503, accepted: false });
    expect((await deliver(input)).result).toEqual({ status: 503, accepted: false });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("does not deliver unsupported or malformed signed payloads", async () => {
    expect((await deliver({ user: {}, email_data: { email_action_type: "future_secret_type" } })).result)
      .toEqual({ status: 400, accepted: false });
    expect((await deliver({ user: { email: "bad address" }, email_data: { email_action_type: "signup" } })).result)
      .toEqual({ status: 400, accepted: false });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("retries provider failures with a stable sensitive idempotency key and no secret logs", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.sendEmail.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const input = event({
      email_data: { ...event().email_data, token: "987654" },
    });
    const first = await deliver(input, { id: "stable-hook-id" });
    const second = await deliver(input, { id: "stable-hook-id" });
    expect(first.result).toEqual({ status: 503, accepted: false });
    expect(second.result).toEqual({ status: 200, accepted: true });
    const firstOptions = mocks.sendEmail.mock.calls[0]?.[2];
    const secondOptions = mocks.sendEmail.mock.calls[1]?.[2];
    expect(firstOptions.idempotencyKey).toBe(secondOptions.idempotencyKey);
    expect(firstOptions.sensitive).toBe(true);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("fails before sending when configuration is missing and rejects oversized bodies", async () => {
    vi.stubEnv("SEND_EMAIL_HOOK_SECRET", "");
    const missingSecret = await handleSupabaseAuthEmailHook(JSON.stringify(event()), signed(JSON.stringify(event())));
    expect(missingSecret).toEqual({ status: 503, accepted: false });
    vi.stubEnv("SEND_EMAIL_HOOK_SECRET", hookSecret);
    expect(await handleSupabaseAuthEmailHook("x".repeat(64_001), new Headers())).toEqual({ status: 413, accepted: false });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });
});
