import type { Metadata } from "next";
import Link from "next/link";
import { ProgramArtwork } from "@/components/program-artwork";
import { getT, getTr } from "@/i18n/server";
import type { Tr } from "@/i18n/phrases";
import { T } from "@/i18n/t";
import { requireAuthenticatedAccount } from "@/lib/auth";
import { progressPercent, unlockedThrough } from "@/lib/programs";
import { formatProgramPrice, lessonCount } from "@/lib/program-purchases-view";
import { todayKey } from "@/lib/reminders";
import { createClient } from "@/lib/supabase/server";
import {
  getActiveLibraryThumbnailRevisions,
  programArtworkRevision,
} from "@/lib/video-thumbnail-read";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT()).programs.title };
}

type Program = {
  id: string;
  coach_id: string;
  title: string;
  description: string;
  published: boolean;
  platform_owned: boolean;
  pricing_mode: "one_time" | "monthly" | null;
  price_cents: number | null;
  intro_video_id: string | null;
  coach: { display_name: string } | null;
};

// English unless a translator is passed (the creator list passes one).
const english: Tr = (text, vars) =>
  Object.entries(vars ?? {}).reduce((out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text);

function priceLabel(program: Pick<Program, "price_cents" | "pricing_mode">, tr: Tr = english) {
  if (program.price_cents == null || !program.pricing_mode) return tr("Legacy program");
  const amount = new Intl.NumberFormat("en-US", {
    style: "currency", currency: "USD", minimumFractionDigits: 2,
  }).format(program.price_cents / 100);
  return program.pricing_mode === "monthly"
    ? tr("{amount} / month", { amount })
    : tr("{amount} one-time", { amount });
}

export default async function ProgramsPage() {
  const { profile } = await requireAuthenticatedAccount();
  const supabase = await createClient();
  const t = (await getT()).programs;
  const isCreator = profile.role === "coach" || profile.role === "admin";

  if (isCreator) {
    const tr = await getTr();
    let query = supabase
      .from("programs")
      .select("id, coach_id, title, description, published, platform_owned, pricing_mode, price_cents, intro_video_id, coach:profiles!coach_id(display_name), program_days(count), program_enrollments(count)")
      .order("created_at", { ascending: false });
    if (profile.role === "coach") query = query.eq("coach_id", profile.id) as typeof query;
    const [{ data }, { data: enrolledRows }] = await Promise.all([
      query,
      supabase
        .from("program_enrollments")
        .select("id, started_on, program:programs(id, coach_id, title, pricing_mode, price_cents, intro_video_id, coach:profiles!coach_id(display_name), program_days(count)), program_day_completions(count)")
        .eq("member_id", profile.id)
        .order("created_at", { ascending: false }),
    ]);
    const programs = (data ?? []) as unknown as (Program & {
      program_days: { count: number }[];
      program_enrollments: { count: number }[];
    })[];
    const today = todayKey();
    const mine = (enrolledRows ?? []) as unknown as {
      id: string;
      started_on: string;
      program: {
        id: string;
        coach_id: string;
        title: string;
        pricing_mode: Program["pricing_mode"];
        price_cents: number | null;
        intro_video_id: string | null;
        coach: { display_name: string } | null;
        program_days: { count: number }[];
      } | null;
      program_day_completions: { count: number }[];
    }[];
    // Program RLS returns a nested row only while this account still has current paid or legacy access.
    const accessibleMine = mine.filter((row) => row.program !== null);
    const thumbnailRevisions = await getActiveLibraryThumbnailRevisions([
      ...programs.flatMap((program) => program.intro_video_id
        ? [{ ownerId: program.coach_id, videoId: program.intro_video_id }]
        : []),
      ...accessibleMine.flatMap((row) => row.program?.intro_video_id
        ? [{ ownerId: row.program.coach_id, videoId: row.program.intro_video_id }]
        : []),
    ]);

    return (
      <div className="space-y-8">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-5xl">{t.title}</h1>
            <p className="mt-2 max-w-2xl text-muted">{profile.role === "coach" ? t.introCoach : t.introAdmin}</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link href="/programs/purchases" className="text-link">{tr("Your purchases and billing")}</Link>
            <Link href="/programs/new" className="btn-primary">{tr("Create paid program")}</Link>
          </div>
        </header>
        {accessibleMine.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-2xl">{tr("Programs you joined")}</h2>
            <ul className="grid gap-3 md:grid-cols-2">
              {accessibleMine.map((row) => {
                const program = row.program!;
                const thumbnailRevision = programArtworkRevision(
                  program.intro_video_id,
                  program.intro_video_id ? thumbnailRevisions.get(program.intro_video_id) ?? null : null,
                );
                const total = program.program_days[0]?.count ?? 0;
                const done = row.program_day_completions[0]?.count ?? 0;
                const percent = progressPercent(done, total);
                return (
                  <li key={row.id} className="rounded-lg border border-border bg-surface p-4">
                    <ProgramArtwork
                      key={`${program.id}:${program.intro_video_id ?? "no-intro"}:${thumbnailRevision}`}
                      src={program.intro_video_id ? `/api/programs/${program.id}/thumbnail?v=${encodeURIComponent(thumbnailRevision)}` : null}
                      className="mb-3"
                    />
                    <Link href={`/programs/${program.id}`} className="text-link font-semibold">{program.title}</Link>
                    <p className="mt-1 text-sm text-muted">{program.coach?.display_name} · {t.dayOf(Math.min(unlockedThrough(row.started_on, today), total), total, done)}</p>
                    <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-raised"><div className="h-full rounded-full bg-accent" style={{ width: `${percent}%` }} /></div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        <section className="space-y-3">
          <h2 className="text-2xl">{tr("Your created programs")}</h2>
        {programs.length === 0 ? (
          <p className="rounded-lg border border-border bg-surface p-4 text-muted">{t.none}</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
            {programs.map((program) => {
              const thumbnailRevision = programArtworkRevision(
                program.intro_video_id,
                program.intro_video_id ? thumbnailRevisions.get(program.intro_video_id) ?? null : null,
              );
              return (
              <li key={program.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <ProgramArtwork
                  key={`${program.id}:${program.intro_video_id ?? "no-intro"}:${thumbnailRevision}`}
                  src={program.intro_video_id ? `/api/programs/${program.id}/thumbnail?v=${encodeURIComponent(thumbnailRevision)}` : null}
                  className="w-32"
                />
                <div>
                  <Link href={`/programs/${program.id}`} className="text-link font-semibold">{program.title}</Link>
                  <p className="text-sm text-muted">
                    {priceLabel(program, tr)} · {tr("{count} lessons", { count: program.program_days[0]?.count ?? 0 })} · {tr("{count} enrolled", { count: program.program_enrollments[0]?.count ?? 0 })} · {program.published ? t.published : t.draft}
                  </p>
                </div>
                <span className="text-xs text-muted">
                  {program.platform_owned
                    ? t.platform
                    : program.coach_id === profile.id
                      ? tr("Your program")
                      : tr("Coach: {name}", { name: program.coach?.display_name ?? tr("unknown") })}
                </span>
              </li>
              );
            })}
          </ul>
        )}
        </section>
      </div>
    );
  }

  const tr = await getTr();
  const today = todayKey();
  const [{ data: enrolled }, { data: available }] = await Promise.all([
    supabase
      .from("program_enrollments")
      .select("id, started_on, program:programs(id, coach_id, title, pricing_mode, price_cents, intro_video_id, coach:profiles!coach_id(display_name)), program_day_completions(count)")
      .eq("member_id", profile.id)
      .order("created_at", { ascending: false }),
    supabase
      .from("programs")
      .select("id, coach_id, title, description, published, platform_owned, pricing_mode, price_cents, intro_video_id, coach:profiles!coach_id(display_name)")
      .order("created_at", { ascending: false }),
  ]);
  const mine = (enrolled ?? []) as unknown as {
    id: string;
    started_on: string;
    program: { id: string; coach_id: string; title: string; pricing_mode: Program["pricing_mode"]; price_cents: number | null; intro_video_id: string | null; coach: { display_name: string } | null } | null;
    program_day_completions: { count: number }[];
  }[];
  const startedIds = new Set(mine.flatMap((row) => row.program ? [row.program.id] : []));
  const allVisible = (available ?? []) as unknown as Program[];
  const thumbnailRevisions = await getActiveLibraryThumbnailRevisions([
    ...allVisible.flatMap((program) => program.intro_video_id
      ? [{ ownerId: program.coach_id, videoId: program.intro_video_id }]
      : []),
    ...mine.flatMap((row) => row.program?.intro_video_id
      ? [{ ownerId: row.program.coach_id, videoId: row.program.intro_video_id }]
      : []),
  ]);
  const open = allVisible.filter((program) => !startedIds.has(program.id) && program.pricing_mode !== null);
  const countsResult = allVisible.length
    ? await supabase.rpc("get_program_preview_day_count", { target_program_ids: allVisible.map((program) => program.id) })
    : { data: [] };
  const countRows = (countsResult.data ?? []) as { program_id: string; day_count: number }[];
  const dayCounts = new Map<string, number>(countRows.map((row) => [row.program_id, Number(row.day_count)]));

  return (
    <div className="space-y-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-5xl">{t.title}</h1>
          <p className="mt-2 max-w-2xl text-muted">{t.introMember}</p>
        </div>
        <Link href="/programs/purchases" className="text-link"><T>Program purchases and billing</T></Link>
      </header>

      <section className="space-y-3">
        <h2 className="text-2xl">{t.yours}</h2>
        {mine.length === 0 ? (
          <p className="rounded-lg border border-border bg-surface p-4 text-muted">{t.noneStarted}</p>
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {mine.map((row) => {
              const total = row.program ? dayCounts.get(row.program.id) ?? 0 : 0;
              const done = row.program_day_completions[0]?.count ?? 0;
              const percent = progressPercent(done, total);
              const thumbnailRevision = programArtworkRevision(
                row.program?.intro_video_id ?? null,
                row.program?.intro_video_id
                  ? thumbnailRevisions.get(row.program.intro_video_id) ?? null
                  : null,
              );
              return (
                <li key={row.id} className="rounded-lg border border-border bg-surface p-4">
                  {row.program ? (
                      <>
                        <ProgramArtwork
                          key={`${row.program.id}:${row.program.intro_video_id ?? "no-intro"}:${thumbnailRevision}`}
                          src={row.program.intro_video_id ? `/api/programs/${row.program.id}/thumbnail?v=${encodeURIComponent(thumbnailRevision)}` : null}
                          className="mb-3"
                        />
                        <Link href={`/programs/${row.program.id}`} className="text-link font-semibold">{row.program.title}</Link>
                      </>
                  ) : (
                    <span className="font-semibold">{t.program}</span>
                  )}
                  <p className="text-sm text-muted">{row.program?.coach?.display_name ? `${row.program.coach.display_name} · ` : ""}{t.dayOf(Math.min(unlockedThrough(row.started_on, today), total), total, done)}</p>
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-raised"><div className="h-full rounded-full bg-accent" style={{ width: `${percent}%` }} /></div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-2xl"><T>Available paid programs</T></h2>
        {open.length === 0 ? (
          <p className="rounded-lg border border-border bg-surface p-4 text-muted">{t.noneNew} <Link href="/coaches" className="text-link">{t.findCoach}</Link>.</p>
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {open.map((program) => {
              const thumbnailRevision = programArtworkRevision(
                program.intro_video_id,
                program.intro_video_id ? thumbnailRevisions.get(program.intro_video_id) ?? null : null,
              );
              return (
              <li key={program.id} className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
                <ProgramArtwork
                  key={`${program.id}:${program.intro_video_id ?? "no-intro"}:${thumbnailRevision}`}
                  src={program.intro_video_id ? `/api/programs/${program.id}/thumbnail?v=${encodeURIComponent(thumbnailRevision)}` : null}
                />
                <div>
                  <Link href={`/programs/${program.id}`} className="font-semibold text-link">{program.title}</Link>
                  <p className="text-sm text-muted">{program.platform_owned ? t.platform : program.coach?.display_name ?? t.aCoach} · {lessonCount(dayCounts.get(program.id) ?? 0, tr)} · {program.pricing_mode && program.price_cents != null ? formatProgramPrice(program.price_cents, program.pricing_mode, tr) : priceLabel(program)}</p>
                </div>
                {program.description && <p className="flex-1 whitespace-pre-line text-sm">{program.description}</p>}
                <Link href={`/programs/${program.id}`} className="btn-primary self-start"><T>View program</T></Link>
              </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
