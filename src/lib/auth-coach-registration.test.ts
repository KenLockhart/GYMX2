import { beforeEach, describe, expect, it, vi } from "vitest";

// Regression for the affected Coach account: a Coach applicant must reach Coach registration, never
// the Member plan page, and Coach credential review is never part of account access.
const mocks = vi.hoisted(() => ({
  profile: {} as Record<string, unknown>,
  activation: null as null | Record<string, string | null>,
  capabilities: [] as Array<{ capability: string; source: string }>,
  entitlement: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`redirect:${path}`);
  }),
}));

vi.mock("server-only", () => ({}));
vi.mock("react", () => ({ cache: (callback: (...args: unknown[]) => unknown) => callback }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/platform-membership-server", () => ({ getPlatformEntitlement: mocks.entitlement }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1", email: "coach@example.test" } } }) },
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () =>
          table === "profiles"
            ? { data: mocks.profile, error: null }
            : { data: mocks.activation, error: null },
        // The applicant's own requested capability rows (coach_professional_capabilities).
        then: (resolve: (value: unknown) => unknown) =>
          resolve({ data: mocks.capabilities, error: null }),
      };
      return query;
    },
    rpc: async () => ({
      data: [{ share_tracking: false, protein_target_g: 0, calorie_target: null }],
      error: null,
    }),
  }),
}));

import { requireAccount, requireCoachOnboarding } from "@/lib/auth";

const base = {
  id: "u1",
  role: "member",
  coach_requested: false,
  requested_professional_classification: null,
  onboarded_at: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.activation = null;
  mocks.capabilities = [];
  mocks.entitlement.mockResolvedValue({ ok: true, entitlement: null });
});

describe("Coach registration routing", () => {
  it("sends an unpaid Coach applicant to Coach registration, not the Member plan page", async () => {
    mocks.profile = {
      ...base,
      coach_requested: true,
      requested_professional_classification: "fitness_trainer",
    };
    await expect(requireAccount()).rejects.toThrow("redirect:/join");
    expect(mocks.redirect).not.toHaveBeenCalledWith(expect.stringContaining("/membership"));
    expect(mocks.entitlement).not.toHaveBeenCalled();
  });

  it.each([
    [[{ capability: "nutrition_education", source: "nutrition_application" }]],
    [[
      { capability: "fitness_training", source: "signup" },
      { capability: "nutrition_education", source: "nutrition_application" },
    ]],
  ])("sends a Nutritionist or combined applicant to registration, not the Member plan page", async (rows) => {
    mocks.profile = {
      ...base,
      coach_requested: true,
      requested_professional_classification: "nutritionist",
      requested_professional_region: "NY",
    };
    mocks.capabilities = rows;
    await expect(requireAccount()).rejects.toThrow("redirect:/join");
    expect(mocks.entitlement).not.toHaveBeenCalled();
  });

  it("still sends an unpaid Member to the Member plan page", async () => {
    mocks.profile = { ...base };
    await expect(requireAccount()).rejects.toThrow("redirect:/membership?issue=required");
  });

  it("keeps a registered Coach on onboarding pages until activation, and in Coach registration elsewhere", async () => {
    mocks.profile = { ...base, role: "coach" };
    mocks.activation = { activated_at: null, onboarding_completed_at: null, membership_lapsed_at: null };
    await expect(requireCoachOnboarding()).resolves.toMatchObject({ profile: { role: "coach" } });
    await expect(requireAccount()).rejects.toThrow("redirect:/join");
  });

  it("lets an activated Coach in without any credential check or Member payment", async () => {
    mocks.profile = { ...base, role: "coach" };
    mocks.activation = {
      activated_at: "2026-12-01T00:00:00Z",
      onboarding_completed_at: "2026-12-01T00:00:00Z",
      membership_lapsed_at: null,
    };
    await expect(requireAccount()).resolves.toMatchObject({ profile: { role: "coach" } });
    expect(mocks.entitlement).not.toHaveBeenCalled();
  });

  it("leaves Coaches made before self-registration (no activation row) unchanged", async () => {
    mocks.profile = { ...base, role: "coach" };
    await expect(requireAccount()).resolves.toMatchObject({ profile: { role: "coach" } });
  });
});
