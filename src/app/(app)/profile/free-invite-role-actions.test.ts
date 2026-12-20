import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ revalidatePath: vi.fn(), submit: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/free-invites", () => ({ submitFreeInviteRoleAddition: mocks.submit }));

import {
  requestFreeInviteFitnessAddition,
  submitFreeInviteNutritionAddition,
} from "./free-invite-role-actions";

describe("free invite role-addition applicant actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.submit.mockResolvedValue({ ok: true, data: {} });
  });

  it("validates nutrition classification and state before creating the standard application", async () => {
    const invalid = await submitFreeInviteNutritionAddition(
      "d476aada-b16c-4596-941b-24b3ea21489c",
      {},
      new FormData(),
    );
    expect(invalid.error).toContain("qualification and US state");
    expect(mocks.submit).not.toHaveBeenCalled();

    const form = new FormData();
    form.set("classification", "nutritionist");
    form.set("region", "NY");
    await expect(submitFreeInviteNutritionAddition("d476aada-b16c-4596-941b-24b3ea21489c", {}, form))
      .resolves.toEqual({ message: "Application saved for admin review." });
    expect(mocks.submit).toHaveBeenCalledWith({ inviteId: "d476aada-b16c-4596-941b-24b3ea21489c", classification: "nutritionist", region: "NY" });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/credentials");
  });

  it("submits only the invite ID for Fitness so the Admin must decide the capability", async () => {
    await expect(requestFreeInviteFitnessAddition("d476aada-b16c-4596-941b-24b3ea21489c")).resolves.toEqual({});
    expect(mocks.submit).toHaveBeenCalledWith({ inviteId: "d476aada-b16c-4596-941b-24b3ea21489c" });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/profile");
  });
});
