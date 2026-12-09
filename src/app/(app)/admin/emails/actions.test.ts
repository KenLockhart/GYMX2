import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  deleteResult: { error: null } as { error: unknown },
  forgetEmailCopy: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/auth", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/lib/email", () => ({
  forgetEmailCopy: mocks.forgetEmailCopy,
  loadEmailCopy: vi.fn(),
  sendEmail: vi.fn(),
}));
vi.mock("@/lib/email-templates", () => ({ customizeEmail: vi.fn() }));
vi.mock("@/lib/supabase/env", () => ({ getSiteUrl: () => "https://example.test" }));
vi.mock("@/lib/email-catalog", () => ({
  catalogEntry: (key: string) => (key === "welcome" ? { key, optional: false } : undefined),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({ delete: () => ({ eq: async () => mocks.deleteResult }) }),
  }),
}));

import { resetEmailCopy } from "./actions";

const form = (key: string) => {
  const data = new FormData();
  data.set("key", key);
  return data;
};

describe("resetEmailCopy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAdmin.mockResolvedValue({ profile: { id: "admin" } });
  });

  it("resets saved wording", async () => {
    mocks.deleteResult = { error: null };
    expect(await resetEmailCopy({}, form("welcome"))).toEqual({ message: "Back to the default wording." });
    expect(mocks.forgetEmailCopy).toHaveBeenCalled();
  });

  it("reports a failed reset instead of saying it worked", async () => {
    mocks.deleteResult = { error: { code: "57014" } };
    expect(await resetEmailCopy({}, form("welcome"))).toEqual({ error: "We couldn't reset that. Please try again." });
    expect(mocks.forgetEmailCopy).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
});
