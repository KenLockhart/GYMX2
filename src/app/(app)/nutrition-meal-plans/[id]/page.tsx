import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AiDraftReviewPanel } from "@/components/nutrition-meal-plans/ai-draft-review";
import { NutritionMealPlanEditor } from "@/components/nutrition-meal-plans/meal-plan-editor";
import { loadMyAiDraftReview } from "@/lib/ai-agents-server";
import { requireAuthenticatedAccount } from "@/lib/auth";
import { loadOwnNutritionMealPlan } from "@/lib/nutrition-meal-plans-server";
import { todayKey } from "@/lib/reminders";
import { canManagePrivateNutritionDrafts } from "@/lib/nutrition-authoring-server";
import { loadMyNutritionJournalMealCompletions } from "@/lib/nutrition-journal-meal-plan-server";
import { MealJournalSection } from "../../assigned-meal-plans/meal-journal-controls";
import type { NutritionTemplateAuthoringAccess, NutritionTemplateVersionStatus } from "@/lib/nutrition-plan-assignments";
import {
  loadNutritionTemplateAuthoringAccess,
  loadOwnNutritionTemplateVersions,
} from "@/lib/nutrition-plan-assignments-server";

export const metadata: Metadata = { title: "Private meal plan" };

export default async function NutritionMealPlanPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { profile } = await requireAuthenticatedAccount();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [canAuthor, data, aiReview] = await Promise.all([
    canManagePrivateNutritionDrafts(profile.role),
    loadOwnNutritionMealPlan(id, profile.id),
    loadMyAiDraftReview(id),
  ]);
  const occurrenceDate = todayKey(new Date());
  const completedKeys = await loadMyNutritionJournalMealCompletions({
    sourceKind: "personal",
    sourceId: id,
    sourceRevision: data.plan.revision,
  });
  let templateAuthoringAccess: NutritionTemplateAuthoringAccess = "none";
  let templateVersions: Pick<NutritionTemplateVersionStatus,
    "version_id" | "source_revision" | "review_status" | "assignment_stopped" | "recalled" | "is_test_resource">[] = [];
  if (data.plan.is_template) {
    const [access, versions] = await Promise.all([
      loadNutritionTemplateAuthoringAccess(),
      loadOwnNutritionTemplateVersions(data.plan.id),
    ]);
    templateAuthoringAccess = access;
    templateVersions = versions.map(({ version_id, source_revision, review_status, assignment_stopped, recalled, is_test_resource }) => ({
      version_id,
      source_revision,
      review_status,
      assignment_stopped,
      recalled,
      is_test_resource,
    }));
  }
  return (
    <div className="mx-auto max-w-7xl space-y-8">
      {data.meals.length > 0 && (
        <MealJournalSection
          sourceKind="personal"
          sourceId={id}
          sourceRevision={data.plan.revision}
          occurrenceDate={occurrenceDate}
          meals={data.meals.map((meal) => ({
            sourceMealId: meal.id,
            dayIndex: meal.day_index,
            mealSlot: meal.slot as "breakfast" | "lunch" | "dinner" | "snack" | "pre_workout" | "post_workout",
            mealPosition: meal.position,
            title: meal.recipe_snapshot.title,
          }))}
          completedKeys={completedKeys}
        />
      )}
      {aiReview && <AiDraftReviewPanel review={aiReview} />}
      <NutritionMealPlanEditor
        key={`${data.plan.id}:${data.plan.revision}`}
        {...data}
        canAuthor={canAuthor}
        canSubmitTemplate={templateAuthoringAccess !== "none" && data.plan.is_template}
        templateAuthoringMode={templateAuthoringAccess}
        templateVersions={templateVersions}
        aiDraft={Boolean(aiReview)}
      />
    </div>
  );
}
