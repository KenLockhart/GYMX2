import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  account: vi.fn(),
  activation: vi.fn(),
  plan: vi.fn(),
  applicant: vi.fn(),
  checkout: vi.fn(),
  portal: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`redirect:${path}`);
  }),
}));

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth", () => ({
  getCurrentAccount: mocks.account,
  getCoachActivation: mocks.activation,
  getApplicantPlan: mocks.plan,
}));
vi.mock("@/lib/coach-registration-server", () => ({ readCoachRegistrationApplicant: mocks.applicant }));
vi.mock("@/lib/platform-membership-server", () => ({
  createPlatformBillingPortalSession: mocks.portal,
  createPlatformCheckoutSession: mocks.checkout,
  PlatformMembershipError: class PlatformMembershipError extends Error {
    constructor(public code: string) {
      super(code);
    }
  },
}));

import { openCoachBilling, startCoachCheckout } from "./actions";
import { PlatformMembershipError } from "@/lib/platform-membership-server";

const applicantProfile = {
  id: "u1",
  role: "member",
  coach_requested: true,
  requested_professional_classification: "fitness_trainer",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.account.mockResolvedValue(null);
  mocks.applicant.mockResolvedValue(null);
  mocks.activation.mockResolvedValue(null);
  // A Member-role account that asked to coach is a Coach applicant; the real rule is unit-tested in
  // coach-registration.test.ts.
  mocks.plan.mockImplementation(async (profile: typeof applicantProfile) =>
    profile.role === "member" && profile.coach_requested ? "coach" : null,
  );
  mocks.checkout.mockResolvedValue("https://checkout.stripe.test/coach");
  mocks.portal.mockResolvedValue("https://billing.stripe.test/coach");
});

describe("Coach checkout", () => {
  it("charges the signed-out applicant this browser registered, at the Coach price only", async () => {
    mocks.applicant.mockResolvedValue({ id: "u1", email: "coach@example.test", plan: "coach" });
    await expect(startCoachCheckout({}, new FormData())).rejects.toThrow(
      "redirect:https://checkout.stripe.test/coach",
    );
    expect(mocks.checkout).toHaveBeenCalledWith({ id: "u1", email: "coach@example.test" }, "coach");
  });

  it("charges each applicant their own plan, never one from the form", async () => {
    mocks.applicant.mockResolvedValue({ id: "u1", email: "n@example.test", plan: "nutritionist" });
    const form = new FormData();
    form.set("tier", "coach");
    await expect(startCoachCheckout({}, form)).rejects.toThrow("redirect:");
    expect(mocks.checkout).toHaveBeenLastCalledWith({ id: "u1", email: "n@example.test" }, "nutritionist");

    mocks.applicant.mockResolvedValue(null);
    mocks.account.mockResolvedValue({ email: "j@example.test", profile: applicantProfile });
    mocks.plan.mockResolvedValue("coach_nutritionist");
    await expect(startCoachCheckout({}, form)).rejects.toThrow("redirect:");
    expect(mocks.checkout).toHaveBeenLastCalledWith({ id: "u1", email: "j@example.test" }, "coach_nutritionist");
  });

  it("charges a registered professional the plan fixed at registration", async () => {
    mocks.account.mockResolvedValue({ email: "n@example.test", profile: { ...applicantProfile, role: "coach" } });
    mocks.activation.mockResolvedValue({ plan: "nutritionist", activated_at: null });
    await expect(startCoachCheckout({}, new FormData())).rejects.toThrow("redirect:");
    expect(mocks.checkout).toHaveBeenLastCalledWith({ id: "u1", email: "n@example.test" }, "nutritionist");
  });

  it("charges a signed-in applicant the Coach plan, never a Member plan", async () => {
    mocks.account.mockResolvedValue({ email: "coach@example.test", profile: applicantProfile });
    await expect(startCoachCheckout({}, new FormData())).rejects.toThrow("redirect:");
    expect(mocks.checkout).toHaveBeenCalledTimes(1);
    expect(mocks.checkout.mock.calls[0][1]).toBe("coach");
    // A signed-in account is never swapped for a cookie claim.
    expect(mocks.applicant).not.toHaveBeenCalled();
  });

  it("refuses Members, Admin-made Coaches and visitors without a registration", async () => {
    expect(await startCoachCheckout({}, new FormData())).toHaveProperty("error");
    mocks.account.mockResolvedValue({
      email: "m@example.test",
      profile: { ...applicantProfile, coach_requested: false },
    });
    expect(await startCoachCheckout({}, new FormData())).toHaveProperty("error");
    mocks.account.mockResolvedValue({ email: "c@example.test", profile: { ...applicantProfile, role: "coach" } });
    expect(await startCoachCheckout({}, new FormData())).toHaveProperty("error");
    expect(mocks.checkout).not.toHaveBeenCalled();
  });

  it("resumes rather than double-charging when a checkout or membership already exists", async () => {
    mocks.applicant.mockResolvedValue({ id: "u1", email: "coach@example.test", plan: "coach" });
    mocks.checkout.mockRejectedValueOnce(new PlatformMembershipError("active_membership" as never));
    expect(await startCoachCheckout({}, new FormData())).toEqual({
      error: "Your membership is already paid. Refresh this page to continue.",
    });
  });

  it("opens Coach billing in the Coach portal and returns to Coach registration", async () => {
    mocks.account.mockResolvedValue({ email: "c@example.test", profile: { ...applicantProfile, role: "coach" } });
    await expect(openCoachBilling({}, new FormData())).rejects.toThrow("redirect:https://billing.stripe.test/coach");
    expect(mocks.portal).toHaveBeenCalledWith(
      "u1",
      { type: "manage" },
      { allowRegularPlan: false, portal: "professional", returnPath: "/join" },
    );
  });
});
