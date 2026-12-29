"use server";

import { redirect } from "next/navigation";
import { createPlatformBillingPortalSession, createPlatformCheckoutSession } from "@/lib/platform-membership-server";
import { createFreeInviteExistingSetupCheckout } from "@/lib/free-invite-lifecycle";
import { isProfessionalTier } from "@/lib/platform-memberships";
import { readRegistrationSession } from "@/lib/registration-session";

export async function continuePayment(form: FormData) {
  const session = await readRegistrationSession();
  if (!session) redirect("/login");
  const { access, user } = session;
  if (access.state !== "pending") redirect("/pending-payment");
  const professional = isProfessionalTier(access.plan);
  const intent = form.get("intent");
  let url: string | undefined;
  try {
    if (intent === "portal") {
      url = await createPlatformBillingPortalSession(user.id, { type: "manage" }, {
        allowRegularPlan: !professional, portal: professional ? "professional" : "member",
        returnPath: "/pending-payment",
      });
    } else if (form.get("consent") === "on") {
      if (intent === "invite") {
        const result = await createFreeInviteExistingSetupCheckout({
          userId: user.id, consent: true, returnTo: professional ? "join" : "membership",
        });
        if (result.ok) url = result.url || "/pending-payment";
      } else if (intent === "checkout" && user.email && form.get("plan") === access.plan) {
        url = await createPlatformCheckoutSession(
          { id: user.id, email: user.email }, access.plan, { memberConsent: true, mediaPlusConsent: false },
        );
      }
    }
  } catch {
    // An uncertain provider response never unlocks the account or starts a second checkout.
  }
  redirect(url || "/pending-payment?issue=retry");
}
