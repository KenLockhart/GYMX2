import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getLocale, getT } from "@/i18n/server";
import { syncProgress } from "@/lib/achievements-data";
import {
  getCoachActivation,
  hasTrainerCapability,
  requireAccount,
} from "@/lib/auth";
import { PROFESSIONAL_JOIN_PATH, coachMembershipNotice } from "@/lib/coach-registration";
import { CoachDashboard } from "@/components/coach-dashboard";
import { MemberDashboard } from "@/components/member-dashboard";
import { PendingMemberIntakeBanner } from "@/components/pending-member-intake-banner";
import { loadCoachDashboardData } from "@/lib/coach-dashboard-data";
import { loadMemberDashboardData } from "@/lib/member-dashboard-data";
import { loadMemberDailyFuel } from "@/lib/member-daily-fuel-data";
import { loadMemberIntakeBanner } from "@/lib/member-intake-server";
import { weekStart } from "@/lib/checkins";
import { todayKey } from "@/lib/reminders";
import { createClient } from "@/lib/supabase/server";
import { T } from "@/i18n/t";
import { NutritionistWorkspaceDashboard } from "@/components/nutritionist-workspace-dashboard";
import {
  CombinedProfessionalDashboard,
  resolveCombinedDashboardView,
} from "@/components/combined-professional-dashboard";
import {
  loadNutritionistWorkspaceDashboard,
  loadNutritionistWorkspaceIdentity,
} from "@/lib/nutritionist-workspace-server";
import type { NutritionWorkspaceStatus } from "@/lib/nutritionist-workspace";

type DashboardSearchParams = Record<string, string | string[] | undefined>;

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT()).dashboard.title };
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams?: Promise<DashboardSearchParams>;
} = {}) {
  const { profile } = await requireAccount();
  const t = await getT();
  const d = t.dashboard;
  // New members answer a few questions first (they can skip).
  if (profile.role === "member" && !profile.onboarded_at) redirect("/welcome");
  if (profile.role === "coach") {
    // A self-registered professional whose membership lapsed: 30 days' grace, then the profile is
    // hidden. Coaches and Nutritionists see the same notice.
    const notice = coachMembershipNotice(
      await getCoachActivation(profile.id).catch(() => null),
    );
    const membershipBanner = notice && (
      <div
        role="status"
        className="mx-auto mb-6 max-w-5xl rounded-2xl border border-danger/50 bg-surface p-4 text-sm"
      >
        <p className="font-semibold">
          {notice.hidden ? (
            <T>Your profile is hidden from members until your membership is paid.</T>
          ) : (
            <T>Your membership payment didn&apos;t go through.</T>
          )}
        </p>
        <p className="text-muted">
          {notice.hidden ? (
            <T>Update your billing to show your profile again.</T>
          ) : (
            <>
              <T>Your account stays active. Update your billing before</T>{" "}
              {new Date(notice.hiddenFrom).toLocaleDateString(await getLocale(), {
                dateStyle: "long",
                timeZone: "UTC",
              })}{" "}
              <T>or your profile will be hidden from members.</T>
            </>
          )}
        </p>
        <Link href={PROFESSIONAL_JOIN_PATH} className="btn-primary mt-3 inline-block px-4 py-2 text-sm">
          <T>Update billing</T>
        </Link>
      </div>
    );

    const workspaceIdentity = await loadNutritionistWorkspaceIdentity(
      profile.role,
      profile.id,
    ).catch(() => null);
    if (workspaceIdentity?.workspaceKind === "joint") {
      const emptySearchParams: DashboardSearchParams = {};
      const [params, coachAccess] = await Promise.all([
        (searchParams ?? Promise.resolve(emptySearchParams)).catch(
          () => emptySearchParams,
        ),
        hasTrainerCapability(profile.id).catch(() => false),
      ]);
      const view = resolveCombinedDashboardView(params.view);
      let coachData: Awaited<ReturnType<typeof loadCoachDashboardData>> | null = null;
      let coachDashboardError = false;

      if (view === "coach" && coachAccess) {
        await syncProgress(profile).catch(() => null);
        try {
          coachData = await loadCoachDashboardData(profile.id);
        } catch {
          coachDashboardError = true;
        }
      }

      return (
        <>
          {membershipBanner}
          <CombinedProfessionalDashboard
            view={view}
            coachAccess={coachAccess}
            nutritionReviewStatus={
              workspaceIdentity.reviewStatus as NutritionWorkspaceStatus | null
            }
            nutritionStatusUnavailable={
              workspaceIdentity.error || workspaceIdentity.reviewStatus === null
            }
            coachDashboardError={coachDashboardError}
            coachDashboard={coachData && (
              <CoachDashboard
                profile={profile}
                photoUrl={coachData.photoUrl}
                sessions={coachData.sessions.items}
                sessionsError={coachData.sessions.error}
                activity={coachData.activity.items}
                activityError={coachData.activity.error}
                goals={t.options.goals}
                copy={d}
                roleLabel={t.common.roles.coach}
              />
            )}
          />
        </>
      );
    }

    if (!(await hasTrainerCapability(profile.id))) {
      const workspace = await loadNutritionistWorkspaceDashboard(profile.id);
      if (workspace) {
        return (
          <>
            {membershipBanner}
            <NutritionistWorkspaceDashboard
              profile={profile}
              data={workspace}
              locale={await getLocale()}
            />
          </>
        );
      }
      return (
        <div className="mx-auto max-w-3xl space-y-6">
          {membershipBanner}
          <header className="space-y-2">
            <p className="text-sm font-semibold uppercase tracking-widest text-accent">
              {t.common.roles.coach}
            </p>
            <h1 className="text-5xl"><T>Professional dashboard</T></h1>
            <p className="max-w-2xl text-muted">
              <T>Review your nutrition education application and approved profile status. This area does not provide individual nutrition services. You see a member&apos;s health information only when that member shares their intake with you.</T>
            </p>
          </header>
          <div className="flex flex-wrap gap-3">
            <Link href="/nutrition" className="btn-primary"><T>Nutrition education profile</T></Link>
            <Link href="/profile/coach" className="btn-secondary"><T>Professional profile</T></Link>
            <Link href="/programs" className="btn-secondary"><T>Programs</T></Link>
            <Link href="/armory" className="btn-secondary"><T>Armory</T></Link>
          </div>
        </div>
      );
    }
    // Visiting the dashboard also catches up on any badges earned elsewhere (messages, sales).
    await syncProgress(profile).catch(() => null);
    const data = await loadCoachDashboardData(profile.id);
    return (
      <>
      {membershipBanner}
      <CoachDashboard
        profile={profile}
        photoUrl={data.photoUrl}
        sessions={data.sessions.items}
        sessionsError={data.sessions.error}
        activity={data.activity.items}
        activityError={data.activity.error}
        goals={t.options.goals}
        copy={d}
        roleLabel={t.common.roles.coach}
      />
      </>
    );
  }

  // Visiting the dashboard also catches up on any badges earned elsewhere (messages, sales).
  const progress = await syncProgress(profile).catch(() => null);

  if (profile.role === "member") {
    const asOf = new Date();
    const now = asOf.toISOString();
    const today = todayKey(asOf);
    const [data, dailyFuel, locale, intake] = await Promise.all([
      loadMemberDashboardData(profile.id, now),
      loadMemberDailyFuel(profile.id, today, asOf),
      getLocale(),
      loadMemberIntakeBanner().catch(() => ({ coaches: [], error: true })),
    ]);
    let weeklyCheckinDue = false;
    const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
    if (
      data.coachSelection === "selected" &&
      (weekday === 0 || weekday >= 4)
    ) {
      const supabase = await createClient();
      const { count: done, error } = await supabase
        .from("checkins")
        .select("id", { count: "exact", head: true })
        .eq("member_id", profile.id)
        .eq("week_start", weekStart(today));
      weeklyCheckinDue = !error && (done ?? 0) === 0;
    }

    return (
      <MemberDashboard
        profile={profile}
        data={data}
        dailyFuel={dailyFuel}
        progress={progress}
        tasksCopy={t.tasks}
        libraryCopy={t.library}
        locale={locale}
        copy={d}
        roleLabel={t.common.roles.member}
        levels={t.options.levels}
        weeklyCheckinDue={weeklyCheckinDue}
        intakeBanner={
          intake.error ? (
            <p className="statusError" role="alert">
              {d.dashboardLoadError} <Link href="/dashboard">{d.retryDashboard}</Link>
            </p>
          ) : (
            <PendingMemberIntakeBanner coaches={intake.coaches} />
          )
        }
      />
    );
  }

  return (
    <div className="space-y-8">
      <div>
        <p className="text-sm font-semibold uppercase tracking-widest text-accent">
          {t.common.roles[profile.role] ?? profile.role}
        </p>
        <h1 className="mt-1 text-5xl">{d.welcome(profile.display_name)}</h1>
        <p className="mt-3 max-w-xl text-muted">{d.intro[profile.role]}</p>
      </div>

      {progress && (
        <Link
          href="/progress"
          className="grid max-w-3xl gap-4 rounded-lg border border-border bg-surface p-5 transition hover:border-accent sm:grid-cols-3"
        >
          <div>
            <p className="text-sm text-muted">
              {d.level(progress.level.number)}
            </p>
            <p className="text-2xl font-bold uppercase">
              {t.options.levels[progress.level.name] ?? progress.level.name}
            </p>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-raised">
              <div
                className="h-full rounded-full bg-accent"
                style={{
                  width: `${Math.round(progress.level.progress * 100)}%`,
                }}
              />
            </div>
          </div>
          <div>
            <p className="text-sm text-muted">{d.streak}</p>
            <p className="text-2xl font-bold">
              <span aria-hidden="true">🔥</span>{" "}
              {d.days(progress.streak.current)}
            </p>
          </div>
          <div>
            <p className="text-sm text-muted">{d.thisWeek}</p>
            <p className="text-2xl font-bold">
              {d.challenges(
                progress.challenges.filter(
                  (challenge) => challenge.done >= challenge.goal,
                ).length,
                progress.challenges.length,
              )}
            </p>
            {progress.newKeys.length > 0 && (
              <p className="text-sm font-semibold text-accent">
                {d.newBadges(progress.newKeys.length)}
              </p>
            )}
          </div>
        </Link>
      )}

      {profile.coach_requested && (
        <p className="rounded-lg border border-border bg-surface p-4 text-sm">
          {d.coachRequestPending}
        </p>
      )}

      <div className="flex flex-wrap gap-3">
        <Link
          href="/profile"
          className={profile.role === "admin" ? "btn-primary" : "btn-secondary"}
        >
          {d.editProfile}
        </Link>
        {profile.role === "admin" && (
          <Link href="/admin" className="btn-secondary">
            {d.openAdmin}
          </Link>
        )}
      </div>
    </div>
  );
}
