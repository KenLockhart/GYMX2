"use server";

import { redirect } from "next/navigation";
import { getCoachActivation, getCurrentAccount } from "@/lib/auth";
import { PROFESSIONAL_JOIN_PATH, isCoachApplicant } from "@/lib/coach-registration";
import { readCoachRegistrationApplicant } from "@/lib/coach-registration-server";
import {
  createPlatformBillingPortalSession,
  createPlatformCheckoutSession,
  PlatformMembershipError,
} from "@/lib/platform-membership-server";
import type { ActionState } from "@/lib/types";

function coachCheckoutMessage(error: unknown) {
  if (!(error instanceof PlatformMembershipError)) {
    return "We couldn't start Coach checkout. Please try again.";
  }
  switch (error.code) {
    case "not_configured":
    case "price_unavailable":
    case "invalid_price":
      return "Coach membership payments aren't available right now. Please try again later.";
    case "active_membership":
    case "already_entitled":
      return "Your Coach membership is already paid. Refresh this page to continue.";
    case "checkout_pending":
      return "A Coach checkout is already open. Finish it in the Stripe tab, or try again in a moment.";
    case "subscription_unavailable":
    case "invalid_subscription":
      return "We couldn't verify your Coach membership. Please refresh and try again.";
    case "account_deleting":
      return "Checkout isn't available while your account is being closed.";
    case "portal_unavailable":
      return "Stripe couldn't open billing management. Please try again later.";
    case "checkout_failed":
      return "We couldn't start Coach checkout. Please try again later.";
  }
  return "We couldn't start Coach checkout. Please try again.";
}

// The account this request may pay for: a signed-in Coach applicant or self-registered Coach, or
// the signed-out applicant this browser just registered (signed cookie, re-checked in the database).
async function coachPayer() {
  const account = await getCurrentAccount();
  if (account) {
    const { profile, email } = account;
    if (isCoachApplicant(profile)) return { id: profile.id, email };
    if (profile.role === "coach" && (await getCoachActivation(profile.id))) {
      return { id: profile.id, email };
    }
    return null;
  }
  return readCoachRegistrationApplicant();
}

// Starts (or resumes) the Coach membership checkout. The shared reservation allows one open
// checkout per account and refuses a second subscription, so repeated clicks never double-charge.
export async function startCoachCheckout(
  _: ActionState,
  _formData: FormData,
): Promise<ActionState> {
  void _formData;
  const payer = await coachPayer();
  if (!payer) return { error: "Start Coach registration from the signup page." };
  let checkoutUrl: string;
  try {
    checkoutUrl = await createPlatformCheckoutSession(payer, "coach");
  } catch (error) {
    return { error: coachCheckoutMessage(error) };
  }
  redirect(checkoutUrl);
}

// Coach billing management. Uses the Coach portal configuration, which never offers Member plans.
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
    return { error: coachCheckoutMessage(error) };
  }
  redirect(portalUrl);
}
