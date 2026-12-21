import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  revalidatePath: vi.fn(),
  review: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/auth", () => ({ requireAdmin: vi.fn() }));
vi.mock("@/lib/free-invites", () => ({ reviewFreeInviteRoleAddition: mocks.review }));

import { reviewFreeInviteFitnessAddition } from "./free-invite-role-actions";

describe("free invite Fitness capability Admin action", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.review.mockResolvedValue({ ok: true, data: {} });
  });

  it("requires a note to decline and does not call the review API without one", async () => {
    const result = await reviewFreeInviteFitnessAddition({
      inviteId: "d476aada-b16c-4596-941b-24b3ea21489c",
      approve: false,
      reviewNote: "  ",
    });
    expect(result.error).toContain("note");
    expect(mocks.review).not.toHaveBeenCalled();
  });

  it("sends the explicit decision to the core Admin review API and revalidates queues", async () => {
    const input = {
      inviteId: "d476aada-b16c-4596-941b-24b3ea21489c",
      approve: true,
      reviewNote: "Reviewed the application.",
    };
    await expect(reviewFreeInviteFitnessAddition(input)).resolves.toEqual({});
    expect(mocks.review).toHaveBeenCalledWith(input);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/credentials");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/profile");
  });

  it("keeps a core rejection visible to the Admin", async () => {
    mocks.review.mockResolvedValue({ ok: false, error: "Request is no longer reviewable." });
    await expect(reviewFreeInviteFitnessAddition({
      inviteId: "d476aada-b16c-4596-941b-24b3ea21489c",
      approve: true,
    })).resolves.toEqual({ error: "Request is no longer reviewable." });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
});
