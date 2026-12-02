import "server-only";
import { redirect } from "next/navigation";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { getPlatformEntitlement } from "@/lib/platform-membership-server";
import type { Profile } from "@/lib/types";
import { readMyTrackingPreferences } from "@/lib/profile-read-server";

export const getCurrentAccount = cache(async () => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

  const { data: profile, error } = await supabase
    .from("profiles")
    .select(
      "id, role, display_name, bio, coach_requested, requested_professional_classification, requested_professional_region, instagram_url, tiktok_url, youtube_url, x_url, website_url, email_updates, join_mode, goals, experience, focus, onboarded_at, specialties, public_slug, public_page, locale, created_at, updated_at",
    )
    .eq("id", user.id)
    .maybeSingle<Omit<Profile, "share_tracking" | "protein_target_g" | "calorie_target">>();

  if (error) throw new Error("Could not load account profile.");
  if (!profile) return null;
  const trackingPreferences = await readMyTrackingPreferences(supabase);
  return {
    email: user.email ?? "",
    profile: { ...profile, ...trackingPreferences },
  };
});

// Use this only for the app shell, the membership flow, account/privacy/export/deletion, billing
// management, My Purchases, and an owned paid download. Member features use requireAccount below.
export async function requireAuthenticatedAccount() {
  const account = await getCurrentAccount();
  if (!account) redirect("/login");
  return account;
}

export async function requireAccount() {
  const account = await requireAuthenticatedAccount();
  if (account.profile.role === "member") {
    const access = await getPlatformEntitlement(account.profile.id);
    if (!access.ok) redirect("/membership?issue=check");
    if (!access.entitlement) redirect("/membership?issue=required");
  }
  return account;
}

export async function requireCoach() {
  const account = await requireAccount();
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
