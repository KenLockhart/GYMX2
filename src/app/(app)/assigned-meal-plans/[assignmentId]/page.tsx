import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { NutritionPlanTemplateSnapshotView } from "@/components/nutrition-plan-template-snapshot";
import { NutritionResourceCountryForm } from "@/components/nutrition-resource-country-form";
import { NutritionTestResourceNotice } from "@/components/nutrition-test-resource-notice";
import { requireAccount } from "@/lib/auth";
import { loadMyAssignedNutritionPlan } from "@/lib/nutrition-plan-assignments-server";
import { visibleAssignedPlanSnapshot } from "@/lib/nutrition-plan-assignment-ui";

export const metadata: Metadata = { title: "Assigned meal plan" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function AssignedMealPlanDetailPage({
  params,
}: {
  params: Promise<{ assignmentId: string }>;
}) {
  await requireAccount();
  const { assignmentId } = await params;
  if (!UUID.test(assignmentId)) notFound();
  const plan = await loadMyAssignedNutritionPlan(assignmentId);
  if (!plan) notFound();
  const snapshot = visibleAssignedPlanSnapshot(plan);

  return (
    <main className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link className="text-link" href="/assigned-meal-plans">← Assigned meal plans</Link>
        {snapshot && <Link className="btn-secondary" href={`/assigned-meal-plans/${assignmentId}/print`}>Print this plan</Link>}
      </div>
      <header className="rounded-2xl border border-border bg-surface p-5">
        <p className="text-xs font-bold uppercase tracking-widest text-accent">Fixed reviewed version · {plan.duration_days} days</p>
        <h1 className="mt-2 text-3xl font-semibold">{plan.title}</h1>
        <p className="mt-1 text-sm text-muted">Shared by {plan.author_attribution}</p>
        {plan.is_test_resource && <div className="mt-3"><NutritionTestResourceNotice isTestResource /></div>}
      </header>

      {snapshot ? (
        <NutritionPlanTemplateSnapshotView snapshot={snapshot} />
      ) : (
        <section role="status" className="space-y-3 rounded-2xl border border-border bg-surface p-5">
          <h2 className="text-xl font-semibold">Plan content is unavailable</h2>
          {plan.access_state === "membership_required" && <p className="text-sm text-muted">An active GYMX2 membership is required to view this assigned resource. Your assignment is saved; return after restoring membership access.</p>}
          {plan.access_state === "country_required" && <p className="text-sm text-muted">Choose your country before viewing this resource. You can update this choice later.</p>}
          {plan.access_state === "country_unavailable" && <p className="text-sm text-muted">This resource is not currently available for the country choice on your account.</p>}
          {plan.access_state === "recalled" && <p className="text-sm text-muted">An administrator has applied a safety recall. This version is hidden and cannot be restored.</p>}
          {!['membership_required', 'country_required', 'country_unavailable', 'recalled'].includes(plan.access_state) && <p className="text-sm text-muted">Refresh the page or contact support if this continues.</p>}
        </section>
      )}
      {plan.access_state !== "recalled" && plan.country_state !== "not_set" && plan.country_state !== "unknown" && (
        <details className="rounded-xl border border-border bg-surface p-4">
          <summary className="cursor-pointer text-sm font-semibold">Update your country availability choice</summary>
          <div className="mt-4"><NutritionResourceCountryForm assignmentId={plan.assignment_id} currentCountry={plan.country_state} /></div>
        </details>
      )}
      {plan.access_state !== "recalled" && (plan.country_state === "not_set" || plan.country_state === "unknown") && (
        <NutritionResourceCountryForm assignmentId={plan.assignment_id} currentCountry={plan.country_state} />
      )}
    </main>
  );
}
