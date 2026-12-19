import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireAuthenticatedAccount } from "@/lib/auth";
import {
  formatNutritionJournalShareDay,
  formatNutritionJournalWeek,
} from "@/lib/nutrition-journal-sharing";
import {
  nutritionJournalSharingCopy,
  nutritionJournalSharingLocale,
} from "@/lib/nutrition-journal-sharing-copy";
import { loadMyNutritionJournalSharing } from "@/lib/nutrition-journal-sharing-server";
import { saveNutritionJournalSharingChoice } from "./actions";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const account = await requireAuthenticatedAccount();
  return { title: nutritionJournalSharingCopy(nutritionJournalSharingLocale(account.profile.locale)).sharingTitle };
}

export default async function NutritionJournalSharingPage({
  searchParams,
}: {
  searchParams: Promise<{ updated?: string; error?: string }>;
}) {
  const account = await requireAuthenticatedAccount();
  if (account.profile.role !== "member") redirect("/dashboard");

  const locale = nutritionJournalSharingLocale(account.profile.locale);
  const copy = nutritionJournalSharingCopy(locale);
  const [sharing, params] = await Promise.all([
    loadMyNutritionJournalSharing(),
    searchParams,
  ]);

  return (
    <section className="mx-auto w-full max-w-3xl space-y-6 px-4 py-8">
      <Link className="text-sm underline" href="/nutrition-journal">{copy.back}</Link>
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold">{copy.sharingTitle}</h1>
        <p className="text-zinc-600 dark:text-zinc-300">{copy.sharingIntro}</p>
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
          {copy.timingNotice}
        </p>
        <p className="text-sm text-zinc-600 dark:text-zinc-300">{copy.projectionNotice}</p>
        <p className="text-sm font-medium">
          {copy.currentWeek}: {formatNutritionJournalWeek(sharing.weekStart, locale)}
        </p>
      </header>

      {params.updated === "yes" || params.updated === "no" ? (
        <p role="status" className="text-sm">{copy.savedConsent}</p>
      ) : null}
      {params.error ? <p role="alert" className="text-sm">{copy.consentError}</p> : null}

      {sharing.choices.some((choice) => choice.consent_status === "pending") ? (
        <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
          {copy.pendingChoicesNotice}
        </p>
      ) : null}

      {sharing.choices.length === 0 ? (
        <p className="rounded-xl border border-zinc-200 p-5 dark:border-zinc-700">{copy.noProfessionals}</p>
      ) : (
        <div className="space-y-4">
          {sharing.choices.map((choice) => {
            const status = choice.consent_status === "yes"
              ? choice.eligible ? copy.sharing : copy.capabilityUnavailable
              : choice.consent_status === "no"
                ? copy.notSharing
                : choice.consent_status === "revoked"
                  ? copy.revoked
                  : copy.pending;
            const kind = copy[choice.professional_kind];
            return (
              <section key={choice.professional_id} className="space-y-4 rounded-xl border border-zinc-200 p-5 dark:border-zinc-700">
                <div className="space-y-1">
                  <h2 className="text-lg font-semibold">{choice.professional_name}</h2>
                  <p className="text-sm text-zinc-600 dark:text-zinc-300">{kind} · {status}</p>
                </div>
                {choice.consent_status === "pending" || choice.consent_status === "revoked" ? (
                  <div className="space-y-3">
                    <p className="text-sm text-zinc-600 dark:text-zinc-300">{copy.chooseProfessional}</p>
                    <form action={saveNutritionJournalSharingChoice} className="space-y-3">
                      <input type="hidden" name="professional_id" value={choice.professional_id} />
                      <label className="flex items-start gap-3">
                        <input
                          className="mt-1"
                          type="radio"
                          name="share"
                          value="true"
                          disabled={!choice.eligible}
                          required
                        />
                        <span>{copy.yes}</span>
                      </label>
                      <label className="flex items-start gap-3">
                        <input className="mt-1" type="radio" name="share" value="false" required />
                        <span>{copy.no}</span>
                      </label>
                      <button className="rounded-md bg-zinc-900 px-4 py-2 font-medium text-white dark:bg-white dark:text-zinc-950" type="submit">
                        {copy.saveChoice}
                      </button>
                    </form>
                  </div>
                ) : (
                  <details className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-700">
                    <summary className="cursor-pointer font-medium">{copy.changeSharing}</summary>
                    <div className="mt-3 space-y-3">
                      <p className="text-sm text-zinc-600 dark:text-zinc-300">{copy.updateProfessionalChoice}</p>
                      <form action={saveNutritionJournalSharingChoice} className="space-y-3">
                        <input type="hidden" name="professional_id" value={choice.professional_id} />
                        <label className="flex items-start gap-3">
                          <input
                            className="mt-1"
                            type="radio"
                            name="share"
                            value="true"
                            defaultChecked={choice.consent_status === "yes"}
                            disabled={!choice.eligible}
                            required
                          />
                          <span>{copy.yes}</span>
                        </label>
                        <label className="flex items-start gap-3">
                          <input
                            className="mt-1"
                            type="radio"
                            name="share"
                            value="false"
                            defaultChecked={choice.consent_status === "no"}
                            required
                          />
                          <span>{copy.no}</span>
                        </label>
                        <button className="rounded-md bg-zinc-900 px-4 py-2 font-medium text-white dark:bg-white dark:text-zinc-950" type="submit">
                          {copy.saveChoice}
                        </button>
                      </form>
                    </div>
                  </details>
                )}
              </section>
            );
          })}
        </div>
      )}

      <section className="space-y-3 rounded-xl border border-zinc-200 p-5 dark:border-zinc-700">
        <h2 className="text-lg font-semibold">{copy.memberFeedbackTitle}</h2>
        {sharing.feedback.length === 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-300">{copy.noFeedback}</p>
        ) : (
          <ul className="space-y-3">
            {sharing.feedback.map((feedback) => (
              <li key={feedback.professional_id + feedback.entry_date} className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-900">
                <p className="text-sm font-medium">
                  {formatNutritionJournalShareDay(feedback.entry_date, locale)} · {feedback.professional_name}
                </p>
                {feedback.reaction ? <p className="mt-1 text-lg" aria-label={copy.reaction}>{feedback.reaction}</p> : null}
                {feedback.day_note ? <p className="mt-1 text-sm">{feedback.day_note}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </section>
  );
}
