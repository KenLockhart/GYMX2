import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { NutritionMealPlanEditor } from "@/components/nutrition-meal-plans/meal-plan-editor";
import { requireAuthenticatedAccount } from "@/lib/auth";
import { loadOwnNutritionMealPlan } from "@/lib/nutrition-meal-plans-server";
import { canAuthorPrivateNutritionContent } from "@/lib/nutrition-authoring-server";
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
  const [canAuthor, data] = await Promise.all([
    canAuthorPrivateNutritionContent(profile.role),
    loadOwnNutritionMealPlan(id, profile.id),
  ]);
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
    <main className="mx-auto max-w-7xl">
      <NutritionMealPlanEditor
        key={`${data.plan.id}:${data.plan.revision}`}
        {...data}
        canAuthor={canAuthor}
        canSubmitTemplate={templateAuthoringAccess !== "none" && data.plan.is_template}
        templateAuthoringMode={templateAuthoringAccess}
        templateVersions={templateVersions}
      />
    </main>
  );
}
