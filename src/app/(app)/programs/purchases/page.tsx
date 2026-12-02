import Link from "next/link";
import { ActionForm, FormStatus, SubmitButton } from "@/components/form-parts";
import { requireAuthenticatedAccount } from "@/lib/auth";
import { isProgramAccessGrantCurrent } from "@/lib/programs";
import { createClient } from "@/lib/supabase/server";
import { cancelProgramSubscriptionAction } from "../actions";

type Attempt = {
  id: string;
  program_id: string;
  program_title_snapshot: string;
  pricing_mode: "one_time" | "monthly";
  price_cents: number;
  status: string;
  paid_through: string | null;
  subscription_state: string | null;
  cancel_at_period_end: boolean;
};

function amount(cents: number, monthly: boolean) {
  const formatted = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
  return monthly ? `${formatted} / month` : `${formatted} one-time`;
}

export default async function ProgramPurchasesPage() {
  const { profile } = await requireAuthenticatedAccount();
  const supabase = await createClient();
  const [{ data: attempts }, { data: grants }] = await Promise.all([
    supabase
      .from("program_checkout_attempts")
      .select("id, program_id, program_title_snapshot, pricing_mode, price_cents, status, paid_through, subscription_state, cancel_at_period_end")
      .eq("member_id", profile.id)
      .order("created_at", { ascending: false }),
    supabase
      .from("program_access_grants")
      .select("source_attempt_id, status, paid_through")
      .eq("member_id", profile.id),
  ]);
  const rows = (attempts ?? []) as Attempt[];
  const grantByAttempt = new Map((grants ?? []).map((grant) => [grant.source_attempt_id, grant]));

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link href="/programs" className="text-link text-sm">Back to Programs</Link>
      <header>
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-accent">Member billing</p>
        <h1 className="mt-2 text-4xl">Program purchases</h1>
        <p className="mt-2 text-sm text-muted">Program subscriptions are separate from GYMX2 membership. Canceling normally keeps access through the paid period. Any refund, including a partial refund, or a card dispute pauses access and stops future Program charges.</p>
      </header>
      {rows.length === 0 ? (
        <p className="rounded-xl border border-border bg-surface p-5 text-muted">Your program purchases will appear here.</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
          {rows.map((attempt) => {
            const grant = grantByAttempt.get(attempt.id);
            const hasSubscription = attempt.pricing_mode === "monthly" && Boolean(attempt.subscription_state) && !["canceled", "incomplete_expired"].includes(attempt.subscription_state ?? "");
            const paidUntil = grant?.paid_through ?? attempt.paid_through;
            const accessActive = Boolean(grant && isProgramAccessGrantCurrent({
              source_type: attempt.pricing_mode,
              status: grant.status,
              paid_through: paidUntil,
            }));
            const status = grant?.status === "held"
              ? "Access paused for payment review"
              : accessActive
                ? paidUntil ? `Access through ${new Date(paidUntil).toLocaleDateString("en-US")}` : "Purchased"
                : attempt.subscription_state === "past_due" ? "Payment needs attention"
                  : attempt.cancel_at_period_end ? "Cancellation scheduled"
                    : attempt.status === "open" || attempt.status === "unknown" ? "Checkout pending"
                      : "Ended";
            return (
              <li key={attempt.id} className="flex flex-wrap items-start justify-between gap-4 p-5">
                <div>
                  <Link className="font-semibold text-link" href={`/programs/${attempt.program_id}`}>{attempt.program_title_snapshot}</Link>
                  <p className="mt-1 text-sm text-muted">{amount(attempt.price_cents, attempt.pricing_mode === "monthly")} · {status}</p>
                </div>
                <div className="flex flex-wrap gap-3">
                  {accessActive && <Link href={`/programs/${attempt.program_id}`} className="btn-secondary">Open program</Link>}
                  {hasSubscription && !attempt.cancel_at_period_end && (
                    <ActionForm action={cancelProgramSubscriptionAction} confirmMessage="Cancel this Program subscription at the end of its current paid period?">
                      <input type="hidden" name="program_id" value={attempt.program_id} />
                      <SubmitButton pendingText="Scheduling…" className="text-sm text-muted hover:text-danger">Cancel subscription</SubmitButton>
                      <FormStatus />
                    </ActionForm>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
