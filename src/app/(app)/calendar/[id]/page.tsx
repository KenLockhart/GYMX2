import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ResponseButtons, SessionTime } from "@/components/calendar-parts";
import { ActionForm, FormStatus, SubmitButton } from "@/components/form-parts";
import { getT } from "@/i18n/server";
import { hasTrainerCapability, requireAccount } from "@/lib/auth";
import {
  getMemberCoachIntakeClearance,
  loadCoachSessionIntakes,
} from "@/lib/member-intake-server";
import { sessionJoinPath, isSafeExternalMeetingUrl } from "@/lib/session-join";
import type { SessionResponse } from "@/lib/calendar";
import { liveState } from "@/lib/live";
import { createClient } from "@/lib/supabase/server";
import type { CalendarSession } from "@/lib/types";
import { T } from "@/i18n/t";
import { cancelSession } from "../actions";
import { isBookedIntroSession } from "../intro-session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT()).calendar.session.title };
}

type SessionDetail = CalendarSession & {
  coach: { display_name: string } | null;
  session_invites: {
    member_id: string;
    response: SessionResponse;
    member: { display_name: string } | null;
  }[];
};

const responseOrder: SessionResponse[] = ["going", "pending", "not_going"];

export default async function SessionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { profile } = await requireAccount();
  if (profile.role === "coach" && !(await hasTrainerCapability(profile.id)))
    notFound();
  const { id } = await params;
  const all = (await getT()).calendar;
  const t = all.session;
  const intakeCopy = (await getT()).intake;
  const { formerMember } = (await getT()).tasks;

  // Row security decides who can open a session: its coach, its invited members and admins.
  const supabase = await createClient();
  const { data } = await supabase
    .from("calendar_sessions")
    .select(
      "id, coach_id, title, notes, location, meeting_url, starts_at, ends_at, coach:profiles!coach_id(display_name), session_invites(member_id, response, member:profiles!member_id(display_name))",
    )
    .eq("id", id)
    .maybeSingle();
  const session = data as unknown as SessionDetail | null;
  if (!session) notFound();

  const isOwner = session.coach_id === profile.id;
  const myInvite = session.session_invites.find(
    (invite) => invite.member_id === profile.id,
  );
  const intakeClearance = profile.role === "member" && myInvite
    ? await getMemberCoachIntakeClearance(supabase, session.coach_id)
    : null;
  const memberHasIntakeAccess = profile.role !== "member" || intakeClearance === "cleared";
  const isPast = new Date(session.ends_at) < new Date();
  const guests = [...session.session_invites].sort(
    (a, b) =>
      responseOrder.indexOf(a.response) - responseOrder.indexOf(b.response) ||
      (a.member?.display_name ?? "").localeCompare(
        b.member?.display_name ?? "",
      ),
  );
  const going = guests.filter((invite) => invite.response === "going").length;

  const [{ data: room }, { data: attendance }] = await Promise.all([
    supabase
      .from("session_live")
      .select("live_started_at, live_ended_at")
      .eq("session_id", session.id)
      .maybeSingle(),
    supabase
      .from("session_attendance")
      .select("member_id")
      .eq("session_id", session.id),
  ]);
  const live = liveState(session, room ?? null);
  const attended = new Set(
    (attendance ?? []).map((row) => row.member_id as string),
  );
  const showLive =
    (isOwner || myInvite || profile.role === "admin") &&
    memberHasIntakeAccess &&
    (live === "open" || live === "live" || (isOwner && live === "not_yet"));

  const isIntro = isOwner && !isPast && (await isBookedIntroSession(supabase, session.id));
  const coachIntake = profile.role === "coach" && isOwner
    ? await loadCoachSessionIntakes(session.id)
    : null;
  const coachIntakeStatus = new Map(
    (coachIntake?.rows ?? []).map((row) => [row.memberId, row.status]),
  );
  let memberIntakeStatus: "pending" | "complete" | "unavailable" | null = null;
  if (profile.role === "member" && myInvite?.response === "going") {
    memberIntakeStatus = intakeClearance === "cleared"
      ? "complete"
      : intakeClearance === "needs_intake"
        ? "pending"
        : "unavailable";
  }

  return (
    <div className="space-y-6">
      <Link href="/calendar" className="text-link text-sm">
        {all.new.back}
      </Link>

      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-5xl">{session.title}</h1>
          <p className="mt-2 text-lg">
            <SessionTime
              startsAt={session.starts_at}
              endsAt={session.ends_at}
            />
          </p>
          {!isOwner && session.coach && (
            <p className="mt-1 text-muted">
              {t.with(session.coach.display_name)}
            </p>
          )}
          {isPast && <p className="mt-1 text-sm text-muted">{t.finished}</p>}
          {isIntro && (
            <p className="mt-1 text-sm text-muted">
              <T>A free intro booked from your profile. To change it, cancel it and offer a new time in</T>{" "}
              <Link href="/calendar/intros" className="text-link"><T>Intro times</T></Link>
            </p>
          )}
        </div>
        {isOwner && !isPast && (
          <div className="flex shrink-0 flex-wrap items-start gap-2">
            {!isIntro && (
              <Link
                href={`/calendar/${session.id}/edit`}
                className="btn-secondary px-3 py-2 text-sm"
              >
                {t.edit}
              </Link>
            )}
            <ActionForm
              action={cancelSession}
              confirmMessage={t.confirmCancel(session.title)}
              className="space-y-2"
            >
              <input type="hidden" name="session_id" value={session.id} />
              <SubmitButton
                pendingText={t.cancelling}
                className="btn-secondary px-3 py-2 text-sm"
              >
                {t.cancel}
              </SubmitButton>
              <FormStatus />
            </ActionForm>
          </div>
        )}
      </div>

      {profile.role === "coach" && isOwner && (
        <nav aria-label="Session tabs" className="flex gap-2 border-b border-border">
          <Link href={`/calendar/${session.id}`} aria-current="page" className="border-b-2 border-accent px-3 py-2 text-sm font-semibold">{t.title}</Link>
          <Link href={`/calendar/${session.id}/intake`} className="border-b-2 border-transparent px-3 py-2 text-sm text-muted">{intakeCopy.title}</Link>
        </nav>
      )}

      {showLive && (
        <div
          className={`flex max-w-2xl flex-wrap items-center justify-between gap-3 rounded-lg border p-4 ${
            live === "live"
              ? "border-danger bg-surface"
              : "border-border bg-surface"
          }`}
        >
          <p className="text-sm">
            {live === "live"
              ? isOwner
                ? t.youreLive
                : t.coachLive
              : isOwner
                ? t.teachLive
                : t.roomOpen}
          </p>
          <Link
            href={`/calendar/${session.id}/live`}
            className={live === "live" ? "btn-primary" : "btn-secondary"}
          >
            {live === "live" && !isOwner ? t.watchLive : t.openRoom}
          </Link>
        </div>
      )}

      {(session.location || session.meeting_url || session.notes) && (
        <dl className="max-w-2xl space-y-3 rounded-lg border border-border bg-surface p-4">
          {session.location && (
            <div>
              <dt className="text-sm text-muted">{t.where}</dt>
              <dd>{session.location}</dd>
            </div>
          )}
          {isSafeExternalMeetingUrl(session.meeting_url) &&
            sessionJoinPath(session.id) &&
            (isOwner || profile.role === "admin" || (myInvite && intakeClearance === "cleared")) && (
            <div>
              <dt className="text-sm text-muted">{t.videoCall}</dt>
              <dd>
                <Link href={sessionJoinPath(session.id)!} className="text-link break-all">
                  {t.joinCall}
                </Link>
              </dd>
            </div>
          )}
          {session.notes && (
            <div>
              <dt className="text-sm text-muted">{t.notes}</dt>
              <dd className="whitespace-pre-line">{session.notes}</dd>
            </div>
          )}
        </dl>
      )}

      {myInvite && !isPast && (
        <section className="space-y-3">
          <h2 className="text-2xl">{t.coming}</h2>
          {memberIntakeStatus && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface p-3">
              <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${memberIntakeStatus === "complete" ? "bg-success/10 text-success" : memberIntakeStatus === "pending" ? "bg-accent/10 text-accent" : "bg-surface-raised text-muted"}`}>
                {memberIntakeStatus === "complete" ? intakeCopy.statusComplete : memberIntakeStatus === "pending" ? intakeCopy.statusPending : intakeCopy.statusUnavailable}
              </span>
              {memberIntakeStatus === "pending" && <Link href={`/intake?coach=${session.coach_id}&returnTo=${encodeURIComponent(`/calendar/${session.id}/join`)}`} className="text-link text-sm">{intakeCopy.buttons.openIntake}</Link>}
            </div>
          )}
          <ResponseButtons
            sessionId={session.id}
            response={myInvite.response}
          />
          {myInvite.response === "pending" && (
            <p className="text-sm text-muted">{t.letCoachKnow}</p>
          )}
        </section>
      )}

      {(isOwner || profile.role === "admin") && (
        <section className="space-y-3">
          <h2 className="text-2xl">{t.invited(going, guests.length)}</h2>
          <ul className="max-w-2xl divide-y divide-border rounded-lg border border-border bg-surface text-sm">
            {guests.map((invite) => (
              <li
                key={invite.member_id}
                className="flex justify-between gap-4 p-3"
              >
                <span className="space-y-1">
                  <span className="block">{invite.member?.display_name ?? formerMember}</span>
                  {attended.has(invite.member_id) && (
                    <span className="ml-2 text-xs text-success">
                      {t.watchedLive}
                    </span>
                  )}
                  {invite.response === "going" && coachIntake && !coachIntake.error && coachIntakeStatus.has(invite.member_id) && (
                    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${coachIntakeStatus.get(invite.member_id) === "complete" ? "bg-success/10 text-success" : "bg-accent/10 text-accent"}`}>
                      {coachIntakeStatus.get(invite.member_id) === "complete" ? intakeCopy.statusComplete : intakeCopy.statusPending}
                    </span>
                  )}
                </span>
                <span
                  className={
                    invite.response === "going"
                      ? "text-success"
                      : invite.response === "not_going"
                        ? "text-danger"
                        : "text-muted"
                  }
                >
                  {all.responses[invite.response]}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
