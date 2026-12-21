import { describe, expect, it } from "vitest";
import { buildSupabaseAuthEmailMessages, type SupabaseAuthEmailPayload } from "./auth-email-templates";

const SITE_URL = "https://gymx2.example";

function payload(overrides: Partial<SupabaseAuthEmailPayload> = {}): SupabaseAuthEmailPayload {
  return {
    user: {
      id: "00000000-0000-4000-8000-000000000001",
      email: "member@example.test",
      app_metadata: {},
      user_metadata: { locale: "en" },
    },
    email_data: {
      email_action_type: "signup",
      token: "123456",
      token_hash: "abcdef0123456789abcdef0123456789",
      redirect_to: "https://gymx2.example/auth/confirm?next=%2Fprofile",
      site_url: "https://untrusted.example",
      token_new: "",
      token_hash_new: "",
    },
    ...overrides,
  };
}

function linkFrom(message: string) {
  const line = message.split("\n").find((part) => part.includes("https://gymx2.example/auth/confirm?"));
  if (!line) throw new Error("Expected a same-origin confirmation link.");
  return new URL(line.slice(line.indexOf("https://")));
}

describe("Supabase Auth email templates", () => {
  it("builds a branded signup link on the trusted site origin and keeps the safe next path", () => {
    const messages = buildSupabaseAuthEmailMessages(payload(), SITE_URL);
    expect(messages).toHaveLength(1);
    expect(messages?.[0]?.recipient).toBe("member@example.test");
    expect(messages?.[0]?.email.subject).toBe("Confirm your GYMX2 account");
    expect(messages?.[0]?.email.text).toContain("Verification code: 123456");
    const link = linkFrom(messages?.[0]?.email.text ?? "");
    expect(link.origin).toBe(SITE_URL);
    expect(link.pathname).toBe("/auth/confirm");
    expect(link.searchParams.get("token_hash")).toBe("abcdef0123456789abcdef0123456789");
    expect(link.searchParams.get("type")).toBe("email");
    expect(link.searchParams.get("next")).toBe("/profile");
    expect(messages?.[0]?.email.text).not.toContain("untrusted.example");
  });

  it.each([
    ["invite", "Your GYMX2 invitation", "Accept invitation"],
    ["magiclink", "Your GYMX2 sign-in link", "Sign in"],
  ] as const)("uses the current email confirmation route for %s", (action, subject, button) => {
    const messages = buildSupabaseAuthEmailMessages(payload({
      email_data: { ...payload().email_data, email_action_type: action },
    }), SITE_URL);
    expect(messages?.[0]?.email.subject).toBe(subject);
    const link = linkFrom(messages?.[0]?.email.text ?? "");
    expect(link.searchParams.get("type")).toBe("email");
    expect(messages?.[0]?.email.text).toContain(`${button}:`);
  });

  it("forces recovery links to the local reset-password path", () => {
    const messages = buildSupabaseAuthEmailMessages(payload({
      email_data: { ...payload().email_data, email_action_type: "recovery", redirect_to: "https://evil.example/reset" },
    }), SITE_URL);
    const link = linkFrom(messages?.[0]?.email.text ?? "");
    expect(link.searchParams.get("type")).toBe("recovery");
    expect(link.searchParams.get("next")).toBe("/reset-password");
  });

  it("uses Supabase's reversed secure email-change hash mapping for the old and new recipients", () => {
    const messages = buildSupabaseAuthEmailMessages(payload({
      user: { email: "old@example.test", new_email: "new@example.test", user_metadata: { locale: "en" } },
      email_data: {
        email_action_type: "email_change",
        token: "111111",
        token_hash: "newaddresshash0123456789abcdef",
        token_new: "222222",
        token_hash_new: "oldaddresshash0123456789abcdef",
      },
    }), SITE_URL);

    expect(messages?.map((message) => message.recipient)).toEqual(["old@example.test", "new@example.test"]);
    expect(messages?.[0]?.email.text).toContain("Confirmation code: 111111");
    expect(messages?.[1]?.email.text).toContain("Confirmation code: 222222");
    const oldAddressLink = linkFrom(messages?.[0]?.email.text ?? "");
    const newAddressLink = linkFrom(messages?.[1]?.email.text ?? "");
    expect(oldAddressLink.searchParams.get("token_hash")).toBe("oldaddresshash0123456789abcdef");
    expect(newAddressLink.searchParams.get("token_hash")).toBe("newaddresshash0123456789abcdef");
    expect(oldAddressLink.searchParams.get("type")).toBe("email_change");
    expect(newAddressLink.searchParams.get("type")).toBe("email_change");
  });

  it("supports one-sided email-change confirmation by sending only to the new address", () => {
    const messages = buildSupabaseAuthEmailMessages(payload({
      user: { email: "old@example.test", new_email: "new@example.test" },
      email_data: { email_action_type: "email_change", token: "123456", token_hash: "onepairhash0123456789abcdef" },
    }), SITE_URL);
    expect(messages?.map((message) => message.recipient)).toEqual(["new@example.test"]);
    expect(linkFrom(messages?.[0]?.email.text ?? "").searchParams.get("token_hash")).toBe("onepairhash0123456789abcdef");
  });

  it("sends reauthentication as a code without putting the code in a URL", () => {
    const messages = buildSupabaseAuthEmailMessages(payload({
      email_data: { email_action_type: "reauthentication", token: "87654321" },
    }), SITE_URL);
    expect(messages?.[0]?.email.text).toContain("Verification code: 87654321");
    expect(messages?.[0]?.email.text).not.toContain("87654321?");
    expect(messages?.[0]?.email.text).toContain("https://gymx2.example/profile");
  });

  it("sends email-change security notifications to the signed old address", () => {
    const messages = buildSupabaseAuthEmailMessages(payload({
      user: { email: "new@example.test" },
      email_data: {
        email_action_type: "email_changed_notification",
        old_email: "old@example.test",
      },
    }), SITE_URL);
    expect(messages?.[0]?.recipient).toBe("old@example.test");
    expect(messages?.[0]?.email.text).toContain("changed from old@example.test to new@example.test");
  });

  it.each([
    "password_changed_notification",
    "phone_changed_notification",
    "identity_linked_notification",
    "identity_unlinked_notification",
    "mfa_factor_enrolled_notification",
    "mfa_factor_unenrolled_notification",
  ])("builds a branded security notice for %s", (action) => {
    const messages = buildSupabaseAuthEmailMessages(payload({
      email_data: { email_action_type: action, provider: "google", factor_type: "totp", old_phone: "+1 555 0100" },
    }), SITE_URL);
    expect(messages).toHaveLength(1);
    expect(messages?.[0]?.recipient).toBe("member@example.test");
    expect(messages?.[0]?.email.text).toContain("GYMX2");
  });

  it("rejects unknown actions, unsafe origins, and missing email-change token pairs", () => {
    expect(buildSupabaseAuthEmailMessages(payload({
      email_data: { ...payload().email_data, email_action_type: "unknown" },
    }), SITE_URL)).toBeNull();
    expect(buildSupabaseAuthEmailMessages(payload(), "javascript:alert(1)")).toBeNull();
    expect(buildSupabaseAuthEmailMessages(payload({
      user: { email: "old@example.test", new_email: "new@example.test" },
      email_data: { email_action_type: "email_change" },
    }), SITE_URL)).toBeNull();
  });
});
