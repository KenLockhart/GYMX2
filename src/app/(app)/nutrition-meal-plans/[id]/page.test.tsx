import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAccount: vi.fn(),
  loadPlan: vi.fn(),
  loadReview: vi.fn(),
  canAuthor: vi.fn(),
  loadCompletions: vi.fn(),
  mealJournalProps: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAuthenticatedAccount: mocks.requireAccount }));
vi.mock("@/lib/nutrition-meal-plans-server", () => ({ loadOwnNutritionMealPlan: mocks.loadPlan }));
vi.mock("@/lib/ai-agents-server", () => ({ loadMyAiDraftReview: mocks.loadReview }));
vi.mock("@/lib/nutrition-authoring-server", () => ({ canManagePrivateNutritionDrafts: mocks.canAuthor }));
vi.mock("@/lib/nutrition-journal-meal-plan-server", () => ({ loadMyNutritionJournalMealCompletions: mocks.loadCompletions }));
vi.mock("../../assigned-meal-plans/meal-journal-controls", () => ({
  MealJournalSection: (props: unknown) => { mocks.mealJournalProps(props); return null; },
}));
vi.mock("@/components/nutrition-meal-plans/ai-draft-review", () => ({ AiDraftReviewPanel: () => null }));
vi.mock("@/components/nutrition-meal-plans/meal-plan-editor", () => ({ NutritionMealPlanEditor: () => null }));
vi.mock("@/lib/nutrition-plan-assignments-server", () => ({
  loadNutritionTemplateAuthoringAccess: vi.fn(),
  loadOwnNutritionTemplateVersions: vi.fn(),
}));

import NutritionMealPlanPage from "./page";

const planId = "b6100000-0000-4000-8000-000000000001";

describe("personal meal plan journal controls", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAccount.mockResolvedValue({ profile: { id: "owner-id", role: "member" } });
    mocks.loadPlan.mockResolvedValue({
      plan: { id: planId, revision: 7, is_template: false },
      meals: [{
        id: "b9450000-0000-4000-8000-000000000001",
        day_index: 2,
        slot: "pre_workout",
        position: 3,
        recipe_snapshot: { title: "Oats before training" },
      }],
      days: [],
      recipes: [],
    });
    mocks.loadReview.mockResolvedValue(null);
    mocks.canAuthor.mockResolvedValue(false);
    mocks.loadCompletions.mockResolvedValue(["2:pre_workout:3"]);
  });

  it("loads the current revision and renders journal actions for personal plan meals", async () => {
    const page = await NutritionMealPlanPage({ params: Promise.resolve({ id: planId }) });
    renderToStaticMarkup(page);

    expect(mocks.loadCompletions).toHaveBeenCalledWith({
      sourceKind: "personal",
      sourceId: planId,
      sourceRevision: 7,
    });
    expect(mocks.mealJournalProps).toHaveBeenCalledWith(expect.objectContaining({
      sourceKind: "personal",
      sourceId: planId,
      sourceRevision: 7,
      occurrenceDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      completedKeys: ["2:pre_workout:3"],
      meals: [{
        sourceMealId: "b9450000-0000-4000-8000-000000000001",
        dayIndex: 2,
        mealSlot: "pre_workout",
        mealPosition: 3,
        title: "Oats before training",
      }],
    }));
  });
});
