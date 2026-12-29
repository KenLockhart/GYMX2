import "server-only";
import { cookies } from "next/headers";
import { applicantPlan, type ProfessionalPlan } from "@/lib/coach-registration";
import {
  COACH_REGISTRATION_COOKIE,
  coachRegistrationSecret,
  verifyCoachRegistrationToken,
} from "@/lib/coach-registration-token";
import { getPlatformBillingState, getPlatformEntitlement } from "@/lib/platform-membership-server";
import {
  professionalTierCovers,
  type ProfessionalPlatformTier,
} from "@/lib/platform-memberships";
import { createAdminClient } from "@/lib/supabase/admin";

// The signed-out applicant this browser registered, if the claim is valid and the account is still
// a professional applicant whose email is not verified yet. Anything else returns null.
export async function readCoachRegistrationApplicant(): Promise<
  { id: string; email: string; plan: ProfessionalPlan } | null
> {
  const store = await cookies();
  const claim = verifyCoachRegistrationToken(
    store.get(COACH_REGISTRATION_COOKIE)?.value,
    coachRegistrationSecret(),
  );
  if (!claim) return null;
  const db = createAdminClient();
  const [
    { data: profile, error: profileError },
    { data: user, error: userError },
    { data: capabilities, error: capabilityError },
  ] = await Promise.all([
    db
      .from("profiles")
      .select("role, coach_requested, requested_professional_classification")
      .eq("id", claim.userId)
      .maybeSingle(),
    db.auth.admin.getUserById(claim.userId),
    db.from("coach_professional_capabilities").select("capability, source").eq("coach_id", claim.userId),
  ]);
  if (profileError || userError || capabilityError || !profile || !user?.user?.email) return null;
  const plan = applicantPlan(profile, capabilities ?? []);
  if (!plan) return null;
  // Once verified, the applicant signs in like everyone else.
  if (user.user.email_confirmed_at) return null;
  return { id: claim.userId, email: user.user.email, plan };
}

// Payment status always comes from the database rows the Stripe webhook/server sync writes (or an
// Admin test grant), never from the URL.
export async function coachMembershipStatus(accountId: string, plan: ProfessionalPlatformTier) {
  const [entitlement, billing] = await Promise.all([
    getPlatformEntitlement(accountId),
    getPlatformBillingState(accountId),
  ]);
  const paid = entitlement.ok && professionalTierCovers(entitlement.entitlement?.tier, plan);
  const state = billing.ok ? billing.state : null;
  const latest = state?.latestSubscription ?? null;
  return {
    ok: entitlement.ok && billing.ok,
    paid,
    cardFreeUntil: paid && entitlement.ok && entitlement.entitlement?.source === "invite"
      ? entitlement.entitlement.currentPeriodEnd : null,
    checkoutOpen: Boolean(!paid &&
      state?.checkoutAttempt?.tier === plan &&
        (!latest || ["canceled", "incomplete_expired"].includes(latest.status)),
    ),
    // A Stripe subscription that exists but isn't active needs the billing portal, not a new checkout.
    needsBillingAttention: Boolean(
      latest && !paid && !["canceled", "incomplete_expired"].includes(latest.status),
    ),
    // Another platform plan (for example Premium) is active: it has to end before professional
    // billing starts, so nobody pays twice.
    otherPlanActive: Boolean(
      state?.activeSubscription && !professionalTierCovers(state.activeSubscription.tier, plan),
    ),
  };
}
