import { experienceLabel, goalLabel } from "@/lib/onboarding";
import { PillarTag } from "@/components/game-parts";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireTrainer } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { readLinkedMemberTrackingPreferences } from "@/lib/profile-read-server";
import type { Memo } from "@/lib/types";
import { BadgeRow } from "@/components/game-parts";
import { loadBadges } from "@/lib/achievements-data";
import { PILLARS, type Pillar } from "@/lib/achievements";
import {
  lastDays,
  nutritionAverages,
  pillarSummary,
  weightChange,
} from "@/lib/tracking";
import { loadProgressPhotos } from "@/lib/photos";
import { PhotoGallery } from "@/components/photo-gallery";
import { T } from "@/i18n/t";
import { getLocale, getT, getTr } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr())("Member") };
}

type Assignment = {
  id: string;
  due_on: string | null;
  completed_at: string | null;
  task: { title: string; coach_id: string } | null;
};

export default async function MemberPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const tr = await getTr();
  const locale = await getLocale();
  const intakeCopy = (await getT()).intake;
  const { profile } = await requireTrainer();
  const { id } = await params;

  const supabase = await createClient();
  const { data: connection } = await supabase
    .from("coach_members")
    .select(
      "member:profiles!member_id(display_name, bio, goals, experience, focus)",
    )
    .eq("coach_id", profile.id)
    .eq("member_id", id)
    .maybeSingle();
  const member = (
    connection as unknown as {
      member: {
        display_name: string;
        bio: string;
        goals: string[];
        experience: string | null;
        focus: string | null;
      } | null;
    } | null
  )?.member;
  if (!member) notFound();
  const badges = (await loadBadges([id])).get(id) ?? [];

  // The scoped RPC is the only source for private tracking preferences on this page.
  // If it fails, hide all tracking data and distinguish the error from a legitimate opt-out.
  const week = lastDays(7);
  let sharing: Awaited<ReturnType<typeof readLinkedMemberTrackingPreferences>> = null;
  let trackingPreferenceError = false;
  try {
    sharing = await readLinkedMemberTrackingPreferences(supabase, id);
  } catch {
    trackingPreferenceError = true;
  }
  const shares = sharing?.share_tracking === true;
  let habitData: { id: string; pillar: Pillar }[] = [];
  let habitLogData: { habit_id: string; day: string }[] = [];
  let bodyData: { day: string; weight_lb: string | null }[] = [];
  let foodData: {
    day: string;
    protein_g: number | null;
    calories: number | null;
    water_glasses: number | null;
  }[] = [];
  if (shares && !trackingPreferenceError) {
    const [habits, habitLogs, bodyLogs, nutritionLogs] = await Promise.all([
      supabase
        .from("habits")
        .select("id, pillar")
        .eq("user_id", id)
        .eq("active", true),
      supabase
        .from("habit_logs")
        .select("habit_id, day")
        .eq("user_id", id)
        .gte("day", week[0]),
      supabase
        .from("body_logs")
        .select("day, weight_lb")
        .eq("user_id", id)
        .gte("day", lastDays(90)[0])
        .order("day"),
      supabase
        .from("nutrition_logs")
        .select("day, protein_g, calories, water_glasses")
        .eq("user_id", id)
        .gte("day", week[0]),
    ]);
    habitData = (habits.data ?? []) as typeof habitData;
    habitLogData = (habitLogs.data ?? []) as typeof habitLogData;
    bodyData = (bodyLogs.data ?? []) as typeof bodyData;
    foodData = (nutritionLogs.data ?? []) as typeof foodData;
  }
  const photos = shares ? await loadProgressPhotos(id, 24) : [];
  const pillarWeek = pillarSummary(
    (habitData ?? []) as { id: string; pillar: Pillar }[],
    (habitLogData ?? []) as { habit_id: string; day: string }[],
    week,
  );
  const weighIns = (
    (bodyData ?? []) as { day: string; weight_lb: string | null }[]
  ).filter((row) => row.weight_lb !== null);
  const latestWeight = weighIns.at(-1);
  const monthChange = weightChange(weighIns, lastDays(30)[0]);
  const food = nutritionAverages(
    (foodData ?? []) as {
      day: string;
      protein_g: number | null;
      calories: number | null;
      water_glasses: number | null;
    }[],
    week,
  );

  const [assignmentResult, memoResult] = await Promise.all([
    supabase
      .from("task_assignments")
      .select("id, due_on, completed_at, task:tasks!inner(title, coach_id)")
      .eq("member_id", id)
      .eq("task.coach_id", profile.id)
      .order("created_at", { ascending: false }),
    supabase
      .from("memos")
      .select("id, user_id, memo_date, body, shared_with_coaches")
      .eq("user_id", id)
      .order("memo_date", { ascending: false })
      .order("created_at", { ascending: false }),
  ]);
  const assignments = (assignmentResult.data ?? []) as unknown as Assignment[];
  const memos = (memoResult.data ?? []) as Memo[];

  return (
    <div className="space-y-6">
      <Link href="/members" className="text-link text-sm">
        <T>Back to members</T>
      </Link>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-5xl">{member.display_name}</h1>
          <div className="mt-3">
            <BadgeRow badges={badges} max={15} />
          </div>
          {member.bio && (
            <p className="mt-2 max-w-xl text-muted">{member.bio}</p>
          )}
          {(member.goals.length > 0 || member.experience || member.focus) && (
            <div className="mt-3 flex max-w-2xl flex-wrap items-center gap-2 text-sm">
              {member.focus && <PillarTag pillar={member.focus} />}
              {experienceLabel(member.experience) && (
                <span className="rounded border border-border px-2 py-0.5">
                  {experienceLabel(member.experience)}
                </span>
              )}
              {member.goals.map((goal) => (
                <span
                  key={goal}
                  className="rounded bg-surface-raised px-2 py-0.5"
                >
                  {goalLabel(goal)}
                </span>
              ))}
            </div>
          )}
        </div>
        <Link href={`/messages/${id}`} className="btn-primary shrink-0">
          <T>Message</T>
        </Link>
      </div>

      <nav aria-label="Member profile tabs" className="flex gap-2 border-b border-border">
        <Link href={`/members/${id}`} aria-current="page" className="border-b-2 border-accent px-3 py-2 text-sm font-semibold">Overview</Link>
        <Link href={`/members/${id}/intake`} className="border-b-2 border-transparent px-3 py-2 text-sm text-muted">{intakeCopy.title}</Link>
      </nav>

      <section className="space-y-3">
        <h2 className="text-2xl">
          <T>Tasks from you</T>
        </h2>
        {assignmentResult.error ? (
          <p role="alert" className="text-danger">
            <T>
              We couldn&apos;t load these Tasks. Please refresh and try again.
            </T>
          </p>
        ) : assignments.length === 0 ? (
          <p className="rounded-lg border border-border bg-surface p-4 text-muted">
            <T>You haven&apos;t given them a Task yet.</T>
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border bg-surface text-sm">
            {assignments.map((assignment) => (
              <li
                key={assignment.id}
                className="flex flex-wrap justify-between gap-x-4 gap-y-1 p-4"
              >
                <span className="font-semibold">{assignment.task?.title}</span>
                <span
                  className={
                    assignment.completed_at ? "text-success" : "text-muted"
                  }
                >
                  {assignment.completed_at
                    ? tr("Done {p0}", {
                        p0: formatDate(assignment.completed_at, locale),
                      })
                    : assignment.due_on
                      ? tr("Due {p0}", {
                          p0: formatDate(assignment.due_on, locale),
                        })
                      : tr("Not done yet")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-2xl">
          <T>Shared Memos</T>
        </h2>
        {memoResult.error ? (
          <p role="alert" className="text-danger">
            <T>
              We couldn&apos;t load these Memos. Please refresh and try again.
            </T>
          </p>
        ) : memos.length === 0 ? (
          <p className="rounded-lg border border-border bg-surface p-4 text-muted">
            <T>They haven&apos;t shared any Memos with their coaches.</T>
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
            {memos.map((memo) => (
              <li key={memo.id} className="p-4">
                <p className="text-sm text-muted">
                  {formatDate(memo.memo_date, locale)}
                </p>
                <p className="mt-1 whitespace-pre-line">{memo.body}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="space-y-3">
        <h2 className="text-2xl">
          <T>Tracking</T>
        </h2>
        {trackingPreferenceError ? (
          <p role="alert" className="rounded-lg border border-border bg-surface p-4 text-danger">
            We couldn&apos;t check tracking access, so tracking details are hidden. Please refresh.
          </p>
        ) : !shares ? (
          <p className="rounded-lg border border-border bg-surface p-4 text-muted">
            <T vars={{ name: member.display_name }}>
              {
                "{name} hasn't shared their habits, body measurements or nutrition with coaches."
              }
            </T>
          </p>
        ) : (
          <dl className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {PILLARS.map((pillar) => {
              const row = pillarWeek[pillar.value];
              return (
                <div
                  key={pillar.value}
                  className="rounded-lg border border-border bg-surface p-3"
                >
                  <dt className="text-sm text-muted">
                    {pillar.label} habits, 7 days
                  </dt>
                  <dd className="text-2xl font-semibold">
                    {row.possible
                      ? `${Math.round((row.done / row.possible) * 100)}%`
                      : "–"}
                  </dd>
                </div>
              );
            })}
            <div className="rounded-lg border border-border bg-surface p-3">
              <dt className="text-sm text-muted">
                <T>Weight</T>
              </dt>
              <dd className="text-2xl font-semibold">
                {latestWeight ? `${latestWeight.weight_lb} lb` : "–"}
              </dd>
              {monthChange !== null && (
                <p className="text-xs text-muted">
                  {monthChange === 0
                    ? tr("No change")
                    : `${monthChange > 0 ? "+" : ""}${monthChange} lb`}{" "}
                  <T>in 30 days</T>
                </p>
              )}
            </div>
            <div className="rounded-lg border border-border bg-surface p-3">
              <dt className="text-sm text-muted">
                <T>Protein, 7-day average</T>
              </dt>
              <dd className="text-2xl font-semibold">
                {food.protein === null ? "–" : `${food.protein}g`}
              </dd>
              <p className="text-xs text-muted">
                {sharing?.protein_target_g
                  ? tr("Target {protein_target_g}g · ", {
                      protein_target_g: sharing.protein_target_g,
                    })
                  : ""}
                logged {food.logged} of 7 days
              </p>
            </div>
          </dl>
        )}
        {shares && photos.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-xl">
              <T>Progress photos</T>
            </h3>
            <PhotoGallery photos={photos} locale={locale} />
          </div>
        )}
      </section>
    </div>
  );
}
