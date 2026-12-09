import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAuthenticatedAccount: vi.fn(),
  loadAuthoringAccess: vi.fn(),
  loadPlans: vi.fn(),
  loadVersions: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAuthenticatedAccount: mocks.requireAuthenticatedAccount }));
vi.mock("@/lib/nutrition-plan-assignments-server", () => ({
  loadNutritionTemplateAuthoringAccess: mocks.loadAuthoringAccess,
  loadMyNutritionTemplateAssignmentStatus: mocks.loadVersions,
}));
vi.mock("@/lib/nutrition-meal-plans-server", () => ({ loadOwnNutritionMealPlans: mocks.loadPlans }));

import NutritionTemplatesPage from "./page";

const version = (id: string, is_test_resource: boolean) => ({
  version_id: id,
  source_revision: 3,
  title: `Version ${id}`,
  review_status: "submitted" as const,
  assignment_stopped: false,
  recalled: false,
  submitted_at: "2026-12-01T12:00:00Z",
  review_note: "",
  assignment_count: 0,
  total_count: 1,
  is_test_resource,
});

describe("Nutrition template workspace history", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuthenticatedAccount.mockResolvedValue({ profile: { id: "owner-id", role: "member" } });
    mocks.loadAuthoringAccess.mockResolvedValue("none");
    mocks.loadPlans.mockResolvedValue({
      plans: [{ id: "plan-id", title: "Private source", duration_days: 2, revision: 3, is_template: true }],
      total: 1,
      pageSize: 20,
    });
    mocks.loadVersions.mockResolvedValue([version("normal-version", false), version("test-version", true)]);
  });

  it("retains owner source and submission history when current template access is none", async () => {
    const html = renderToStaticMarkup(await NutritionTemplatesPage({ searchParams: Promise.resolve({}) }));

    expect(html).toContain("Private source");
    expect(html).toContain("Version normal-version");
    expect(html).toContain("Version test-version");
    expect(html).toContain("no current permission to submit or assign");
    expect((html.match(/GYMX2 test resource/g) ?? []).length).toBe(1);
    // The same words the meal plan editor uses, not the raw database value.
    expect(html).toContain("Revision 3 · waiting for Admin review");
    expect(html).not.toContain("· submitted<");
  });
});
