import { beforeEach, describe, expect, it, vi } from "vitest";

// Regression for the affected Coach account: a Coach applicant must reach Coach registration, never
// the Member plan page, and Coach credential review is never part of account access.
const mocks = vi.hoisted(() => ({
  state: "paid",
  support: null as null | { id: string; email: string; role: string; expires_at: string },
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
    rpc: async (name: string) => name === "my_gymx2_access"
      ? { data: { state: mocks.state, plan: "coach", support: mocks.support }, error: null } : ({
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
  mocks.state = "paid";
  mocks.support = null;
  mocks.capabilities = [];
  mocks.entitlement.mockResolvedValue({ ok: true, entitlement: null });
});

describe("Coach registration routing", () => {
  it("sends a paid applicant awaiting activation to Coach registration", async () => {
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

  it("opens an invited Coach's editor in Owner support while keeping billing restricted", async () => {
    const id = "55555555-5555-4555-8555-555555555555";
    mocks.state = "invite";
    mocks.profile = { ...base, id, role: "coach" };
    mocks.activation = { activated_at: null, onboarding_completed_at: null, membership_lapsed_at: null };
    mocks.support = {
      id, email: "coach@example.test", role: "coach",
      expires_at: new Date(Date.now() + 600000).toISOString(),
    };
    await expect(requireAccount()).rejects.toThrow("redirect:/profile/coach");
    await expect(requireCoachOnboarding()).resolves.toMatchObject({ profile: { id } });
    mocks.state = "pending";
    await expect(requireCoachOnboarding()).rejects.toThrow("redirect:/pending-payment");
    mocks.state = "invite";
    mocks.support = null;
    await expect(requireAccount()).rejects.toThrow("redirect:/join");
    mocks.activation.activated_at = new Date().toISOString();
    await expect(requireAccount()).resolves.toMatchObject({ profile: { id } });
  });

  it("lets a paid activated Coach in without a second Member subscription", async () => {
    mocks.profile = { ...base, role: "coach" };
    mocks.activation = {
      activated_at: "2026-12-01T00:00:00Z",
      onboarding_completed_at: "2026-12-01T00:00:00Z",
      membership_lapsed_at: null,
    };
    await expect(requireAccount()).resolves.toMatchObject({ profile: { role: "coach" } });
    expect(mocks.entitlement).not.toHaveBeenCalled();
  });

  it.each(["member", "coach", "moderator"])("keeps unpaid %s sessions out of every workspace", async (role) => {
    mocks.profile = { ...base, role };
    mocks.state = "pending";
    await expect(requireAccount()).rejects.toThrow("redirect:/pending-payment");
    await expect(requireCoachOnboarding()).rejects.toThrow("redirect:/pending-payment");
  });

  it("allows paid legacy Coaches even without a self-registration activation row", async () => {
    mocks.profile = { ...base, role: "coach" };
    await expect(requireAccount()).resolves.toMatchObject({ profile: { role: "coach" } });
  });
});
