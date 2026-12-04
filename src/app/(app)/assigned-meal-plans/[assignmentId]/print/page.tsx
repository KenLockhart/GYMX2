import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/nutrition-meal-plans/print-button";
import { NutritionPlanTemplateSnapshotView } from "@/components/nutrition-plan-template-snapshot";
import { NutritionTestResourceNotice } from "@/components/nutrition-test-resource-notice";
import { requireAccount } from "@/lib/auth";
import { loadMyAssignedNutritionPlan } from "@/lib/nutrition-plan-assignments-server";
import { visibleAssignedPlanSnapshot } from "@/lib/nutrition-plan-assignment-ui";

export const metadata: Metadata = { title: "Print assigned meal plan" };

export default async function AssignedMealPlanPrintPage({
  params,
}: {
  params: Promise<{ assignmentId: string }>;
}) {
  await requireAccount();
  const { assignmentId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(assignmentId)) notFound();
  const plan = await loadMyAssignedNutritionPlan(assignmentId);
  if (!plan) notFound();
  const snapshot = visibleAssignedPlanSnapshot(plan);
  if (!snapshot) notFound();

  return (
    <main className="mx-auto max-w-5xl space-y-5 bg-white p-5 text-black sm:p-10 print:max-w-none print:p-0">
      <div className="flex items-center justify-between gap-3 print:hidden">
        <Link className="text-link" href={`/assigned-meal-plans/${assignmentId}`}>Back to assigned plan</Link>
        <PrintButton />
      </div>
      <header className="border-b border-gray-300 pb-4">
        <p className="text-sm uppercase tracking-wider">GYMX2 · assigned nutrition education</p>
        <h1 className="mt-2 text-3xl font-bold">{plan.title}</h1>
        <p className="mt-1 text-sm">Shared by {plan.author_attribution} · {plan.duration_days} days</p>
        {plan.is_test_resource && <div className="mt-3"><NutritionTestResourceNotice isTestResource /></div>}
      </header>
      <NutritionPlanTemplateSnapshotView snapshot={snapshot} />
    </main>
  );
}
