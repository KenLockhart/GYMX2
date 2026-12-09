"use client";

import Link from "next/link";
import { useState } from "react";
import { CoachProfileEditor } from "@/components/coach-editor/editor";
import { CredentialsStep } from "@/components/coach-editor/credentials-step";
import { NutritionApplicationProgress } from "@/components/nutrition-application-progress";
import { NutritionEducationApplicationForm } from "@/components/nutrition-education-application-form";
import type { CoachDraft } from "@/lib/coach-draft";
import type { OwnCredential } from "@/lib/credentials-server";
import type { NutritionWorkspaceReview } from "@/lib/nutritionist-workspace";
import { T } from "@/i18n/t";

export function NutritionistProfileWorkspace({
  coachId,
  coachName,
  initial,
  initialPhotoUrl,
  initialStatus,
  reviewNote,
  published,
  initialCredentials,
  review,
  initialTab,
  selfPublish,
}: {
  coachId: string;
  coachName: string;
  initial: CoachDraft;
  initialPhotoUrl: string | null;
  initialStatus: "draft" | "submitted" | "approved" | "changes_requested";
  reviewNote: string;
  published: boolean;
  initialCredentials: OwnCredential[];
  review: NutritionWorkspaceReview;
  initialTab: "profile" | "credentials";
  // A self-registered Nutritionist activates and publishes from the editor (no Admin review).
  selfPublish?: { activated: boolean };
}) {
  const [active, setActive] = useState(initialTab);
  const [credentials, setCredentials] = useState(initialCredentials);

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <header className="space-y-2">
        <p className="text-xs font-bold uppercase tracking-widest text-accent"><T>Nutritionist workspace</T></p>
        <h1 className="text-4xl font-semibold sm:text-5xl"><T>My profile</T></h1>
        <p className="max-w-3xl text-sm text-muted"><T>Manage what people see on your profile and the separate nutrition education credential application.</T></p>
        {selfPublish && !selfPublish.activated && (
          <p role="status" className="rounded-lg border border-accent bg-surface p-4 text-sm">
            <T>Onboarding: complete your public profile, then choose Finish onboarding and go live. Your account activates and your profile is published straight away. Nutrition tools unlock separately, when GYMX2 approves a credential for your US state.</T>{" "}
            <Link href="/join" className="text-link"><T>Back to your registration checklist</T></Link>
          </p>
        )}
      </header>
      <div role="tablist" aria-label="Profile sections" className="flex flex-wrap gap-2 border-b border-border pb-3">
        <button
          type="button"
          role="tab"
          aria-selected={active === "profile"}
          aria-controls="nutritionist-profile-panel"
          onClick={() => setActive("profile")}
          className={`min-h-11 rounded-full border px-4 py-2 text-sm font-semibold ${active === "profile" ? "border-accent bg-accent text-accent-foreground" : "border-border hover:border-accent"}`}
        ><T>Public profile</T></button>
        <button
          type="button"
          role="tab"
          aria-selected={active === "credentials"}
          aria-controls="nutritionist-profile-panel"
          onClick={() => setActive("credentials")}
          className={`min-h-11 rounded-full border px-4 py-2 text-sm font-semibold ${active === "credentials" ? "border-accent bg-accent text-accent-foreground" : "border-border hover:border-accent"}`}
        ><T>Credentials and application</T></button>
      </div>
      <div id="nutritionist-profile-panel" role="tabpanel" className="min-w-0">
        {active === "profile" ? (
          <CoachProfileEditor
            coachId={coachId}
            coachName={coachName}
            initial={initial}
            initialPhotoUrl={initialPhotoUrl}
            initialStatus={initialStatus}
            reviewNote={reviewNote}
            published={published}
            initialCredentials={credentials}
            hideCredentialStep
            title="Your public profile"
            selfPublish={selfPublish}
          />
        ) : (
          <div className="space-y-6">
            <section className="rounded-2xl border border-border bg-surface p-5">
              <h2 className="text-2xl font-semibold"><T>Nutrition application status</T></h2>
              <p className="mt-2 font-semibold">
                <T>{review.status === "approved" ? "Approved for general nutrition education" : review.status === "needs_info" ? "More information requested" : review.status === "suspended" ? "Publishing permission suspended" : review.status === "rejected" ? "Application not approved" : review.status === "authorization_unavailable" ? "Approved qualification needs updating" : "Waiting for GYMX2 review"}</T>
              </p>
              <NutritionApplicationProgress review={review} credentials={credentials} />
              {review.capability?.review_note && <p className="mt-2 whitespace-pre-line text-sm text-muted">{review.capability.review_note}</p>}
              {review.credentialOutOfDate && <p className="mt-2 text-sm text-muted"><T>Your approved qualification is no longer current. Update the matching credential and request review again.</T></p>}
              <p className="mt-3 text-xs leading-5 text-muted"><T>This review is separate from coach profile publication. Approval permits general education publishing only; it does not unlock individualized coaching, clinical services or member meal assignments. You see a member&apos;s health information only when that member shares their intake with you.</T></p>
            </section>
            <section className="space-y-4 rounded-2xl border border-border bg-surface p-5">
              <div>
                <h2 className="text-2xl font-semibold"><T>My qualifications</T></h2>
                <p className="mt-1 text-sm text-muted"><T>Credentials are private. GYMX2 reviews them and checks exact classification and state before approving the separate education application.</T></p>
              </div>
              <CredentialsStep
                credentials={credentials}
                onChange={setCredentials}
                defaults={{
                  professionalClassification: review.capability?.classification ?? "nutritionist",
                  jurisdictionRegion: review.capability?.jurisdiction_region ?? "",
                }}
              />
            </section>
            <section className="space-y-4 rounded-2xl border border-border bg-surface p-5">
              <div>
                <h2 className="text-2xl font-semibold"><T>Education application</T></h2>
                <p className="text-sm text-muted"><T>Request or update the qualification classification and US state for general education publication.</T></p>
              </div>
              <NutritionEducationApplicationForm />
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
