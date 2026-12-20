"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { T } from "@/i18n/t";

export function FreeInviteFitnessAdditionDecision({
  inviteId,
  userId,
  email,
  action,
}: {
  inviteId: string;
  userId: string | null;
  email: string;
  action: (input: { inviteId: string; approve: boolean; reviewNote?: string }) => Promise<{ error?: string }>;
}) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function decide(approve: boolean) {
    setError(null);
    startTransition(async () => {
      const result = await action({ inviteId, approve, reviewNote: note });
      if (result.error) {
        setError(result.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <article className="space-y-3 rounded-xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold"><T>Coach capability request</T></h3>
          <p className="text-sm text-muted">{email}</p>
        </div>
        {userId && <Link href={`/admin/coach-profiles/${userId}`} className="text-sm text-link"><T>Review coach profile and credentials</T></Link>}
      </div>
      <p className="text-sm text-muted"><T>Approval adds the requested fitness capability only. Credential decisions and all other professional access remain in their existing review flows.</T></p>
      <label className="block space-y-1.5 text-sm">
        <span className="font-semibold"><T>Decision note</T> <span className="font-normal text-muted">(<T>required when declining</T>)</span></span>
        <textarea value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} className="field-input min-h-20" />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={pending} onClick={() => decide(true)} className="btn-primary px-4 py-2 text-sm">
          {pending ? <T>Saving...</T> : <T>Approve fitness capability</T>}
        </button>
        <button type="button" disabled={pending || !note.trim()} onClick={() => decide(false)} className="btn-secondary px-4 py-2 text-sm">
          <T>Decline request</T>
        </button>
      </div>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </article>
  );
}
