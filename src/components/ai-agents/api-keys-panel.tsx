"use client";

import { useActionState } from "react";
import { ActionForm, FormStatus, SubmitButton } from "@/components/form-parts";
import { CopyField } from "@/components/copy-field";
import { useLocale } from "@/i18n/client";
import { LOCALE_TAG } from "@/i18n/config";
import { translateServerText } from "@/i18n/server-text";
import { T, useTr } from "@/i18n/t";
import type { AiAgentConnection } from "@/lib/ai-agents";
import type { ApiKeyState } from "@/app/(app)/ai-agents/actions";
import type { ActionState } from "@/lib/types";

type CreateAction = (state: ApiKeyState, formData: FormData) => Promise<ApiKeyState>;
type RevokeAction = (state: ActionState, formData: FormData) => Promise<ActionState>;

/** Create a key (shown once), and list every connection with a Revoke button. */
export function ApiKeysPanel({
  connections,
  canCreate,
  createAction,
  revokeAction,
}: {
  connections: AiAgentConnection[];
  canCreate: boolean;
  createAction: CreateAction;
  revokeAction: RevokeAction;
}) {
  const tr = useTr();
  const locale = useLocale();
  const [state, formAction, pending] = useActionState(createAction, {});
  const date = (value: string | null) =>
    value ? new Date(value).toLocaleDateString(LOCALE_TAG[locale], { dateStyle: "medium" }) : tr("Never");

  return (
    <section id="api-keys" aria-labelledby="ai-agent-keys" className="scroll-mt-24 space-y-5 rounded-2xl border border-border bg-surface p-5 sm:p-6">
      <div>
        <h2 id="ai-agent-keys" className="text-2xl font-semibold"><T>Connected agents and API keys</T></h2>
        <p className="mt-1 text-sm text-muted">
          <T>Each key lets one agent act for you. Revoke a key and the agent is refused on its next request.</T>
        </p>
      </div>

      {canCreate ? (
        <form action={formAction} className="flex flex-wrap items-end gap-3">
          <label className="block min-w-60 flex-1 space-y-1.5">
            <span className="text-sm font-medium"><T>Key name</T></span>
            <input className="field-input" name="name" maxLength={80} required placeholder={tr("For example: Claude on my laptop")} />
          </label>
          <button type="submit" className="btn-primary" disabled={pending}>
            {pending ? tr("Creating…") : tr("Create an API key")}
          </button>
          {state.error && <p role="alert" className="w-full text-sm text-danger">{translateServerText(state.error, locale)}</p>}
        </form>
      ) : (
        <p role="status" className="text-sm text-muted"><T>You can&apos;t create keys while AI agents are turned off for your account. You can still revoke existing keys.</T></p>
      )}

      {state.apiKey && (
        <div role="status" className="space-y-3 rounded-xl border border-accent bg-surface-muted p-4">
          <p className="font-semibold">{translateServerText(state.message ?? "", locale)}</p>
          <CopyField label={tr("Your new key: {name}", { name: state.name ?? "" })} value={state.apiKey} />
          <CopyField label={tr("Save your key in your terminal")} value={`export GYMX2_API_KEY=${state.apiKey}`} />
          <p className="text-sm text-muted"><T>Treat it like a password. Anyone with this key can build drafts as you.</T></p>
        </div>
      )}

      {connections.length === 0 ? (
        <p className="text-sm text-muted"><T>No agents connected yet.</T></p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead className="text-xs uppercase tracking-wider text-muted">
              <tr>
                <th className="py-2 pr-3"><T>App</T></th>
                <th className="py-2 pr-3"><T>Sign-in or key</T></th>
                <th className="py-2 pr-3"><T>Connected</T></th>
                <th className="py-2 pr-3"><T>Last used</T></th>
                <th className="py-2 pr-3"><T>Drafts created</T></th>
                <th className="py-2"><span className="sr-only"><T>Actions</T></span></th>
              </tr>
            </thead>
            <tbody>
              {connections.map((connection) => (
                <tr key={connection.connection_id} className="border-t border-border">
                  <td className="py-3 pr-3 font-medium">{connection.client_name}</td>
                  <td className="py-3 pr-3 font-mono">
                    {connection.auth_type === "api_key" ? `gx2_live_…${connection.last_four ?? ""}` : tr("Sign-in")}
                  </td>
                  <td className="py-3 pr-3">{date(connection.created_at)}</td>
                  <td className="py-3 pr-3">{date(connection.last_used_at)}</td>
                  <td className="py-3 pr-3">{connection.drafts_created.toLocaleString(LOCALE_TAG[locale])}</td>
                  <td className="py-3 text-right">
                    {connection.revoked_at ? (
                      <span className="text-muted"><T>Revoked</T></span>
                    ) : connection.api_key_id ? (
                      <ActionForm
                        action={revokeAction}
                        confirmMessage={tr("Revoke this key? Agents using it stop working right away.")}
                        className="inline-flex flex-col items-end gap-1"
                      >
                        <input type="hidden" name="api_key_id" value={connection.api_key_id} />
                        <SubmitButton pendingText={tr("Revoking…")} className="btn-secondary">{tr("Revoke")}</SubmitButton>
                        <FormStatus />
                      </ActionForm>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
