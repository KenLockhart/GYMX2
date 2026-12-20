import type { Metadata } from "next";
import Link from "next/link";
import { formatMoney } from "@/lib/armory";
import { requireAdmin } from "@/lib/auth";
import { getFreeInviteRevenueSummary } from "@/lib/free-invites";

export const metadata: Metadata = { title: "Revenue and comps" };

function count(value: number) {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value);
}

function percent(value: number | null) {
  return value === null ? "Not available" : `${new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 }).format(value)}`;
}

function SummaryCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="rounded-xl border border-border bg-surface p-5">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="mt-2 text-3xl font-semibold">{value}</dd>
      <p className="mt-2 text-sm text-muted">{detail}</p>
    </div>
  );
}

export default async function AdminRevenuePage() {
  await requireAdmin();
  const summary = await getFreeInviteRevenueSummary();

  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <h1 className="text-5xl">Revenue and comps</h1>
        <p className="max-w-3xl text-muted">
          This page shows operational Free Invite subscription comps only. Comped subscriptions are excluded from revenue; finance ledgers and reports remain available only to finance-authorized staff.
        </p>
      </header>

      {!summary.ok ? (
        <p role="alert" className="rounded-lg border border-danger p-4 text-sm text-danger">
          Comp summary is temporarily unavailable. No finance ledger data is shown here.
        </p>
      ) : (
        <section aria-labelledby="comp-summary-title" className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="comp-summary-title" className="text-2xl font-semibold">Subscription comp summary</h2>
              <p className="mt-1 text-sm text-muted">Operational counts and estimated plan value waived, not booked revenue.</p>
            </div>
            <Link className="btn-secondary" href="/admin/invites">Manage invites</Link>
          </div>
          <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <SummaryCard
              label="Active comps"
              value={count(summary.data.activeComps)}
              detail="Current GYMX2 plan subscriptions with an active comp."
            />
            <SummaryCard
              label="Forgone value"
              value={formatMoney(summary.data.forgoneValueCents)}
              detail="Estimated value of time-limited GYMX2 plans waived. Not revenue."
            />
            <SummaryCard
              label="Lifetime monthly value waived"
              value={formatMoney(summary.data.lifetimeMonthlyForgoneCents)}
              detail="Ongoing monthly plan value for active Lifetime comps."
            />
            <SummaryCard
              label="Conversions"
              value={count(summary.data.conversionCount)}
              detail={`Comp conversion rate: ${percent(summary.data.conversionRate)}.`}
            />
          </dl>
        </section>
      )}
    </div>
  );
}
