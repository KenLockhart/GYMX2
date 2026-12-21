"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getApplicantPlan, getCoachActivation, getCurrentAccount } from "@/lib/auth";
import { PROFESSIONAL_JOIN_PATH } from "@/lib/coach-registration";
import { readCoachRegistrationApplicant } from "@/lib/coach-registration-server";
import {
  cancelFreeInviteCompAtEnd,
  createFreeInviteExistingSetupCheckout,
} from "@/lib/free-invite-lifecycle";
import {
  createPlatformBillingPortalSession,
  createPlatformCheckoutSession,
  PlatformMembershipError,
} from "@/lib/platform-membership-server";
import type { ActionState } from "@/lib/types";

function checkoutMessage(error: unknown) {
  if (!(error instanceof PlatformMembershipError)) {
    return "We couldn't start checkout. Please try again.";
  }
  switch (error.code) {
    case "not_configured":
    case "price_unavailable":
    case "invalid_price":
      return "Membership payments aren't available right now. Please try again later.";
    case "active_membership":
    case "already_entitled":
      return "Your membership is already paid. Refresh this page to continue.";
    case "checkout_pending":
      return "A checkout is already open. Finish it in the Stripe tab, or try again in a moment.";
    case "subscription_unavailable":
    case "invalid_subscription":
      return "We couldn't verify your membership. Please refresh and try again.";
    case "account_deleting":
      return "Checkout isn't available while your account is being closed.";
    case "portal_unavailable":
      return "Stripe couldn't open billing management. Please try again later.";
    case "checkout_failed":
      return "We couldn't start checkout. Please try again later.";
  }
  return "We couldn't start checkout. Please try again.";
}

// The account this request may pay for, and the plan it pays: a signed-in applicant (plan from
// their signup request) or self-registered professional (plan fixed at registration), or the
// signed-out applicant this browser just registered (signed cookie, re-checked in the database).
// The plan never comes from the form.
async function professionalPayer() {
  const account = await getCurrentAccount();
  if (account) {
    const { profile, email } = account;
    const plan = await getApplicantPlan(profile);
    if (plan) return { id: profile.id, email, plan };
    if (profile.role === "coach") {
      const activation = await getCoachActivation(profile.id);
      if (activation) return { id: profile.id, email, plan: activation.plan ?? "coach" };
    }
    return null;
  }
  return readCoachRegistrationApplicant();
}

// Starts (or resumes) the professional membership checkout. The shared reservation allows one open
// checkout per account and refuses a second subscription, so repeated clicks never double-charge.
export async function startCoachCheckout(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (formData.get("membership_consent") !== "on") {
    return { error: "Confirm the monthly membership payment before continuing." };
  }
  const payer = await professionalPayer();
  if (!payer) return { error: "Start professional registration from the signup page." };
  let checkoutUrl: string;
  try {
    checkoutUrl = await createPlatformCheckoutSession(
      { id: payer.id, email: payer.email },
      payer.plan,
      { memberConsent: true, mediaPlusConsent: false },
    );
  } catch (error) {
    return { error: checkoutMessage(error) };
  }
  redirect(checkoutUrl);
}

// Professional billing management. Uses the professional portal configuration, which never offers
// Member plans.
export async function openCoachBilling(
  _: ActionState,
  _formData: FormData,
): Promise<ActionState> {
  void _formData;
  const account = await getCurrentAccount();
  if (!account) redirect(`/login?next=${encodeURIComponent(PROFESSIONAL_JOIN_PATH)}`);
  let portalUrl: string;
  try {
    portalUrl = await createPlatformBillingPortalSession(
      account.profile.id,
      { type: "manage" },
      { allowRegularPlan: false, portal: "professional", returnPath: PROFESSIONAL_JOIN_PATH },
    );
  } catch (error) {
    return { error: checkoutMessage(error) };
  }
  redirect(portalUrl);
}

export async function cancelCoachFreeInviteComp(
  _: ActionState,
  _formData: FormData,
): Promise<ActionState> {
  void _formData;
  const account = await getCurrentAccount();
  if (!account) redirect(`/login?next=${encodeURIComponent(PROFESSIONAL_JOIN_PATH)}`);
  const result = await cancelFreeInviteCompAtEnd(account.profile.id);
  if (!result.ok && result.error !== "invite_comp_cancellation_pending") {
    return { error: "We couldn't schedule your membership to end with the comp. Please try again." };
  }
  revalidatePath(PROFESSIONAL_JOIN_PATH);
  revalidatePath("/membership");
  return {
    message: result.ok
      ? "Your cancellation request is saved."
      : "Your cancellation request is saved. Stripe confirmation is pending.",
  };
}

export async function startFreeInviteExistingCardSetupForApplicant(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (formData.get("free_invite_billing_consent") !== "on") {
    return { error: "Confirm that the plan will bill monthly after the comp before adding a card." };
  }
  const account = await getCurrentAccount();
  if (!account) redirect(`/login?next=${encodeURIComponent(PROFESSIONAL_JOIN_PATH)}`);
  if (!await getApplicantPlan(account.profile)) {
    return { error: "This Free Invite setup is only available to your professional applicant account." };
  }
  const result = await createFreeInviteExistingSetupCheckout({
    userId: account.profile.id,
    consent: true,
    returnTo: "join",
  });
  if (!result.ok) return { error: "We couldn't prepare the card setup. Refresh and try again." };
  if (result.url) redirect(result.url);
  revalidatePath(PROFESSIONAL_JOIN_PATH);
  revalidatePath("/membership");
  return { message: "Your Free Invite membership is being activated." };
}
