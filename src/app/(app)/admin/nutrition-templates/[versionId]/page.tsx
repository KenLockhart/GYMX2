import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminNutritionTemplateControls } from "@/components/admin-nutrition-template-controls";
import { NutritionPlanTemplateSnapshotView } from "@/components/nutrition-plan-template-snapshot";
import { NutritionTestResourceNotice } from "@/components/nutrition-test-resource-notice";
import { requireAdmin } from "@/lib/auth";
import { loadAdminNutritionPlanReviewDetail } from "@/lib/nutrition-plan-assignments-server";

export const metadata: Metadata = { title: "Review nutrition template version" };

// The same tab names as the review list, so the back link returns to the tab this version is in.
const TAB_LABELS = {
  submitted: "Submitted",
  published: "Published by authors",
  approved: "Approved by Admin",
  rejected: "Rejected",
} as const;

export default async function AdminNutritionTemplateDetailPage({
  params,
}: {
  params: Promise<{ versionId: string }>;
}) {
  await requireAdmin();
  const { versionId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(versionId)) notFound();
  const detail = await loadAdminNutritionPlanReviewDetail(versionId);
  if (!detail) notFound();
  // Author publications are stored as approved but listed under "Published by authors".
  const tab = detail.published_by_author ? "published" : detail.review_status;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Link className="text-link" href={`/admin/nutrition-templates?status=${tab}`}>← {TAB_LABELS[tab]}</Link>
      <header className="rounded-2xl border border-border bg-surface p-5">
        <p className="text-xs font-bold uppercase tracking-widest text-accent">
          {detail.published_by_author ? "Exact published version · published by author" : `Exact submitted version · ${detail.review_status}`}
        </p>
        <h1 className="mt-2 text-3xl font-semibold">{detail.title}</h1>
        <p className="mt-1 text-sm text-muted">{detail.published_by_author ? "Published" : "Submitted"} by {detail.author_attribution} · {detail.duration_days} days</p>
        {detail.is_test_resource && <div className="mt-3"><NutritionTestResourceNotice isTestResource /></div>}
        {detail.review_note && <p className="mt-3 rounded-xl bg-surface-muted p-3 text-sm">Review note: {detail.review_note}</p>}
        {detail.assignment_stopped && <p className="mt-2 text-sm text-muted">New assignments have been stopped.</p>}
        {detail.recalled && <p className="mt-2 text-sm font-semibold text-danger">This version has been safety recalled.</p>}
      </header>
      <NutritionPlanTemplateSnapshotView snapshot={detail.snapshot} />
      <AdminNutritionTemplateControls
        versionId={detail.version_id}
        reviewStatus={detail.review_status}
        publishedByAuthor={detail.published_by_author}
        assignmentStopped={detail.assignment_stopped}
        recalled={detail.recalled}
      />
    </div>
  );
}
