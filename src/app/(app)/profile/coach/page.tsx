import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CoachProfileEditor } from "@/components/coach-editor/editor";
import { PayoutSetupPanel } from "@/components/payout-setup-panel";
import { loadPayoutStatus } from "@/lib/payout-status-server";
import { getCoachActivation, requireCoachOnboarding } from "@/lib/auth";
import { loadDraft, signedCoachPhoto } from "@/lib/coach-profile-server";
import { loadOwnCredentials } from "@/lib/credentials-server";
import { createClient } from "@/lib/supabase/server";
import { T } from "@/i18n/t";
import { getTr } from "@/i18n/server";
import { NutritionistProfileWorkspace } from "@/components/nutritionist-profile-workspace";
import { loadNutritionistWorkspaceIdentity } from "@/lib/nutritionist-workspace-server";
import { nutritionWorkspaceReview, type NutritionWorkspaceCapability } from "@/lib/nutritionist-workspace";
import { getFreeInviteRoleAdditions } from "@/lib/free-invites";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr())("Your coach profile") };
}

export default async function CoachProfileEditorPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const tr = await getTr();
  const { profile } = await requireCoachOnboarding();
  const supabase = await createClient();
  const [draft, { data: published }] = await Promise.all([
    loadDraft(profile.id, profile.bio),
    supabase
      .from("coach_profiles_public")
      .select("coach_id")
      .eq("coach_id", profile.id)
      .maybeSingle(),
  ]);
  const [photoUrl, credentials, identity, capabilityResult, params, payoutStatus] = await Promise.all([
    signedCoachPhoto(profile.id, draft.photoPath),
    loadOwnCredentials(profile.id),
    loadNutritionistWorkspaceIdentity(profile.role, profile.id),
    supabase.from("coach_professional_capabilities")
      .select("id, coach_id, capability, classification, status, jurisdiction_country, jurisdiction_region, credential_id, credential_revision, review_note, source, created_at")
      .eq("coach_id", profile.id).eq("capability", "nutrition_education").order("created_at", { ascending: false }),
    searchParams,
    // Stripe is the source of truth, so the payout status is refreshed whenever the profile opens.
    loadPayoutStatus(profile.id, { refresh: true }),
  ]);
  const activation = await getCoachActivation(profile.id);
  const roleAdditionResult = identity.nutritionistOnly
    ? await getFreeInviteRoleAdditions()
    : null;
  const fitnessAdditionNeedsReview = Boolean(
    roleAdditionResult?.ok && roleAdditionResult.data.some((addition) =>
      addition.missingCapability === "fitness_training" && addition.state !== "approved",
    ),
  );
  const showFitnessCredentials = identity.nutritionistOnly &&
    fitnessAdditionNeedsReview && params.tab === "coach-credentials";
  if (identity.nutritionistOnly && params.tab === "payouts") redirect("/armory/payouts");
  if (identity.nutritionistOnly && !capabilityResult.error && !showFitnessCredentials) {
    const review = nutritionWorkspaceReview(
      (capabilityResult.data ?? []) as unknown as NutritionWorkspaceCapability[],
      profile.id,
      credentials,
    );
    return (
      <NutritionistProfileWorkspace
        coachId={profile.id}
        coachName={profile.display_name}
        initial={draft.draft}
        initialPhotoUrl={photoUrl}
        initialStatus={draft.status}
        reviewNote={draft.reviewNote}
        published={Boolean(published)}
        initialCredentials={credentials}
        review={review}
        initialTab={params.tab === "credentials" ? "credentials" : "profile"}
        selfPublish={activation ? { activated: Boolean(activation.activated_at) } : undefined}
      />
    );
  }
  return (
    <>
      {showFitnessCredentials && (
        <p role="status" className="mb-6 rounded-lg border border-accent bg-surface p-4 text-sm">
          <T>Your nutrition profile is already set up. Use the qualifications section to add or update Coach credentials for the separate capability review.</T>
        </p>
      )}
      {activation && !activation.activated_at && (
        <p role="status" className="mb-6 rounded-lg border border-accent bg-surface p-4 text-sm">
          <T>Coach onboarding: complete your profile, services and professional details, then choose Finish onboarding and go live. Credentials are optional and are reviewed separately; you can add them now or later.</T>{" "}
          <Link href="/join" className="text-link">
            <T>Back to your registration checklist</T>
          </Link>
        </p>
      )}
      <nav
        aria-label={tr("Coach profile tools")}
        className="mb-6 flex flex-wrap gap-2 text-sm"
      >
        <Link href="/profile/coach/reviews" className="btn-secondary px-4 py-2">
          <T>Your reviews</T>
        </Link>
        <Link href="/calendar/intros" className="btn-secondary px-4 py-2">
          <T>Intro times</T>
        </Link>
      </nav>
      <CoachProfileEditor
        coachId={profile.id}
        coachName={profile.display_name}
        initial={draft.draft}
        initialPhotoUrl={photoUrl}
        initialStatus={draft.status}
        reviewNote={draft.reviewNote}
        published={Boolean(published)}
        initialCredentials={credentials}
        payouts={<PayoutSetupPanel status={payoutStatus} returnTo="profile" />}
        payoutsReady={payoutStatus?.charges_enabled === true}
        initialStep={params.tab === "coach-credentials" ? "credentials" : params.tab}
        selfPublish={activation ? { activated: Boolean(activation.activated_at) } : undefined}
      />
    </>
  );
}
