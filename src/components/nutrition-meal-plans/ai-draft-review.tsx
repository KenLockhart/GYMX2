import { T } from "@/i18n/t";
import type { AiDraftReview, DraftIssue, Nutrients } from "@/lib/ai-agents";

// Shown above the builder on plans an AI agent saved: where it came from, what GYMX2's checks
// found, and the computed totals per day for the plan as it is now.

const fmt = (value: number | null | undefined, digits = 0) =>
  typeof value === "number" && Number.isFinite(value)
    ? value.toLocaleString("en-US", { maximumFractionDigits: digits })
    : "—";

function IssueList({ issues, tone }: { issues: DraftIssue[]; tone: "warning" | "error" }) {
  return (
    <ul className={`list-disc space-y-1 pl-5 text-sm ${tone === "error" ? "text-danger" : ""}`}>
      {issues.map((issue, index) => (
        <li key={`${issue.path}:${issue.code}:${index}`}>
          {issue.message} <span className="font-mono text-xs text-muted">({issue.path})</span>
        </li>
      ))}
    </ul>
  );
}

function TotalsCells({ totals }: { totals: Nutrients }) {
  return (
    <>
      <td className="py-2 pr-3 tabular-nums">{fmt(totals.energy_kcal)}</td>
      <td className="py-2 pr-3 tabular-nums">{fmt(totals.protein_g, 1)}</td>
      <td className="py-2 pr-3 tabular-nums">{fmt(totals.carbohydrate_g, 1)}</td>
      <td className="py-2 pr-3 tabular-nums">{fmt(totals.fat_g, 1)}</td>
    </>
  );
}

export function AiDraftBadge({ sourceApp }: { sourceApp: string | null }) {
  return (
    <p className="inline-flex flex-wrap items-center gap-2">
      <span className="rounded-full bg-accent px-2.5 py-1 text-xs font-bold uppercase tracking-wider text-white"><T>AI draft</T></span>
      {sourceApp ? (
        <span className="text-sm text-muted"><T vars={{ app: sourceApp }}>{"From {app}"}</T></span>
      ) : null}
    </p>
  );
}

export function AiDraftReviewPanel({ review }: { review: AiDraftReview }) {
  const target = review.targets?.target_kcal_per_day;
  return (
    <section aria-labelledby="ai-draft-review" className="space-y-4 rounded-2xl border border-accent bg-surface p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <AiDraftBadge sourceApp={review.source_app} />
          <h2 id="ai-draft-review" className="text-2xl font-semibold"><T>Review this AI draft</T></h2>
          <p className="max-w-3xl text-sm text-muted">
            <T>An AI agent built this plan from GYMX2 foods. GYMX2 computed every number below. Check the meals before you publish: nothing goes live until you do.</T>
          </p>
        </div>
        {review.version > 1 && (
          <p className="text-sm text-muted"><T vars={{ version: review.version }}>{"Version {version}"}</T></p>
        )}
      </div>

      {review.errors.length > 0 && (
        <div className="space-y-2 rounded-xl border border-danger/40 p-4">
          <h3 className="font-semibold text-danger"><T>Needs fixes</T></h3>
          <p className="text-sm text-muted"><T>A food or recipe in this draft changed after the agent saved it. Fix these meals in the builder.</T></p>
          <IssueList issues={review.errors} tone="error" />
        </div>
      )}

      {review.warnings.length > 0 ? (
        <div className="space-y-2 rounded-xl border border-border p-4">
          <h3 className="font-semibold"><T>Warnings</T></h3>
          <IssueList issues={review.warnings} tone="warning" />
        </div>
      ) : review.errors.length === 0 ? (
        <p className="text-sm text-success"><T>GYMX2&apos;s checks found no warnings.</T></p>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[32rem] text-left text-sm">
          <caption className="pb-2 text-left text-sm text-muted">
            {typeof target === "number" ? (
              <T vars={{ kcal: fmt(target) }}>{"Computed totals per day. Daily target: {kcal} kcal."}</T>
            ) : (
              <T>Computed totals per day.</T>
            )}
          </caption>
          <thead className="text-xs uppercase tracking-wider text-muted">
            <tr>
              <th className="py-2 pr-3"><T>Day</T></th>
              <th className="py-2 pr-3"><T>Calories</T></th>
              <th className="py-2 pr-3"><T>Protein (g)</T></th>
              <th className="py-2 pr-3"><T>Carbs (g)</T></th>
              <th className="py-2 pr-3"><T>Fat (g)</T></th>
            </tr>
          </thead>
          <tbody>
            {review.days.map((day) => (
              <tr key={day.day} className="border-t border-border">
                <td className="py-2 pr-3"><T vars={{ day: day.day }}>{"Day {day}"}</T></td>
                <TotalsCells totals={day.totals} />
              </tr>
            ))}
            <tr className="border-t border-border font-semibold">
              <td className="py-2 pr-3"><T>Daily average</T></td>
              <TotalsCells totals={review.totals.daily_average} />
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}
