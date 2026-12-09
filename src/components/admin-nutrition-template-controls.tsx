import { ActionForm, Field, FormStatus, SubmitButton } from "@/components/form-parts";
import {
  recallNutritionTemplateAction,
  reviewNutritionTemplateAction,
  stopNutritionTemplateAssignmentsAction,
} from "@/app/(app)/admin/nutrition-templates/actions";
import type { NutritionTemplateReviewStatus } from "@/lib/nutrition-plan-assignments";

export function AdminNutritionTemplateControls({
  versionId,
  reviewStatus,
  publishedByAuthor = false,
  assignmentStopped,
  recalled,
}: {
  versionId: string;
  reviewStatus: NutritionTemplateReviewStatus;
  publishedByAuthor?: boolean;
  assignmentStopped: boolean;
  recalled: boolean;
}) {
  return (
    <section className="space-y-5 rounded-2xl border border-border bg-surface p-5">
      {reviewStatus === "submitted" && !recalled && (
        <div className="space-y-4">
          <h2 className="text-xl font-semibold">Review this exact submitted version</h2>
          <ActionForm action={reviewNutritionTemplateAction} className="space-y-4">
            <input type="hidden" name="version_id" value={versionId} />
            <input type="hidden" name="decision" value="approve" />
            <label className="flex items-start gap-3 text-sm">
              <input className="mt-1 size-4 accent-accent" type="checkbox" name="general_education_confirmed" required />
              <span>I confirm this is general nutrition education, not individualized medical advice or treatment.</span>
            </label>
            <Field label="Optional review note" name="review_note" maxLength={500} />
            <SubmitButton pendingText="Saving…" className="btn-primary">Approve version</SubmitButton>
            <FormStatus />
          </ActionForm>
          <ActionForm action={reviewNutritionTemplateAction} className="space-y-4 border-t border-border pt-4">
            <input type="hidden" name="version_id" value={versionId} />
            <input type="hidden" name="decision" value="reject" />
            <Field label="Reason for rejection" name="review_note" maxLength={500} required />
            <SubmitButton pendingText="Saving…" className="btn-secondary">Reject version</SubmitButton>
            <FormStatus />
          </ActionForm>
        </div>
      )}
      {(reviewStatus !== "submitted" || recalled) && (
        <p className="text-sm text-muted">{recalled
          ? "This recalled version is no longer eligible for review."
          : publishedByAuthor
            ? "Its author published this version without Admin review. You can stop new assignments or recall it below."
            : "This version has already been reviewed. Its review decision cannot be changed here."}</p>
      )}

      {reviewStatus === "approved" && !assignmentStopped && !recalled && (
        <ActionForm action={stopNutritionTemplateAssignmentsAction} className="space-y-3 border-t border-border pt-5">
          <input type="hidden" name="version_id" value={versionId} />
          <h3 className="text-lg font-semibold">Stop new assignments</h3>
          <p className="text-sm text-muted">This one-way action leaves already assigned versions available to members.</p>
          <label className="flex items-start gap-3 text-sm">
            <input className="mt-1 size-4 accent-accent" type="checkbox" name="confirm_stop" required />
            <span>Stop future assignments for this approved version.</span>
          </label>
          <SubmitButton pendingText="Stopping…" className="btn-secondary">Stop new assignments</SubmitButton>
          <FormStatus />
        </ActionForm>
      )}

      {reviewStatus === "approved" && !recalled && (
        <ActionForm action={recallNutritionTemplateAction} className="space-y-3 border-t border-border pt-5">
          <input type="hidden" name="version_id" value={versionId} />
          <h3 className="text-lg font-semibold">Safety recall</h3>
          <p className="text-sm text-muted">Recall immediately hides this version from every assigned member. It cannot be undone.</p>
          <Field label="Reason for the safety recall" name="reason" maxLength={500} required />
          <label className="flex items-start gap-3 text-sm">
            <input className="mt-1 size-4 accent-accent" type="checkbox" name="confirm_recall" required />
            <span>I understand this recall cannot be reversed.</span>
          </label>
          <SubmitButton pendingText="Applying recall…" className="btn-secondary border-danger text-danger">Recall this version</SubmitButton>
          <FormStatus />
        </ActionForm>
      )}
      {recalled && <p className="border-t border-border pt-4 text-sm font-semibold text-danger">This version has been recalled. It cannot be restored.</p>}
    </section>
  );
}
