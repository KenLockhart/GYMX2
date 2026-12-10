"use client";

import { useRef, useState, useTransition } from "react";
import {
  addCredential,
  attachCredentialDocument,
  deleteCredential,
  prepareCredentialDocument,
  renewCredential,
  requestVerification,
} from "@/app/(app)/profile/coach/credential-actions";
import {
  canRequestReview,
  CREDENTIAL_KINDS,
  type CredentialKind,
  DISPLAY_LABEL,
  KNOWN_ORGANIZATIONS,
  kindLabel,
  PROFESSIONAL_CLASSIFICATIONS,
  US_STATES,
} from "@/lib/credentials";
import type { OwnCredential } from "@/lib/credentials-server";
import { createBrowserSupabase } from "@/lib/supabase/client";
import { Note, SelectInput, TextInput } from "./fields";
import { T, useTr } from "@/i18n/t";

const EMPTY = {
  kind: "certification" as CredentialKind,
  organization: "",
  title: "",
  credentialNumber: "",
  issuedOn: "",
  expiresOn: "",
  professionalClassification: "fitness_trainer",
  jurisdictionCountry: "US",
  jurisdictionRegion: "",
};

const TONE = {
  verified: "border-success/50 text-success",
  pending: "border-border text-foreground",
  unverified: "border-border text-muted",
  expired: "border-danger/60 text-danger",
  info_requested: "border-accent/60 text-accent",
  revoked: "border-danger/60 text-danger",
} as const;

export function CredentialsStep({
  credentials,
  onChange,
  defaults,
}: {
  credentials: OwnCredential[];
  onChange: (credentials: OwnCredential[]) => void;
  // Starting qualification and state for a new credential, e.g. what a Nutritionist applied for.
  defaults?: { professionalClassification?: string; jurisdictionRegion?: string };
}) {
  const tr = useTr();
  const blank = { ...EMPTY, ...defaults };
  const [form, setForm] = useState(blank);
  const [adding, setAdding] = useState(credentials.length === 0);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploadFor, setUploadFor] = useState<string | null>(null);
  const [renewing, setRenewing] = useState<string | null>(null);
  const [renewal, setRenewal] = useState({ issuedOn: "", expiresOn: "" });

  function run(
    action: () => Promise<{ error?: string; credentials?: OwnCredential[] }>,
    after?: () => void,
  ) {
    setError(null);
    start(async () => {
      const result = await action();
      if (result.error) return setError(result.error);
      if (result.credentials) onChange(result.credentials);
      after?.();
    });
  }

  function upload(file: File | undefined) {
    const id = uploadFor;
    if (!file || !id) return;
    run(async () => {
      const prepared = await prepareCredentialDocument({
        name: file.name,
        size: file.size,
      });
      if (!prepared.path || !prepared.token)
        return { error: prepared.error ?? tr("Upload failed.") };
      const { error: uploadError } = await createBrowserSupabase()
        .storage.from("credential-docs")
        .uploadToSignedUrl(prepared.path, prepared.token, file, {
          contentType: file.type,
        });
      if (uploadError)
        return { error: "The document didn't upload. Please try again." };
      return attachCredentialDocument(id, prepared.path);
    });
  }

  return (
    <div className="space-y-5">
      <Note>
        <T>
          Add each certification, then upload the certificate and ask GYMX2 to
          verify it. An admin checks it with the organization that issued it.
          Your account and profile stay active while a credential is checked.
          Members see only approved, unexpired credentials, marked GYMX2
          verified: never your ID number, documents or ones still being
          checked.
        </T>
      </Note>

      {credentials.length > 0 && (
        <ul className="space-y-3">
          {credentials.map((c) => (
            <li
              key={c.id}
              className="space-y-3 rounded-xl border border-border p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold">{c.title}</p>
                  <p className="text-sm text-muted">
                    {c.organization} ·{" "}
                    <T>
                      <T>{kindLabel(c.kind)}</T>
                    </T>
                    {c.professionalClassification !== "fitness_trainer" &&
                      ` · ${PROFESSIONAL_CLASSIFICATIONS.find((item) => item.value === c.professionalClassification)?.label ?? "Nutrition qualification"}`}
                    {c.jurisdictionRegion && ` · ${c.jurisdictionRegion}, US`}
                    {c.expiresOn && ` · expires ${c.expiresOn}`}
                  </p>
                </div>
                <span
                  className={`rounded-full border px-3 py-1 text-xs font-semibold ${c.shown ? TONE[c.shown] : "border-danger/60 text-danger"}`}
                >
                  <T>
                    {c.shown
                      ? DISPLAY_LABEL[c.shown]
                      : "Rejected: see note"}
                  </T>
                </span>
              </div>
              {(c.status === "rejected" ||
                c.status === "info_requested" ||
                c.status === "revoked") &&
                c.adminNote && (
                <p className="rounded-lg bg-surface-raised p-3 text-sm">
                  <span className="font-semibold">
                    <T>GYMX2 note:</T>
                  </span>{" "}
                  {c.adminNote}
                </p>
              )}
              <div className="flex flex-wrap gap-2 text-sm">
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    setUploadFor(c.id);
                    fileInput.current?.click();
                  }}
                  className="btn-secondary px-3 py-1.5 text-sm"
                >
                  {c.hasDocument
                    ? tr("Replace document")
                    : tr("Upload certificate")}
                </button>
                {canRequestReview(c.status) && (
                  <button
                    type="button"
                    disabled={pending || !c.hasDocument}
                    title={
                      c.hasDocument
                        ? undefined
                        : tr("Upload the certificate first")
                    }
                    onClick={() => run(() => requestVerification(c.id))}
                    className="btn-primary px-3 py-1.5 text-sm"
                  >
                    <T>
                      {c.status === "unverified"
                        ? "Ask GYMX2 to verify"
                        : "Send for review again"}
                    </T>
                  </button>
                )}
                {c.expiresOn && (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => {
                      setRenewing(renewing === c.id ? null : c.id);
                      setRenewal({ issuedOn: "", expiresOn: "" });
                    }}
                    className="btn-secondary px-3 py-1.5 text-sm"
                  >
                    <T>Renew or update expiry</T>
                  </button>
                )}
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    if (
                      window.confirm(tr("Remove {title}?", { title: c.title }))
                    )
                      run(() => deleteCredential(c.id));
                  }}
                  className="cursor-pointer px-2 text-muted hover:text-danger"
                >
                  <T>Remove</T>
                </button>
              </div>
              {renewing === c.id && (
                <div className="grid gap-3 rounded-lg border border-dashed border-border p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                  <label className="block space-y-1.5">
                    <span className="block text-sm font-semibold">
                      <T>New issue date (optional)</T>
                    </span>
                    <input
                      type="date"
                      value={renewal.issuedOn}
                      onChange={(e) =>
                        setRenewal({ ...renewal, issuedOn: e.target.value })
                      }
                      className="field-input"
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="block text-sm font-semibold">
                      <T>New expiry date</T>
                    </span>
                    <input
                      type="date"
                      value={renewal.expiresOn}
                      onChange={(e) =>
                        setRenewal({ ...renewal, expiresOn: e.target.value })
                      }
                      className="field-input"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() =>
                      run(
                        () => renewCredential(c.id, renewal),
                        () => setRenewing(null),
                      )
                    }
                    className="btn-primary px-3 py-2 text-sm"
                  >
                    <T>Save dates</T>
                  </button>
                  <p className="text-xs text-muted sm:col-span-3">
                    <T>
                      Upload the renewed certificate too, then send it for
                      review. Members see it again once GYMX2 approves it.
                    </T>
                  </p>
                </div>
              )}
              {c.hasDocument && c.status !== "verified" && (
                <p className="text-xs text-muted">
                  <T>
                    Certificate uploaded. Changing any detail sends it back for
                    checking.
                  </T>
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      <input
        ref={fileInput}
        type="file"
        accept="application/pdf,image/jpeg,image/png,image/webp"
        hidden
        onChange={(event) => {
          upload(event.target.files?.[0]);
          event.target.value = "";
        }}
      />

      {adding ? (
        <div className="space-y-4 rounded-xl border border-dashed border-border p-4">
          <p className="font-semibold">
            <T>Add a credential</T>
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectInput
              label={tr("Type")}
              value={form.kind}
              options={CREDENTIAL_KINDS}
              onChange={(v) => v && setForm({ ...form, kind: v })}
            />
            <SelectInput
              label={tr("Professional qualification")}
              value={form.professionalClassification}
              options={PROFESSIONAL_CLASSIFICATIONS}
              onChange={(v) => v && setForm({ ...form, professionalClassification: v })}
            />
            <SelectInput
              label={tr("US professional jurisdiction (state)")}
              value={form.jurisdictionRegion || null}
              options={US_STATES}
              emptyLabel={tr("Not state-specific")}
              onChange={(v) => setForm({ ...form, jurisdictionRegion: v ?? "" })}
            />
            <div className="space-y-1.5">
              <TextInput
                label={tr("Organization")}
                value={form.organization}
                onChange={(v) => setForm({ ...form, organization: v })}
                max={100}
                placeholder={tr("NASM")}
                hint={tr("Who issued it")}
              />
              <div className="flex flex-wrap gap-1">
                {KNOWN_ORGANIZATIONS.slice(0, 6).map((org) => (
                  <button
                    key={org}
                    type="button"
                    onClick={() => setForm({ ...form, organization: org })}
                    className="cursor-pointer rounded-full border border-border px-2 py-0.5 text-xs text-muted hover:text-foreground"
                  >
                    {org}
                  </button>
                ))}
              </div>
            </div>
            <TextInput
              label={tr("Credential name")}
              value={form.title}
              onChange={(v) => setForm({ ...form, title: v })}
              max={120}
              placeholder={tr("Certified Personal Trainer")}
            />
            <TextInput
              label={tr("Certificate or license number (private)")}
              value={form.credentialNumber}
              onChange={(v) => setForm({ ...form, credentialNumber: v })}
              max={80}
              hint={tr("Only GYMX2 admins see this, to look it up.")}
            />
            <label className="block space-y-1.5">
              <span className="block text-sm font-semibold">
                <T>Issued</T>
              </span>
              <input
                type="date"
                value={form.issuedOn}
                onChange={(e) => setForm({ ...form, issuedOn: e.target.value })}
                className="field-input"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="block text-sm font-semibold">
                <T>Expires</T>
              </span>
              <input
                type="date"
                value={form.expiresOn}
                onChange={(e) =>
                  setForm({ ...form, expiresOn: e.target.value })
                }
                className="field-input"
              />
            </label>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                run(
                  () => addCredential(form),
                  () => {
                    setForm(blank);
                    setAdding(false);
                  },
                )
              }
              className="btn-primary"
            >
              {pending ? tr("Adding...") : tr("Add credential")}
            </button>
            {credentials.length > 0 && (
              <button
                type="button"
                onClick={() => setAdding(false)}
                className="btn-secondary"
              >
                <T>Cancel</T>
              </button>
            )}
          </div>
        </div>
      ) : (
        credentials.length < 20 && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="btn-secondary px-4 py-2 text-sm"
          >
            <T>Add another credential</T>
          </button>
        )
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {tr(error)}
        </p>
      )}
    </div>
  );
}
