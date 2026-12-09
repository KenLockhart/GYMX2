import Link from "next/link";
import { T } from "@/i18n/t";
import { SUPPORT_EMAIL } from "@/lib/legal";

export type WorkspaceStatus = "pending" | "needs_info" | "rejected" | "suspended" | "authorization_unavailable" | "approved";
export type WorkspaceChecklistItem = {
  label: string;
  complete: boolean;
  href: string;
  action: string;
};
export type WorkspaceMetric = {
  label: string;
  value: string | null;
  detail: string;
  href?: string;
};
export type WorkspaceActivity = {
  id: string;
  label: string;
  title: string;
  href: string;
  updatedAt: string;
};

const STATUS_COPY: Record<WorkspaceStatus, { label: string; body: string; tone: string }> = {
  pending: {
    label: "Application under review",
    body: "Your nutrition education application is waiting for review. You can prepare private drafts while you wait.",
    tone: "border-accent/40 bg-accent/5",
  },
  needs_info: {
    label: "More information requested",
    body: "GYMX2 needs more information before it can finish reviewing this application.",
    tone: "border-warning/50 bg-warning/5",
  },
  rejected: {
    label: "Application not approved",
    body: "Review the note and update your qualification or application before requesting another review.",
    tone: "border-danger/40 bg-danger/5",
  },
  suspended: {
    label: "Nutrition publishing is suspended",
    body: "Your nutrition education publishing permission is suspended. Private work and publication permissions remain separately controlled.",
    tone: "border-danger/50 bg-danger/5",
  },
  authorization_unavailable: {
    label: "Nutrition publishing is unavailable",
    body: "Your approved credential is no longer current. Publishing and sharing reviewed resources are paused; you can keep editing your own drafts while you update it.",
    tone: "border-danger/50 bg-danger/5",
  },
  approved: {
    label: "Approved nutrition educator",
    body: "You can publish general nutrition education. This does not authorize individualized care, clinical services or meal plan assignment. You see a member's health information only when that member shares their intake with you.",
    tone: "border-success/50 bg-success/5",
  },
};

export function WorkspaceApprovalBanner({
  status,
  note,
  items,
}: {
  status: WorkspaceStatus;
  note?: string;
  items: WorkspaceChecklistItem[];
}) {
  if (status === "approved") return null;

  const isLocked = status === "suspended" || status === "authorization_unavailable";
  const isRejected = status === "rejected";
  const done = items.filter((item) => item.complete).length;
  const percent = items.length ? Math.round((done / items.length) * 100) : 0;
  const pill = status === "needs_info" ? "NEEDS INFO"
    : isRejected ? "NOT APPROVED"
      : isLocked ? "PUBLISHING LOCKED" : "IN REVIEW";
  const title = status === "needs_info" ? "Update your application"
    : isRejected ? "Your application was not approved"
      : status === "suspended" ? "Nutrition publishing is suspended"
        : status === "authorization_unavailable" ? "Your credential needs an update"
          : "Finish your profile for admin approval";
  const body = status === "needs_info"
    ? "GYMX2 needs the information below before review can continue."
    : isRejected
      ? "Review the administrator's note. Contact support if you need help with the decision."
      : isLocked
        ? "Publishing and sharing reviewed resources are paused while your credential is updated. You can keep editing your own private drafts."
        : "{done} of {total} steps done. Your nutrition publishing workspace unlocks once an admin approves your application.";

  return (
    <section className={`grid gap-5 rounded-2xl border bg-surface p-5 sm:p-6 xl:grid-cols-[minmax(18rem,0.9fr)_minmax(0,1.5fr)] ${status === "needs_info" || isLocked || isRejected ? "border-warning/40" : "border-border"}`} aria-labelledby="workspace-approval-title">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`inline-flex min-h-7 items-center rounded-full px-3 text-[11px] font-bold tracking-wide ${status === "needs_info" || isRejected || isLocked ? "bg-warning/10 text-warning" : "bg-warning/10 text-warning"}`}>
            <T>{pill}</T>
          </span>
          <h2 id="workspace-approval-title" className="text-lg font-semibold"><T>{title}</T></h2>
        </div>
        <p className="text-sm text-muted"><T vars={{ done, total: items.length }}>{body}</T></p>
        {note && <p className="whitespace-pre-line rounded-xl border border-border bg-background/40 p-3 text-sm"><T>Administrator note:</T> {note}</p>}
        {isRejected && <a className="inline-flex min-h-11 items-center font-semibold text-link" href={`mailto:${SUPPORT_EMAIL}`}><T>Contact support</T><span aria-hidden className="ml-1">→</span></a>}
        {isLocked && <Link className="inline-flex min-h-11 items-center font-semibold text-link" href="/profile/coach?tab=credentials"><T>Review credentials</T><span aria-hidden className="ml-1">→</span></Link>}
        {!isRejected && !isLocked && (
          <>
            <p className="text-sm text-muted"><T vars={{ done, total: items.length }}>{"{done} of {total} steps done"}</T></p>
            <div className="h-2 overflow-hidden rounded-full bg-surface-raised" role="progressbar" aria-label="Nutrition workspace setup" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={done}>
              <div className="h-full rounded-full bg-accent" style={{ width: `${percent}%` }} />
            </div>
          </>
        )}
      </div>
      {!isRejected && !isLocked && (
        <ul className="grid content-start gap-2 sm:grid-cols-2">
          {items.map((item) => (
            <li key={item.label}>
              <Link href={item.href} className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-border px-3 py-2 text-sm hover:border-accent">
                <span className="flex items-center gap-2">
                  <span aria-hidden className={`grid size-5 shrink-0 place-items-center rounded-full border text-xs ${item.complete ? "border-success bg-success text-background" : "border-border text-muted"}`}>{item.complete ? "✓" : ""}</span>
                  <span><T>{item.label}</T></span>
                </span>
                <span className="shrink-0 text-xs text-muted"><T>{item.complete ? "Complete" : item.action}</T></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function WorkspaceStatusBanner({ status, note, href = "/profile/coach?tab=credentials" }: {
  status: WorkspaceStatus;
  note?: string;
  href?: string;
}) {
  const copy = STATUS_COPY[status];
  return (
    <section className={`rounded-2xl border p-4 sm:p-5 ${copy.tone}`} aria-labelledby="workspace-status-title">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-3xl space-y-1">
          <h2 id="workspace-status-title" className="text-lg font-semibold"><T>{copy.label}</T></h2>
          <p className="text-sm text-muted"><T>{copy.body}</T></p>
          {note && <p className="whitespace-pre-line pt-1 text-sm"><T>Review note:</T> {note}</p>}
        </div>
        {status !== "approved" && status !== "suspended" && (
          <Link className="btn-secondary min-h-11 px-4 py-2" href={href}>
            <T>Review application</T>
          </Link>
        )}
      </div>
    </section>
  );
}

export function WorkspaceChecklist({ items }: { items: WorkspaceChecklistItem[] }) {
  const complete = items.filter((item) => item.complete).length;
  const percent = items.length ? Math.round((complete / items.length) * 100) : 0;
  return (
    <section className="space-y-4 rounded-2xl border border-border bg-surface p-5" aria-labelledby="workspace-checklist-title">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="workspace-checklist-title" className="text-xl font-semibold"><T>Your setup</T></h2>
          <p className="text-sm text-muted"><T>{complete} of {items.length} steps complete</T></p>
        </div>
        <span className="text-sm font-semibold text-accent">{percent}%</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-surface-raised" role="progressbar" aria-label="Workspace setup progress" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={complete}>
        <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${percent}%` }} />
      </div>
      <ul className="grid gap-2 sm:grid-cols-2">
        {items.map((item) => (
          <li key={item.label}>
            <Link href={item.href} className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-border px-3 py-2 text-sm hover:border-accent">
              <span className="flex items-center gap-2">
                <span aria-hidden className={`grid size-5 place-items-center rounded-full border text-xs ${item.complete ? "border-success bg-success text-background" : "border-border text-muted"}`}>{item.complete ? "✓" : ""}</span>
                <span><T>{item.label}</T></span>
              </span>
              <span className="shrink-0 text-xs text-muted"><T>{item.complete ? "Complete" : item.action}</T></span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function WorkspaceMetricGrid({ metrics }: { metrics: WorkspaceMetric[] }) {
  return (
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Workspace metrics">
      {metrics.map((metric) => {
        const card = (
          <div className="h-full rounded-2xl border border-border bg-surface p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted"><T>{metric.label}</T></p>
            <p className="mt-2 text-2xl font-semibold tabular-nums">{metric.value ?? <T>Unavailable</T>}</p>
            <p className="mt-1 text-xs text-muted"><T>{metric.detail}</T></p>
          </div>
        );
        return metric.href
          ? <Link key={metric.label} href={metric.href} className="rounded-2xl outline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">{card}</Link>
          : <div key={metric.label}>{card}</div>;
      })}
    </section>
  );
}

export function WorkspaceQuickActions({ actions }: { actions: { label: string; href: string; primary?: boolean }[] }) {
  return (
    <section className="space-y-3" aria-labelledby="workspace-actions-title">
      <h2 id="workspace-actions-title" className="text-xl font-semibold"><T>Quick actions</T></h2>
      <div className="flex flex-wrap gap-2">
        {actions.map((action) => (
          <Link key={action.href} className={`${action.primary ? "btn-primary" : "btn-secondary"} min-h-11 px-4 py-2`} href={action.href}><T>{action.label}</T></Link>
        ))}
      </div>
    </section>
  );
}

export function WorkspaceRecentActivity({ items, locale }: { items: WorkspaceActivity[]; locale: string }) {
  return (
    <section className="space-y-3" aria-labelledby="workspace-activity-title">
      <h2 id="workspace-activity-title" className="text-xl font-semibold"><T>Recent activity</T></h2>
      {items.length ? (
        <ol className="divide-y divide-border rounded-2xl border border-border bg-surface">
          {items.slice(0, 4).map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
              <div><p className="text-xs text-muted"><T>{item.label}</T></p><Link href={item.href} className="font-medium text-link">{item.title}</Link></div>
              <time className="text-xs text-muted" dateTime={item.updatedAt}>{new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(new Date(item.updatedAt))}</time>
            </li>
          ))}
        </ol>
      ) : <p className="rounded-2xl border border-border p-4 text-sm text-muted"><T>Your recent work will appear here.</T></p>}
    </section>
  );
}
