import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAccount: vi.fn(),
  loadAssignment: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAccount: mocks.requireAccount }));
vi.mock("@/lib/nutrition-plan-assignments-server", () => ({ loadMyAssignedNutritionPlan: mocks.loadAssignment }));
vi.mock("@/components/nutrition-resource-country-form", () => ({ NutritionResourceCountryForm: () => null }));

import AssignedMealPlanDetailPage from "./page";

const assignmentId = "b6000000-0000-4000-8000-000000000001";

describe("assigned plan test-resource visibility", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAccount.mockResolvedValue({ profile: { id: "member-id", role: "member" } });
  });

  it("keeps denied detail metadata and test label while rendering no denied snapshot body", async () => {
    mocks.loadAssignment.mockResolvedValue({
      assignment_id: assignmentId,
      title: "Test plan header",
      duration_days: 1,
      author_attribution: "GYMX2 test account",
      assigned_at: "2026-12-01T12:00:00Z",
      recalled: false,
      is_test_resource: true,
      country_state: "US",
      access_state: "membership_required",
      snapshot: null,
    });

    const html = renderToStaticMarkup(await AssignedMealPlanDetailPage({ params: Promise.resolve({ assignmentId }) }));

    expect(html).toContain("Test plan header");
    expect(html).toContain("GYMX2 test resource");
    expect(html).not.toContain("Denied snapshot body");
    expect(html).toContain("An active GYMX2 membership is required");
  });
});
