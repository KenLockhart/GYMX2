import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, FormStatus, SubmitButton } from "@/components/form-parts";
import { AiProgramImportForm } from "@/components/ai-agents/program-import-form";
import { getLocale, getTr } from "@/i18n/server";
import { LOCALE_TAG } from "@/i18n/config";
import { T } from "@/i18n/t";
import { loadMyAiProgramDraft } from "@/lib/ai-agents-server";
import { requireCoachOrAdmin } from "@/lib/auth";
import { listLinkedMemberIdentities } from "@/lib/profile-read-server";
import { createClient } from "@/lib/supabase/server";
import { discardAiProgramDraft, importAiProgramDraft } from "../actions";

export const metadata: Metadata = { title: "Program draft" };
export const dynamic = "force-dynamic";

const PILLARS = { mind: "Mind", body: "Body", spirit: "Spirit" } as const;

export default async function AiProgramDraftPage({ params }: { params: Promise<{ id: string }> }) {
  const { profile } = await requireCoachOrAdmin();
  if (profile.role !== "coach") notFound();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const draft = await loadMyAiProgramDraft(id);
  if (!draft) notFound();
  const tr = await getTr();
  const locale = await getLocale();
  const members = draft.status === "draft" ? await listLinkedMemberIdentities(await createClient()) : [];
  const date = new Date(draft.created_at).toLocaleDateString(LOCALE_TAG[locale], { dateStyle: "medium" });

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <Link href="/ai-agents" className="text-link text-sm"><T>Back to AI Agents</T></Link>
      <header className="space-y-2">
        <p className="text-xs font-bold uppercase tracking-widest text-accent"><T>Program draft from your AI agent</T></p>
        <h1 className="break-words text-4xl">{draft.title}</h1>
        <p className="text-sm text-muted">
          {tr("{count} days", { count: draft.day_count })} · {date}
          {draft.version > 1 ? ` · ${tr("version {version}", { version: draft.version })}` : ""}
        </p>
        {draft.description && <p className="whitespace-pre-line break-words text-muted">{draft.description}</p>}
      </header>

      {draft.status === "imported" && (
        <p role="status" className="rounded-2xl border border-border bg-surface p-5 text-sm">
          <T>This draft is already in your Programs.</T>{" "}
          {draft.imported_program_id && (
            <Link className="text-link" href={`/programs/${draft.imported_program_id}`}><T>Open program</T></Link>
          )}
        </p>
      )}
      {draft.status === "discarded" && (
        <p role="status" className="rounded-2xl border border-border bg-surface p-5 text-sm"><T>You discarded this draft.</T></p>
      )}

      {draft.notes && (
        <section aria-labelledby="draft-notes" className="space-y-2 rounded-2xl border border-border bg-surface p-5">
          <h2 id="draft-notes" className="text-lg font-semibold"><T>Notes from your agent</T></h2>
          <p className="text-xs text-muted"><T>Only you see these. Members never do.</T></p>
          <p className="whitespace-pre-line break-words text-sm">{draft.notes}</p>
        </section>
      )}

      <section aria-labelledby="draft-days" className="space-y-3 rounded-2xl border border-border bg-surface p-5 sm:p-6">
        <h2 id="draft-days" className="text-2xl font-semibold"><T>Days</T></h2>
        <ol className="divide-y divide-border">
          {draft.days.map((day) => (
            <li key={day.day} className="space-y-1 py-3">
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs text-muted">{tr("Day {day}", { day: day.day })}</span>
                <span className="font-semibold">{day.title}</span>
                <span className="rounded-full bg-surface-muted px-2 py-0.5 text-xs">{tr(PILLARS[day.pillar] ?? day.pillar)}</span>
              </p>
              {day.instructions && <p className="whitespace-pre-line break-words text-sm text-muted">{day.instructions}</p>}
            </li>
          ))}
        </ol>
        <p className="text-xs text-muted"><T>Add lesson videos to each day in Programs after you add it.</T></p>
      </section>

      {draft.status === "draft" && (
        <>
          <AiProgramImportForm
            action={importAiProgramDraft}
            draftId={draft.id}
            members={members
              .map((member) => ({ id: member.id, displayName: member.display_name }))
              .sort((a, b) => a.displayName.localeCompare(b.displayName))}
            suggested={{
              pricingMode: draft.suggested_pricing_mode,
              priceCents: draft.suggested_price_cents,
              audience: draft.suggested_audience,
            }}
          />
          <ActionForm
            action={discardAiProgramDraft}
            confirmMessage={tr("Discard this draft? Your agent can save a new one.")}
            className="flex flex-wrap items-center gap-3"
          >
            <input type="hidden" name="draft_id" value={draft.id} />
            <SubmitButton pendingText={tr("Discarding…")} className="btn-secondary">
              <T>Discard draft</T>
            </SubmitButton>
            <FormStatus />
          </ActionForm>
        </>
      )}
    </div>
  );
}
