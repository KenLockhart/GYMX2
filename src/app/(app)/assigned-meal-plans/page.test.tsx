import { beforeEach, describe, expect, it, vi } from "vitest";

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

  it.each(["coach", "admin"] as const)("retains own assignment reads after a member changes to %s", async (role) => {
    mocks.requireAccount.mockResolvedValue({ profile: { id: "former-member-id", role } });

    await expect(AssignedMealPlansPage()).resolves.toBeTruthy();
    expect(mocks.loadAssignments).toHaveBeenCalledOnce();
  });
});
