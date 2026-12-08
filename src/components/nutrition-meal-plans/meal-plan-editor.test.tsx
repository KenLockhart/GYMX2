import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/app/(app)/nutrition-meal-plans/actions", () => ({
  addNutritionPlanMeal: vi.fn(),
  deleteNutritionPlanMeal: vi.fn(),
  duplicateNutritionMealPlan: vi.fn(),
  moveNutritionPlanMeal: vi.fn(),
  refreshNutritionPlanMeal: vi.fn(),
  setNutritionPlanDayType: vi.fn(),
  setNutritionPlanMealPortions: vi.fn(),
  updateNutritionMealPlan: vi.fn(),
}));
vi.mock("@/app/(app)/nutrition-templates/actions", () => ({ submitNutritionTemplateAction: vi.fn() }));

import type { NutritionTemplateAuthoringAccess } from "@/lib/nutrition-plan-assignments";
import { NutritionMealPlanEditor } from "./meal-plan-editor";

const plan = {
  id: "b9000000-0000-4000-8000-000000000001",
  owner_id: "owner-id",
  title: "Owned private template",
  duration_days: 1,
  revision: 1,
  is_template: true,
  created_at: "2026-12-01T12:00:00Z",
  updated_at: "2026-12-01T12:00:00Z",
};

type EditorVersion = {
  version_id: string;
  source_revision: number;
  review_status: "submitted" | "approved" | "rejected";
  assignment_stopped: boolean;
  recalled: boolean;
  is_test_resource: boolean;
};

function render(templateAuthoringMode: NutritionTemplateAuthoringAccess, templateVersions: EditorVersion[]) {
  return renderToStaticMarkup(createElement(NutritionMealPlanEditor, {
    plan,
    days: [],
    meals: [],
    ingredients: [],
    recipes: [],
    canAuthor: false,
    canSubmitTemplate: templateAuthoringMode !== "none",
    templateAuthoringMode,
    templateVersions,
  }));
}

describe("NutritionMealPlanEditor template permission separation", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows template submission when explicit template access exists even if private editing access is separate", () => {
    const html = render("test_only", []);

    expect(html).toContain("Submit current revision for review");
    expect(html).toContain("This submission will be marked test-only");
    expect(html).toContain("does not verify professional credentials");
    expect(html).not.toContain("Save plan details");
  });

  it("lets a verified author publish alone after confirming general education", () => {
    const html = render("approved", []);

    expect(html).toContain("Publish current revision");
    expect(html).toContain("No Admin review is needed");
    expect(html).toMatch(/<input[^>]*required=""[^>]*name="general_education_confirmed"/);
    expect(html).not.toContain("Submit current revision for review");
  });

  it("names a version waiting for Admin review", () => {
    const html = render("approved", [{
      version_id: "ba000000-0000-4000-8000-000000000002",
      source_revision: 1,
      review_status: "submitted",
      assignment_stopped: false,
      recalled: false,
      is_test_resource: false,
    }]);

    expect(html).toContain("<strong>waiting for Admin review</strong>");
    // Sent for review before authors could publish alone: the author can still publish it.
    expect(html).toContain("instead of waiting for an Admin");
    expect(html).toContain("Publish current revision");
    expect(html).toMatch(/<input[^>]*required=""[^>]*name="general_education_confirmed"/);
  });

  it("keeps a test-lane version waiting for Admin review", () => {
    const waiting = {
      version_id: "ba000000-0000-4000-8000-000000000003",
      source_revision: 1,
      review_status: "submitted" as const,
      assignment_stopped: false,
      recalled: false,
      is_test_resource: true,
    };
    expect(render("test_only", [waiting])).not.toContain("Publish current revision");
    expect(render("test_only", [waiting])).not.toContain("Submit current revision for review");
    expect(render("approved", [{ ...waiting, review_status: "approved" }])).not.toContain("Publish current revision");
  });

  it("keeps test submission history visible without submit controls after access is lost", () => {
    const html = render("none", [{
      version_id: "ba000000-0000-4000-8000-000000000001",
      source_revision: 1,
      review_status: "approved",
      assignment_stopped: false,
      recalled: false,
      is_test_resource: true,
    }]);

    expect(html).toContain("<strong>published</strong>");
    expect(html).toContain("GYMX2 test resource");
    expect(html).not.toContain("Submit current revision for review");
    expect(html).toContain("Open frozen version");
  });
});
