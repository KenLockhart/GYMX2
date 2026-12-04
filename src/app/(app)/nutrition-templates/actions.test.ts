import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAuthenticatedAccount: vi.fn(),
  canAuthor: vi.fn(),
  submit: vi.fn(),
  assign: vi.fn(),
  revalidatePath: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAuthenticatedAccount: mocks.requireAuthenticatedAccount }));
vi.mock("@/lib/nutrition-authoring-server", () => ({ canAuthorPrivateNutritionContent: mocks.canAuthor }));
vi.mock("@/lib/nutrition-plan-assignments-server", () => ({
  submitNutritionPlanTemplateForReview: mocks.submit,
  assignNutritionPlanTemplate: mocks.assign,
}));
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
    mocks.canAuthor.mockResolvedValue(true);
    mocks.redirect.mockImplementation((path: string) => { throw new Error(`NEXT_REDIRECT:${path}`); });
  });

  it("rejects malformed source revisions before authoring or database calls", async () => {
    await expect(submitNutritionTemplateAction({}, form({ plan_id: planId, expected_revision: "1.5" })))
      .resolves.toMatchObject({ error: expect.any(String) });
    expect(mocks.canAuthor).not.toHaveBeenCalled();
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it("blocks non-author roles before template mutations", async () => {
    mocks.requireAuthenticatedAccount.mockResolvedValue({ profile: { id: memberId, role: "member" } });
    mocks.canAuthor.mockResolvedValue(false);

    await expect(assignNutritionTemplateMembers(versionId, [memberId], requestId))
      .resolves.toMatchObject({ ok: false, error: expect.any(String) });
    expect(mocks.assign).not.toHaveBeenCalled();
  });

  it("submits the exact current source revision and redirects to its frozen detail", async () => {
    mocks.submit.mockResolvedValue(versionId);
    await expect(submitNutritionTemplateAction({}, form({ plan_id: planId, expected_revision: "7" })))
      .rejects.toThrow(`NEXT_REDIRECT:/nutrition-templates/${versionId}`);

    expect(mocks.submit).toHaveBeenCalledWith(planId, 7);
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

  it("rejects duplicates and recipient batches larger than the SQL contract before RPC", async () => {
    await expect(assignNutritionTemplateMembers(versionId, [memberId, memberId], requestId))
      .resolves.toMatchObject({ ok: false });
    const tooMany = Array.from({ length: 101 }, (_, index) => `b1000000-0000-4000-8000-${String(index + 10).padStart(12, "0")}`);
    await expect(assignNutritionTemplateMembers(versionId, tooMany, requestId)).resolves.toMatchObject({ ok: false });
    expect(mocks.assign).not.toHaveBeenCalled();
  });
});
