import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  rpc: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/email", () => ({ loadRecipient: vi.fn(), sendEmail: vi.fn() }));
vi.mock("@/lib/email-templates", () => ({ nutritionEducationApprovalEmail: vi.fn() }));
vi.mock("@/lib/supabase/env", () => ({ getSiteUrl: () => "https://gymx2.test" }));
vi.mock("@/lib/auth", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: mocks.rpc }) }));

import { reviewCredential } from "./actions";

const ID = "6f1d3f25-0a4e-4a43-9c7e-2b7cf0c1a2d4";
const input = (overrides: Record<string, unknown>) => ({
  id: ID,
  decision: "approve",
  source: "",
  coachNote: "",
  internalNote: "",
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAdmin.mockResolvedValue({ profile: { id: "admin" } });
  mocks.rpc.mockResolvedValue({ error: null });
});

describe("Admin credential review", () => {
  it("checks Admin rights before anything else", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("redirect:/dashboard"));
    await expect(reviewCredential(input({ source: "NASM lookup" }))).rejects.toThrow();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("needs a source to approve and a Coach note to reject, ask for information or revoke", async () => {
    expect(await reviewCredential(input({}))).toHaveProperty("error");
    for (const decision of ["reject", "request_info", "revoke"])
      expect(await reviewCredential(input({ decision }))).toHaveProperty("error");
    expect(await reviewCredential(input({ decision: "note" }))).toHaveProperty("error");
    expect(await reviewCredential(input({ decision: "suspend" }))).toHaveProperty("error");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("sends each decision to the audited database review, never to an account action", async () => {
    await expect(
      reviewCredential(input({ decision: "request_info", coachNote: "Please upload the back page." })),
    ).resolves.toEqual({});
    expect(mocks.rpc).toHaveBeenCalledWith("review_credential", {
      target_credential_id: ID,
      decision: "request_info",
      source: "",
      coach_note: "Please upload the back page.",
      internal_note: "",
    });
    await reviewCredential(input({ decision: "note", internalNote: "Called the issuer." }));
    expect(mocks.rpc).toHaveBeenLastCalledWith(
      "review_credential",
      expect.objectContaining({ decision: "note", internal_note: "Called the issuer." }),
    );
    expect(mocks.rpc.mock.calls.every(([name]) => name === "review_credential")).toBe(true);
  });

  it("shows the database's own refusal and hides other errors", async () => {
    mocks.rpc.mockResolvedValueOnce({ error: { code: "P0001", message: "Only a pending credential can be approved" } });
    expect(await reviewCredential(input({ source: "NASM lookup" }))).toEqual({
      error: "Only a pending credential can be approved.",
    });
    mocks.rpc.mockResolvedValueOnce({ error: { code: "42501", message: "secret detail" } });
    expect(await reviewCredential(input({ source: "NASM lookup" }))).toEqual({ error: "That didn't work." });
  });
});
