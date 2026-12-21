import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  account: vi.fn(),
  activation: vi.fn(),
  plan: vi.fn(),
  applicant: vi.fn(),
  checkout: vi.fn(),
  portal: vi.fn(),
  cancelComp: vi.fn(),
  freeInviteSetup: vi.fn(),
  revalidatePath: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`redirect:${path}`);
  }),
}));

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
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
vi.mock("@/lib/free-invite-lifecycle", () => ({
  cancelFreeInviteCompAtEnd: mocks.cancelComp,
  createFreeInviteExistingSetupCheckout: mocks.freeInviteSetup,
}));

import {
  cancelCoachFreeInviteComp,
  openCoachBilling,
  startCoachCheckout,
  startFreeInviteExistingCardSetupForApplicant,
} from "./actions";
import { PlatformMembershipError } from "@/lib/platform-membership-server";

const applicantProfile = {
  id: "u1",
  role: "member",
  coach_requested: true,
  requested_professional_classification: "fitness_trainer",
};

function consentedForm() {
  const form = new FormData();
  form.set("membership_consent", "on");
  return form;
}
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
  mocks.cancelComp.mockResolvedValue({ ok: true });
  mocks.freeInviteSetup.mockResolvedValue({ ok: true, url: "https://checkout.stripe.test/free-invite-setup" });
});

describe("existing Free Invite card setup", () => {
  it("requires consent and binds setup to the signed-in applicant", async () => {
    mocks.account.mockResolvedValue({ email: "coach@example.test", profile: applicantProfile });
    const noConsent = new FormData();
    await expect(startFreeInviteExistingCardSetupForApplicant({}, noConsent)).resolves.toHaveProperty("error");
    expect(mocks.freeInviteSetup).not.toHaveBeenCalled();

    const form = new FormData();
    form.set("free_invite_billing_consent", "on");
    await expect(startFreeInviteExistingCardSetupForApplicant({}, form)).rejects.toThrow(
      "redirect:https://checkout.stripe.test/free-invite-setup",
    );
    expect(mocks.freeInviteSetup).toHaveBeenCalledWith({
      userId: applicantProfile.id,
      consent: true,
      returnTo: "join",
    });
  });
});

describe("Coach checkout", () => {
  it("requires explicit monthly billing consent before starting checkout", async () => {
    mocks.applicant.mockResolvedValue({ id: "u1", email: "coach@example.test", plan: "coach" });
    await expect(startCoachCheckout({}, new FormData())).resolves.toEqual({
      error: "Confirm the monthly membership payment before continuing.",
    });
    expect(mocks.checkout).not.toHaveBeenCalled();
  });

  it("charges the signed-out applicant this browser registered, at the Coach price only", async () => {
    mocks.applicant.mockResolvedValue({ id: "u1", email: "coach@example.test", plan: "coach" });
    await expect(startCoachCheckout({}, consentedForm())).rejects.toThrow(
      "redirect:https://checkout.stripe.test/coach",
    );
    expect(mocks.checkout).toHaveBeenCalledWith({ id: "u1", email: "coach@example.test" }, "coach", { memberConsent: true, mediaPlusConsent: false });
  });

  it("charges each applicant their own plan, never one from the form", async () => {
    mocks.applicant.mockResolvedValue({ id: "u1", email: "n@example.test", plan: "nutritionist" });
    const form = new FormData();
    form.set("tier", "coach");
    form.set("membership_consent", "on");
    await expect(startCoachCheckout({}, form)).rejects.toThrow("redirect:");
    expect(mocks.checkout).toHaveBeenLastCalledWith({ id: "u1", email: "n@example.test" }, "nutritionist", { memberConsent: true, mediaPlusConsent: false });

    mocks.applicant.mockResolvedValue(null);
    mocks.account.mockResolvedValue({ email: "j@example.test", profile: applicantProfile });
    mocks.plan.mockResolvedValue("coach_nutritionist");
    await expect(startCoachCheckout({}, form)).rejects.toThrow("redirect:");
    expect(mocks.checkout).toHaveBeenLastCalledWith({ id: "u1", email: "j@example.test" }, "coach_nutritionist", { memberConsent: true, mediaPlusConsent: false });
  });

  it("charges a registered professional the plan fixed at registration", async () => {
    mocks.account.mockResolvedValue({ email: "n@example.test", profile: { ...applicantProfile, role: "coach" } });
    mocks.activation.mockResolvedValue({ plan: "nutritionist", activated_at: null });
    await expect(startCoachCheckout({}, consentedForm())).rejects.toThrow("redirect:");
    expect(mocks.checkout).toHaveBeenLastCalledWith({ id: "u1", email: "n@example.test" }, "nutritionist", { memberConsent: true, mediaPlusConsent: false });
  });

  it("charges a signed-in applicant the Coach plan, never a Member plan", async () => {
    mocks.account.mockResolvedValue({ email: "coach@example.test", profile: applicantProfile });
    await expect(startCoachCheckout({}, consentedForm())).rejects.toThrow("redirect:");
    expect(mocks.checkout).toHaveBeenCalledTimes(1);
    expect(mocks.checkout.mock.calls[0][1]).toBe("coach");
    // A signed-in account is never swapped for a cookie claim.
    expect(mocks.applicant).not.toHaveBeenCalled();
  });

  it("refuses Members, Admin-made Coaches and visitors without a registration", async () => {
    expect(await startCoachCheckout({}, consentedForm())).toHaveProperty("error");
    mocks.account.mockResolvedValue({
      email: "m@example.test",
      profile: { ...applicantProfile, coach_requested: false },
    });
    expect(await startCoachCheckout({}, consentedForm())).toHaveProperty("error");
    mocks.account.mockResolvedValue({ email: "c@example.test", profile: { ...applicantProfile, role: "coach" } });
    expect(await startCoachCheckout({}, consentedForm())).toHaveProperty("error");
    expect(mocks.checkout).not.toHaveBeenCalled();
  });

  it("resumes rather than double-charging when a checkout or membership already exists", async () => {
    mocks.applicant.mockResolvedValue({ id: "u1", email: "coach@example.test", plan: "coach" });
    mocks.checkout.mockRejectedValueOnce(new PlatformMembershipError("active_membership" as never));
    expect(await startCoachCheckout({}, consentedForm())).toEqual({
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

describe("Free Invite comp cancellation from professional registration", () => {
  it("allows the authenticated pending professional to cancel after the promised comp end", async () => {
    mocks.account.mockResolvedValue({ email: "n@example.test", profile: applicantProfile });

    await expect(cancelCoachFreeInviteComp({}, new FormData())).resolves.toEqual({
      message: "Your cancellation request is saved.",
    });

    expect(mocks.cancelComp).toHaveBeenCalledWith("u1");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/join");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/membership");
  });

  it("reports saved Lifetime or finite intent as pending until Stripe verification", async () => {
    mocks.account.mockResolvedValue({ email: "n@example.test", profile: applicantProfile });
    mocks.cancelComp.mockResolvedValue({ ok: false, error: "invite_comp_cancellation_pending" });

    await expect(cancelCoachFreeInviteComp({}, new FormData())).resolves.toEqual({
      message: "Your cancellation request is saved. Stripe confirmation is pending.",
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/join");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/membership");
  });

  it("does not expose cancellation to an unauthenticated applicant", async () => {
    mocks.account.mockResolvedValue(null);

    await expect(cancelCoachFreeInviteComp({}, new FormData())).rejects.toThrow(
      "redirect:/login?next=%2Fjoin",
    );
    expect(mocks.cancelComp).not.toHaveBeenCalled();
  });

  it("keeps the action retryable when the lifecycle schedule cannot be confirmed", async () => {
    mocks.account.mockResolvedValue({ email: "n@example.test", profile: applicantProfile });
    mocks.cancelComp.mockResolvedValue({ ok: false, error: "invite_comp_cancellation_unavailable" });

    await expect(cancelCoachFreeInviteComp({}, new FormData())).resolves.toEqual({
      error: "We couldn't schedule your membership to end with the comp. Please try again.",
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
});
