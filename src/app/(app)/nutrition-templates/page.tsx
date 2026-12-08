import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireAuthenticatedAccount } from "@/lib/auth";
import { loadOwnNutritionMealPlans } from "@/lib/nutrition-meal-plans-server";
import {
  loadNutritionTemplateAuthoringAccess,
  loadMyNutritionTemplateAssignmentStatus,
} from "@/lib/nutrition-plan-assignments-server";
import { NutritionTestResourceNotice } from "@/components/nutrition-test-resource-notice";
import { NUTRITION_TEMPLATE_STATUS_LABELS } from "@/lib/nutrition-plan-assignments";

export const metadata: Metadata = { title: "Nutrition template workspace" };

export default async function NutritionTemplatesPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const account = await requireAuthenticatedAccount();
  const query = await searchParams;
  const requestedPage = Number(query.page ?? 0);
  const page = Number.isSafeInteger(requestedPage) && requestedPage >= 0 && requestedPage <= 10_000 ? requestedPage : 0;
  const [authoringAccess, { plans, total, pageSize }, versions] = await Promise.all([
    loadNutritionTemplateAuthoringAccess(),
    loadOwnNutritionMealPlans(account.profile.id, page),
    loadMyNutritionTemplateAssignmentStatus(),
  ]);
  const templates = plans.filter((plan) => plan.is_template);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  if (page >= pageCount && page > 0) redirect(`/nutrition-templates?page=${pageCount - 1}`);

  return (
    <main className="mx-auto max-w-6xl space-y-8">
      <header className="space-y-3">
        <p className="text-xs font-bold uppercase tracking-widest text-accent">Private template versions</p>
        <h1 className="text-4xl sm:text-5xl">Nutrition template workspace</h1>
        <p className="max-w-3xl text-muted">Your private source templates and submission history are owner-scoped. A current template permission is required to publish or assign versions; members cannot edit the content you send.</p>
        {authoringAccess === "none" && <p role="status" className="max-w-3xl rounded-xl border border-border bg-surface p-4 text-sm text-muted">This account has no current permission to submit or assign template versions. Your existing source and submission history remain available here.</p>}
        {authoringAccess === "test_only" && <p role="status" className="max-w-3xl rounded-xl border border-border bg-surface p-4 text-sm text-muted">Template actions are limited to the authorized test scope. Only resources explicitly marked as test-only receive the test label.</p>}
        <Link className="btn-secondary inline-flex" href="/nutrition-meal-plans">Open your private meal plans</Link>
      </header>

      <section className="space-y-4">
        <div>
          <h2 className="text-2xl font-semibold">Your private templates</h2>
          <p className="text-sm text-muted">Open a source to edit it or publish its current revision.</p>
        </div>
        {templates.length === 0 ? (
          <p className="rounded-2xl border border-border bg-surface p-6 text-sm text-muted">No private templates appear on this page. Browse the other plan pages or create a private template in your own meal-plan workspace.</p>
        ) : (
          <ul className="grid gap-4 md:grid-cols-2">
            {templates.map((plan) => (
              <li key={plan.id} className="flex items-start justify-between gap-4 rounded-2xl border border-border bg-surface p-5">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-accent">Private template</p>
                  <h3 className="mt-1 text-xl font-semibold"><Link className="text-link" href={`/nutrition-meal-plans/${plan.id}`}>{plan.title}</Link></h3>
                  <p className="mt-1 text-sm text-muted">{plan.duration_days} days · current revision {plan.revision}</p>
                </div>
                <Link className="btn-secondary shrink-0" href={`/nutrition-meal-plans/${plan.id}`}>Open source</Link>
              </li>
            ))}
          </ul>
        )}
        {pageCount > 1 && (
          <nav aria-label="Template source pages" className="flex items-center justify-between">
            {page > 0 ? <Link className="text-link" href={`/nutrition-templates?page=${page - 1}`}>← Previous</Link> : <span />}
            <span className="text-sm text-muted">Page {Math.min(page + 1, pageCount)} of {pageCount}</span>
            {page + 1 < pageCount ? <Link className="text-link" href={`/nutrition-templates?page=${page + 1}`}>Next →</Link> : <span />}
          </nav>
        )}
      </section>

      <section className="space-y-4">
        <div>
          <h2 className="text-2xl font-semibold">Published and submitted versions</h2>
          <p className="text-sm text-muted">Review status remains available even if you later archive or delete the source template.</p>
        </div>
        {versions.length === 0 ? (
          <p className="rounded-2xl border border-border bg-surface p-6 text-sm text-muted">You haven&apos;t published or submitted a template version yet.</p>
        ) : (
          <ul className="space-y-3">
            {versions.map((version) => (
              <li key={version.version_id} className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border bg-surface p-5">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-accent">Revision {version.source_revision} · {NUTRITION_TEMPLATE_STATUS_LABELS[version.review_status]}</p>
                  <h3 className="mt-1 text-lg font-semibold">{version.title}</h3>
                  {version.is_test_resource && <div className="mt-3"><NutritionTestResourceNotice isTestResource /></div>}
                  <p className="mt-1 text-sm text-muted">{version.assignment_count} member assignment{version.assignment_count === 1 ? "" : "s"}</p>
                  {version.assignment_stopped && <p className="mt-1 text-xs text-muted">New assignments stopped</p>}
                  {version.recalled && <p className="mt-1 text-xs font-semibold text-danger">Safety recalled</p>}
                  {version.review_note && <p className="mt-2 text-sm text-muted">Review note: {version.review_note}</p>}
                </div>
                <Link className="btn-secondary" href={`/nutrition-templates/${version.version_id}`}>Open fixed version</Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="rounded-xl border border-border bg-surface-muted p-4 text-xs text-muted">Template content is general education only, not individualized medical advice or treatment. Editing a source makes a new revision; members keep the version you sent them until you publish and send the new one.</p>
    </main>
  );
}
