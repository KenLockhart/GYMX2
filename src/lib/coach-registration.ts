// Professional registration journey (Coach, Nutritionist, or Coach + Nutritionist): choose the
// account type → pay that plan → verify email → onboarding → activation. Pure rules shared by the
// server pages, actions and tests.

import type { ProfessionalPlatformTier } from "@/lib/platform-memberships";

export type ProfessionalPlan = ProfessionalPlatformTier;

export const PROFESSIONAL_JOIN_PATH = "/join";

// The days a self-registered Coach stays in good standing after their membership lapses. From the
// next day their public profile is hidden until payment is current (owner decision, 2026-12-09).
export const COACH_LAPSE_GRACE_DAYS = 30;

type ApplicantProfile = {
  role: string;
  coach_requested: boolean;
  requested_professional_classification: string | null;
};

type CapabilityRequest = { capability: string; source: string };

// The plan a Member-role applicant pays for, or null when the account is not an applicant. Mirrors
// private.registration_plan: the disciplines requested at signup or in a nutrition application
// decide the plan (both = the combined plan); a Member who asked to coach from their profile has no
// such row and pays the Coach plan. A nutrition request without an application stays on the
// Admin-reviewed path.
export function applicantPlan(
  profile: ApplicantProfile,
  capabilities: readonly CapabilityRequest[],
): ProfessionalPlan | null {
  if (profile.role !== "member" || !profile.coach_requested) return null;
  const requested = capabilities.filter(
    (row) => row.source === "signup" || row.source === "nutrition_application",
  );
  const fitness = requested.some((row) => row.capability === "fitness_training");
  const nutrition = requested.some((row) => row.capability === "nutrition_education");
  if (fitness && nutrition) return "coach_nutritionist";
  if (nutrition) return "nutritionist";
  if (fitness) return "coach";
  return profile.requested_professional_classification === "fitness_trainer" ? "coach" : null;
}

// What each plan is called in registration copy.
export const PROFESSIONAL_PLAN_LABEL: Record<ProfessionalPlan, string> = {
  coach: "Coach",
  nutritionist: "Nutritionist",
  coach_nutritionist: "Coach + Nutritionist",
};

// Fitness coaching unlocks at activation; nutrition education always waits for an approved
// credential for the professional's state.
export function planIncludesNutrition(plan: ProfessionalPlan) {
  return plan === "nutritionist" || plan === "coach_nutritionist";
}

export type CoachActivationState = {
  plan?: ProfessionalPlan;
  activated_at: string | null;
  onboarding_completed_at: string | null;
  membership_lapsed_at: string | null;
};

export type CoachJoinStep =
  // Signed out with no registration in this browser: start at signup.
  | "signup"
  // Pay the Coach membership (Coach pricing only, never the Member plans).
  | "payment"
  // Paid; confirm the email address (signed out in the same browser).
  | "verify_email"
  // Paid and verified Member-role applicant: finish registration (becomes a Coach).
  | "register"
  // Registered Coach finishing their profile, services, professional details and credentials.
  | "onboarding"
  // Active Coach whose membership needs payment.
  | "billing"
  // Active and paid: go to the Coach dashboard.
  | "done"
  // Not part of Coach self-registration (Members, Admins, Coaches made by an Admin).
  | "not_applicant";

export function coachJoinStep(input: {
  signedIn: boolean;
  hasRegistrationClaim?: boolean;
  role?: string;
  applicant?: boolean;
  activation?: CoachActivationState | null;
  paid: boolean;
}): CoachJoinStep {
  if (!input.signedIn) {
    if (!input.hasRegistrationClaim) return "signup";
    return input.paid ? "verify_email" : "payment";
  }
  if (input.role === "member") {
    if (!input.applicant) return "not_applicant";
    return input.paid ? "register" : "payment";
  }
  if (input.role === "coach") {
    if (!input.activation) return "not_applicant";
    if (!input.activation.activated_at) return input.paid ? "onboarding" : "payment";
    return input.paid ? "done" : "billing";
  }
  return "not_applicant";
}

// When the public profile of a lapsed, self-registered Coach is hidden (mirrors the database rule).
export function coachProfileHiddenFrom(lapsedAt: string | null) {
  if (!lapsedAt) return null;
  const start = Date.parse(lapsedAt);
  if (!Number.isFinite(start)) return null;
  return new Date(start + COACH_LAPSE_GRACE_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

// What a self-registered Coach sees on their dashboard when the Coach membership has lapsed: the
// date their profile is (or was) hidden from members. Null when nothing needs attention.
export function coachMembershipNotice(
  activation: Pick<CoachActivationState, "membership_lapsed_at"> | null,
  now = new Date(),
) {
  const hiddenFrom = coachProfileHiddenFrom(activation?.membership_lapsed_at ?? null);
  if (!hiddenFrom) return null;
  return { hiddenFrom, hidden: now.getTime() >= Date.parse(hiddenFrom) };
}

export function isProfessionalAccountType(accountType: string) {
  return (
    accountType === "coach" || accountType === "nutritionist" || accountType === "coach_nutritionist"
  );
}

// Where a signup should continue. Professional applicants always go to professional registration
// so that email verification can never land them on the Member plan page.
export function signupNextPath(accountType: string, requestedNext: string) {
  if (isProfessionalAccountType(accountType)) return PROFESSIONAL_JOIN_PATH;
  return requestedNext;
}
