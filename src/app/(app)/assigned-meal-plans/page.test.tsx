import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const mocks = vi.hoisted(() => ({
  requireAccount: vi.fn(),
  loadAssignments: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAccount: mocks.requireAccount }));
vi.mock("@/lib/nutrition-plan-assignments-server", () => ({ loadMyAssignedNutritionPlans: mocks.loadAssignments }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

import AssignedMealPlansPage from "./page";

describe("assigned meal plan list membership gate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.loadAssignments.mockResolvedValue([]);
    mocks.redirect.mockImplementation((path: string) => { throw new Error(`REDIRECT:${path}`); });
  });

  it("stops a lapsed member at the standard membership redirect before querying assignments", async () => {
    mocks.requireAccount.mockRejectedValue(new Error("REDIRECT:/membership?issue=required"));

    await expect(AssignedMealPlansPage()).rejects.toThrow("REDIRECT:/membership?issue=required");
    expect(mocks.requireAccount).toHaveBeenCalledOnce();
    expect(mocks.loadAssignments).not.toHaveBeenCalled();
  });

  it("loads the member's own metadata only after the membership gate passes", async () => {
    mocks.requireAccount.mockResolvedValue({ profile: { id: "member-id", role: "member" } });

    await expect(AssignedMealPlansPage()).resolves.toBeTruthy();
    expect(mocks.loadAssignments).toHaveBeenCalledOnce();
  });

  it("labels only database-marked test resources in the owner's assignment list", async () => {
    mocks.requireAccount.mockResolvedValue({ profile: { id: "member-id", role: "member" } });
    mocks.loadAssignments.mockResolvedValue([
      {
        assignment_id: "b5000000-0000-4000-8000-000000000001",
        title: "Normal assigned plan",
        duration_days: 2,
        author_attribution: "Nutrition professional",
        assigned_at: "2026-12-01T12:00:00Z",
        recalled: false,
        total_count: 2,
        is_test_resource: false,
      },
      {
        assignment_id: "b5000000-0000-4000-8000-000000000002",
        title: "Test assigned plan",
        duration_days: 2,
        author_attribution: "GYMX2 test account",
        assigned_at: "2026-12-01T12:00:00Z",
        recalled: false,
        total_count: 2,
        is_test_resource: true,
      },
    ]);

    const html = renderToStaticMarkup(await AssignedMealPlansPage());

    expect(html).toContain("Normal assigned plan");
    expect(html).toContain("Test assigned plan");
    expect((html.match(/GYMX2 test resource/g) ?? []).length).toBe(1);
  });

  it.each(["coach", "admin"] as const)("retains own assignment reads after a member changes to %s", async (role) => {
    mocks.requireAccount.mockResolvedValue({ profile: { id: "former-member-id", role } });

    await expect(AssignedMealPlansPage()).resolves.toBeTruthy();
    expect(mocks.loadAssignments).toHaveBeenCalledOnce();
  });
});
