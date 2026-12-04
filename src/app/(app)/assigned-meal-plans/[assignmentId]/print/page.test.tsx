import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAccount: vi.fn(),
  loadAssignment: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAccount: mocks.requireAccount }));
vi.mock("@/lib/nutrition-plan-assignments-server", () => ({ loadMyAssignedNutritionPlan: mocks.loadAssignment }));
vi.mock("@/components/nutrition-meal-plans/print-button", () => ({ PrintButton: () => null }));

import AssignedMealPlanPrintPage from "./page";

const assignmentId = "b8000000-0000-4000-8000-000000000001";

describe("print assigned test resources", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAccount.mockResolvedValue({ profile: { id: "member-id", role: "member" } });
    mocks.loadAssignment.mockResolvedValue({
      assignment_id: assignmentId,
      title: "Test print version",
      duration_days: 1,
      author_attribution: "GYMX2 test account",
      assigned_at: "2026-12-01T12:00:00Z",
      recalled: false,
      is_test_resource: true,
      country_state: "US",
      access_state: "available",
      snapshot: {
        title: "Test print version",
        duration_days: 1,
        days: [{ day_index: 1, day_type: "training", meals: [] }],
      },
    });
  });

  it("includes the test notice in the printable reviewed version", async () => {
    const html = renderToStaticMarkup(await AssignedMealPlanPrintPage({ params: Promise.resolve({ assignmentId }) }));

    expect(html).toContain("Test print version");
    expect(html).toContain("GYMX2 test resource");
  });
});
