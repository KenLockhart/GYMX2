import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  account: vi.fn(),
  plan: vi.fn(),
  checkout: vi.fn(),
  cancelInviteComp: vi.fn(),
  freeInviteSetup: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`redirect:${path}`);
  }),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth", () => ({
  requireAuthenticatedAccount: mocks.account,
  getApplicantPlan: mocks.plan,
}));
vi.mock("@/lib/platform-membership-server", () => ({
  createPlatformBillingPortalSession: vi.fn(),
  createPlatformCheckoutSession: mocks.checkout,
  PlatformMembershipError: class extends Error {},
  resumePlatformMembership: vi.fn(),
}));
vi.mock("@/lib/free-invite-lifecycle", () => ({
  cancelFreeInviteCompAtEnd: mocks.cancelInviteComp,
  createFreeInviteExistingSetupCheckout: mocks.freeInviteSetup,
}));

import {
  cancelFreeInviteComp,
  startFreeInviteExistingCardSetup,
  startPlatformCheckout,
} from "./actions";

const tier = (value: string) => {
  const data = new FormData();
  data.set("tier", value);
  return data;
};
const member = {
  id: "u1",
  role: "member",
  coach_requested: false,
  requested_professional_classification: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.checkout.mockResolvedValue("https://checkout.stripe.test/session");
  mocks.plan.mockResolvedValue(null);
  mocks.account.mockResolvedValue({ email: "m@example.test", profile: member });
  mocks.cancelInviteComp.mockResolvedValue({ ok: true });
  mocks.freeInviteSetup.mockResolvedValue({ ok: true, url: "https://checkout.stripe.test/free-invite-setup" });
});

describe("Member plan checkout", () => {
  it.each(["coach", "nutritionist", "coach_nutritionist"])(
    "never starts a Member checkout for a %s applicant",
    async (plan) => {
      mocks.plan.mockResolvedValue(plan);
      mocks.account.mockResolvedValue({
        email: "pro@example.test",
        profile: { ...member, coach_requested: true, requested_professional_classification: "fitness_trainer" },
      });
      expect(await startPlatformCheckout({}, tier("regular"))).toHaveProperty("error");
      expect(await startPlatformCheckout({}, tier("premium"))).toHaveProperty("error");
      expect(mocks.checkout).not.toHaveBeenCalled();
    },
  );

  it.each(["nutritionist", "coach_nutritionist"])("does not sell the %s plan on the Member plan page", async (plan) => {
    mocks.account.mockResolvedValue({ email: "m@example.test", profile: member });
    expect(await startPlatformCheckout({}, tier(plan))).toEqual({ error: "Choose a platform plan." });
    expect(mocks.checkout).not.toHaveBeenCalled();
  });

  it("does not sell the Coach plan on the Member plan page", async () => {
    mocks.account.mockResolvedValue({ email: "m@example.test", profile: member });
    expect(await startPlatformCheckout({}, tier("coach"))).toEqual({ error: "Choose a platform plan." });
    expect(mocks.checkout).not.toHaveBeenCalled();
  });

  it("still starts a Member checkout for a Member", async () => {
    mocks.account.mockResolvedValue({ email: "m@example.test", profile: member });
    await expect(startPlatformCheckout({}, tier("regular"))).rejects.toThrow(
      "redirect:https://checkout.stripe.test/session",
    );
    expect(mocks.checkout).toHaveBeenCalledWith({ id: "u1", email: "m@example.test" }, "regular");
  });
});

describe("Free Invite membership actions", () => {
  it("requires billing consent and binds card setup to the authenticated member", async () => {
    const noConsent = new FormData();
    noConsent.set("target_user_id", "someone-else");
    await expect(startFreeInviteExistingCardSetup({}, noConsent)).resolves.toMatchObject({
      error: expect.any(String),
    });
    expect(mocks.freeInviteSetup).not.toHaveBeenCalled();

    const consent = new FormData();
    consent.set("free_invite_billing_consent", "on");
    consent.set("target_user_id", "someone-else");
    await expect(startFreeInviteExistingCardSetup({}, consent)).rejects.toThrow(
      "redirect:https://checkout.stripe.test/free-invite-setup",
    );
    expect(mocks.freeInviteSetup).toHaveBeenCalledWith({
      userId: member.id,
      consent: true,
      returnTo: "membership",
    });
  });

  it("does not claim card setup succeeded when the lifecycle helper cannot start it", async () => {
    mocks.freeInviteSetup.mockResolvedValueOnce({ ok: false, error: "setup_unavailable" });
    const formData = new FormData();
    formData.set("free_invite_billing_consent", "on");

    await expect(startFreeInviteExistingCardSetup({}, formData)).resolves.toMatchObject({
      error: "We couldn't prepare the card setup. Refresh and try again.",
    });
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("schedules only the signed-in member's Free Invite to end at the comp boundary", async () => {
    const { revalidatePath } = await import("next/cache");
    const formData = new FormData();
    formData.set("target_user_id", "someone-else");

    await expect(cancelFreeInviteComp({}, formData)).resolves.toMatchObject({
      message: "Your cancellation request is saved.",
    });
    expect(mocks.cancelInviteComp).toHaveBeenCalledWith(member.id);
    expect(revalidatePath).toHaveBeenCalledWith("/membership");
    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it("reports a saved request as pending when Stripe confirmation needs recovery", async () => {
    const { revalidatePath } = await import("next/cache");
    mocks.cancelInviteComp.mockResolvedValueOnce({ ok: false, error: "invite_comp_cancellation_pending" });

    await expect(cancelFreeInviteComp({}, new FormData())).resolves.toEqual({
      message: "Your cancellation request is saved. Stripe confirmation is pending.",
    });
    expect(revalidatePath).toHaveBeenCalledWith("/membership");
    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it("keeps cancellation retryable when Stripe or the database has not confirmed it", async () => {
    const { revalidatePath } = await import("next/cache");
    mocks.cancelInviteComp.mockResolvedValueOnce({ ok: false, error: "invite_comp_cancellation_unavailable" });

    await expect(cancelFreeInviteComp({}, new FormData())).resolves.toMatchObject({
      error: "We couldn't schedule your membership to end with your comp. Please try again.",
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("does not call lifecycle operations when authentication fails", async () => {
    mocks.account.mockRejectedValueOnce(new Error("Authentication required"));
    await expect(cancelFreeInviteComp({}, new FormData())).rejects.toThrow("Authentication required");
    expect(mocks.cancelInviteComp).not.toHaveBeenCalled();

    mocks.account.mockRejectedValueOnce(new Error("Authentication required"));
    const formData = new FormData();
    formData.set("free_invite_billing_consent", "on");
    await expect(startFreeInviteExistingCardSetup({}, formData)).rejects.toThrow("Authentication required");
    expect(mocks.freeInviteSetup).not.toHaveBeenCalled();
  });
});
