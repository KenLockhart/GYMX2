import "server-only";
import { redirect } from "next/navigation";
import { cache } from "react";
import { readRegistrationSession } from "@/lib/registration-session";
import { canOpenWorkspace } from "@/lib/registration-access";
import { createClient } from "@/lib/supabase/server";
import { getPlatformEntitlement } from "@/lib/platform-membership-server";
import {
  PROFESSIONAL_JOIN_PATH,
  type CoachActivationState,
  type ProfessionalPlan,
  applicantPlan,
} from "@/lib/coach-registration";
import type { Profile } from "@/lib/types";
import { readMyTrackingPreferences } from "@/lib/profile-read-server";

export const getCurrentAccount = cache(async () => {
  const session = await readRegistrationSession();
  if (!session || !canOpenWorkspace(session.access.state)) return null;
  const { user } = session;
  const supabase = await createClient();
  const { data: profile, error } = await supabase
    .from("profiles")
    .select(
      "id, role, display_name, bio, coach_requested, requested_professional_classification, requested_professional_region, instagram_url, tiktok_url, youtube_url, x_url, website_url, email_updates, join_mode, goals, experience, focus, onboarded_at, specialties, public_slug, public_page, locale, created_at, updated_at",
    )
    .eq("id", user.id)
    .maybeSingle<Omit<Profile, "share_tracking" | "protein_target_g" | "calorie_target">>();

  if (error) throw new Error("Could not load account profile.");
  if (!profile || (session.support && profile.id !== session.support.id)) return null;
  const trackingPreferences = await readMyTrackingPreferences(supabase);
  return {
    email: user.email ?? "",
    profile: { ...profile, ...trackingPreferences },
  };
});

// All application pages and actions require confirmed access, including account-only tools.
export async function requireAuthenticatedAccount() {
  const account = await getCurrentAccount();
  if (!account) {
    if (await readRegistrationSession()) redirect("/pending-payment");
    redirect("/login");
  }
  return account;
}

// A self-registered Coach's activation state (null for everyone else, including Coaches an Admin
// made before Coach self-registration existed).
export const getCoachActivation = cache(
  async (coachId: string): Promise<CoachActivationState | null> => {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("coach_activations")
      .select("plan, activated_at, onboarding_completed_at, membership_lapsed_at")
      .eq("coach_id", coachId)
      .maybeSingle<CoachActivationState>();
    if (error) {
      // Don't lock a working Coach out on a failed read; Coach registration re-checks it.
      console.error("coach activation lookup failed", error.code);
      return null;
    }
    return data ?? null;
  },
);

// The professional plan a signed-in Member-role applicant is registering for (null for everyone
// else). Only applicants pay a database read here.
export const getApplicantPlan = cache(
  async (profile: Profile): Promise<ProfessionalPlan | null> => {
    if (profile.role !== "member" || !profile.coach_requested) return null;
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("coach_professional_capabilities")
      .select("capability, source")
      .eq("coach_id", profile.id);
    // On a failed read the profile request alone still identifies a Coach applicant.
    if (error) console.error("applicant plan lookup failed", error.code);
    return applicantPlan(profile, error ? [] : (data ?? []));
  },
);

type AccountOptions = {
  // Coach onboarding pages (profile editor, credentials) are open before activation.
  allowCoachOnboarding?: boolean;
};

export async function requireAccount(options: AccountOptions = {}) {
  const account = await requireAuthenticatedAccount();
  // A professional applicant pays their plan in professional registration. They must never be sent
  // to the Member plan page.
  if (await getApplicantPlan(account.profile)) redirect(PROFESSIONAL_JOIN_PATH);
  if (account.profile.role === "coach" && !options.allowCoachOnboarding) {
    const activation = await getCoachActivation(account.profile.id);
    if (activation && !activation.activated_at) {
      // Owner support cannot visit /join because it also handles payments.
      // Show the existing onboarding screen without changing any permissions.
      const session = await readRegistrationSession();
      redirect(session?.support ? "/profile/coach" : PROFESSIONAL_JOIN_PATH);
    }
  }
  if (account.profile.role === "member") {
    const access = await getPlatformEntitlement(account.profile.id);
    if (!access.ok) redirect("/membership?issue=check");
    if (!access.entitlement) redirect("/membership?issue=required");
  }
  return account;
}

export async function requireCoach(options: AccountOptions = {}) {
  const account = await requireAccount(options);
  if (account.profile.role !== "coach") redirect("/dashboard");
  return account;
}

// Coach is an account role, while trainer access is a separately approved capability.
// Nutrition education alone must never unlock member health or coaching tools.
export async function hasTrainerCapability(coachId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("list_trainer_profiles");
  const trainerProfiles = data as Array<{ coach_id: string }> | null;
  return !error && (trainerProfiles ?? []).some((row) => row.coach_id === coachId);
}

// The Coach profile editor and credentials are part of onboarding, so they open before activation.
export function requireCoachOnboarding() {
  return requireCoach({ allowCoachOnboarding: true });
}

export async function requireTrainer() {
  const account = await requireCoach();
  if (!(await hasTrainerCapability(account.profile.id))) redirect("/nutrition");
  return account;
}

export async function requireAdmin() {
  const account = await requireAccount();
  if (account.profile.role !== "admin") redirect("/dashboard");
  return account;
}

// People who review reports: moderators (shared feed), coaches (their own community) and admins.
export async function requireModerator() {
  const account = await requireAccount();
  if (!["moderator", "coach", "admin"].includes(account.profile.role))
    redirect("/dashboard");
  return account;
}

// Coaches sell to their members; admins can add GYMX2's own items.
export async function requireCoachOrAdmin() {
  const account = await requireAccount();
  if (account.profile.role !== "coach" && account.profile.role !== "admin")
    redirect("/dashboard");
  return account;
}
