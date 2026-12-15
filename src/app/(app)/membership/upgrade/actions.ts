"use server";

import { redirect } from "next/navigation";
import { getCoachActivation, requireCoach } from "@/lib/auth";
import {
  createCoachNutritionUpgradePortalSession,
  PlatformMembershipError,
} from "@/lib/platform-membership-server";
import type { ActionState } from "@/lib/types";

function upgradeMessage(error: unknown): ActionState {
  if (!(error instanceof PlatformMembershipError)) {
    return { error: "We couldn't open the combined membership upgrade. Please try again." };
  }

  switch (error.code) {
    case "already_entitled":
      return { message: "Your combined membership is already active." };
    case "not_configured":
    case "price_unavailable":
    case "invalid_price":
      return { error: "Membership payments aren't available right now. Please try again later." };
    case "subscription_unavailable":
    case "invalid_subscription":
      return { error: "We couldn't verify your platform membership. Please refresh and try again." };
    case "portal_unavailable":
      return { error: "Stripe couldn't open billing management. Please try again later." };
    default:
      return { error: "We couldn't open the combined membership upgrade. Please try again." };
  }
}

export async function startCoachNutritionUpgrade(
  _: ActionState,
  _formData: FormData,
): Promise<ActionState> {
  void _;
  void _formData;
  const { profile } = await requireCoach();
  const activation = await getCoachActivation(profile.id);

  // Only the original self-service Coach plan can use this one-way upgrade. The plan is read from
  // the server-owned activation row; the action accepts no member ID or target tier from the form.
  if (!activation || activation.plan !== "coach") {
    return { error: "This upgrade isn't available for your account." };
  }

  let portalUrl: string;
  try {
    portalUrl = await createCoachNutritionUpgradePortalSession(profile.id);
  } catch (error) {
    return upgradeMessage(error);
  }

  // Stripe performs the customer confirmation. The return page reconciles only server-verified
  // Stripe state and never updates coach_activations.plan from this redirect.
  redirect(portalUrl);
}
