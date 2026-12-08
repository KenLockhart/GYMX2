import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { loadAdminNutritionPlanReviews } from "@/lib/nutrition-plan-assignments-server";
import type { AdminNutritionTemplateFilter } from "@/lib/nutrition-plan-assignments";
import { NutritionTestResourceNotice } from "@/components/nutrition-test-resource-notice";

export const metadata: Metadata = { title: "Nutrition template review" };

const filters: AdminNutritionTemplateFilter[] = ["submitted", "published", "approved", "rejected"];
const FILTER_LABELS: Record<AdminNutritionTemplateFilter, string> = {
  submitted: "Submitted",
  published: "Published by authors",
  approved: "Approved by Admin",
  rejected: "Rejected",
};

export default async function AdminNutritionTemplatesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  await requireAdmin();
  const query = await searchParams;
  const status = filters.includes(query.status as AdminNutritionTemplateFilter)
    ? query.status as AdminNutritionTemplateFilter
    : "submitted";
  if (query.status && query.status !== status) redirect("/admin/nutrition-templates?status=submitted");
  const items = await loadAdminNutritionPlanReviews(status);

  return (
    <main className="mx-auto max-w-6xl space-y-7">
      <header className="space-y-3">
        <p className="text-xs font-bold uppercase tracking-widest text-accent">Admin review only</p>
        <h1 className="text-4xl sm:text-5xl">Nutrition template review</h1>
        <p className="max-w-3xl text-muted">Verified Nutritionists publish general-education plans to their own linked members without review. Check what they published, and stop or recall a version if needed. Test-lane versions still come here for review. Admins do not create templates or approve their own content.</p>
      </header>
      <nav aria-label="Review status" className="flex flex-wrap gap-2">
        {filters.map((filter) => (
          <Link key={filter} aria-current={status === filter ? "page" : undefined} className={status === filter ? "btn-primary" : "btn-secondary"} href={`/admin/nutrition-templates?status=${filter}`}>
            {FILTER_LABELS[filter]}
          </Link>
        ))}
      </nav>
      {items.length === 0 ? (
        <p className="rounded-2xl border border-border bg-surface p-6 text-sm text-muted">There are no nutrition template versions in {FILTER_LABELS[status]}.</p>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => (
            <li key={item.version_id} className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border bg-surface p-5">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-accent">{status === "published" ? "published by author" : item.review_status} · {item.duration_days} days</p>
                <h2 className="mt-1 text-xl font-semibold">{item.title}</h2>
                <p className="mt-1 text-sm text-muted">Submitted by {item.author_attribution}</p>
                {item.is_test_resource && <div className="mt-3"><NutritionTestResourceNotice isTestResource /></div>}
                {item.assignment_stopped && <p className="mt-1 text-xs text-muted">New assignments stopped</p>}
                {item.recalled && <p className="mt-1 text-xs font-semibold text-danger">Safety recalled</p>}
              </div>
              <Link className="btn-secondary" href={`/admin/nutrition-templates/${item.version_id}`}>Open version</Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
