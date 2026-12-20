"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { T, useTr } from "@/i18n/t";

export function FreeInviteRoleAdditionFitnessButton({
  action,
}: {
  action: () => Promise<{ error?: string }>;
}) {
  const router = useRouter();
  const tr = useTr();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  return (
    <div className="space-y-2">
      <button
        type="button"
        className="btn-primary"
        disabled={pending || submitted}
        onClick={() => {
          setError(null);
          startTransition(async () => {
            const result = await action();
            if (result.error) {
              setError(result.error);
              return;
            }
            setSubmitted(true);
            router.refresh();
          });
        }}
      >
        {pending ? tr("Sending...") : submitted ? tr("Request submitted") : tr("Request coach capability review")}
      </button>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {!error && submitted && <p role="status" className="text-sm text-success"><T>Your coach capability request was sent for admin review.</T></p>}
    </div>
  );
}
