import Image from "next/image";
import Link from "next/link";
import type { Profile } from "@/lib/types";
import type { NutritionWorkspaceReview } from "@/lib/nutritionist-workspace";
import type { loadNutritionistWorkspaceDashboard } from "@/lib/nutritionist-workspace-server";
import { T } from "@/i18n/t";
import {
  WorkspaceApprovalBanner,
  WorkspaceMetricGrid,
  WorkspaceQuickActions,
  WorkspaceRecentActivity,
} from "@/components/workspace-dashboard-parts";
import { WorkspaceContentTabs } from "@/components/workspace-content-tabs";
import { initials } from "@/lib/nav";

type DashboardData = NonNullable<Awaited<ReturnType<typeof loadNutritionistWorkspaceDashboard>>>;

function countLabel(value: number | null | undefined, locale: string) {
  return value === null || value === undefined ? null : value.toLocaleString(locale);
}

function moneyLabel(cents: number | null, locale: string) {
  return cents === null
    ? null
    : new Intl.NumberFormat(locale, { style: "currency", currency: "USD" }).format(cents / 100);
}

function firstName(value: string) {
  return value.replace(/^Coach\s+/i, "").trim().split(/\s+/)[0] || value;
}

const CLASSIFICATION_LABELS: Record<string, string> = {
  nutritionist: "Nutritionist",
  certified_nutrition_coach: "Certified nutrition coach",
  registered_dietitian: "Registered dietitian",
  licensed_dietitian_nutritionist: "Licensed dietitian/nutrition professional",
  sports_nutrition: "Sports nutrition professional",
};

function disclaimer() {
  return (
    <footer className="rounded-xl border border-border bg-surface-muted p-4 text-xs leading-5 text-muted">
      <T>Nutrition coaches on GYMX2 share general nutrition education. This workspace does not include individual nutrition services. You see a member's health information only when that member shares their intake with you.</T>{" "}
      <Link href="/terms" className="font-semibold text-link"><T>Read the coach guidelines</T></Link>
    </footer>
  );
}

export function NutritionistWorkspaceDashboard({
  profile,
  data,
  locale,
}: {
  profile: Pick<Profile, "display_name">;
  data: DashboardData;
  locale: string;
}) {
  const capability = data.review.capability;
  const approved = data.review.status === "approved";
  const draftAccess = data.canManagePrivateDrafts;
  const displayClassification = capability
    ? CLASSIFICATION_LABELS[capability.classification] ?? capability.classification
    : "Nutrition education";
  const items = data.content.map((item) => ({
    ...item,
    action: draftAccess ? item.action : "View",
  }));
  const displayName = firstName(profile.display_name);
  const publicProfileHref = `/coaches/${encodeURIComponent(data.coachId)}`;

  return (
    <main className="mx-auto w-full max-w-[80rem] space-y-7 px-4 pb-8 sm:px-8" data-testid="nutritionist-workspace-dashboard">
      <header className={`flex flex-col gap-5 ${approved ? "sm:flex-row sm:items-center" : "sm:flex-row sm:items-end"}`}>
        {approved && (
          <div className="relative grid size-28 shrink-0 place-items-center overflow-hidden rounded-full border-[3px] border-accent bg-surface-raised">
            {data.photoUrl
              ? <Image src={data.photoUrl} alt={`${profile.display_name} profile photo`} fill sizes="112px" unoptimized className="object-cover" />
              : <span className="text-2xl font-bold text-muted">{initials(profile.display_name)}</span>}
            <span aria-label="Verified nutrition educator" className="absolute bottom-0 right-0 grid size-7 place-items-center rounded-full border-2 border-background bg-accent text-sm font-bold text-accent-foreground">✓</span>
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-accent"><T>Coach · Nutrition</T></p>
          <h1 className="mt-1 break-words font-display text-4xl font-extrabold uppercase sm:text-5xl"><T>Welcome back, {displayName}</T></h1>
          <p className="mt-1 text-sm text-muted">
            <T>{approved ? "Here's how your programs and community are doing this month." : "Build general nutrition education resources while GYMX2 reviews your application."}</T>
          </p>
          {approved && (
            <div className="mt-3 flex flex-wrap gap-2">
              <span className="inline-flex min-h-7 items-center rounded-full bg-success/10 px-3 text-xs font-semibold text-success"><T>Verified nutrition coach</T></span>
              {data.publicProfileComplete !== null && data.publicProfileComplete !== undefined && (
                <span className="inline-flex min-h-7 items-center rounded-full border border-border px-3 text-xs font-semibold text-muted">
                  <T>Profile {data.publicProfileComplete}% complete</T>
                </span>
              )}
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-2 sm:justify-end">
          {approved && data.publishedProfile && (
            <Link href={publicProfileHref} className="btn-secondary min-h-11 px-4 py-2"><T>View public profile</T></Link>
          )}
          {(!approved || !data.publishedProfile) && (
            <Link href="/profile/coach" className="btn-secondary min-h-11 px-4 py-2"><T>Manage profile</T></Link>
          )}
          {draftAccess && <Link href="/programs/new" className="btn-primary min-h-11 px-4 py-2"><T>Create program</T></Link>}
        </div>
      </header>

      {!approved && (
        <WorkspaceApprovalBanner
          status={data.review.status}
          note={capability?.review_note || undefined}
          items={data.setup}
        />
      )}

      {approved && (
        <>
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-semibold"><T>This month</T></h2>
              <span className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted"><T>Current month</T></span>
            </div>
            <WorkspaceMetricGrid metrics={[
              { label: "Active program enrollments", value: countLabel(data.metrics?.activeProgramEnrollments, locale), detail: "Current active paid or legacy enrollments", href: "/programs" },
              { label: "Net Armory sales this month", value: moneyLabel(data.armoryNetSalesThisMonthCents, locale), detail: "After GYMX2 fees; excludes refunded purchases", href: "/armory/sales" },
              { label: "Next payout", value: data.payoutReady === null ? null : data.payoutReady ? "Unavailable" : "Setup needed", detail: data.payoutReady ? "The app does not have the upcoming payout amount or date" : "Connect your payout account to sell", href: "/armory/payouts" },
              { label: "Community followers", value: countLabel(data.metrics?.followers, locale), detail: "People following your profile", href: "/community" },
            ]} />
          </div>

          <div className="grid gap-6 xl:grid-cols-[minmax(0,1.35fr)_minmax(18rem,0.8fr)]">
            <WorkspaceContentTabs
              items={items}
              locale={locale}
              title="My programs and content"
              intro="Manage your programs, recipes, templates and ebooks."
              createEnabled={draftAccess}
            />
            <aside className="space-y-5">
              <section className="space-y-4 rounded-2xl border border-border bg-surface p-5">
                <WorkspaceQuickActions actions={[
                  { label: "New recipe", href: "/nutrition-studio?tab=recipes" },
                  { label: "New template", href: "/nutrition-meal-plans" },
                  { label: "Post to community", href: "/community" },
                  { label: "Write a memo", href: "/memos" },
                ].filter((action) => draftAccess || action.href === "/community" || action.href === "/memos")} />
              </section>
              <section className="space-y-3 rounded-2xl border border-border bg-surface p-5">
                <WorkspaceRecentActivity items={data.activities} locale={locale} />
              </section>
            </aside>
          </div>
        </>
      )}

      {!approved && (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1.35fr)_minmax(18rem,0.8fr)]">
          <WorkspaceContentTabs
            items={items}
            locale={locale}
            title="My programs and content"
            intro={draftAccess ? "You can build drafts now. Publishing opens once your profile is approved." : "Your saved work is shown here while publishing access is unavailable."}
            draftOnly
            createEnabled={draftAccess}
            createKinds={["program", "recipe", "template"]}
          />
          {draftAccess && (
            <section className="space-y-4 self-start rounded-2xl border border-border bg-surface p-5">
              <div>
                <h2 className="text-xl font-semibold"><T>Quick actions</T></h2>
                <p className="mt-1 text-sm text-muted"><T>Create private nutrition drafts and keep your community tools available.</T></p>
              </div>
              <WorkspaceQuickActions actions={[
                { label: "New recipe", href: "/nutrition-studio?tab=recipes" },
                { label: "New template", href: "/nutrition-meal-plans" },
                { label: "Post to community", href: "/community" },
                { label: "Write a memo", href: "/memos" },
              ]} />
            </section>
          )}
        </div>
      )}

      {disclaimer()}
    </main>
  );
}
