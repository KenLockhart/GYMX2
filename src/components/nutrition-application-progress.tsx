"use client";

import { useTr } from "@/i18n/t";
import { PROFESSIONAL_CLASSIFICATIONS, US_STATES } from "@/lib/credentials";
import type { OwnCredential } from "@/lib/credentials-server";
import {
  nutritionCredentialStep,
  type NutritionWorkspaceReview,
} from "@/lib/nutritionist-workspace";

const CREDENTIAL_STEP_TEXT = {
  missing: "GYMX2 can approve this application only after verifying a credential with this exact qualification and state. Add one below, then press Ask GYMX2 to verify.",
  unsent: "Your matching credential hasn't been sent for verification yet. Press Ask GYMX2 to verify on it below.",
  expired: "Your matching credential has expired. Update it below and ask GYMX2 to verify it again.",
  rejected: "GYMX2 couldn't verify your matching credential. Read the note on it below, update it and ask again.",
  sent: "Your matching credential is with GYMX2. Your application is reviewed once it's verified.",
} as const;

// What the application is for and what the Nutritionist still has to do, so "waiting for
// review" never hides a credential that can't be approved.
export function NutritionApplicationProgress({
  review,
  credentials,
}: {
  review: NutritionWorkspaceReview;
  credentials: OwnCredential[];
}) {
  const tr = useTr();
  const application = review.capability;
  if (!application) return null;
  const qualification = PROFESSIONAL_CLASSIFICATIONS.find((item) => item.value === application.classification)?.label
    ?? application.classification;
  const state = US_STATES.find((item) => item.value === application.jurisdiction_region)?.label
    ?? application.jurisdiction_region;
  const step = nutritionCredentialStep(application, credentials);
  const showStep = review.status !== "approved" && review.status !== "suspended" && step !== "no_application";
  const others = review.additionalPendingApplications;

  return (
    <div className="mt-2 space-y-2 text-sm">
      <p className="text-muted">
        {tr("Applied as {qualification} in {state}", { qualification: tr(qualification), state })}
      </p>
      {showStep && (
        <p role="status" className={step === "sent" ? "text-muted" : "rounded-xl border border-warning/40 bg-warning/5 p-3"}>
          {tr(CREDENTIAL_STEP_TEXT[step])}
        </p>
      )}
      {others > 0 && (
        <p className="text-muted">
          {tr(
            others === 1
              ? "You have 1 other open application, for another qualification or state. GYMX2 reviews each application separately."
              : "You have {count} other open applications, for other qualifications or states. GYMX2 reviews each application separately.",
            { count: others },
          )}
        </p>
      )}
    </div>
  );
}
