import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  review: vi.fn(),
  stop: vi.fn(),
  recall: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/lib/nutrition-plan-assignments-server", () => ({
  reviewNutritionPlanTemplateVersion: mocks.review,
  stopNutritionPlanTemplateAssignments: mocks.stop,
  recallNutritionPlanTemplateVersion: mocks.recall,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));

import {
  recallNutritionTemplateAction,
  reviewNutritionTemplateAction,
  stopNutritionTemplateAssignmentsAction,
} from "./actions";

const versionId = "b2000000-0000-4000-8000-000000000001";

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

describe("admin nutrition template actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAdmin.mockResolvedValue({ profile: { role: "admin" } });
    mocks.review.mockResolvedValue(undefined);
    mocks.stop.mockResolvedValue(undefined);
    mocks.recall.mockResolvedValue(undefined);
  });

  it("requires the general-education confirmation before approval", async () => {
    await expect(reviewNutritionTemplateAction({}, form({ version_id: versionId, decision: "approve" })))
      .resolves.toMatchObject({ error: expect.any(String) });
    expect(mocks.requireAdmin).not.toHaveBeenCalled();
    expect(mocks.review).not.toHaveBeenCalled();
  });

  it("lets only authenticated admins reach review mutation RPCs", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("redirect to dashboard"));
    await expect(reviewNutritionTemplateAction({}, form({
      version_id: versionId, decision: "approve", general_education_confirmed: "on",
    }))).rejects.toThrow("redirect to dashboard");
    expect(mocks.review).not.toHaveBeenCalled();
  });

  it("binds approval to the exact version and records the education confirmation", async () => {
    await expect(reviewNutritionTemplateAction({}, form({
      version_id: versionId, decision: "approve", general_education_confirmed: "on", review_note: "Reviewed",
    }))).resolves.toMatchObject({ message: expect.any(String) });
    expect(mocks.review).toHaveBeenCalledWith({
      versionId, approve: true, generalEducationConfirmed: true, note: "Reviewed",
    });
  });

  it("requires a rejection reason and never converts it into approval", async () => {
    await expect(reviewNutritionTemplateAction({}, form({ version_id: versionId, decision: "reject" })))
      .resolves.toMatchObject({ error: expect.any(String) });
    await expect(reviewNutritionTemplateAction({}, form({ version_id: versionId, decision: "reject", review_note: "Needs revision" })))
      .resolves.toMatchObject({ message: expect.any(String) });
    expect(mocks.review).toHaveBeenCalledWith({
      versionId, approve: false, generalEducationConfirmed: false, note: "Needs revision",
    });
  });

  it("keeps stop-new-assignment and irreversible recall as separate confirmed actions", async () => {
    await expect(stopNutritionTemplateAssignmentsAction({}, form({ version_id: versionId })))
      .resolves.toMatchObject({ error: expect.any(String) });
    await expect(stopNutritionTemplateAssignmentsAction({}, form({ version_id: versionId, confirm_stop: "on" })))
      .resolves.toMatchObject({ message: expect.any(String) });
    await expect(recallNutritionTemplateAction({}, form({ version_id: versionId, confirm_recall: "on" })))
      .resolves.toMatchObject({ error: expect.any(String) });
    await expect(recallNutritionTemplateAction({}, form({ version_id: versionId, reason: "Safety concern", confirm_recall: "on" })))
      .resolves.toMatchObject({ message: expect.any(String) });
    expect(mocks.stop).toHaveBeenCalledOnce();
    expect(mocks.recall).toHaveBeenCalledWith(versionId, "Safety concern");
  });
});
