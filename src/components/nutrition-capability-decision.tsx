"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  requestNutritionEducationInfo,
  reviewNutritionEducationCapability,
} from "@/app/(app)/admin/credentials/actions";

export type NutritionCredentialCandidate = {
  id: string;
  title: string;
  organization: string;
  jurisdiction_region: string | null;
  expires_on: string | null;
};

export function NutritionCapabilityDecision({
  capabilityId,
  credentials,
}: {
  capabilityId: string;
  credentials: NutritionCredentialCandidate[];
}) {
  const router = useRouter();
  const [credentialId, setCredentialId] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function decide(approve: boolean) {
    setError(null);
    start(async () => {
      const result = await reviewNutritionEducationCapability({
        capabilityId,
        credentialId: approve ? credentialId || null : null,
        approve,
        note,
      });
      if (result.error) return setError(result.error);
      router.refresh();
    });
  }

  function requestInfo() {
    setError(null);
    start(async () => {
      const result = await requestNutritionEducationInfo({ capabilityId, note });
      if (result.error) return setError(result.error);
      router.refresh();
    });
  }

  return (
    <div className="space-y-3 border-t border-border pt-3">
      <label className="block space-y-1.5 text-sm">
        <span className="font-semibold">Verified credential for this exact classification and state</span>
        <select
          value={credentialId}
          onChange={(event) => setCredentialId(event.target.value)}
          className="field-input"
        >
          <option value="">Choose a verified credential</option>
          {credentials.map((credential) => (
            <option key={credential.id} value={credential.id}>
              {credential.title} · {credential.organization}
              {credential.jurisdiction_region ? ` · ${credential.jurisdiction_region}` : ""}
            </option>
          ))}
        </select>
      </label>
      <label className="block space-y-1.5 text-sm">
        <span className="font-semibold">Review note</span>
        <input
          value={note}
          maxLength={500}
          onChange={(event) => setNote(event.target.value)}
          className="field-input"
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={pending || credentials.length === 0 || !credentialId}
          onClick={() => decide(true)}
          className="btn-primary px-4 py-2 text-sm"
        >
          Approve general education
        </button>
        <button
          type="button"
          disabled={pending || !note.trim()}
          onClick={() => decide(false)}
          className="btn-secondary px-4 py-2 text-sm"
        >
          Decline application
        </button>
        <button
          type="button"
          disabled={pending || !note.trim()}
          onClick={requestInfo}
          className="btn-secondary px-4 py-2 text-sm"
        >
          Request more information
        </button>
      </div>
      {credentials.length === 0 && (
        <p className="text-xs text-muted">No matching current verified credential is available. Approving the credential alone does not approve this capability.</p>
      )}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </div>
  );
}
