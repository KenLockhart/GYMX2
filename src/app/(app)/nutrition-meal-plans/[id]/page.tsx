import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { NutritionMealPlanEditor } from "@/components/nutrition-meal-plans/meal-plan-editor";
import { requireAuthenticatedAccount } from "@/lib/auth";
import { loadOwnNutritionMealPlan } from "@/lib/nutrition-meal-plans-server";
import { canAuthorPrivateNutritionContent } from "@/lib/nutrition-authoring-server";
import { loadOwnNutritionTemplateVersions } from "@/lib/nutrition-plan-assignments-server";

export const metadata: Metadata = { title: "Private meal plan" };

export default async function NutritionMealPlanPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { profile } = await requireAuthenticatedAccount();
  const canAuthor = await canAuthorPrivateNutritionContent(profile.role);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await loadOwnNutritionMealPlan(id, profile.id);
  const templateVersions = canAuthor && data.plan.is_template
    ? await loadOwnNutritionTemplateVersions(data.plan.id)
    : [];
  return (
    <main className="mx-auto max-w-7xl">
      <NutritionMealPlanEditor key={`${data.plan.id}:${data.plan.revision}`} {...data} canAuthor={canAuthor} templateVersions={templateVersions} />
    </main>
  );
}
