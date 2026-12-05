// Program rules: one day unlocks each day after a member starts. Days follow Eastern time.

function dayNumberSince(startedOn: string, today: string) {
  const start = new Date(`${startedOn}T12:00:00Z`).getTime();
  const now = new Date(`${today}T12:00:00Z`).getTime();
  return Math.floor((now - start) / (24 * 60 * 60 * 1000)) + 1;
}

// The highest day number open to the member today (day 1 on the day they start).
export function unlockedThrough(startedOn: string, today: string) {
  return Math.max(0, dayNumberSince(startedOn, today));
}

export function weeksLabel(dayCount: number) {
  if (dayCount === 0) return "No days yet";
  const weeks = Math.ceil(dayCount / 7);
  return dayCount < 7 ? `${dayCount} ${dayCount === 1 ? "day" : "days"}` : `${weeks} ${weeks === 1 ? "week" : "weeks"} · ${dayCount} days`;
}

export function progressPercent(done: number, total: number) {
  return total === 0 ? 0 : Math.round((done / total) * 100);
}

export function isProgramAccessGrantCurrent(
  grant: {
    source_type: "one_time" | "monthly";
    status: string;
    paid_through: string | null;
  },
  now = Date.now(),
) {
  if (grant.status !== "active") return false;
  if (grant.source_type === "one_time") return true;
  return grant.source_type === "monthly"
    && grant.paid_through !== null
    && Date.parse(grant.paid_through) > now;
}

export type ProgramAccessGrantRow = {
  program_id: string;
  member_id: string;
  source_type: "one_time" | "monthly";
  status: string;
  paid_through: string | null;
};

export function hasOwnedProgramAccess(input: {
  viewerId: string;
  programId: string;
  pricingMode: "one_time" | "monthly" | null;
  enrollment?: { program_id: string; member_id: string } | null;
  grants?: ProgramAccessGrantRow[];
  now?: number;
}) {
  const hasCurrentPaidGrant = (input.grants ?? []).some((grant) =>
    grant.program_id === input.programId &&
    grant.member_id === input.viewerId &&
    isProgramAccessGrantCurrent(grant, input.now),
  );
  if (hasCurrentPaidGrant) return true;

  return input.pricingMode === null &&
    input.enrollment?.program_id === input.programId &&
    input.enrollment.member_id === input.viewerId;
}
export type ProgramIntroVideo = {
  id: string;
  creatorId: string;
  status: string;
};

export type ProgramIntroCandidate = {
  id: string;
  coach_id: string;
  status: string;
  category: string;
  paid_program_exclusive: boolean;
  title: string;
};

// New introductions come from Program Videos. Keep a creator's exact current
// ready intro selectable when it predates that category so editing other offer
// fields doesn't silently clear a legacy reference.
export function programIntroChoices(
  videos: ProgramIntroCandidate[],
  creatorId: string,
  existingIntroVideoId: string | null = null,
) {
  return videos.filter(
    (video) =>
      video.coach_id === creatorId &&
      video.status === "ready" &&
      !video.paid_program_exclusive &&
      (video.category === "Program Videos" || video.id === existingIntroVideoId),
  );
}

export function canUseProgramIntroVideo(
  video: ProgramIntroVideo | null | undefined,
  creatorId: string,
) {
  return Boolean(
    video &&
      video.id &&
      video.creatorId === creatorId &&
      video.status === "ready",
  );
}

export function canPreviewProgramIntro(input: {
  isOwner: boolean;
  isPublished: boolean;
  programIsVisible: boolean;
  video: ProgramIntroVideo | null | undefined;
  creatorId: string;
}) {
  return (
    input.programIsVisible &&
    (input.isOwner || input.isPublished) &&
    canUseProgramIntroVideo(input.video, input.creatorId)
  );
}

export type ProgramDayEnrollmentAccess = {
  id: string;
  programId: string;
  memberId: string;
  startedOn: string;
};

// Auth-only routes call this only after user-scoped Programs RLS returned the exact day row.
// That RLS check also lets an existing buyer keep paid access after a program is unpublished.
// Keep day eligibility centralized so later staged unlock rules can extend this decision.
export function canWatchProgramDay(input: {
  viewerId: string;
  viewerRole: "member" | "coach" | "moderator" | "admin";
  program: { id: string; creatorId: string; published: boolean };
  day: { programId: string; dayNumber: number; videoId: string | null };
  enrollment?: ProgramDayEnrollmentAccess | null;
  hasProgramAccess: boolean;
  today: string;
}) {
  if (
    input.day.programId !== input.program.id ||
    !input.day.videoId ||
    !Number.isInteger(input.day.dayNumber) ||
    input.day.dayNumber < 1
  ) {
    return false;
  }

  if (
    input.viewerRole === "admin" ||
    (input.viewerRole === "coach" && input.viewerId === input.program.creatorId)
  ) {
    return true;
  }

  const enrollment = input.enrollment;
  return Boolean(
    input.hasProgramAccess &&
      enrollment &&
      enrollment.programId === input.program.id &&
      enrollment.memberId === input.viewerId &&
      input.day.dayNumber <= unlockedThrough(enrollment.startedOn, input.today),
  );
}
export function canUseProgramDayVideo(
  video: ProgramIntroVideo | null | undefined,
  input: { dayVideoId: string; creatorId: string },
) {
  return (
    video?.id === input.dayVideoId &&
    canUseProgramIntroVideo(video, input.creatorId)
  );
}

// Where a member is: the first unlocked day they haven't finished, or null if they're caught up.
export function nextDay<D extends { id: string; day_number: number }>(
  days: D[],
  completedIds: Set<string>,
  unlocked: number,
) {
  return days.find((day) => day.day_number <= unlocked && !completedIds.has(day.id)) ?? null;
}
