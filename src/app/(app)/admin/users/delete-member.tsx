"use client";

import { useActionState, useId, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { deleteMember } from "./delete-actions";

export function DeleteMember({ id, email }: { id: string; email: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [typed, setTyped] = useState("");
  const [result, action, busy] = useActionState(deleteMember, {});
  if (result.deleted) return <p role="status">Member deleted.</p>;
  return (
    <>
      <button type="button" className="inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-danger/40 px-3 py-2 text-sm font-semibold text-danger hover:bg-danger/10"
        onClick={() => { setTyped(""); dialog.current?.showModal(); }}>
        <Trash2 aria-hidden="true" size={16} /> Delete Member
      </button>
      <dialog ref={dialog} aria-labelledby={title} onCancel={(event) => { if (busy) event.preventDefault(); }}
        className="fixed inset-0 m-auto w-[min(92vw,28rem)] rounded-xl border border-border bg-surface p-6 text-foreground shadow-2xl backdrop:bg-black/75">
        <form action={action} className="space-y-4">
          <h2 id={title} className="text-3xl">Delete member?</h2>
          <p className="break-all font-bold">{email}</p>
          <p className="text-sm">This will cancel the member’s GYMX2 subscriptions immediately and permanently delete their login, profile and personal data. No refund is issued. Transaction history is retained.</p>
          <input type="hidden" name="member_id" value={id} />
          <input type="hidden" name="permanent" value="yes" />
          <label className="block space-y-2 text-sm font-semibold">
            <span>Type the member’s email to confirm</span>
            <input name="confirm_email" value={typed} onChange={(event) => setTyped(event.target.value)}
              type="email" className="field-input w-full" required autoComplete="off" readOnly={busy} />
          </label>
          {result.error && <p role="alert" className="text-sm text-danger">{result.error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => dialog.current?.close()}>Cancel</button>
            <button type="submit" className="rounded-lg bg-red-700 px-4 py-2 text-sm font-bold text-white hover:bg-red-800 disabled:opacity-50"
              disabled={busy || typed.trim().toLowerCase() !== email.toLowerCase()}>
              {busy ? "Deleting…" : "Delete permanently"}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
