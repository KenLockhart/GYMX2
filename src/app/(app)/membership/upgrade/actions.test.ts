import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireCoach: vi.fn(),
  getCoachActivation: vi.fn(),
  createUpgrade: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw new Error(`redirect:${url}`);
  }),
}));

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth", () => ({
  requireCoach: mocks.requireCoach,
  getCoachActivation: mocks.getCoachActivation,
}));
vi.mock("@/lib/platform-membership-server", () => ({
  createCoachNutritionUpgradePortalSession: mocks.createUpgrade,
  PlatformMembershipError: class PlatformMembershipError extends Error {
    code: string;
    constructor(code: string) {
      super(code);
      this.code = code;
    }
  },
}));

import { startCoachNutritionUpgrade } from "./actions";

const MEMBER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_MEMBER_ID = "22222222-2222-4222-8222-222222222222";

function forgedForm() {
  const form = new FormData();
  form.set("member_id", OTHER_MEMBER_ID);
  form.set("tier", "coach_nutritionist");
  return form;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireCoach.mockResolvedValue({ profile: { id: MEMBER_ID } });
  mocks.getCoachActivation.mockResolvedValue({ plan: "coach" });
  mocks.createUpgrade.mockResolvedValue("https://billing.example/confirmed-upgrade");
});

describe("Coach nutrition membership upgrade action", () => {
  it("binds the hosted update to the authenticated Coach and ignores form member and tier", async () => {
    await expect(startCoachNutritionUpgrade({}, forgedForm())).rejects.toThrow(
      "redirect:https://billing.example/confirmed-upgrade",
    );

    expect(mocks.requireCoach).toHaveBeenCalledOnce();
    expect(mocks.getCoachActivation).toHaveBeenCalledExactlyOnceWith(MEMBER_ID);
    expect(mocks.createUpgrade).toHaveBeenCalledExactlyOnceWith(MEMBER_ID);
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith(
      "https://billing.example/confirmed-upgrade",
    );
  });

  it.each([null, { plan: "coach_nutritionist" }, { plan: "nutritionist" }])(
    "does not start an upgrade for an activation that is not Coach",
    async (activation) => {
      mocks.getCoachActivation.mockResolvedValue(activation);

      await expect(startCoachNutritionUpgrade({}, forgedForm())).resolves.toEqual({
        error: "This upgrade isn't available for your account.",
      });
      expect(mocks.createUpgrade).not.toHaveBeenCalled();
      expect(mocks.redirect).not.toHaveBeenCalled();
    },
  );

  it("returns a safe retry message when the hosted update cannot be opened", async () => {
    mocks.createUpgrade.mockRejectedValue(new Error("Stripe unavailable"));

    await expect(startCoachNutritionUpgrade({}, forgedForm())).resolves.toEqual({
      error: "We couldn't open the combined membership upgrade. Please try again.",
    });
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});
