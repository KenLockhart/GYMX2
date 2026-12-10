import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { NutritionEducationApplicationForm } from "@/components/nutrition-education-application-form";
import { getCoachActivation, requireCoach } from "@/lib/auth";
import {
  isCurrentNutritionCapability,
  PROFESSIONAL_CLASSIFICATIONS,
} from "@/lib/credentials";
import { loadOwnCredentials } from "@/lib/credentials-server";
import { createClient } from "@/lib/supabase/server";
import { T } from "@/i18n/t";
import { loadNutritionistWorkspaceIdentity } from "@/lib/nutritionist-workspace-server";
import { getPlatformBillingState, reconcilePlatformMembership } from "@/lib/platform-membership-server";
import { NutritionUpgradeStatus } from "../membership/upgrade/nutrition-upgrade-status";

export const metadata: Metadata = { title: "Nutrition professional profile" };

type Capability = {
  id: string;
  coach_id: string;
  classification: string;
  status: "requested" | "needs_info" | "approved" | "rejected" | "revoked";
  jurisdiction_country: string | null;
  jurisdiction_region: string;
  credential_id: string | null;
  credential_revision: number | null;
  review_note: string;
};

export default async function NutritionProfessionalPage({
  searchParams,
}: {
  searchParams: Promise<{ upgrade?: string | string[] }>;
}) {
  const { profile } = await requireCoach();
  if ((await loadNutritionistWorkspaceIdentity(profile.role, profile.id)).nutritionistOnly)
    redirect("/profile/coach?tab=credentials");

  // The return marker only requests the existing Stripe reconciliation. The signed-in account ID,
  // current Stripe price and paid-invoice validator remain authoritative for any entitlement.
  const params = await searchParams;
  if (params.upgrade === "returned") {
    await reconcilePlatformMembership(profile.id).catch(() => false);
  }

  const supabase = await createClient();
  const [{ data }, credentials, activation, billing] = await Promise.all([
    supabase
      .from("coach_professional_capabilities")
      .select("id, coach_id, classification, status, jurisdiction_country, jurisdiction_region, credential_id, credential_revision, review_note")
      .eq("coach_id", profile.id)
      .eq("capability", "nutrition_education")
      .order("created_at", { ascending: false }),
    loadOwnCredentials(profile.id),
    getCoachActivation(profile.id),
    getPlatformBillingState(profile.id),
  ]);
  const applications = (data ?? []) as unknown as Capability[];
  const today = new Date().toISOString().slice(0, 10);
  const currentCredentialById = new Map(credentials.map((credential) => [credential.id, credential]));

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <header className="space-y-2">
        <p className="text-xs font-bold uppercase tracking-widest text-accent">Professional tools</p>
        <h1 className="text-4xl sm:text-5xl"><T>Nutrition education profile</T></h1>
        <p className="max-w-2xl text-muted">
          <T>Apply to publish general nutrition education, including general meal plans you send to your own linked members once approved. This status does not authorize individualized nutrition coaching or clinical nutrition services. You see a member&apos;s health information only when that member shares their intake with you.</T>
        </p>
      </header>

      <NutritionUpgradeStatus
        activation={activation}
        billing={billing}
        upgradeReturned={params.upgrade === "returned"}
      />

      <section className="space-y-3 rounded-2xl border border-border bg-surface p-5">
        <h2 className="text-2xl"><T>Applications and approvals</T></h2>
        {applications.length === 0 ? (
          <p className="text-sm text-muted"><T>No nutrition education application yet.</T></p>
        ) : (
          <ul className="space-y-3">
            {applications.map((application) => {
              const credential = application.credential_id
                ? currentCredentialById.get(application.credential_id)
                : undefined;
              const currentlyApproved = isCurrentNutritionCapability(
                {
                  coachId: application.coach_id,
                  classification: application.classification,
                  status: application.status,
                  jurisdictionCountry: application.jurisdiction_country,
                  jurisdictionRegion: application.jurisdiction_region,
                  credentialId: application.credential_id,
                  credentialRevision: application.credential_revision,
                },
                credential && {
                  id: credential.id,
                  coachId: profile.id,
                  professionalClassification: credential.professionalClassification,
                  jurisdictionCountry: credential.jurisdictionCountry,
                  jurisdictionRegion: credential.jurisdictionRegion,
                  authorizationRevision: credential.authorizationRevision,
                  status: credential.status,
                  expiresOn: credential.expiresOn,
                },
                today,
              );
              const label = PROFESSIONAL_CLASSIFICATIONS.find((item) => item.value === application.classification)?.label ?? application.classification;
              return (
                <li key={application.id} className="rounded-xl border border-border p-4">
                  <p className="font-semibold">{label} · {application.jurisdiction_region}, US</p>
                  <p className="text-sm text-muted">
                    {currentlyApproved
                      ? <T>Credential approved for general nutrition education</T>
                      : application.status === "approved"
                        ? "Credential is no longer current; submit for review again"
                        : application.status === "requested"
                          ? "Waiting for GYMX2 review"
                          : application.status === "needs_info"
                            ? "GYMX2 requested more information"
                          : application.status === "rejected"
                            ? "Not approved"
                            : "Credential or capability changed; apply again for review"}
                  </p>
                  {application.review_note && <p className="mt-2 text-sm">{application.review_note}</p>}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="space-y-3 rounded-2xl border border-border bg-surface p-5">
        <h2 className="text-2xl"><T>Request an education classification</T></h2>
        <NutritionEducationApplicationForm />
        <Link href="/profile/coach" className="text-link text-sm">
          <T>Add or update your private qualification record</T>
        </Link>
      </section>

      <p className="rounded-xl border border-border p-4 text-sm text-muted">
        <T>Only an administrator can approve a capability, after reviewing a matching current credential for the selected US state. Coach profile publication is reviewed separately and remains available to signed-in members only.</T>
      </p>
    </div>
  );
}
