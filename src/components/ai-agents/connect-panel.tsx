"use client";

import { useState } from "react";
import { CopyField } from "@/components/copy-field";
import { T, useTr } from "@/i18n/t";
import {
  AGENTS,
  AGENT_DOC_LINKS,
  METHOD_LABELS,
  PROMPT_CHIPS,
  SAMPLE_PROMPT,
  connectSteps,
  defaultChoice,
  findAgent,
  firstAvailableMethod,
  isMethodAvailable,
  type AgentId,
  type ConnectMethod,
} from "@/lib/ai-agents";

// Pick an agent, its app and how to connect, then follow the numbered steps. Only API keys
// work today; the other options are shown as coming soon.
export function ConnectPanel({ origin }: { origin: string }) {
  const tr = useTr();
  const [choice, setChoice] = useState(() => defaultChoice("claude"));
  const [prompt, setPrompt] = useState(SAMPLE_PROMPT);
  const agent = findAgent(choice.agentId);
  const app = agent.apps.find((entry) => entry.id === choice.appId) ?? agent.apps[0];
  const steps = connectSteps(agent.id, app.id, choice.method, origin);

  function pickAgent(id: AgentId) {
    setChoice(defaultChoice(id));
  }
  function pickApp(appId: string) {
    const next = agent.apps.find((entry) => entry.id === appId) ?? agent.apps[0];
    setChoice({ agentId: agent.id, appId: next.id, method: firstAvailableMethod(next) });
  }
  function pickMethod(method: ConnectMethod) {
    if (isMethodAvailable(method)) setChoice({ ...choice, method });
  }

  return (
    <div className="space-y-6">
      <section aria-labelledby="ai-agent-tiles" className="space-y-3">
        <h2 id="ai-agent-tiles" className="text-xl font-semibold"><T>Choose your agent</T></h2>
        <ul className="grid grid-cols-3 gap-3 sm:grid-cols-5 lg:grid-cols-9">
          {AGENTS.map((entry) => (
            <li key={entry.id}>
              <button
                type="button"
                aria-pressed={entry.id === agent.id}
                onClick={() => pickAgent(entry.id)}
                className={`flex h-full min-h-24 w-full flex-col items-center justify-center gap-2 rounded-2xl border p-3 text-center text-sm font-semibold transition ${
                  entry.id === agent.id ? "border-accent bg-surface ring-2 ring-accent" : "border-border bg-surface hover:border-accent"
                }`}
              >
                <span aria-hidden className="flex size-10 items-center justify-center rounded-xl bg-surface-muted font-mono text-base">
                  {entry.mark}
                </span>
                {entry.id === "other" ? tr("Other app") : entry.id === "api" ? tr("API / code") : entry.name}
              </button>
            </li>
          ))}
        </ul>
      </section>

      {agent.appPicker === "cards" && (
        <fieldset className="space-y-3">
          <legend className="text-lg font-semibold"><T>Which app?</T></legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {agent.apps.map((entry) => (
              <label
                key={entry.id}
                className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border p-4 ${
                  entry.id === app.id ? "border-accent bg-surface" : "border-border bg-surface"
                }`}
              >
                <input
                  type="radio"
                  name="ai-agent-app"
                  className="size-4 accent-accent"
                  checked={entry.id === app.id}
                  onChange={() => pickApp(entry.id)}
                />
                <span className="font-medium">{entry.name}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {agent.appPicker === "dropdown" && (
        <label className="block max-w-sm space-y-1.5">
          <span className="text-lg font-semibold"><T>Your app</T></span>
          <select className="field-input" value={app.id} onChange={(event) => pickApp(event.target.value)}>
            {agent.apps.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.id === "any_mcp" ? tr("Any MCP client") : entry.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <fieldset className="space-y-3">
        <legend className="text-lg font-semibold"><T>How to connect</T></legend>
        <div className="grid gap-3 sm:grid-cols-3">
          {app.methods.map((method, index) => {
            const available = isMethodAvailable(method);
            return (
              <label
                key={method}
                className={`flex min-h-11 items-start gap-3 rounded-xl border p-4 ${
                  available ? "cursor-pointer" : "cursor-not-allowed opacity-60"
                } ${method === choice.method ? "border-accent bg-surface" : "border-border bg-surface"}`}
              >
                <input
                  type="radio"
                  name="ai-agent-method"
                  className="mt-1 size-4 accent-accent"
                  checked={method === choice.method}
                  disabled={!available}
                  onChange={() => pickMethod(method)}
                />
                <span className="space-y-1">
                  <span className="block font-medium">{tr(METHOD_LABELS[method])}</span>
                  {index === 0 && (
                    <span className="block text-xs font-semibold uppercase tracking-wider text-accent"><T>Recommended</T></span>
                  )}
                  {!available && <span className="block text-xs text-muted"><T>Coming soon</T></span>}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <ol className="space-y-4" aria-label={tr("Steps to connect")}>
        {steps.map((step, index) => {
          const vars = step.vars ? { ...step.vars, where: step.vars.where ? tr(step.vars.where) : "" } : undefined;
          return (
            <li key={step.title} className="flex gap-4 rounded-2xl border border-border bg-surface p-5">
              <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent font-semibold text-white">
                {index + 1}
              </span>
              <div className="min-w-0 flex-1 space-y-3">
                <h3 className="text-lg font-semibold">{tr(step.title, vars)}</h3>
                <p className="text-sm text-muted">{tr(step.body, vars)}</p>
                {step.copy.map((copy) => (
                  <CopyField key={copy.label} label={tr(copy.label)} value={copy.value} />
                ))}
                {step.createKey && (
                  <a className="btn-primary inline-flex min-h-11 items-center" href="#api-keys"><T>Create an API key</T></a>
                )}
                {step.placeholder && (
                  <p className="text-sm text-muted">
                    <button type="button" className="btn-secondary mr-2" disabled>{tr(step.placeholder)}</button>
                    <T>Coming soon</T>
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      <details className="rounded-2xl border border-border bg-surface p-5">
        <summary className="cursor-pointer font-semibold"><T>Having trouble?</T></summary>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-muted">
          <li><T>A sign-in page didn&apos;t open: sign-in isn&apos;t available yet. Connect with an API key instead.</T></li>
          <li><T>The agent says your account is pending approval: GYMX2 is still reviewing your nutrition profile. You can connect once it&apos;s approved.</T></li>
          <li><T>The agent can&apos;t see a member: member access isn&apos;t available to agents yet, so build plans without member details for now.</T></li>
          <li><T>The agent says your key isn&apos;t valid: check you copied the whole key, or create a new one and revoke the old one.</T></li>
          <li>
            <T>Still stuck? Email</T>{" "}
            <a className="text-link" href="mailto:support@gymx2.com">support@gymx2.com</a>
          </li>
        </ul>
      </details>

      {agent.id !== "api" && (
        <section aria-labelledby="ai-agent-ask" className="space-y-4 rounded-2xl border border-border bg-surface p-5">
          <h2 id="ai-agent-ask" className="text-xl font-semibold"><T>Once connected, just ask</T></h2>
          <p className="text-sm text-muted"><T vars={{ app: app.id === "any_mcp" ? tr("your app") : app.name }}>{"Type requests like this in {app}. Your agent saves plans as drafts for you to review."}</T></p>
          <div className="space-y-3 rounded-xl bg-[#111] p-4 text-white">
            <p className="font-mono text-sm">{tr(prompt)}</p>
            <CopyButton value={tr(prompt)} />
          </div>
          <div className="flex flex-wrap gap-2">
            {PROMPT_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                aria-pressed={prompt === chip}
                className="rounded-full border border-border px-3 py-1.5 text-sm hover:border-accent"
                onClick={() => setPrompt(chip)}
              >
                {tr(chip)}
              </button>
            ))}
          </div>
          <details>
            <summary className="cursor-pointer text-sm font-semibold"><T>Full starter prompt</T></summary>
            <p className="mt-2 text-sm text-muted"><T>The full starter prompt comes with the agent guides. Coming soon.</T></p>
          </details>
          <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
            {AGENT_DOC_LINKS.map((link) => (
              <li key={link.path} className="text-muted">
                {tr(link.label)} · <T>Coming soon</T>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function CopyButton({ value }: { value: string }) {
  const tr = useTr();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="rounded-lg border border-white/30 px-3 py-1.5 text-sm font-semibold"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          setCopied(false);
        }
      }}
    >
      {copied ? tr("Copied") : tr("Copy")}
    </button>
  );
}
