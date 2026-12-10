import type { ReactNode } from "react";
import Link from "next/link";
import { T } from "@/i18n/t";
import type { NutritionWorkspaceStatus } from "@/lib/nutritionist-workspace";

export type CombinedDashboardView = "overview" | "coach" | "nutritionist";

const COMBINED_DASHBOARD_VIEWS: readonly CombinedDashboardView[] = [
  "overview",
  "coach",
  "nutritionist",
];

export function resolveCombinedDashboardView(value: unknown): CombinedDashboardView {
  return typeof value === "string" &&
    COMBINED_DASHBOARD_VIEWS.includes(value as CombinedDashboardView)
    ? (value as CombinedDashboardView)
    : "overview";
}

function nutritionReviewLabel(
  status: NutritionWorkspaceStatus | null,
  unavailable: boolean,
): string {
  if (unavailable || status === null) {
    return "Nutrition education review status is unavailable";
  }

  switch (status) {
    case "approved":
      return "Approved for general nutrition education";
    case "pending":
      return "Waiting for GYMX2 review";
    case "needs_info":
      return "More information requested";
    case "rejected":
      return "Not approved";
    case "suspended":
      return "Publishing permission suspended";
    case "authorization_unavailable":
      return "Approved qualification needs updating";
    default:
      return "Nutrition education review status is unavailable";
  }
}

function ViewSwitcher({ active }: { active: CombinedDashboardView }) {
  const links: { view: CombinedDashboardView; label: string }[] = [
    { view: "overview", label: "Overview" },
    { view: "coach", label: "Coach" },
    { view: "nutritionist", label: "Nutritionist" },
  ];

  return (
    <nav
      aria-labelledby="combined-dashboard-views"
      className="flex flex-wrap gap-2 border-b border-border pb-4"
    >
      <span id="combined-dashboard-views" className="sr-only">
        <T>Professional dashboard views</T>
      </span>
      {links.map(({ view, label }) => (
        <Link
          key={view}
          href={`/dashboard?view=${view}`}
          aria-current={active === view ? "page" : undefined}
          className={
            active === view
              ? "btn-primary px-4 py-2"
              : "btn-secondary px-4 py-2"
          }
        >
          <T>{label}</T>
        </Link>
      ))}
    </nav>
  );
}

function ProfileLinks() {
  return (
    <div className="flex flex-wrap gap-3">
      <Link href="/profile/coach" className="btn-secondary">
        <T>Edit Coach profile</T>
      </Link>
      <Link href="/profile/coach?tab=credentials" className="btn-secondary">
        <T>Review credentials</T>
      </Link>
      <Link href="/nutrition" className="btn-secondary">
        <T>Review Nutrition application</T>
      </Link>
    </div>
  );
}

export function CombinedProfessionalDashboard({
  view,
  coachAccess,
  nutritionReviewStatus,
  nutritionStatusUnavailable,
  coachDashboard,
  coachDashboardError = false,
}: {
  view: CombinedDashboardView;
  coachAccess: boolean;
  nutritionReviewStatus: NutritionWorkspaceStatus | null;
  nutritionStatusUnavailable: boolean;
  coachDashboard?: ReactNode;
  coachDashboardError?: boolean;
}) {
  const nutritionApproved =
    !nutritionStatusUnavailable && nutritionReviewStatus === "approved";
  const reviewLabel = nutritionReviewLabel(
    nutritionReviewStatus,
    nutritionStatusUnavailable,
  );

  return (
    <div
      className={
        view === "coach" && coachAccess
          ? "w-full space-y-6"
          : "mx-auto max-w-5xl space-y-6"
      }
    >
      <ViewSwitcher active={view} />

      {view === "overview" && (
        <div className="space-y-8">
          <header className="space-y-2">
            <p className="text-sm font-semibold uppercase tracking-widest text-accent">
              <T>Combined professional dashboard</T>
            </p>
            <h1 className="text-4xl sm:text-5xl">
              <T>Professional overview</T>
            </h1>
            <p className="max-w-2xl text-muted">
              <T>
                Your coaching and nutrition qualifications are reviewed
                separately.
              </T>
            </p>
          </header>

          <section className="space-y-4 rounded-2xl border border-border bg-surface p-5">
            <h2 className="text-2xl font-semibold">
              <T>Professional access</T>
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <article className="space-y-2 rounded-xl border border-border p-4">
                <h3 className="font-semibold"><T>Coach tools</T></h3>
                <p role="status" className="text-sm">
                  <T>
                    {coachAccess
                      ? "Coach tools are available"
                      : "Coach tools are not currently available"}
                  </T>
                </p>
                <p className="text-sm text-muted">
                  <T>Coaching access is based on your current Coach approval.</T>
                </p>
                <Link href="/dashboard?view=coach" className="text-link">
                  <T>Open Coach view</T>
                </Link>
              </article>

              <article className="space-y-2 rounded-xl border border-border p-4">
                <h3 className="font-semibold">
                  <T>Nutrition education credential review</T>
                </h3>
                <p role="status" className="text-sm">
                  <T>{reviewLabel}</T>
                </p>
                <Link href="/dashboard?view=nutritionist" className="text-link">
                  <T>Open Nutritionist view</T>
                </Link>
              </article>
            </div>
            <p className="text-sm text-muted">
              <T>
                Nutrition qualification review and membership access are
                separate.
              </T>
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-2xl font-semibold">
              <T>Profile and credentials</T>
            </h2>
            <ProfileLinks />
          </section>
        </div>
      )}

      {view === "coach" && (
        coachAccess ? (
          coachDashboardError ? (
            <p role="alert" className="rounded-xl border border-danger/50 p-4 text-sm">
              <T>Unable to load the Coach dashboard right now.</T>
            </p>
          ) : (
            coachDashboard
          )
        ) : (
          <section className="max-w-3xl space-y-4 rounded-2xl border border-border bg-surface p-5">
            <header className="space-y-2">
              <p className="text-sm font-semibold uppercase tracking-widest text-accent">
                <T>Coach view</T>
              </p>
              <h1 className="text-3xl font-semibold">
                <T>Coach tools are not currently available</T>
              </h1>
              <p className="text-sm text-muted">
                <T>
                  Coaching is currently unavailable. Manage your profile below
                  or contact support if you need help.
                </T>
              </p>
            </header>
            <ProfileLinks />
          </section>
        )
      )}

      {view === "nutritionist" && (
        <div className="max-w-3xl space-y-6">
          <header className="space-y-2">
            <p className="text-sm font-semibold uppercase tracking-widest text-accent">
              <T>Nutritionist view</T>
            </p>
            <h1 className="text-4xl sm:text-5xl">
              <T>Nutrition education status</T>
            </h1>
          </header>

          <section className="space-y-3 rounded-2xl border border-border bg-surface p-5">
            <h2 className="text-xl font-semibold">
              <T>Credential review</T>
            </h2>
            <p role="status" className="text-sm font-medium">
              <T>{reviewLabel}</T>
            </p>
            <p className="text-sm text-muted">
              <T>
                Nutrition qualification review and membership access are
                separate.
              </T>
            </p>
            <p className="text-sm text-muted">
              <T>
                Nutrition education approval is for general education. It does
                not authorize individualized nutrition coaching or clinical
                nutrition services.
              </T>
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-xl font-semibold"><T>Private Nutrition drafts</T></h2>
            <p className="text-sm text-muted">
              <T>
                Private drafts stay separate from your nutrition education
                application.
              </T>
            </p>
            <div className="flex flex-wrap gap-3">
              <Link href="/nutrition-studio" className="btn-secondary">
                <T>Open Nutrition workspace</T>
              </Link>
              <Link href="/nutrition-meal-plans" className="btn-secondary">
                <T>Open private meal plans</T>
              </Link>
            </div>
          </section>

          <section className="space-y-3">
            <h2 className="text-xl font-semibold">
              <T>Application and credentials</T>
            </h2>
            <ProfileLinks />
            {nutritionApproved && (
              <Link href="/nutrition-templates" className="btn-secondary inline-flex">
                <T>Open Nutrition template workspace</T>
              </Link>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
