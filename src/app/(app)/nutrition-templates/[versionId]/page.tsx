import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { NutritionPlanTemplateSnapshotView } from "@/components/nutrition-plan-template-snapshot";
import { NutritionTemplateAssignmentForm } from "@/components/nutrition-template-assignment-form";
import { requireAuthenticatedAccount } from "@/lib/auth";
import {
  loadMyNutritionTemplateVersion,
  loadNutritionAssignmentRecipients,
} from "@/lib/nutrition-plan-assignments-server";
import { NutritionTestResourceNotice } from "@/components/nutrition-test-resource-notice";
import { NUTRITION_TEMPLATE_STATUS_LABELS } from "@/lib/nutrition-plan-assignments";

export const metadata: Metadata = { title: "Nutrition template version" };

export default async function NutritionTemplateVersionPage({
  params,
}: {
  params: Promise<{ versionId: string }>;
}) {
  await requireAuthenticatedAccount();
  const { versionId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(versionId)) notFound();
  const version = await loadMyNutritionTemplateVersion(versionId);
  if (!version) notFound();
  const canAssign = version.can_assign && version.review_status === "approved" && !version.assignment_stopped && !version.recalled;
  const recipients = canAssign ? await loadNutritionAssignmentRecipients(version.version_id) : [];

  return (
    <main className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link className="text-link" href="/nutrition-templates">← Template workspace</Link>
        <span className="rounded-full border border-border px-3 py-1 text-sm">{NUTRITION_TEMPLATE_STATUS_LABELS[version.review_status]}{version.assignment_stopped ? " · assignments stopped" : ""}{version.recalled ? " · recalled" : ""}</span>
      </div>
      <header className="rounded-2xl border border-border bg-surface p-5">
        <p className="text-xs font-bold uppercase tracking-widest text-accent">Your fixed version</p>
        <p className="mt-2 text-sm text-muted">Saved {new Date(version.submitted_at).toLocaleDateString()}</p>
        {version.is_test_resource && <div className="mt-3"><NutritionTestResourceNotice isTestResource /></div>}
        {version.review_note && <p className="mt-3 rounded-xl bg-surface-muted p-3 text-sm">Review note: {version.review_note}</p>}
      </header>
      <NutritionPlanTemplateSnapshotView snapshot={version.snapshot} />
      {canAssign && <NutritionTemplateAssignmentForm versionId={version.version_id} members={recipients} isTestResource={version.is_test_resource} />}
      {version.review_status === "approved" && !version.assignment_stopped && !version.recalled && !version.can_assign && (
        <p role="status" className="rounded-xl border border-border p-4 text-sm text-muted">Assignment tools are unavailable for this version in the current account scope. Its review history remains available.</p>
      )}
      {version.review_status === "approved" && version.assignment_stopped && !version.recalled && (
        <p className="rounded-xl border border-border p-4 text-sm text-muted">New assignments have been stopped. Existing member assignments remain available unless this version is separately recalled.</p>
      )}
      {version.recalled && <p role="status" className="rounded-xl border border-danger/40 p-4 text-sm text-danger">This version has been recalled and cannot be assigned.</p>}
      <p className="text-xs text-muted">
        {version.is_test_resource
          ? "Only recipients authorized for this exact test version are available. The assignment is a fixed reviewed snapshot, not an editable member plan."
          : "Only currently linked members may be selected. The assignment is a fixed snapshot, not an editable member plan."}
      </p>
    </main>
  );
}
