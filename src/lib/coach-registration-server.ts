import "server-only";
import { cookies } from "next/headers";
import { isCoachApplicant } from "@/lib/coach-registration";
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
// a Coach applicant whose email is not verified yet. Anything else returns null.
export async function readCoachRegistrationApplicant(): Promise<
  { id: string; email: string } | null
> {
  const store = await cookies();
  const claim = verifyCoachRegistrationToken(
    store.get(COACH_REGISTRATION_COOKIE)?.value,
    coachRegistrationSecret(),
  );
  if (!claim) return null;
  const db = createAdminClient();
  const [{ data: profile, error: profileError }, { data: user, error: userError }] =
    await Promise.all([
      db
        .from("profiles")
        .select("role, coach_requested, requested_professional_classification")
        .eq("id", claim.userId)
        .maybeSingle(),
      db.auth.admin.getUserById(claim.userId),
    ]);
  if (profileError || userError || !profile || !user?.user?.email) return null;
  if (!isCoachApplicant(profile)) return null;
  // Once verified, the applicant signs in like everyone else.
  if (user.user.email_confirmed_at) return null;
  return { id: claim.userId, email: user.user.email };
}

// Payment status always comes from the database rows the Stripe webhook/server sync writes (or an
// Admin test grant), never from the URL.
export async function coachMembershipStatus(
  accountId: string,
  plan: ProfessionalPlatformTier = "coach",
) {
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
    checkoutOpen: Boolean(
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
