import { afterEach, describe, expect, it, vi } from "vitest";
import type { Email } from "./email-templates";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() => ({
    from: vi.fn(() => ({
      select: vi.fn(() => Promise.resolve({ data: [], error: null })),
    })),
  })),
}));

import { sendEmail } from "./email";

const inviteEmail: Email = {
  subject: "Your GYMX2 invitation",
  html: "<p>Invitation code: sensitive-invite-code</p>",
  text: "Invitation code: sensitive-invite-code",
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("sensitive email delivery logs", () => {
  it("does not log provider response bodies for invitation emails", async () => {
    vi.stubEnv("RESEND_API_KEY", "test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("echo: sensitive-invite-code", { status: 400 })),
    );
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(sendEmail("member@example.com", inviteEmail, { sensitive: true })).resolves.toBe(false);

    expect(error).toHaveBeenCalledOnce();
    expect(error.mock.calls.flat().join(" ")).not.toContain("sensitive-invite-code");
    expect(error.mock.calls.flat().join(" ")).toContain("400");
  });

  it("does not log transport errors that might include a sensitive request detail", async () => {
    vi.stubEnv("RESEND_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("failed request: sensitive-invite-code")));
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(sendEmail("member@example.com", inviteEmail, { sensitive: true })).resolves.toBe(false);

    expect(error).toHaveBeenCalledWith("Email delivery failed for a sensitive message.");
    expect(error.mock.calls.flat().join(" ")).not.toContain("sensitive-invite-code");
  });
});
