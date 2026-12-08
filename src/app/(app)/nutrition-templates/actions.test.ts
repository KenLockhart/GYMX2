import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAuthenticatedAccount: vi.fn(),
  authoringAccess: vi.fn(),
  submit: vi.fn(),
  publish: vi.fn(),
  assign: vi.fn(),
  revalidatePath: vi.fn(),
  redirect: vi.fn(),
  isMyAiDraftPlan: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAuthenticatedAccount: mocks.requireAuthenticatedAccount }));
vi.mock("@/lib/nutrition-plan-assignments-server", () => ({
  loadNutritionTemplateAuthoringAccess: mocks.authoringAccess,
  submitNutritionPlanTemplateForReview: mocks.submit,
  publishNutritionPlanTemplate: mocks.publish,
  assignNutritionPlanTemplate: mocks.assign,
}));
vi.mock("@/lib/ai-agents-server", () => ({ isMyAiDraftPlan: mocks.isMyAiDraftPlan }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

import { assignNutritionTemplateMembers, submitNutritionTemplateAction } from "./actions";

const planId = "b1000000-0000-4000-8000-000000000001";
const versionId = "b1000000-0000-4000-8000-000000000002";
const memberId = "b1000000-0000-4000-8000-000000000003";
const requestId = "b1000000-0000-4000-8000-000000000004";

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

describe("nutrition template author actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuthenticatedAccount.mockResolvedValue({ profile: { id: "coach-id", role: "coach" } });
    mocks.authoringAccess.mockResolvedValue("approved");
    mocks.isMyAiDraftPlan.mockResolvedValue(false);
    mocks.redirect.mockImplementation((path: string) => { throw new Error(`NEXT_REDIRECT:${path}`); });
  });

  it("rejects malformed source revisions before authoring or database calls", async () => {
    await expect(submitNutritionTemplateAction({}, form({ plan_id: planId, expected_revision: "1.5" })))
      .resolves.toMatchObject({ error: expect.any(String) });
    expect(mocks.authoringAccess).not.toHaveBeenCalled();
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it("blocks submission when the explicit template authoring scope is none", async () => {
    mocks.authoringAccess.mockResolvedValue("none");

    await expect(submitNutritionTemplateAction({}, form({ plan_id: planId, expected_revision: "7" })))
      .resolves.toMatchObject({ error: expect.any(String) });
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it("allows test-only submission through the template permission without private-plan author permission", async () => {
    mocks.authoringAccess.mockResolvedValue("test_only");
    mocks.submit.mockResolvedValue(versionId);

    await expect(submitNutritionTemplateAction({}, form({ plan_id: planId, expected_revision: "7" })))
      .rejects.toThrow(`NEXT_REDIRECT:/nutrition-templates/${versionId}`);
    expect(mocks.submit).toHaveBeenCalledWith(planId, 7);
  });

  it("requires the reviewed tick before publishing an AI draft", async () => {
    mocks.isMyAiDraftPlan.mockResolvedValue(true);
    mocks.publish.mockResolvedValue(versionId);

    await expect(submitNutritionTemplateAction({}, form({ plan_id: planId, expected_revision: "7", general_education_confirmed: "true" })))
      .resolves.toMatchObject({ error: expect.stringContaining("reviewed this plan") });
    expect(mocks.publish).not.toHaveBeenCalled();

    await expect(submitNutritionTemplateAction({}, form({
      plan_id: planId, expected_revision: "7", reviewed_ai_draft: "true", general_education_confirmed: "true",
    }))).rejects.toThrow(`NEXT_REDIRECT:/nutrition-templates/${versionId}`);
    expect(mocks.publish).toHaveBeenCalledWith(planId, 7);
  });

  it("makes a verified author confirm general education before publishing", async () => {
    await expect(submitNutritionTemplateAction({}, form({ plan_id: planId, expected_revision: "7" })))
      .resolves.toMatchObject({ error: expect.stringContaining("general nutrition education") });
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it("publishes a verified author's exact current revision without Admin review and opens it", async () => {
    mocks.publish.mockResolvedValue(versionId);
    await expect(submitNutritionTemplateAction({}, form({ plan_id: planId, expected_revision: "7", general_education_confirmed: "true" })))
      .rejects.toThrow(`NEXT_REDIRECT:/nutrition-templates/${versionId}`);

    expect(mocks.publish).toHaveBeenCalledWith(planId, 7);
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/nutrition-meal-plans/${planId}`);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/nutrition-templates");
    expect(mocks.redirect).toHaveBeenCalledWith(`/nutrition-templates/${versionId}`);
  });

  it("validates selected member IDs and passes one stable request key to the authoritative assignment action", async () => {
    mocks.assign.mockResolvedValue([
      { assignment_id: "one", recipient_id: memberId, assigned_at: "2026-12-02T00:00:00Z", created: true },
    ]);
    await expect(assignNutritionTemplateMembers(versionId, [memberId], requestId))
      .resolves.toEqual({ ok: true, createdCount: 1, existingCount: 0 });
    expect(mocks.assign).toHaveBeenCalledWith({ versionId, recipientIds: [memberId], requestId });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/nutrition-templates/${versionId}`);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/assigned-meal-plans");
  });

  it("returns the committed idempotent replay after permissions change without a UI detail precheck", async () => {
    mocks.assign.mockResolvedValue([
      { assignment_id: "one", recipient_id: memberId, assigned_at: "2026-12-02T00:00:00Z", created: false, is_test_resource: true },
    ]);

    await expect(assignNutritionTemplateMembers(versionId, [memberId], requestId))
      .resolves.toEqual({ ok: true, createdCount: 0, existingCount: 1 });
    expect(mocks.requireAuthenticatedAccount).toHaveBeenCalledOnce();
    expect(mocks.authoringAccess).not.toHaveBeenCalled();
    expect(mocks.assign).toHaveBeenCalledWith({ versionId, recipientIds: [memberId], requestId });
  });

  it("fails a fresh assignment when the authoritative RPC rejects the current scope", async () => {
    mocks.assign.mockRejectedValue(new Error("unavailable"));

    await expect(assignNutritionTemplateMembers(versionId, [memberId], requestId))
      .resolves.toMatchObject({ ok: false, error: expect.any(String) });
    expect(mocks.assign).toHaveBeenCalledWith({ versionId, recipientIds: [memberId], requestId });
  });

  it("rejects duplicates and recipient batches larger than the SQL contract before RPC", async () => {
    await expect(assignNutritionTemplateMembers(versionId, [memberId, memberId], requestId))
      .resolves.toMatchObject({ ok: false });
    const tooMany = Array.from({ length: 101 }, (_, index) => `b1000000-0000-4000-8000-${String(index + 10).padStart(12, "0")}`);
    await expect(assignNutritionTemplateMembers(versionId, tooMany, requestId)).resolves.toMatchObject({ ok: false });
    expect(mocks.assign).not.toHaveBeenCalled();
  });
});
