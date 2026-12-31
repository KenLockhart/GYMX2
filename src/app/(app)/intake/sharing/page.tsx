import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getLocale } from "@/i18n/server";
import { LOCALE_TAG } from "@/i18n/config";
import { T } from "@/i18n/t";
import { requireAccount } from "@/lib/auth";
import { loadMyPendingIntakeBookings } from "@/lib/member-intake-server";
import { loadMyCoachSharing, loadMyNutritionistSharing } from "@/lib/intake-sharing-server";
import { setAiAgentAccess, setIntakeShare } from "./actions";

export const metadata: Metadata = { title: "Intake sharing" };
export const dynamic = "force-dynamic";

const RESULTS: Record<string, { text: string; error?: boolean }> = {
  shared: { text: "Your intake is shared." },
  unshared: { text: "You stopped sharing your intake. Your Nutritionist and their AI assistant lose access right away." },
  ai_on: { text: "AI access is on." },
  ai_off: { text: "AI access is off. Your Nutritionist's AI assistant loses access right away." },
  not_ready: { text: "Finish your intake before sharing it.", error: true },
  not_allowed: { text: "You can only share with an approved Nutritionist you're connected to.", error: true },
  failed: { text: "That didn't save. Try again.", error: true },
};

export default async function IntakeSharingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { profile } = await requireAccount();
  if (profile.role !== "member") redirect("/dashboard");
  const query = await searchParams;
  const resultKey = Array.isArray(query.result) ? query.result[0] : query.result;
  const result = resultKey ? RESULTS[resultKey] : undefined;
  const [{ rows, error }, coach, pending, locale] = await Promise.all([
    loadMyNutritionistSharing().catch(() => ({ rows: [], error: true })),
    loadMyCoachSharing(profile.id).catch(() => ({ grants: [], status: null, error: true })),
    loadMyPendingIntakeBookings().catch(() => ({ bookings: [], error: true })),
    getLocale(),
  ]);
  const hasGrants = coach.grants.length > 0;
  const hasBooking = pending.bookings.length > 0;
  const date = (value: string) =>
    new Date(value).toLocaleDateString(LOCALE_TAG[locale], { dateStyle: "medium" });

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-2">
        <h1 className="text-4xl"><T>Intake sharing</T></h1>
        <p className="text-muted">
          <T>One intake covers training and nutrition. Choose who can see it. Updates go to everyone you already share it with.</T>
        </p>
      </header>

      <section className="space-y-4 rounded-2xl border border-border bg-surface p-5">
        <h2 className="text-2xl"><T>Coach intake</T></h2>
        {coach.error || pending.error ? (
          <p role="alert" className="text-danger"><T>We couldn&apos;t check your coach intake. Refresh to try again.</T></p>
        ) : (
          <>
            {resultKey === "draft" && coach.status === "draft" && (
              <p role="status" className="text-sm text-accent"><T>Draft saved. Your new answers are private.</T></p>
            )}
            {coach.grants.map((grant) => (
              <div key={grant.coach_id} className="flex flex-wrap items-center justify-between gap-2">
                <strong>{grant.coach?.display_name || <T>Coach</T>}</strong>
                <span className="text-sm text-muted">
                  <T vars={{ date: date(grant.granted_at) }}>{"Intake shared since {date}"}</T>
                </span>
              </div>
            ))}
            {pending.bookings.map((booking) => (
              <div key={booking.coachId} className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-semibold">{booking.coachName}</p>
                  <p className="text-sm text-muted">{date(booking.startsAt)}</p>
                </div>
                <Link href={`/intake?coach=${booking.coachId}`} className="btn-primary">
                  <T vars={{ name: booking.coachName }}>{"Review intake for {name}"}</T>
                </Link>
              </div>
            ))}
            {!hasBooking && !hasGrants && (
              <p className="text-sm text-muted">
                <T>You can prepare your answers now. After you confirm a training or intro session, return here to share them with that coach.</T>
              </p>
            )}
            <div className="flex flex-wrap gap-3">
              {hasGrants ? (
                <Link href="/intake?edit=1" className="btn-secondary"><T>Update shared intake</T></Link>
              ) : !hasBooking && coach.status !== "completed" ? (
                <Link href="/intake?draft=1" className="btn-primary">
                  {coach.status === "draft" ? <T>Review private draft</T> : <T>Prepare private intake</T>}
                </Link>
              ) : null}
              <Link href="/calendar" className="btn-secondary"><T>Open calendar</T></Link>
            </div>
          </>
        )}
      </section>

      <section className="space-y-2 rounded-2xl border border-accent/40 bg-accent/5 p-5">
        <h2 className="text-2xl"><T>Coach match</T></h2>
        <p className="text-sm text-muted">
          <T>Your match percentage comes from a separate quiz about how you like to train. You can take it before booking.</T>
        </p>
        <Link href="/coaches/match" className="text-link inline-block"><T>Open coach match quiz and results</T></Link>
      </section>

      <div className="space-y-2">
        <h2 className="text-2xl"><T>Nutritionist intake</T></h2>
        <p className="text-sm text-muted">
          <T>A Nutritionist sees your intake only after you share it with them. You can stop sharing with them at any time.</T>
        </p>
      </div>
      {result && (
        <p role={result.error ? "alert" : "status"}
          className={`rounded-xl border p-4 text-sm ${result.error ? "border-danger/50 text-danger" : "border-border bg-surface"}`}>
          <T>{result.text}</T>
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-xl border border-danger/50 p-4 text-sm text-danger">
          <T>Your Nutritionists couldn&apos;t be loaded. Refresh to try again.</T>
        </p>
      )}
      {!error && rows.length === 0 && (
        <p className="rounded-xl border border-border bg-surface p-5 text-muted">
          <T>You aren&apos;t connected to a GYMX2 Nutritionist yet. Once you join one, you can share your intake with them here.</T>
        </p>
      )}

      <ul className="space-y-4">
        {rows.map((row) => {
          const showAi = row.memberDataEnabled || row.aiAgentAccess;
          return (
            <li key={row.coachId} className="space-y-4 rounded-2xl border border-border bg-surface p-5">
              <h3 className="text-xl font-semibold">{row.coachName}</h3>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm">
                  {row.intakeShared && row.sharedAt ? (
                    <T vars={{ date: date(row.sharedAt) }}>{"Intake shared since {date}"}</T>
                  ) : (
                    <T>Intake not shared</T>
                  )}
                </p>
                {row.intakeShared ? (
                  <div className="flex flex-wrap gap-2">
                    {!hasGrants && (
                      <Link href={`/intake?nutritionist=${row.coachId}&edit=1`} className="btn-secondary">
                        <T>Update shared intake</T>
                      </Link>
                    )}
                    <form action={setIntakeShare}>
                      <input type="hidden" name="coach_id" value={row.coachId} />
                      <input type="hidden" name="value" value="off" />
                      <button type="submit" className="btn-secondary"><T>Stop sharing</T></button>
                    </form>
                  </div>
                ) : row.intakeReady ? (
                  <form action={setIntakeShare}>
                    <input type="hidden" name="coach_id" value={row.coachId} />
                    <input type="hidden" name="value" value="on" />
                    <button type="submit" className="btn-primary"><T>Share my intake</T></button>
                  </form>
                ) : (
                  <Link href={`/intake?nutritionist=${row.coachId}`} className="btn-primary">
                    <T>Finish my intake to share it</T>
                  </Link>
                )}
              </div>
              <p className="text-xs text-muted">
                <T vars={{ name: row.coachName }}>{"Sharing lets {name} see your full intake, including health notes, injuries and past answers."}</T>
              </p>

              {showAi && (
                <div className="space-y-2 border-t border-border pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-sm font-medium">
                      <T vars={{ name: row.coachName }}>{"Let {name}'s AI assistant see my intake answers and allergies to build my plans."}</T>
                    </p>
                    <form action={setAiAgentAccess}>
                      <input type="hidden" name="coach_id" value={row.coachId} />
                      <input type="hidden" name="value" value={row.aiAgentAccess ? "off" : "on"} />
                      <button type="submit" className={row.aiAgentAccess ? "btn-secondary" : "btn-primary"}
                        aria-pressed={row.aiAgentAccess}>
                        {row.aiAgentAccess ? <T>Turn off</T> : <T>Turn on</T>}
                      </button>
                    </form>
                  </div>
                  <p className="text-xs text-muted">
                    <T>The data goes to the AI app your Nutritionist uses (for example Claude or ChatGPT) only while building plans. It works only while your intake is shared, and you can turn it off at any time.</T>
                  </p>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
