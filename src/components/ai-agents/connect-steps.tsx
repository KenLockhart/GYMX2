"use client";

import { useState } from "react";
import { CopyField } from "@/components/copy-field";
import { T, useTr } from "@/i18n/t";
import type { ConnectStep, CopyValue } from "@/lib/ai-agents";

// The numbered connect steps, shared by the AI Agents page and the public every-agent page.
export function ConnectStepList({ steps, createKeyHref }: { steps: ConnectStep[]; createKeyHref: string }) {
  const tr = useTr();
  return (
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
              {step.link && (
                <a className="btn-primary inline-flex min-h-11 items-center" href={step.link.href}>{tr(step.link.label)}</a>
              )}
              {step.copy.map((copy) => <CopyValueField key={copy.label} copy={copy} />)}
              {step.createKey && (
                <a className="btn-primary inline-flex min-h-11 items-center" href={createKeyHref}><T>Create an API key</T></a>
              )}
              {step.note && <p className="text-sm font-medium">{tr(step.note, vars)}</p>}
              {step.source && (
                <p className="text-xs text-muted">
                  <T>Checked against the official docs:</T>{" "}
                  <a className="text-link break-all" href={step.source} rel="noopener noreferrer" target="_blank">{step.source}</a>
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function CopyValueField({ copy }: { copy: CopyValue }) {
  const tr = useTr();
  if (!copy.multiline) return <CopyField label={tr(copy.label)} value={copy.value} />;
  return <CopyBlock label={tr(copy.label)} value={copy.value} />;
}

/** A multi-line value, such as a config file or a prompt, with a Copy button. */
export function CopyBlock({ label, value }: { label: string; value: string }) {
  const tr = useTr();
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">{label}</p>
        <button
          type="button"
          className="btn-secondary shrink-0 px-3 py-2 text-sm"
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
      </div>
      <pre aria-label={label} className="overflow-x-auto whitespace-pre-wrap break-words rounded-xl border border-border bg-surface-muted p-3 font-mono text-sm">
        {value}
      </pre>
    </div>
  );
}
