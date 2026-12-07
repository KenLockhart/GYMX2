import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getLocale } from "@/i18n/server";
import { LOCALE_TAG } from "@/i18n/config";
import { T } from "@/i18n/t";
import { requireAccount } from "@/lib/auth";
import { loadMyNutritionistSharing } from "@/lib/intake-sharing-server";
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
  const { rows, error } = await loadMyNutritionistSharing();
  const locale = await getLocale();
  const date = (value: string) =>
    new Date(value).toLocaleDateString(LOCALE_TAG[locale], { dateStyle: "medium" });

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-2">
        <h1 className="text-4xl"><T>Intake sharing</T></h1>
        <p className="text-muted">
          <T>Your intake is private. A Nutritionist sees it only after you share it with them, and you can stop sharing at any time.</T>
        </p>
      </header>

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
              <h2 className="text-xl font-semibold">{row.coachName}</h2>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm">
                  {row.intakeShared && row.sharedAt ? (
                    <T vars={{ date: date(row.sharedAt) }}>{"Intake shared since {date}"}</T>
                  ) : (
                    <T>Intake not shared</T>
                  )}
                </p>
                {row.intakeShared ? (
                  <form action={setIntakeShare}>
                    <input type="hidden" name="coach_id" value={row.coachId} />
                    <input type="hidden" name="value" value="off" />
                    <button type="submit" className="btn-secondary"><T>Stop sharing</T></button>
                  </form>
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
