import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  loadReview: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/lib/nutrition-plan-assignments-server", () => ({ loadAdminNutritionPlanReviewDetail: mocks.loadReview }));
vi.mock("@/components/admin-nutrition-template-controls", () => ({ AdminNutritionTemplateControls: () => null }));

import AdminNutritionTemplateDetailPage from "./page";

const versionId = "b7000000-0000-4000-8000-000000000001";

describe("admin test-resource detail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAdmin.mockResolvedValue({ profile: { role: "admin" } });
    mocks.loadReview.mockResolvedValue({
      version_id: versionId,
      title: "Admin-reviewed test version",
      duration_days: 1,
      author_attribution: "GYMX2 test operator",
      review_status: "submitted",
      submitted_at: "2026-12-01T12:00:00Z",
      review_note: "",
      assignment_stopped: false,
      recalled: false,
      is_test_resource: true,
      snapshot: {
        title: "Admin-reviewed test version",
        duration_days: 1,
        days: [{ day_index: 1, day_type: "rest", meals: [] }],
      },
    });
  });

  it("marks the exact frozen review detail as test-only", async () => {
    const html = renderToStaticMarkup(await AdminNutritionTemplateDetailPage({ params: Promise.resolve({ versionId }) }));

    expect(html).toContain("Admin-reviewed test version");
    expect(html).toContain("GYMX2 test resource");
    expect(html).toContain("does not verify professional credentials");
  });
});
