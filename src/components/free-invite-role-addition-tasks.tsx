import Link from "next/link";
import { NutritionEducationApplicationForm } from "@/components/nutrition-education-application-form";
import { FreeInviteRoleAdditionFitnessButton } from "@/components/free-invite-role-addition-fitness-button";
import { T } from "@/i18n/t";
import type { FreeInviteRoleAddition } from "@/lib/free-invites";
import {
  requestFreeInviteFitnessAddition,
  submitFreeInviteNutritionAddition,
} from "@/app/(app)/profile/free-invite-role-actions";

function stateLabel(state: FreeInviteRoleAddition["state"]) {
  switch (state) {
    case "needs_applicant_input": return "Action needed";
    case "pending_review": return "Waiting for review";
    case "approved": return "Approved";
    case "rejected": return "Not approved";
    case "revoked": return "Request withdrawn";
  }
}

export function FreeInviteRoleAdditionTasks({
  additions,
  loadError,
}: {
  additions: FreeInviteRoleAddition[];
  loadError?: string;
}) {
  if (!loadError && additions.length === 0) return null;

  return (
    <section aria-labelledby="additional-professional-access" className="space-y-4 rounded-2xl border border-accent/50 bg-accent/5 p-5">
      <div>
        <h2 id="additional-professional-access" className="text-2xl font-semibold"><T>Additional professional access</T></h2>
        <p className="mt-1 max-w-2xl text-sm text-muted"><T>Your free plan addition does not approve professional capabilities. Complete the requested application and wait for the usual credential and admin review.</T></p>
      </div>
      {loadError ? (
        <p role="alert" className="text-sm text-danger">{loadError}</p>
      ) : (
        <ul className="space-y-4">
          {additions.map((addition) => {
            const retryable = addition.state === "needs_applicant_input" || addition.state === "rejected" || addition.state === "revoked";
            const nutrition = addition.missingCapability === "nutrition_education";
            const nutritionAction = submitFreeInviteNutritionAddition.bind(null, addition.inviteId);
            const fitnessAction = requestFreeInviteFitnessAddition.bind(null, addition.inviteId);
            return (
              <li key={addition.inviteId} className="space-y-3 rounded-xl border border-border bg-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold">
                    {nutrition ? <T>Nutrition education application</T> : <T>Coach capability request</T>}
                  </h3>
                  <span className="rounded-full border border-border px-3 py-1 text-xs font-semibold"><T>{stateLabel(addition.state)}</T></span>
                </div>
                {addition.reviewNote && <p className="whitespace-pre-line text-sm text-muted">{addition.reviewNote}</p>}
                {addition.state === "approved" ? (
                  <p role="status" className="text-sm text-success"><T>The additional capability has been approved.</T></p>
                ) : addition.state === "pending_review" ? (
                  <div className="space-y-2 text-sm text-muted">
                    <p><T>Your request is in the existing professional review process. Your free plan remains separate from capability approval.</T></p>
                    <Link href={nutrition ? "/profile/coach?tab=credentials" : "/profile/coach?tab=coach-credentials"} className="text-link">
                      <T>Open qualifications and credentials</T>
                    </Link>
                  </div>
                ) : retryable && nutrition ? (
                  <div className="space-y-3">
                    <p className="text-sm text-muted"><T>Choose your nutrition qualification and US state. This uses the existing education application and credential review.</T></p>
                    <NutritionEducationApplicationForm action={nutritionAction} />
                  </div>
                ) : retryable ? (
                  <div className="space-y-3">
                    <p className="text-sm text-muted"><T>Submit the missing coach capability for an explicit admin decision. This request does not approve your credentials or professional access.</T></p>
                    <FreeInviteRoleAdditionFitnessButton action={fitnessAction} />
                    <Link href="/profile/coach?tab=coach-credentials" className="block text-sm text-link"><T>Open coach profile and credentials</T></Link>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
