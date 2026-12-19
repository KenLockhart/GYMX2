import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAccount: vi.fn(),
  loadAssignment: vi.fn(),
  loadCompletions: vi.fn(),
  mealJournalProps: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAccount: mocks.requireAccount }));
vi.mock("@/lib/nutrition-plan-assignments-server", () => ({ loadMyAssignedNutritionPlan: mocks.loadAssignment }));
vi.mock("@/lib/nutrition-journal-meal-plan-server", () => ({ loadMyNutritionJournalMealCompletions: mocks.loadCompletions }));
vi.mock("../meal-journal-controls", () => ({ MealJournalSection: (props: unknown) => { mocks.mealJournalProps(props); return null; } }));
vi.mock("@/components/nutrition-plan-template-snapshot", () => ({ NutritionPlanTemplateSnapshotView: () => null }));
vi.mock("@/components/nutrition-resource-country-form", () => ({ NutritionResourceCountryForm: () => null }));

import AssignedMealPlanDetailPage from "./page";

const assignmentId = "b6000000-0000-4000-8000-000000000001";

describe("assigned plan test-resource visibility", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAccount.mockResolvedValue({ profile: { id: "member-id", role: "member" } });
    mocks.loadCompletions.mockResolvedValue([]);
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
    expect(mocks.loadCompletions).not.toHaveBeenCalled();
  });

  it("loads current-day completion state and renders meal actions only for an available snapshot", async () => {
    mocks.loadAssignment.mockResolvedValue({
      assignment_id: assignmentId,
      title: "Available assigned plan",
      duration_days: 1,
      author_attribution: "Nutrition educator",
      assigned_at: "2026-12-01T12:00:00Z",
      recalled: false,
      is_test_resource: false,
      country_state: "US",
      access_state: "available",
      snapshot: {
        title: "Available assigned plan",
        duration_days: 1,
        days: [{
          day_index: 1,
          day_type: "rest",
          meals: [{
            slot: "lunch",
            position: 1,
            portions: 1,
            recipe: {
              title: "Rice bowl",
              description: "",
              instructions: "",
              servings: 1,
              prep_minutes: null,
              cook_minutes: null,
              dietary_tags: [],
              allergen_statement: "",
            },
            ingredients: [],
          }],
        }],
      },
    });
    mocks.loadCompletions.mockResolvedValue(["1:lunch:1"]);

    renderToStaticMarkup(await AssignedMealPlanDetailPage({ params: Promise.resolve({ assignmentId }) }));

    expect(mocks.loadCompletions).toHaveBeenCalledWith({ sourceKind: "assigned", sourceId: assignmentId });
    expect(mocks.mealJournalProps).toHaveBeenCalledWith(expect.objectContaining({
      sourceKind: "assigned",
      sourceId: assignmentId,
      occurrenceDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      completedKeys: ["1:lunch:1"],
      meals: [{ dayIndex: 1, mealSlot: "lunch", mealPosition: 1, title: "Rice bowl" }],
    }));
  });
});
