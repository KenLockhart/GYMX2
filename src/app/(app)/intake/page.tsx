import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { MemberIntakeWizard } from "@/components/member-intake-wizard";
import { getT } from "@/i18n/server";
import { T } from "@/i18n/t";
import { requireAccount } from "@/lib/auth";
import { loadMyCoachSharing, loadMyNutritionistSharing } from "@/lib/intake-sharing-server";
import {
  loadMyIntakeRecord,
  loadMyPendingIntakeBookings,
} from "@/lib/member-intake-server";
import { safeMemberIntakeReturnPath } from "@/lib/member-intake-form";
import { idSchema } from "@/lib/validation";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT()).intake.title };
}

export default async function IntakePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { profile } = await requireAccount();
  if (profile.role !== "member") redirect("/dashboard");
  const query = await searchParams;
  const requestedCoach = idSchema.safeParse(query.coach);
  const requestedNutritionist = idSchema.safeParse(query.nutritionist);
  const privateDraft = query.draft === "1";
  const editing = query.edit === "1";
  const finished = query.completed === "1";
  const returnTo = safeMemberIntakeReturnPath(query.returnTo);

  // Never substitute another professional for a stale or ambiguous link.
  if (
    (query.coach !== undefined && !requestedCoach.success) ||
    (query.nutritionist !== undefined && !requestedNutritionist.success) ||
    (requestedCoach.success && requestedNutritionist.success) ||
    (privateDraft && (requestedCoach.success || requestedNutritionist.success || editing || finished))
  ) redirect("/intake/sharing");

  const [record, pending, t] = await Promise.all([
    loadMyIntakeRecord(profile.id).catch(() => undefined),
    loadMyPendingIntakeBookings().catch(() => ({ error: true, bookings: [] })),
    getT().then((messages) => messages.intake),
  ]);
  if (record === undefined || pending.error) {
    return (
      <section className="mx-auto max-w-2xl space-y-4 rounded-2xl border border-border bg-surface p-6">
        <h1 className="text-4xl">{t.title}</h1>
        <p role="alert" className="text-danger">{t.statusUnavailable}</p>
        <Link href="/intake/sharing" className="btn-secondary"><T>Intake sharing</T></Link>
      </section>
    );
  }

  const selectedCoach = requestedCoach.success
    ? pending.bookings.find((item) => item.coachId === requestedCoach.data) ?? null
    : !requestedNutritionist.success && !editing && !privateDraft && !finished
      ? pending.bookings[0] ?? null
      : null;

  let nutritionist: { coachId: string; coachName: string } | null = null;
  if (requestedNutritionist.success) {
    const sharing = await loadMyNutritionistSharing();
    const match = sharing.rows.find((row) => row.coachId === requestedNutritionist.data);
    if (sharing.error || !match || finished || (editing && !match.intakeShared)) {
      redirect("/intake/sharing");
    }
    if (record?.status === "completed" && !editing && !(query.step && match.intakeShared)) redirect("/intake/sharing");
    nutritionist = { coachId: match.coachId, coachName: match.coachName };
  }

  // Owner updates require an existing coach grant. A submitted intake for
  // a Nutritionist alone is updated from that person's sharing controls.
  if (finished || (requestedCoach.success && !selectedCoach) || (editing && !nutritionist)) {
    const sharing = await loadMyCoachSharing(profile.id);
    const grant = requestedCoach.success
      ? sharing.grants.find((item) => item.coach_id === requestedCoach.data)
      : sharing.grants[0];
    if (sharing.error || !grant || !record || (finished && record.status !== "completed")) {
      redirect("/intake/sharing");
    }
    if (finished || requestedCoach.success) {
      const coachName = requestedCoach.success && grant.coach?.display_name;
      return (
        <section className="mx-auto max-w-2xl space-y-5 rounded-2xl border border-border bg-surface p-6">
          <h1 className="text-4xl">{t.completeTitle}</h1>
          <p className="text-muted">{coachName ? t.completeBody(coachName) : t.completeUpdateBody}</p>
          <div className="flex flex-wrap gap-3">
            <Link href="/calendar" className="btn-primary">{t.buttons.openCalendar}</Link>
            <Link href="/intake?edit=1" className="btn-secondary">{t.buttons.edit}</Link>
            <Link href="/intake/sharing" className="btn-secondary"><T>Intake sharing</T></Link>
          </div>
        </section>
      );
    }
  }
  // An in-progress draft is private even if there is a prior submitted
  // snapshot. Never turn a completed intake into a draft from a stale link.
  if (!selectedCoach && !nutritionist && !editing && (!privateDraft || record?.status === "completed")) {
    redirect("/intake/sharing");
  }

  const rawStep = Number(Array.isArray(query.step) ? query.step[0] : query.step);
  const maxStep = record?.status === "completed" ? 8 : (record?.currentStep ?? 1);
  // Start a new consent review at the beginning, even with a saved private draft.
  const defaultStep = record?.status === "draft" && !selectedCoach && !nutritionist
    ? record.currentStep
    : 1;
  const step = Number.isInteger(rawStep) && rawStep >= 1 && rawStep <= maxStep
    ? rawStep
    : defaultStep;

  return (
    <MemberIntakeWizard
      key={selectedCoach ? `coach:${selectedCoach.coachId}:${selectedCoach.bookingId}`
        : nutritionist ? `nutritionist:${nutritionist.coachId}` : privateDraft ? "draft" : "update"}
      privateDraft={privateDraft}
      initialAnswers={record?.answers ?? {}}
      step={step}
      coach={selectedCoach}
      nutritionist={nutritionist}
      returnTo={returnTo}
    />
  );
}
