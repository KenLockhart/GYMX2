import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm, FormStatus, SubmitButton } from "@/components/form-parts";
import { T } from "@/i18n/t";
import { AUDIT_PAGE_SIZE, AUDIT_TOOLS, auditHref, parseAuditFilters } from "@/lib/ai-agents";
import { loadAdminAiAgentAudit, loadAdminAiAgentSettings } from "@/lib/ai-agents-server";
import { requireAdmin } from "@/lib/auth";
import { setAiAgentConnectorEnabled, setAiAgentNutritionistAccess } from "./actions";

export const metadata: Metadata = { title: "AI agents" };
export const dynamic = "force-dynamic";

const when = (value: string | null) =>
  value ? new Date(value).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC" : "—";

export default async function AdminAiAgentsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  await requireAdmin();
  const filters = parseAuditFilters(await searchParams);
  const [settings, rows] = await Promise.all([
    loadAdminAiAgentSettings(),
    loadAdminAiAgentAudit(filters, AUDIT_PAGE_SIZE + 1),
  ]);
  const page = rows.slice(0, AUDIT_PAGE_SIZE);
  const last = page.at(-1);
  const hasOlder = rows.length > AUDIT_PAGE_SIZE && last;
  const firstPage = !filters.before;

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <header className="space-y-2">
        <p className="text-xs font-bold uppercase tracking-widest text-accent"><T>Admin Console</T></p>
        <h1 className="text-4xl"><T>AI agents</T></h1>
        <p className="max-w-3xl text-muted">
          <T>Turn the AI agent connector on or off, choose which Coaches and Nutritionists can use it, and read what agents did. Agents can only save private drafts.</T>
        </p>
      </header>

      <section aria-labelledby="ai-switches" className="space-y-4 rounded-2xl border border-border bg-surface p-5 sm:p-6">
        <h2 id="ai-switches" className="text-2xl font-semibold"><T>Switches</T></h2>
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border p-4">
          <div>
            <p className="font-semibold"><T>AI agent connector</T></p>
            <p className="text-sm text-muted">
              {settings.connector_enabled ? <T>On: enabled Coaches and approved, enabled Nutritionists can connect agents.</T> : <T>Off: every agent request is refused.</T>}
            </p>
          </div>
          <ActionForm
            action={setAiAgentConnectorEnabled}
            confirmMessage={settings.connector_enabled ? "Turn AI agents off for everyone?" : undefined}
            className="flex flex-col items-end gap-1"
          >
            <input type="hidden" name="enabled" value={settings.connector_enabled ? "false" : "true"} />
            <SubmitButton pendingText="Saving…" className={settings.connector_enabled ? "btn-secondary" : "btn-primary"}>
              {settings.connector_enabled ? "Turn off" : "Turn on"}
            </SubmitButton>
            <FormStatus />
          </ActionForm>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border p-4 opacity-80">
          <div>
            <p className="font-semibold"><T>Member data for agents</T></p>
            <p className="text-sm text-muted">
              <T>Off. Agents can&apos;t read member details. This switch stays off until the member-data privacy decision is made.</T>
            </p>
          </div>
          <span className="rounded-full bg-surface-muted px-3 py-1 text-sm font-semibold"><T>Off</T></span>
        </div>
      </section>

      <section aria-labelledby="ai-nutritionists" className="space-y-4 rounded-2xl border border-border bg-surface p-5 sm:p-6">
        <h2 id="ai-nutritionists" className="text-2xl font-semibold"><T>Coaches and Nutritionists</T></h2>
        <p className="text-sm text-muted"><T>Each Coach and approved Nutritionist starts turned off. Turning one off refuses their agents on the next request. Coaches build program drafts; approved Nutritionists build meal plan drafts.</T></p>
        {settings.nutritionists.length === 0 ? (
          <p className="text-sm text-muted"><T>No Coaches or approved Nutritionists yet.</T></p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[44rem] text-left text-sm">
              <thead className="text-xs uppercase tracking-wider text-muted">
                <tr>
                  <th className="py-2 pr-3"><T>Account</T></th>
                  <th className="py-2 pr-3"><T>AI agents</T></th>
                  <th className="py-2 pr-3"><T>Active keys</T></th>
                  <th className="py-2 pr-3"><T>Meal plan drafts</T></th>
                  <th className="py-2 pr-3"><T>Program drafts</T></th>
                  <th className="py-2 pr-3"><T>Last used</T></th>
                  <th className="py-2"><span className="sr-only"><T>Actions</T></span></th>
                </tr>
              </thead>
              <tbody>
                {settings.nutritionists.map((row) => (
                  <tr key={row.user_id} className="border-t border-border">
                    <td className="py-3 pr-3">
                      <Link className="font-medium text-link" href={auditHref({ user: row.user_id })}>{row.display_name}</Link>
                      <span className="ml-2 text-xs text-muted">
                        {row.approved ? <T>Nutritionist</T> : row.coach ? <T>Coach</T> : <T>(not approved)</T>}
                        {row.approved && row.coach ? <> · <T>Coach</T></> : null}
                      </span>
                    </td>
                    <td className="py-3 pr-3">{row.ai_enabled ? <T>On</T> : <T>Off</T>}</td>
                    <td className="py-3 pr-3">{row.active_keys}</td>
                    <td className="py-3 pr-3">{row.drafts_created}</td>
                    <td className="py-3 pr-3">{row.program_drafts_created ?? 0}</td>
                    <td className="py-3 pr-3">{when(row.last_used_at)}</td>
                    <td className="py-3 text-right">
                      <ActionForm action={setAiAgentNutritionistAccess} className="inline-flex flex-col items-end gap-1">
                        <input type="hidden" name="user_id" value={row.user_id} />
                        <input type="hidden" name="kind" value={row.approved ? "nutritionist" : row.coach ? "coach" : "account"} />
                        <input type="hidden" name="enabled" value={row.ai_enabled ? "false" : "true"} />
                        <SubmitButton pendingText="Saving…" className="btn-secondary">
                          {row.ai_enabled ? "Turn off" : "Turn on"}
                          <span className="sr-only"> AI agents for {row.display_name}</span>
                        </SubmitButton>
                        <FormStatus />
                      </ActionForm>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section id="audit" aria-labelledby="ai-audit" className="scroll-mt-24 space-y-4 rounded-2xl border border-border bg-surface p-5 sm:p-6">
        <h2 id="ai-audit" className="text-2xl font-semibold"><T>Audit log</T></h2>
        <p className="text-sm text-muted"><T>Every agent call: who, which tool, the channel and the result. Times are UTC. Arguments aren&apos;t shown.</T></p>
        <form method="get" action="/admin/ai-agents#audit" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium"><T>Account</T></span>
            <select className="field-input" name="user" defaultValue={filters.user}>
              <option value=""><T>Everyone</T></option>
              {settings.nutritionists.map((row) => (
                <option key={row.user_id} value={row.user_id}>{row.display_name}</option>
              ))}
            </select>
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium"><T>Member ID</T></span>
            <input className="field-input font-mono" name="member" defaultValue={filters.member} placeholder="00000000-…" />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium"><T>Tool</T></span>
            <select className="field-input" name="tool" defaultValue={filters.tool}>
              <option value=""><T>Every tool</T></option>
              {AUDIT_TOOLS.map((tool) => <option key={tool} value={tool}>{tool}</option>)}
            </select>
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium"><T>From</T></span>
            <input className="field-input" type="date" name="from" defaultValue={filters.from} />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium"><T>To</T></span>
            <input className="field-input" type="date" name="to" defaultValue={filters.to} />
          </label>
          <div className="flex items-center gap-3 sm:col-span-2 lg:col-span-5">
            <button type="submit" className="btn-primary"><T>Filter</T></button>
            <Link className="text-link" href="/admin/ai-agents#audit"><T>Clear filters</T></Link>
          </div>
        </form>

        {page.length === 0 ? (
          <p className="text-sm text-muted"><T>No agent calls match these filters.</T></p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[52rem] text-left text-sm">
              <thead className="text-xs uppercase tracking-wider text-muted">
                <tr>
                  <th className="py-2 pr-3"><T>Time</T></th>
                  <th className="py-2 pr-3"><T>Account</T></th>
                  <th className="py-2 pr-3"><T>Tool</T></th>
                  <th className="py-2 pr-3"><T>Channel</T></th>
                  <th className="py-2 pr-3"><T>Result</T></th>
                  <th className="py-2 pr-3"><T>Key</T></th>
                  <th className="py-2 pr-3"><T>Plan</T></th>
                  <th className="py-2"><T>Member</T></th>
                </tr>
              </thead>
              <tbody>
                {page.map((row) => (
                  <tr key={row.id} className="border-t border-border">
                    <td className="py-2 pr-3 whitespace-nowrap">{when(row.created_at)}</td>
                    <td className="py-2 pr-3">{row.user_name ?? <span className="text-muted"><T>Unknown key</T></span>}</td>
                    <td className="py-2 pr-3 font-mono">{row.tool_name}</td>
                    <td className="py-2 pr-3 uppercase">{row.channel}</td>
                    <td className={`py-2 pr-3 ${row.status === "ok" ? "text-success" : "text-danger"}`}>{row.status}</td>
                    <td className="py-2 pr-3 font-mono">{row.api_key_last_four ? `…${row.api_key_last_four}` : "—"}</td>
                    <td className="py-2 pr-3 font-mono text-xs">{row.target_plan_id ?? "—"}</td>
                    <td className="py-2 font-mono text-xs">
                      {row.target_member_id ? (
                        <Link className="text-link" href={auditHref({ ...filters, member: row.target_member_id, before: "", beforeId: "" })}>{row.target_member_id}</Link>
                      ) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <nav aria-label="Audit log pages" className="flex items-center justify-between text-sm">
          {firstPage ? <span /> : <Link className="text-link" href={auditHref({ ...filters, before: "", beforeId: "" })}>← <T>Newest</T></Link>}
          {hasOlder ? (
            <Link className="text-link" href={auditHref({ ...filters, before: last.created_at, beforeId: last.id })}><T>Older</T> →</Link>
          ) : <span />}
        </nav>
      </section>
    </div>
  );
}
