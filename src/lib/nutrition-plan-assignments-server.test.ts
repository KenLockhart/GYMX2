import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ rpc: mocks.rpc }),
}));

import {
  assignNutritionPlanTemplate,
  loadMyAssignedNutritionPlan,
  loadMyNutritionTemplateVersion,
  loadNutritionAssignmentRecipients,
  loadNutritionTemplateAuthoringAccess,
} from "@/lib/nutrition-plan-assignments-server";

const versionId = "7d000000-0000-4000-8000-000000000001";
const memberId = "7d000000-0000-4000-8000-000000000002";

function detail(overrides: Record<string, unknown> = {}) {
  return {
    version_id: versionId,
    title: "General plan",
    duration_days: 1,
    snapshot: { title: "General plan", duration_days: 1, days: [{ day_index: 1, day_type: "rest", meals: [] }] },
    review_status: "approved",
    submitted_at: "2026-12-01T00:00:00Z",
    review_note: "Reviewed",
    assignment_stopped: false,
    recalled: false,
    is_test_resource: false,
    can_assign: true,
    ...overrides,
  };
}

describe("nutrition assignment server contract", () => {
  beforeEach(() => mocks.rpc.mockReset());

  it("fails closed on unknown authoring modes and RPC errors", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: "administrator", error: null });
    await expect(loadNutritionTemplateAuthoringAccess()).resolves.toBe("none");
    mocks.rpc.mockResolvedValueOnce({ data: "test_only", error: { code: "42501" } });
    await expect(loadNutritionTemplateAuthoringAccess()).resolves.toBe("none");
    mocks.rpc.mockRejectedValueOnce(new Error("offline"));
    await expect(loadNutritionTemplateAuthoringAccess()).resolves.toBe("none");
  });

  it("requires an immutable test marker and lane-specific can_assign in owned version detail", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: [detail({ is_test_resource: true, can_assign: true })], error: null });
    await expect(loadMyNutritionTemplateVersion(versionId)).resolves.toMatchObject({
      is_test_resource: true, can_assign: true,
    });

    mocks.rpc.mockResolvedValueOnce({ data: [detail({ is_test_resource: undefined })], error: null });
    await expect(loadMyNutritionTemplateVersion(versionId)).rejects.toThrow("Template version detail are unavailable");
    mocks.rpc.mockResolvedValueOnce({ data: [detail({ can_assign: undefined })], error: null });
    await expect(loadMyNutritionTemplateVersion(versionId)).rejects.toThrow("Template version detail are unavailable");
  });

  it("uses only the version-scoped recipient RPC and projects its safe identity fields", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: [{
      id: memberId, display_name: "Linked Member", total_count: 1,
      email: "must-not-return@example.test", protein_target_g: 145,
    }], error: null });
    await expect(loadNutritionAssignmentRecipients(versionId)).resolves.toEqual([{
      id: memberId, display_name: "Linked Member", total_count: 1,
    }]);
    expect(mocks.rpc).toHaveBeenCalledWith("list_nutrition_template_assignment_recipients", {
      p_version_id: versionId, p_offset: 0, p_limit: 100,
    });
  });

  it("rejects member/detail DTOs without the explicit test marker", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: [{
      assignment_id: "7d000000-0000-4000-8000-000000000003",
      title: "General plan", duration_days: 1, author_attribution: "GYMX2 test account",
      assigned_at: "2026-12-01T00:00:00Z", recalled: false, is_test_resource: true, total_count: 1,
      country_state: "US", access_state: "available",
      snapshot: { title: "General plan", duration_days: 1, days: [{ day_index: 1, day_type: "rest", meals: [] }] },
    }], error: null });
    await expect(loadMyAssignedNutritionPlan("7d000000-0000-4000-8000-000000000003"))
      .resolves.toMatchObject({ is_test_resource: true, access_state: "available" });

    mocks.rpc.mockResolvedValueOnce({ data: [{
      assignment_id: "7d000000-0000-4000-8000-000000000003",
      title: "General plan", duration_days: 1, author_attribution: "GYMX2 test account",
      assigned_at: "2026-12-01T00:00:00Z", recalled: false, total_count: 1,
      country_state: "US", access_state: "available",
      snapshot: { title: "General plan", duration_days: 1, days: [{ day_index: 1, day_type: "rest", meals: [] }] },
    }], error: null });
    await expect(loadMyAssignedNutritionPlan("7d000000-0000-4000-8000-000000000003"))
      .rejects.toThrow("Assigned meal plan are unavailable");
  });

  it("requires the assignment receipt to echo the lane marker", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: [{
      assignment_id: "7d000000-0000-4000-8000-000000000003",
      recipient_id: memberId, assigned_at: "2026-12-01T00:00:00Z", created: true,
    }], error: null });
    await expect(assignNutritionPlanTemplate({ versionId, recipientIds: [memberId],
      requestId: "7d000000-0000-4000-8000-000000000004" }))
      .rejects.toThrow("Nutrition plan assignment are unavailable");
  });
});
