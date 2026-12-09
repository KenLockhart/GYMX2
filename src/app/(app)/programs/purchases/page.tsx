import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm, FormStatus, SubmitButton } from "@/components/form-parts";
import { LOCALE_TAG } from "@/i18n/config";
import { getLocale, getTr } from "@/i18n/server";
import { T } from "@/i18n/t";
import { requireAuthenticatedAccount } from "@/lib/auth";
import { formatProgramPrice, programPurchaseRows, programPurchaseStatus } from "@/lib/program-purchases-view";
import { createClient } from "@/lib/supabase/server";
import { cancelProgramSubscriptionAction } from "../actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr())("Program purchases") };
}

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

export default async function ProgramPurchasesPage() {
  const { profile } = await requireAuthenticatedAccount();
  const [tr, locale] = await Promise.all([getTr(), getLocale()]);
  const supabase = await createClient();
  const [{ data: attempts, error: attemptsError }, { data: grants, error: grantsError }] = await Promise.all([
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
  const rows = programPurchaseRows(
    (attempts ?? []) as Attempt[],
    (grants ?? []) as { source_attempt_id: string; status: string; paid_through: string | null }[],
  );
  const date = (iso: string) =>
    new Date(iso).toLocaleDateString(LOCALE_TAG[locale], {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "America/New_York",
    });

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link href="/programs" className="text-link text-sm"><T>Back to Programs</T></Link>
      <header>
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-accent"><T>Member billing</T></p>
        <h1 className="mt-2 text-4xl"><T>Program purchases</T></h1>
        <p className="mt-2 text-sm text-muted"><T>Program subscriptions are separate from GYMX2 membership. Canceling normally keeps access through the paid period. Any refund, including a partial refund, or a card dispute pauses access and stops future Program charges.</T></p>
      </header>
      {attemptsError || grantsError ? (
        <p role="alert" className="rounded-xl border border-danger p-5 text-danger">
          <T>We couldn&apos;t load your program purchases. Refresh to try again.</T>
        </p>
      ) : rows.length === 0 ? (
        <p className="rounded-xl border border-border bg-surface p-5 text-muted"><T>Your program purchases will appear here.</T></p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
          {rows.map(({ attempt, accessActive, hasSubscription, paidUntil, status }) => (
            <li key={attempt.id} className="flex flex-wrap items-start justify-between gap-4 p-5">
              <div>
                <Link className="font-semibold text-link" href={`/programs/${attempt.program_id}`}>{attempt.program_title_snapshot}</Link>
                <p className="mt-1 text-sm text-muted">
                  {formatProgramPrice(attempt.price_cents, attempt.pricing_mode, tr)} ·{" "}
                  {programPurchaseStatus(status, paidUntil ? date(paidUntil) : null, tr)}
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                {accessActive && <Link href={`/programs/${attempt.program_id}`} className="btn-secondary"><T>Open program</T></Link>}
                {hasSubscription && !attempt.cancel_at_period_end && (
                  <ActionForm action={cancelProgramSubscriptionAction} confirmMessage={tr("Cancel this Program subscription at the end of its current paid period?")}>
                    <input type="hidden" name="program_id" value={attempt.program_id} />
                    <SubmitButton pendingText={tr("Scheduling…")} className="text-sm text-muted hover:text-danger"><T>Cancel subscription</T></SubmitButton>
                    <FormStatus />
                  </ActionForm>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
