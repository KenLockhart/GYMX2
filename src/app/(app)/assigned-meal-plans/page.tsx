import type { Metadata } from "next";
import Link from "next/link";
import { requireAccount } from "@/lib/auth";
import { loadMyAssignedNutritionPlans } from "@/lib/nutrition-plan-assignments-server";
import { NutritionTestResourceNotice } from "@/components/nutrition-test-resource-notice";
import { T } from "@/i18n/t";

export const metadata: Metadata = { title: "Assigned meal plans" };

export default async function AssignedMealPlansPage() {
  await requireAccount();
  const assignments = await loadMyAssignedNutritionPlans();

  return (
    <div className="mx-auto max-w-5xl space-y-7">
      <header className="space-y-3">
        <p className="text-xs font-bold uppercase tracking-widest text-accent"><T>Member resources</T></p>
        <h1 className="text-4xl sm:text-5xl"><T>Assigned meal plans</T></h1>
        <p className="max-w-3xl text-muted"><T>These are fixed nutrition education versions assigned to your account. Test-only resources are limited to the authorized test scope and do not indicate verified professional credentials. They are separate from your personal food and water journal.</T></p>
        <Link className="btn-secondary inline-flex" href="/nutrition-journal"><T>Open your private food and water journal</T></Link>
      </header>
      {assignments.length === 0 ? (
        <p className="rounded-2xl border border-border bg-surface p-6 text-sm text-muted"><T>When a linked nutrition professional sends you a meal plan, it will appear here.</T></p>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {assignments.map((assignment) => (
            <li key={assignment.assignment_id} className="space-y-3 rounded-2xl border border-border bg-surface p-5">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-accent"><T vars={{ days: assignment.duration_days }}>{"{days} days"}</T>{assignment.recalled && <> · <T>recalled</T></>}</p>
                <h2 className="mt-1 text-xl font-semibold">{assignment.title}</h2>
                <p className="mt-1 text-sm text-muted"><T vars={{ name: assignment.author_attribution }}>{"Shared by {name}"}</T></p>
                {assignment.is_test_resource && <div className="mt-3"><NutritionTestResourceNotice isTestResource /></div>}
                <p className="mt-1 text-xs text-muted"><T vars={{ date: new Date(assignment.assigned_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" }) }}>{"Assigned {date}"}</T></p>
              </div>
              <Link className="btn-secondary inline-flex" href={`/assigned-meal-plans/${assignment.assignment_id}`}><T>View plan status</T></Link>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted"><T>Assigned content is general nutrition education, not individualized medical advice or treatment.</T></p>
    </div>
  );
}
