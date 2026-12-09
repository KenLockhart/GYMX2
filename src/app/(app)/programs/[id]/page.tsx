import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ActionForm,
  Field,
  FormStatus,
  SubmitButton,
} from "@/components/form-parts";
import { PillarTag } from "@/components/game-parts";
import { ProgramArtwork } from "@/components/program-artwork";
import { ProgramStudioForm } from "@/components/program-studio";
import { PILLARS } from "@/lib/achievements";
import { LOCALE_TAG, type Locale } from "@/i18n/config";
import type { Messages } from "@/i18n/messages";
import { getLocale, getT, getTr } from "@/i18n/server";
import { T } from "@/i18n/t";
import { formatProgramPrice, lessonCount } from "@/lib/program-purchases-view";
import { requireAuthenticatedAccount } from "@/lib/auth";
import {
  canPreviewProgramIntro,
  hasOwnedProgramAccess,
  programIntroChoices,
  type ProgramIntroCandidate,
  type ProgramAccessGrantRow,
  nextDay,
  progressPercent,
  unlockedThrough,
} from "@/lib/programs";
import { todayKey } from "@/lib/reminders";
import { isProgramAudience, isProgramPricingMode } from "@/lib/program-policy";
import { getPlayerUrl, isStreamConfigured } from "@/lib/stream";
import { VideoPlayer } from "@/components/video-player";
import {
  getActiveLibraryThumbnailRevisions,
  getActiveVideoThumbnailRevision,
  programArtworkRevision,
} from "@/lib/video-thumbnail-read";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { listLinkedMemberIdentities } from "@/lib/profile-read-server";
import { loadPayoutStatus } from "@/lib/payout-status-server";
import { resolveProgramEnrollmentNames } from "@/lib/program-enrollment-names";
import { idSchema } from "@/lib/validation";
import {
  deleteProgram,
  deleteProgramDay,
  leaveProgram,
  saveProgramDay,
  setProgramPublished,
  setProgramDayDone,
  startProgram,
  updateProgram,
} from "../actions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT()).programs.program };
}

type Day = {
  id: string;
  day_number: number;
  title: string;
  instructions: string;
  pillar: string;
  video_id: string | null;
  video: { title: string } | null;
};

type ProgramIntro = {
  title: string;
  description: string;
  playerUrl: string | null;
  thumbnailUrl: string | null;
  thumbnailRevision: string;
};

async function loadProgramIntro(input: {
  programId: string;
  videoId: string | null;
  creatorId: string;
  isOwner: boolean;
  isPublished: boolean;
}): Promise<ProgramIntro | null> {
  if (!input.videoId) return null;

  // The program row is already visible to this signed-in user through Programs RLS.
  // Resolve only its exact, creator-owned intro reference; never widen Library access.
  const { data } = await createAdminClient()
    .from("videos")
    .select("id, coach_id, title, description, cloudflare_uid, status, thumbnail_path, paid_program_exclusive")
    .eq("id", input.videoId)
    .eq("coach_id", input.creatorId)
    .eq("status", "ready")
    .eq("paid_program_exclusive", false)
    .maybeSingle();
  const canPreview = canPreviewProgramIntro({
    isOwner: input.isOwner,
    isPublished: input.isPublished,
    programIsVisible: true,
    creatorId: input.creatorId,
    video: data
      ? { id: data.id, creatorId: data.coach_id, status: data.status }
      : null,
  });
  if (!data || data.paid_program_exclusive !== false || !canPreview) return null;

  let playerUrl: string | null = null;
  if (isStreamConfigured()) {
    try {
      playerUrl = await getPlayerUrl(data.cloudflare_uid);
    } catch {
      playerUrl = null;
    }
  }
  const customThumbnailRevision = await getActiveVideoThumbnailRevision({
    scope: { kind: "library", ownerId: data.coach_id, videoId: data.id },
    path: data.thumbnail_path,
  });
  const thumbnailRevision = programArtworkRevision(data.id, customThumbnailRevision);
  return {
    title: data.title,
    description: data.description,
    playerUrl,
    thumbnailUrl: `/api/programs/${input.programId}/thumbnail?v=${encodeURIComponent(thumbnailRevision)}`,
    thumbnailRevision,
  };
}

function ProgramIntroPreview({
  intro,
  t,
}: {
  intro: ProgramIntro;
  t: Messages["programs"];
}) {
  return (
    <section className="max-w-3xl space-y-3">
      <h2 className="text-2xl">{t.programIntro}</h2>
      {intro.playerUrl ? (
        <VideoPlayer playerUrl={intro.playerUrl} posterUrl={intro.thumbnailUrl} title={intro.title} />
      ) : (
        <p
          role="status"
          className="rounded-lg border border-border bg-surface p-4 text-sm text-muted"
        >
          {t.introVideoUnavailable}
        </p>
      )}
      <p className="font-medium">{intro.title}</p>
      {intro.description && (
        <p className="whitespace-pre-line text-sm text-muted">
          {intro.description}
        </p>
      )}
    </section>
  );
}

function shiftDay(key: string, days: number, locale: Locale) {
  const date = new Date(`${key}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toLocaleDateString(LOCALE_TAG[locale], {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function DayForm({
  programId,
  day,
  nextNumber,
  videos,
  t,
  pillars,
}: {
  programId: string;
  day?: Day;
  nextNumber: number;
  videos: { id: string; title: string }[];
  t: Messages["programs"];
  pillars: Record<string, string>;
}) {
  return (
    <ActionForm
      action={saveProgramDay}
      className="grid gap-3 sm:grid-cols-[6rem_1fr_10rem]"
    >
      <input type="hidden" name="program_id" value={programId} />
      <input type="hidden" name="day_id" value={day?.id ?? ""} />
      <Field
        label={t.day}
        name="day_number"
        type="number"
        min={1}
        max={365}
        defaultValue={String(day?.day_number ?? nextNumber)}
        required
      />
      <Field
        label={t.programTitle}
        name="title"
        maxLength={120}
        defaultValue={day?.title}
        placeholder={t.dayTitlePlaceholder}
        required
      />
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">{t.pillar}</span>
        <select
          name="pillar"
          defaultValue={day?.pillar ?? ""}
          required
          className="field-input"
        >
          <option value="" disabled>
            {t.choose}
          </option>
          {PILLARS.map((pillar) => (
            <option key={pillar.value} value={pillar.value}>
              {pillars[pillar.value]}
            </option>
          ))}
        </select>
      </label>
      <label className="block space-y-1.5 sm:col-span-2">
        <span className="text-sm font-medium">{t.instructions}</span>
        <textarea
          name="instructions"
          rows={2}
          maxLength={2000}
          defaultValue={day?.instructions}
          className="field-input"
        />
      </label>
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">{t.videoOptional}</span>
        <select
          name="video_id"
          defaultValue={day?.video_id ?? ""}
          className="field-input"
        >
          <option value="">{t.noVideo}</option>
          {videos.map((video) => (
            <option key={video.id} value={video.id}>
              {video.title}
            </option>
          ))}
        </select>
      </label>
      <div className="flex items-center gap-3 sm:col-span-3">
        <SubmitButton
          pendingText={t.saving}
          className={day ? "btn-secondary" : "btn-primary"}
        >
          {day ? t.saveDay : t.addDay}
        </SubmitButton>
        <FormStatus />
      </div>
    </ActionForm>
  );
}

export default async function ProgramPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { profile } = await requireAuthenticatedAccount();
  const { id } = await params;
  if (!idSchema.safeParse(id).success) notFound();
  const all = await getT();
  const t = all.programs;
  const locale = await getLocale();

  const supabase = await createClient();
  const { data: program } = await supabase
    .from("programs")
    .select(
      "id, coach_id, title, description, published, platform_owned, intro_video_id, pricing_mode, price_cents, audience, offer_revision, coach:profiles!coach_id(display_name)",
    )
    .eq("id", id)
    .maybeSingle();
  if (!program) notFound();
  const paidPricingMode = isProgramPricingMode(program.pricing_mode)
    ? program.pricing_mode
    : null;
  const paidAudience = isProgramAudience(program.audience)
    ? program.audience
    : null;
  const isPaidOffer = paidPricingMode !== null
    && typeof program.price_cents === "number"
    && paidAudience !== null;
  if (program.pricing_mode !== null && !isPaidOffer) notFound();
  const isOwner = program.coach_id === profile.id;
  const coachName = program.platform_owned
    ? t.platform
    : (program.coach as unknown as { display_name: string } | null)
        ?.display_name ?? t.yourCoach;

  const { data: dayData } = await supabase
    .from("program_days")
    .select(
      "id, day_number, title, instructions, pillar, video_id, video:videos(title)",
    )
    .eq("program_id", id)
    .order("day_number");
  const days = (dayData ?? []) as unknown as Day[];
  const intro = await loadProgramIntro({
    programId: program.id,
    videoId: program.intro_video_id,
    creatorId: program.coach_id,
    isOwner,
    isPublished: program.published,
  });

  if (isOwner) {
    const [
      { data: videoData },
      { data: enrollmentData },
      { data: selectedRows },
      memberIdentities,
      { data: adminMemberRows },
      payoutStatus,
    ] = await Promise.all([
      supabase
        .from("videos")
        .select("id, title, coach_id, status, category, paid_program_exclusive")
        .eq("coach_id", profile.id)
        .eq("status", "ready")
        .order("created_at", { ascending: false }),
      supabase
        .from("program_enrollments")
        .select(
          "id, member_id, started_on, member:profiles!member_id(display_name), program_day_completions(count)",
        )
        .eq("program_id", id)
        .order("created_at", { ascending: false }),
      supabase
        .from("program_audience_members")
        .select("member_id")
        .eq("program_id", id),
      listLinkedMemberIdentities(supabase),
      profile.role === "admin"
        ? supabase
            .from("coach_members")
            .select("member:profiles!member_id(id, display_name)")
            .eq("coach_id", profile.id)
        : Promise.resolve({ data: null }),
      // A Coach's paid program sells through their own Stripe account; GYMX2 programs don't need one.
      program.platform_owned ? Promise.resolve(null) : loadPayoutStatus(profile.id),
    ]);
    const payoutsMissing = isPaidOffer && !program.platform_owned && payoutStatus?.charges_enabled !== true;
    const tr = await getTr();
    const audienceNote = paidAudience === "everyone"
      ? tr("Every GYMX2 member can see and buy this program.")
      : paidAudience === "coach_members"
        ? tr("Your linked members can see and buy this program.")
        : paidAudience === "selected_members"
          ? tr("The members you chose can see and buy this program while they stay linked to you.")
          : null;
    const allVideos = (videoData ?? []) as ProgramIntroCandidate[];
    const candidateThumbnailRevisions = await getActiveLibraryThumbnailRevisions(
      allVideos.map((video) => ({ ownerId: video.coach_id, videoId: video.id })),
    );
    const introVideos = programIntroChoices(
      allVideos,
      profile.id,
      program.intro_video_id,
    ).map(({ id, title }) => ({
      id,
      title,
      thumbnailRevision: candidateThumbnailRevisions.get(id) ?? "automatic",
    }));
    const videos = isPaidOffer ? allVideos.filter((video) => video.paid_program_exclusive) : allVideos;
    const members = profile.role === "admin"
      ? (((adminMemberRows ?? []) as unknown as {
          member: { id: string; display_name: string } | null;
        }[])
          .flatMap((row) => row.member
            ? [{ id: row.member.id, displayName: row.member.display_name }]
            : []))
      : memberIdentities.map((member) => ({
          id: member.id,
          displayName: member.display_name,
        }));
    members.sort((a, b) => a.displayName.localeCompare(b.displayName));
    const selectedMemberIds = (selectedRows ?? []).map((row) => row.member_id as string);
    const enrollmentRows = ((enrollmentData ?? []) as unknown as {
      id: string;
      member_id: string;
      started_on: string;
      member: { display_name: string } | null;
      program_day_completions: { count: number }[];
    }[]);
    const enrollmentIdentities = profile.role !== "admin" && enrollmentRows.some(
      (row) => typeof row.member?.display_name !== "string",
    )
      ? memberIdentities
      : [];
    const enrollments = resolveProgramEnrollmentNames(
      enrollmentRows,
      new Map(enrollmentIdentities.map((member) => [member.id, member.display_name])),
    );
    const nextNumber = (days.at(-1)?.day_number ?? 0) + 1;

    return (
      <div className="space-y-8">
        <Link href="/programs" className="text-link text-sm">
          {t.back}
        </Link>
        <ProgramArtwork
          key={`${program.id}:${program.intro_video_id ?? "no-intro"}:${intro?.thumbnailRevision ?? "no-intro"}`}
          src={intro?.thumbnailUrl ?? null}
          className="max-w-3xl"
        />
        {isPaidOffer ? (
          <div className="space-y-4">
            <ProgramStudioForm
              key={`${program.id}:${program.offer_revision}`}
              action={updateProgram}
              members={members}
              introVideos={introVideos}
              initial={{
                id: program.id,
                title: program.title,
                description: program.description,
                introVideoId: program.intro_video_id,
                pricingMode: paidPricingMode,
                priceCents: program.price_cents as number,
                audience: paidAudience,
                selectedMemberIds,
                published: program.published,
              }}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Link href={`/library/upload?programId=${program.id}`} className="btn-secondary"><T>Upload private lesson video</T></Link>
              <ActionForm action={setProgramPublished}>
                <input type="hidden" name="program_id" value={program.id} />
                <input type="hidden" name="published" value={program.published ? "false" : "true"} />
                <SubmitButton pendingText={t.saving} className="btn-primary">
                  {program.published ? <T>Unpublish program</T> : <T>Publish paid program</T>}
                </SubmitButton>
                <FormStatus />
              </ActionForm>
              <span className="text-sm text-muted">{program.published ? t.published : t.draft}</span>
            </div>
            {!program.published ? (
              <p role="status" className="max-w-2xl rounded-lg border border-accent bg-surface p-4 text-sm">
                <T>This program is a draft. Members can&apos;t see or buy it until you publish it.</T>
              </p>
            ) : audienceNote && (
              <p className="max-w-2xl text-sm text-muted">{audienceNote}</p>
            )}
            {payoutsMissing && (
              <p role="status" className="max-w-2xl rounded-lg border border-accent bg-surface p-4 text-sm">
                <T>Members can&apos;t pay for this program until you connect Stripe to get paid.</T>{" "}
                <Link href="/profile/coach?tab=payouts" className="text-link"><T>Set up payouts</T></Link>
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <p className="max-w-2xl rounded-lg border border-border bg-surface p-4 text-sm text-muted">
              <T>This is a grandfathered program. Existing members keep their progress; new starts are closed. Create a paid successor from the Programs page.</T>
            </p>
            <ActionForm action={updateProgram} className="max-w-2xl space-y-3">
              <input type="hidden" name="program_id" value={program.id} />
              <Field label={t.programTitle} name="title" maxLength={120} defaultValue={program.title} required />
              <label className="block space-y-1.5">
                <span className="text-sm font-medium">{t.description}</span>
                <textarea name="description" rows={3} maxLength={2000} defaultValue={program.description} className="field-input" />
              </label>
              <label className="block space-y-1.5">
                <span className="text-sm font-medium">{t.introVideoOptional}</span>
                <select name="intro_video_id" defaultValue={program.intro_video_id ?? ""} className="field-input">
                  <option value="">{t.noIntroVideo}</option>
                  {introVideos.map((video) => <option key={video.id} value={video.id}>{video.title}</option>)}
                </select>
              </label>
              <label className="flex items-start gap-3 text-sm">
                <input type="checkbox" name="published" defaultChecked={program.published} className="mt-0.5 size-4 accent-accent" />
                <span>{t.published}<span className="block text-muted">{program.platform_owned ? t.publishedPlatformHint : t.publishedHint}</span></span>
              </label>
              <div className="flex items-center gap-3"><SubmitButton pendingText={t.saving} className="btn-primary">{t.saveProgram}</SubmitButton><FormStatus /></div>
            </ActionForm>
          </div>
        )}

        {intro && <ProgramIntroPreview intro={intro} t={t} />}

        <section className="space-y-4">
          <h2 className="text-2xl">{t.days(t.weeks(days.length))}</h2>
          {days.map((day) => (
            <div
              key={day.id}
              className="space-y-3 rounded-lg border border-border bg-surface p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-2 font-semibold">
                  {t.dayTitle(day.day_number, day.title)}{" "}
                  <PillarTag pillar={day.pillar} />
                </p>
                <ActionForm
                  action={deleteProgramDay}
                  confirmMessage={t.confirmRemoveDay(day.day_number)}
                >
                  <input type="hidden" name="day_id" value={day.id} />
                  <input type="hidden" name="program_id" value={program.id} />
                  <SubmitButton
                    pendingText={t.removing}
                    className="text-sm text-muted hover:text-danger"
                  >
                    {t.remove}
                  </SubmitButton>
                </ActionForm>
              </div>
              {day.video_id && (
                <Link
                  href={`/programs/${program.id}/days/${day.id}`}
                  className="text-link text-sm"
                >
                  {t.watch(day.video?.title ?? t.theVideo)}
                </Link>
              )}
              <details>
                <summary className="cursor-pointer text-sm text-muted">
                  {t.edit}
                </summary>
                <div className="mt-3">
                  <DayForm
                    programId={program.id}
                    day={day}
                    nextNumber={nextNumber}
                    videos={videos}
                    t={t}
                    pillars={all.options.pillars}
                  />
                </div>
              </details>
            </div>
          ))}
          <div className="space-y-3 rounded-lg border border-dashed border-border p-4">
            <p className="font-semibold">{t.addDayN(nextNumber)}</p>
              <DayForm
              programId={program.id}
              nextNumber={nextNumber}
              videos={videos}
              t={t}
              pillars={all.options.pillars}
            />
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="text-2xl">{t.membersOn}</h2>
          {enrollments.length === 0 ? (
            <p className="rounded-lg border border-border bg-surface p-4 text-sm text-muted">
              {t.nobody}
            </p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border bg-surface text-sm">
              {enrollments.map((row) => {
                const done = row.program_day_completions[0]?.count ?? 0;
                return (
                  <li
                    key={row.id}
                    className="flex flex-wrap justify-between gap-2 p-3"
                  >
                    <span className="font-medium">
                      {row.memberDisplayName ?? t.aMember}
                    </span>
                    <span className="text-muted">
                      {t.memberProgress(
                        Math.min(
                          unlockedThrough(row.started_on, todayKey()),
                          days.length,
                        ),
                        done,
                        days.length,
                        progressPercent(done, days.length),
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <ActionForm
          action={deleteProgram}
          confirmMessage={t.confirmDelete(program.title)}
        >
          <input type="hidden" name="program_id" value={program.id} />
          <SubmitButton
            pendingText={t.deleting}
            className="text-sm text-muted hover:text-danger"
          >
            {t.delete}
          </SubmitButton>
          <FormStatus />
        </ActionForm>
      </div>
    );
  }

  // Non-owner viewers, including buyers whose account also has a creator role.
  const { data: enrollment } = await supabase
    .from("program_enrollments")
    .select("id, program_id, member_id, started_on")
    .eq("program_id", id)
    .eq("member_id", profile.id)
    .maybeSingle();
  const { data: grantRows } = await supabase
    .from("program_access_grants")
    .select("program_id, member_id, source_type, status, paid_through")
    .eq("program_id", id)
    .eq("member_id", profile.id);
  const grants = (grantRows ?? []) as ProgramAccessGrantRow[];
  const ownedEnrollment = enrollment
    ? { program_id: enrollment.program_id, member_id: enrollment.member_id }
    : null;
  const hasPaidAccess = hasOwnedProgramAccess({
    viewerId: profile.id,
    programId: id,
    pricingMode: paidPricingMode,
    grants,
  });
  const hasProgramAccess = hasOwnedProgramAccess({
    viewerId: profile.id,
    programId: id,
    pricingMode: paidPricingMode,
    enrollment: ownedEnrollment,
    grants,
  });
  const hasHeldGrant = grants.some((grant) => grant.program_id === id && grant.member_id === profile.id && grant.status === "held");
  const previewCount = isPaidOffer && days.length === 0
    ? await supabase.rpc("get_program_preview_day_count", { target_program_ids: [id] })
    : { data: [] };
  const displayedDayCount = days.length || Number(previewCount.data?.[0]?.day_count ?? 0);
  const progressEnrollmentId = enrollment && (profile.role === "admin" || hasProgramAccess) ? enrollment.id : null;
  const { data: completionData } = progressEnrollmentId
    ? await supabase
        .from("program_day_completions")
        .select("day_id")
        .eq("enrollment_id", progressEnrollmentId)
    : { data: [] };
  const completed = new Set(
    (completionData ?? []).map((row) => row.day_id as string),
  );
  const today = todayKey();
  const unlocked = enrollment
    ? unlockedThrough(enrollment.started_on, today)
    : 0;
  const upNext = enrollment ? nextDay(days, completed, unlocked) : null;
  const percent = progressPercent(completed.size, displayedDayCount);
  const tr = await getTr();

  return (
    <div className="space-y-8">
      <Link href="/programs" className="text-link text-sm">
        {t.back}
      </Link>
      <div>
        <p className="text-sm font-semibold uppercase tracking-widest text-accent">
          {t.byCoach(coachName)}
        </p>
        <h1 className="mt-1 text-5xl">{program.title}</h1>
        <p className="mt-2 text-sm text-muted">
          {isPaidOffer
            ? `${lessonCount(displayedDayCount, tr)} · ${formatProgramPrice(program.price_cents as number, paidPricingMode as "one_time" | "monthly", tr)}`
            : t.weeks(displayedDayCount)}
        </p>
        {program.description && (
          <p className="mt-3 max-w-2xl whitespace-pre-line">
            {program.description}
          </p>
        )}
      </div>

      {intro && <ProgramIntroPreview intro={intro} t={t} />}

      {enrollment && (profile.role === "admin" || hasProgramAccess) && (
        <div className="max-w-2xl space-y-2">
          <div className="flex justify-between text-sm">
            <span>{t.daysDone(completed.size, days.length)}</span>
            <span className="text-muted">
              {upNext ? t.upNext(upNext.day_number) : t.caughtUp}
            </span>
          </div>
          <div className="h-3 overflow-hidden rounded-full bg-surface-raised">
            <div
              className="h-full rounded-full bg-accent"
              style={{ width: `${percent}%` }}
            />
          </div>
        </div>
      )}

      {isPaidOffer && (
        ((hasPaidAccess && !enrollment) ||
          (profile.role === "member" && program.published && !hasPaidAccess && !hasHeldGrant)) && (
          <ActionForm action={startProgram}>
            <input type="hidden" name="program_id" value={program.id} />
            <SubmitButton pendingText={t.starting} className="btn-primary">
              {hasPaidAccess
                ? tr("Open purchased program")
                : enrollment ? tr("Restore program access") : tr("Continue to secure checkout")}
            </SubmitButton>
            {!hasPaidAccess && (
              <div className="mt-4 max-w-2xl space-y-2 text-sm text-muted">
                {paidPricingMode === "monthly" ? (
                  <p>
                    <T>Monthly subscriptions renew each month until canceled. Cancel any time; access continues through the paid period. Any refund, including a partial refund, or a card dispute pauses program access and stops future program subscription charges. Access does not resume automatically.</T>
                  </p>
                ) : (
                  <p>
                    <T>Any refund, including a partial refund, or a card dispute pauses program access. Access does not resume automatically.</T>
                  </p>
                )}
                <p>
                  <T>Before you buy, read:</T> <Link href="/terms" className="text-link"><T>Terms</T></Link> · <Link href="/refunds" className="text-link"><T>Refund Policy</T></Link>
                </p>
              </div>
            )}
            <FormStatus />
          </ActionForm>
        )
      )}
      {isPaidOffer && days.length === 0 && displayedDayCount > 0 && (
        <p className="max-w-2xl rounded-xl border border-border bg-surface p-5 text-sm text-muted">
          {tr("This paid program includes {lessons}. Lesson titles, instructions, and private videos are available after purchase.", { lessons: lessonCount(displayedDayCount, tr) })}
        </p>
      )}
      <ol className="space-y-3">
        {days.map((day) => {
          const isOpen =
            profile.role === "admin" ||
            !enrollment ||
            day.day_number <= unlocked;
          const isDone = completed.has(day.id);
          return (
            <li
              key={day.id}
              className={`rounded-lg border p-4 ${
                upNext?.id === day.id
                  ? "border-accent bg-surface"
                  : isOpen
                    ? "border-border bg-surface"
                    : "border-border opacity-60"
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">
                    {isDone && <span aria-hidden="true">✓</span>}
                    {t.dayTitle(day.day_number, day.title)}{" "}
                    <PillarTag pillar={day.pillar} />
                  </p>
                  {isOpen ? (
                    <>
                      {day.instructions && (
                        <p className="mt-2 max-w-2xl whitespace-pre-line text-sm">
                          {day.instructions}
                        </p>
                      )}
                      {day.video_id &&
                        (profile.role === "admin" ||
                          (enrollment && hasProgramAccess)) && (
                          <Link
                            href={`/programs/${program.id}/days/${day.id}`}
                            className="text-link mt-2 inline-block text-sm"
                          >
                            {t.watch(day.video?.title ?? t.theVideo)}
                          </Link>
                        )}
                    </>
                  ) : (
                    enrollment && (
                      <p className="mt-1 text-sm text-muted">
                        {t.unlocks(
                          shiftDay(
                            enrollment.started_on,
                            day.day_number - 1,
                            locale,
                          ),
                        )}
                      </p>
                    )
                  )}
                </div>
                {enrollment && isOpen && (profile.role === "admin" || hasProgramAccess) && (
                  <ActionForm action={setProgramDayDone} className="space-y-1">
                    <input
                      type="hidden"
                      name="enrollment_id"
                      value={enrollment.id}
                    />
                    <input type="hidden" name="day_id" value={day.id} />
                    <input type="hidden" name="program_id" value={program.id} />
                    <input
                      type="hidden"
                      name="done"
                      value={isDone ? "false" : "true"}
                    />
                    <SubmitButton
                      pendingText={t.saving}
                      className={
                        isDone
                          ? "btn-secondary px-3 py-2 text-sm"
                          : "btn-primary px-3 py-2 text-sm"
                      }
                    >
                      {isDone ? t.undo : t.markDone}
                    </SubmitButton>
                    <FormStatus />
                  </ActionForm>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {enrollment && program.pricing_mode === null && (
        <ActionForm
          action={leaveProgram}
          confirmMessage={t.confirmLeave(program.title)}
        >
          <input type="hidden" name="enrollment_id" value={enrollment.id} />
          <SubmitButton
            pendingText={t.leaving}
            className="text-sm text-muted hover:text-danger"
          >
            {t.leave}
          </SubmitButton>
          <FormStatus />
        </ActionForm>
      )}
    </div>
  );
}
