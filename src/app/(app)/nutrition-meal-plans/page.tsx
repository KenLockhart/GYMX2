import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm, Field, FormStatus, SubmitButton } from "@/components/form-parts";
import { PlanCatalogControls } from "@/components/nutrition-meal-plans/plan-catalog-controls";
import { requireAuthenticatedAccount } from "@/lib/auth";
import { loadOwnNutritionMealPlans } from "@/lib/nutrition-meal-plans-server";
import { createNutritionMealPlan } from "./actions";
import { NutritionWorkspaceTabs } from "@/components/nutrition-workspace-tabs";
import {
  canAuthorPrivateNutritionContent,
  canManagePrivateNutritionDrafts,
} from "@/lib/nutrition-authoring-server";

export const metadata: Metadata = { title: "Private meal plans" };

export default async function NutritionMealPlansPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const { profile } = await requireAuthenticatedAccount();
  const [canDraft, canAuthor] = await Promise.all([
    canManagePrivateNutritionDrafts(profile.role),
    canAuthorPrivateNutritionContent(profile.role),
  ]);
  const query = await searchParams;
  const requestedPage = Number(query.page ?? 0);
  const page = Number.isInteger(requestedPage) && requestedPage >= 0 ? requestedPage : 0;
  const { plans, recipes, total, pageSize } = await loadOwnNutritionMealPlans(profile.id, page);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <header className="space-y-3">
        <p className="text-xs font-bold uppercase tracking-widest text-accent">GYMX2 · Nutrition</p>
        <h1 className="text-4xl sm:text-5xl">Nutrition workspace</h1>
        <NutritionWorkspaceTabs active="plans" page={page} />
        <h2 className="pt-2 text-2xl font-semibold">My meal plans</h2>
        <p className="max-w-3xl text-muted">
          {canDraft
            ? "Build a daily, weekly, monthly, or custom plan from your own saved recipes. Your foods and recipes are available for your own plans as you work."
            : "Your existing private plans and grocery lists remain available to view. Creating or changing plan content is limited to approved, current nutrition professionals."}
        </p>
        <p className="max-w-3xl text-sm text-muted">Using your drafts in your own meal plans is separate from submitting a general education resource for review.</p>
        <Link className="inline-flex min-h-11 items-center text-sm font-semibold text-link" href="/nutrition-templates">General education review history</Link>
      </header>

      {canDraft ? <section className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,0.75fr)]">
        <div className="space-y-4 rounded-2xl border border-border bg-surface p-5 sm:p-6">
          <div>
            <h2 className="text-2xl">Start a plan</h2>
            <p className="mt-1 text-sm text-muted">Choose a duration, then add meals from your own saved recipe library.</p>
          </div>
          <ActionForm action={createNutritionMealPlan} className="grid gap-4 sm:grid-cols-2">
            <Field label="Plan name" name="title" maxLength={120} placeholder="A week of easy lunches" required />
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Duration</span>
              <select className="field-input" name="duration_preset" defaultValue="weekly">
                <option value="daily">Daily · 1 day</option>
                <option value="weekly">Weekly · 7 days</option>
                <option value="monthly">Monthly · 30 days</option>
                <option value="custom">Custom duration</option>
              </select>
            </label>
            <Field label="Custom duration in days" name="duration_days" type="number" min={1} max={366} defaultValue={7} required />
            <label className="flex items-center gap-3 text-sm sm:pt-7">
              <input className="size-4 accent-accent" type="checkbox" name="is_template" />
              Save this as a private template
            </label>
            <div className="flex items-center gap-3 sm:col-span-2">
              <SubmitButton pendingText="Creating…" className="btn-primary">Create plan</SubmitButton>
              <FormStatus />
            </div>
          </ActionForm>
        </div>

        <aside className="space-y-3 rounded-2xl border border-border bg-surface-muted p-5">
          <h2 className="text-xl">Your recipe library</h2>
          <p className="text-3xl font-semibold">{recipes.length.toLocaleString()}</p>
          <p className="text-sm text-muted">saved recipes available to add to a plan</p>
          {recipes.length === 0 && (
            <div className="rounded-xl border border-border bg-surface p-3 text-sm">
              <p>Save a recipe first, then return here to build your plan.</p>
              <Link className="mt-2 inline-flex min-h-11 items-center font-semibold text-link" href="/nutrition-studio?tab=recipes">Create a recipe</Link>
            </div>
          )}
        </aside>
      </section> : <p role="status" className="rounded-2xl border border-border bg-surface p-5 text-sm text-muted">
        Private plan creation and structural edits are unavailable for this account. Existing plans remain private to their owner; grocery checklist actions stay available.
      </p>}

      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-2xl">My meal plans</h2>
            <p className="text-sm text-muted">Private to your account, including when you are signed in with a professional or admin role.</p>
          </div>
          <p className="text-sm text-muted">{total.toLocaleString()} total</p>
        </div>
        {plans.length === 0 ? (
          <p className="rounded-2xl border border-border p-5 text-sm text-muted">Your meal plans will appear here.</p>
        ) : (
          <ul className="grid gap-4 md:grid-cols-2">
            {plans.map((plan) => (
              <li key={plan.id} className="space-y-4 rounded-2xl border border-border bg-surface p-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-accent">
                      {plan.is_template ? "Reusable draft" : "Draft"}
                    </p>
                    <h3 className="mt-1 text-xl font-semibold">
                      <Link className="text-link" href={`/nutrition-meal-plans/${plan.id}`}>{plan.title}</Link>
                    </h3>
                    <p className="mt-1 text-sm text-muted">{plan.duration_days} days · revision {plan.revision}</p>
                  </div>
                  <Link className="btn-secondary shrink-0" href={`/nutrition-meal-plans/${plan.id}`}>Open</Link>
                </div>
                <PlanCatalogControls planId={plan.id} title={plan.title} isTemplate={plan.is_template} canAuthor={canAuthor} />
              </li>
            ))}
          </ul>
        )}
        {pageCount > 1 && (
          <nav aria-label="Meal plan pages" className="flex items-center justify-between">
            {page > 0 ? <Link className="text-link" href={`/nutrition-meal-plans?page=${page - 1}`}>← Previous</Link> : <span />}
            <span className="text-sm text-muted">Page {Math.min(page + 1, pageCount)} of {pageCount}</span>
            {page + 1 < pageCount ? <Link className="text-link" href={`/nutrition-meal-plans?page=${page + 1}`}>Next →</Link> : <span />}
          </nav>
        )}
      </section>
    </div>
  );
}
