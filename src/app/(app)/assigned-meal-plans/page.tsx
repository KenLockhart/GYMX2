import type { Metadata } from "next";
import Link from "next/link";
import { requireAccount } from "@/lib/auth";
import { loadMyAssignedNutritionPlans } from "@/lib/nutrition-plan-assignments-server";
import { NutritionTestResourceNotice } from "@/components/nutrition-test-resource-notice";

export const metadata: Metadata = { title: "Assigned meal plans" };

export default async function AssignedMealPlansPage() {
  await requireAccount();
  const assignments = await loadMyAssignedNutritionPlans();

  return (
    <main className="mx-auto max-w-5xl space-y-7">
      <header className="space-y-3">
        <p className="text-xs font-bold uppercase tracking-widest text-accent">Member resources</p>
        <h1 className="text-4xl sm:text-5xl">Assigned meal plans</h1>
        <p className="max-w-3xl text-muted">These are fixed nutrition education versions assigned to your account. Test-only resources are limited to the authorized test scope and do not indicate verified professional credentials. They are separate from your personal food and water journal.</p>
        <Link className="btn-secondary inline-flex" href="/nutrition-journal">Open your private food and water journal</Link>
      </header>
      {assignments.length === 0 ? (
        <p className="rounded-2xl border border-border bg-surface p-6 text-sm text-muted">When a linked nutrition professional assigns a reviewed version, it will appear here.</p>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {assignments.map((assignment) => (
            <li key={assignment.assignment_id} className="space-y-3 rounded-2xl border border-border bg-surface p-5">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-accent">{assignment.duration_days} days{assignment.recalled ? " · recalled" : ""}</p>
                <h2 className="mt-1 text-xl font-semibold">{assignment.title}</h2>
                <p className="mt-1 text-sm text-muted">Shared by {assignment.author_attribution}</p>
                {assignment.is_test_resource && <div className="mt-3"><NutritionTestResourceNotice isTestResource /></div>}
                <p className="mt-1 text-xs text-muted">Assigned {new Date(assignment.assigned_at).toLocaleDateString()}</p>
              </div>
              <Link className="btn-secondary inline-flex" href={`/assigned-meal-plans/${assignment.assignment_id}`}>View plan status</Link>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted">Assigned content is general nutrition education, not individualized medical advice or treatment.</p>
    </main>
  );
}
