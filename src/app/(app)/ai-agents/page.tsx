import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ApiKeysPanel } from "@/components/ai-agents/api-keys-panel";
import { ConnectPanel } from "@/components/ai-agents/connect-panel";
import { getLocale, getTr } from "@/i18n/server";
import { LOCALE_TAG } from "@/i18n/config";
import { T } from "@/i18n/t";
import { READINESS_LABELS, draftReadiness } from "@/lib/ai-agents";
import {
  loadMyAiAgentConnections,
  loadMyAiAgentMemberCounts,
  loadMyAiAgentStatus,
  loadMyAiDrafts,
  siteOrigin,
} from "@/lib/ai-agents-server";
import { requireAuthenticatedAccount } from "@/lib/auth";
import { createAiAgentApiKey, revokeAiAgentApiKey } from "./actions";

export const metadata: Metadata = { title: "AI Agents" };
export const dynamic = "force-dynamic";

export default async function AiAgentsPage() {
  const { profile } = await requireAuthenticatedAccount();
  if (profile.role !== "coach") notFound();
  const status = await loadMyAiAgentStatus();
  // Hidden until the Nutritionist is approved; a pending application gets a short note.
  if (!status || (!status.approved && status.state !== "pending_approval")) notFound();
  const tr = await getTr();
  const locale = await getLocale();

  if (!status.approved) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <h1 className="text-4xl sm:text-5xl"><T>AI Agents</T></h1>
        <p role="status" className="rounded-2xl border border-border bg-surface p-5 text-muted">
          <T>AI agents open once your nutrition profile is approved. We&apos;ll let you know when it is.</T>
        </p>
      </div>
    );
  }

  const [connections, drafts, memberCounts] = await Promise.all([
    loadMyAiAgentConnections(),
    loadMyAiDrafts(10),
    loadMyAiAgentMemberCounts(),
  ]);
  const ready = status.state === "ready";
  const origin = siteOrigin();
  const date = (value: string) => new Date(value).toLocaleDateString(LOCALE_TAG[locale], { dateStyle: "medium" });

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <header className="space-y-3">
        <p className="text-xs font-bold uppercase tracking-widest text-accent">GYMX2 · <T>Nutrition</T></p>
        <h1 className="text-4xl sm:text-5xl"><T>AI Agents</T></h1>
        <p className="max-w-3xl text-muted">
          <T>Build meal plans by chatting with Claude, ChatGPT or another AI assistant. They land in your Meal Plans as drafts, and nothing goes live until you publish it.</T>
        </p>
      </header>

      {!ready && (
        <p role="alert" className="rounded-2xl border border-danger/40 bg-surface p-5 text-sm">
          {status.state === "connector_disabled"
            ? tr("AI agents are turned off for GYMX2 right now. Your agents can't connect until an admin turns them back on.")
            : tr("AI agents are turned off for your account. Contact support@gymx2.com if you think this is a mistake.")}
        </p>
      )}

      {ready && <ConnectPanel origin={origin} />}

      <section aria-labelledby="ai-agent-can" className="grid gap-4 rounded-2xl border border-border bg-surface p-5 sm:grid-cols-2 sm:p-6">
        <h2 id="ai-agent-can" className="text-2xl font-semibold sm:col-span-2"><T>What your agent can do</T></h2>
        <div>
          <h3 className="font-semibold"><T>It can</T></h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted">
            <li><T>Search GYMX2&apos;s whole-food catalog and your own recipes</T></li>
            <li><T>Check a meal plan and show GYMX2&apos;s computed calories and macros</T></li>
            <li><T>Save meal plans and recipes as private drafts for you to review</T></li>
            <li><T>Ask GYMX2 to add a missing food</T></li>
            <li><T>Read the intake a member shares with you, while they allow AI access</T></li>
          </ul>
          {memberCounts && (
            <p className="mt-3 text-sm">
              <T vars={{ count: memberCounts.allow_ai_access, shared: memberCounts.intake_shared }}>{"Members who allow AI access: {count} ({shared} sharing their intake)"}</T>
            </p>
          )}
        </div>
        <div>
          <h3 className="font-semibold"><T>It can&apos;t</T></h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted">
            <li><T>Publish, price, assign, send or delete anything</T></li>
            <li><T>Make up foods or nutrition numbers</T></li>
            <li><T>See a member&apos;s intake unless the member shares it with you and allows AI access</T></li>
            <li><T>See other Nutritionists&apos; plans or recipes</T></li>
          </ul>
        </div>
      </section>

      <ApiKeysPanel
        connections={connections}
        canCreate={ready}
        createAction={createAiAgentApiKey}
        revokeAction={revokeAiAgentApiKey}
      />

      <section aria-labelledby="ai-agent-drafts" className="space-y-4 rounded-2xl border border-border bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="ai-agent-drafts" className="text-2xl font-semibold"><T>Recent AI drafts</T></h2>
          {status.food_requests > 0 && (
            <p className="text-sm text-muted"><T vars={{ count: status.food_requests }}>{"Foods your agents asked GYMX2 to add: {count}"}</T></p>
          )}
        </div>
        {drafts.length === 0 ? (
          <p className="text-sm text-muted"><T>Drafts your agents save will appear here.</T></p>
        ) : (
          <ul className="divide-y divide-border">
            {drafts.map((draft) => {
              const readiness = draftReadiness(draft);
              return (
                <li key={draft.plan_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div>
                    <p className="font-medium">{draft.title}</p>
                    <p className="text-sm text-muted">
                      {draft.source_app ?? tr("Unknown app")} · {date(draft.created_at)}
                      {draft.version > 1 ? ` · ${tr("version {version}", { version: draft.version })}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${readiness === "ready" ? "bg-success/15 text-success" : readiness === "needs_fixes" ? "bg-danger/15 text-danger" : "bg-surface-muted"}`}>
                      {tr(READINESS_LABELS[readiness])}
                      {readiness === "warnings" ? ` (${draft.warning_count})` : ""}
                    </span>
                    <Link className="btn-secondary" href={`/nutrition-meal-plans/${draft.plan_id}`}><T>Review</T></Link>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
