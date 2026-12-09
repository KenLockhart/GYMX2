"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { reviewCredential } from "@/app/(app)/admin/credentials/actions";
import type { CredentialRowStatus } from "@/lib/credentials";

type Decision = "approve" | "reject" | "request_info" | "revoke" | "note";

// Admin review of one credential. Each decision applies to this credential only: approving
// publishes it on the Coach's profile; rejecting, asking for information or revoking keeps it off
// the profile without touching the Coach's account, membership or other credentials.
export function CredentialDecision({
  id,
  status = "pending",
}: {
  id: string;
  status?: CredentialRowStatus;
}) {
  const router = useRouter();
  const [source, setSource] = useState("");
  const [coachNote, setCoachNote] = useState("");
  const [internalNote, setInternalNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const reviewable = status === "pending" || status === "info_requested";

  function decide(decision: Decision) {
    setError(null);
    start(async () => {
      const result = await reviewCredential({ id, decision, source, coachNote, internalNote });
      if (result.error) return setError(result.error);
      setSource("");
      setCoachNote("");
      setInternalNote("");
      router.refresh();
    });
  }

  return (
    <div className="space-y-3 border-t border-border pt-3">
      <div className="grid gap-3 sm:grid-cols-3">
        {status === "pending" && (
          <label className="block space-y-1.5 text-sm">
            <span className="font-semibold">Where you checked it (to approve)</span>
            <input
              value={source}
              maxLength={200}
              onChange={(e) => setSource(e.target.value)}
              placeholder="NASM online verification, certificate number matched"
              className="field-input"
            />
          </label>
        )}
        {(reviewable || status === "verified") && (
          <label className="block space-y-1.5 text-sm">
            <span className="font-semibold">Note to the coach</span>
            <input
              value={coachNote}
              maxLength={500}
              onChange={(e) => setCoachNote(e.target.value)}
              placeholder={
                status === "verified"
                  ? "Why this credential no longer shows as verified"
                  : "What we need, or why it couldn't be verified"
              }
              className="field-input"
            />
          </label>
        )}
        <label className="block space-y-1.5 text-sm">
          <span className="font-semibold">Internal review note (Admins only)</span>
          <input
            value={internalNote}
            maxLength={500}
            onChange={(e) => setInternalNote(e.target.value)}
            placeholder="Checked against the registry on…"
            className="field-input"
          />
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        {status === "pending" && (
          <button type="button" disabled={pending} onClick={() => decide("approve")} className="btn-primary px-4 py-2 text-sm">
            Approve and publish
          </button>
        )}
        {status === "pending" && (
          <button type="button" disabled={pending} onClick={() => decide("request_info")} className="btn-secondary px-4 py-2 text-sm">
            Ask for more information
          </button>
        )}
        {reviewable && (
          <button type="button" disabled={pending} onClick={() => decide("reject")} className="btn-secondary px-4 py-2 text-sm">
            Reject
          </button>
        )}
        {status === "verified" && (
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              if (window.confirm("Revoke this credential? It leaves the Coach's public profile. Their account stays active."))
                decide("revoke");
            }}
            className="btn-secondary px-4 py-2 text-sm"
          >
            Revoke
          </button>
        )}
        <button type="button" disabled={pending} onClick={() => decide("note")} className="cursor-pointer px-2 text-sm text-muted hover:text-foreground">
          Save internal note only
        </button>
      </div>
      <p className="text-xs text-muted">
        Decisions never suspend or deactivate the Coach account. Account suspension is a separate Admin action.
      </p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
