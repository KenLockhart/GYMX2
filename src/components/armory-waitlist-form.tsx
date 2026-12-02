"use client";

import { startTransition, useActionState, useState } from "react";
import { submitArmoryWaitlist } from "@/app/armory/waitlist-actions";
import type { ActionState } from "@/lib/types";

export function ArmoryWaitlistForm({
  itemId,
  initiallyOpen = false,
}: {
  itemId: string;
  initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const [state, action, pending] = useActionState<ActionState, FormData>(submitArmoryWaitlist, {});

  if (state.message) {
    return <p role="status" className="rounded-lg border border-accent bg-surface p-3 text-sm text-success">{state.message}</p>;
  }

  return (
    <div className="space-y-3">
      <button
        type="button"
        className="btn-primary"
        aria-expanded={open}
        aria-controls="armory-waitlist-form"
        onClick={() => setOpen((value) => !value)}
      >
        Join the Waitlist
      </button>
      {open && (
        <form
          id="armory-waitlist-form"
          action={action}
          className="grid gap-4 rounded-xl border border-border bg-surface p-4"
          onSubmit={(event) => {
            event.preventDefault();
            const submitter = (event.nativeEvent as SubmitEvent).submitter;
            const formData = new FormData(event.currentTarget, submitter);
            startTransition(() => action(formData));
          }}
        >
          <input type="hidden" name="item_id" value={itemId} />
          <label className="grid gap-1 text-sm font-medium">
            Name
            <input
              name="name"
              autoComplete="name"
              maxLength={100}
              required
              className="field-input"
            />
          </label>
          <label className="grid gap-1 text-sm font-medium">
            Email
            <input
              name="email"
              type="email"
              autoComplete="email"
              maxLength={254}
              required
              className="field-input"
            />
          </label>
          <label className="grid gap-1 text-sm font-medium">
            Mobile phone
            <input
              name="phone"
              type="tel"
              autoComplete="tel"
              inputMode="tel"
              maxLength={32}
              required
              className="field-input"
            />
          </label>
          {state.error && <p role="alert" className="text-sm text-danger">{state.error}</p>}
          {state.message && <p role="status" className="text-sm text-success">{state.message}</p>}
          <button type="submit" disabled={pending} className="btn-primary w-full">
            {pending ? "Joining…" : "Join the Waitlist"}
          </button>
          <p className="text-xs text-muted">
            We’ll use your contact details only to let you know when this item is available.
          </p>
        </form>
      )}
    </div>
  );
}

