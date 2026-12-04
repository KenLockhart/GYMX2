import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  loadReviews: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/lib/nutrition-plan-assignments-server", () => ({ loadAdminNutritionPlanReviews: mocks.loadReviews }));

import AdminNutritionTemplatesPage from "./page";

describe("admin test-resource review labels", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAdmin.mockResolvedValue({ profile: { role: "admin" } });
    mocks.loadReviews.mockResolvedValue([
      {
        version_id: "b4000000-0000-4000-8000-000000000001",
        title: "Normal review version",
        duration_days: 2,
        author_attribution: "Nutrition professional",
        review_status: "submitted",
        submitted_at: "2026-12-01T12:00:00Z",
        review_note: "",
        assignment_stopped: false,
        recalled: false,
        total_count: 2,
        is_test_resource: false,
      },
      {
        version_id: "b4000000-0000-4000-8000-000000000002",
        title: "Test review version",
        duration_days: 2,
        author_attribution: "GYMX2 test account",
        review_status: "submitted",
        submitted_at: "2026-12-01T12:00:00Z",
        review_note: "",
        assignment_stopped: false,
        recalled: false,
        total_count: 2,
        is_test_resource: true,
      },
    ]);
  });

  it("labels only database-marked test versions in the metadata-only review queue", async () => {
    const html = renderToStaticMarkup(await AdminNutritionTemplatesPage({ searchParams: Promise.resolve({}) }));

    expect(html).toContain("Normal review version");
    expect(html).toContain("Test review version");
    expect((html.match(/GYMX2 test resource/g) ?? []).length).toBe(1);
  });
});
