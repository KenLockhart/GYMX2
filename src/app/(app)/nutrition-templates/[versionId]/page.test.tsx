import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAuthenticatedAccount: vi.fn(),
  loadVersion: vi.fn(),
  loadRecipients: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAuthenticatedAccount: mocks.requireAuthenticatedAccount }));
vi.mock("@/lib/nutrition-plan-assignments-server", () => ({
  loadMyNutritionTemplateVersion: mocks.loadVersion,
  loadNutritionAssignmentRecipients: mocks.loadRecipients,
}));

import NutritionTemplateVersionPage from "./page";

const versionId = "b3000000-0000-4000-8000-000000000001";

describe("owned frozen template version history", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuthenticatedAccount.mockResolvedValue({ profile: { id: "former-owner", role: "member" } });
    mocks.loadVersion.mockResolvedValue({
      version_id: versionId,
      title: "Private frozen version",
      duration_days: 1,
      review_status: "approved",
      submitted_at: "2026-12-01T12:00:00Z",
      review_note: "",
      assignment_stopped: false,
      recalled: false,
      is_test_resource: true,
      can_assign: false,
      snapshot: {
        title: "Private frozen version",
        duration_days: 1,
        days: [{ day_index: 1, day_type: "training", meals: [] }],
      },
    });
  });

  it("keeps the exact owner history readable after capability loss without exposing assignment controls or a roster", async () => {
    const html = renderToStaticMarkup(await NutritionTemplateVersionPage({ params: Promise.resolve({ versionId }) }));

    expect(html).toContain("Private frozen version");
    expect(html).toContain("GYMX2 test resource");
    expect(html).not.toContain("Send this version to your members");
    expect(mocks.loadRecipients).not.toHaveBeenCalled();
  });

  it("loads the version-scoped recipient picker when the DB grants the exact version lane", async () => {
    mocks.loadVersion.mockResolvedValue({
      version_id: versionId,
      title: "Private frozen version",
      duration_days: 1,
      review_status: "approved",
      submitted_at: "2026-12-01T12:00:00Z",
      review_note: "",
      assignment_stopped: false,
      recalled: false,
      is_test_resource: true,
      can_assign: true,
      snapshot: {
        title: "Private frozen version",
        duration_days: 1,
        days: [{ day_index: 1, day_type: "training", meals: [] }],
      },
    });
    mocks.loadRecipients.mockResolvedValue([]);

    const html = renderToStaticMarkup(await NutritionTemplateVersionPage({ params: Promise.resolve({ versionId }) }));

    expect(html).toContain("GYMX2 test resource");
    expect(mocks.loadRecipients).toHaveBeenCalledWith(versionId);
    expect(html).toContain("No authorized test recipients");
  });
});
