import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireAccount } from "@/lib/auth";
import { formatNutritionJournalShareDay } from "@/lib/nutrition-journal-sharing";
import {
  nutritionJournalSharingCopy,
  nutritionJournalSharingLocale,
} from "@/lib/nutrition-journal-sharing-copy";
import { loadSharedNutritionJournalReview } from "@/lib/nutrition-journal-sharing-server";
import { saveSharedNutritionJournalFeedback } from "../sharing/actions";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const account = await requireAccount();
  const locale = nutritionJournalSharingLocale(account.profile.locale);
  return { title: nutritionJournalSharingCopy(locale).reviewTitle };
}

export default async function SharedNutritionJournalPage({
  searchParams,
}: {
  searchParams: Promise<{ member?: string; updated?: string; error?: string }>;
}) {
  const account = await requireAccount();
  if (account.profile.role !== "coach") redirect("/dashboard");

  const locale = nutritionJournalSharingLocale(account.profile.locale);
  const copy = nutritionJournalSharingCopy(locale);
  const params = await searchParams;
  const review = await loadSharedNutritionJournalReview(params.member, locale);

  return (
    <section className="mx-auto w-full max-w-4xl space-y-6 px-4 py-8">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold">{copy.reviewTitle}</h1>
        <p className="text-zinc-600 dark:text-zinc-300">{copy.reviewIntro}</p>
        <p className="text-sm">{copy.currentWeek}: {review.weekLabel}</p>
        <p className="text-sm text-zinc-600 dark:text-zinc-300">{copy.projectionNotice}</p>
      </header>

      {params.updated === "saved" ? <p role="status" className="text-sm">{copy.feedbackSaved}</p> : null}
      {params.error ? <p role="alert" className="text-sm">{copy.feedbackError}</p> : null}

      {review.members.length === 0 ? (
        <p className="rounded-xl border border-zinc-200 p-5 dark:border-zinc-700">{copy.noSharedMembers}</p>
      ) : (
        <>
          <form method="get" action="/nutrition-journal/shared" className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-sm font-medium">
              {copy.selectMember}
              <select
                className="min-h-10 min-w-64 rounded-md border border-zinc-300 bg-white px-3 dark:border-zinc-700 dark:bg-zinc-900"
                name="member"
                defaultValue={review.selectedMember?.member_id ?? ""}
                required
              >
                {review.members.map((member) => (
                  <option key={member.member_id} value={member.member_id}>{member.member_name}</option>
                ))}
              </select>
            </label>
            <button className="min-h-10 rounded-md bg-zinc-900 px-4 py-2 font-medium text-white dark:bg-white dark:text-zinc-950" type="submit">
              {copy.showSummary}
            </button>
          </form>

          {review.selectedMember ? (
            <section aria-labelledby="shared-member-name" className="space-y-4">
              <h2 id="shared-member-name" className="text-2xl font-semibold">{review.selectedMember.member_name}</h2>
              {review.days.length === 0 ? (
                <p className="rounded-xl border border-zinc-200 p-5 dark:border-zinc-700">{copy.noLoggedDays}</p>
              ) : (
                <div className="space-y-5">
                  {review.days.map((day) => (
                    <article key={day.entry_date} className="space-y-4 rounded-xl border border-zinc-200 p-5 dark:border-zinc-700">
                      <header>
                        <h3 className="text-lg font-semibold">{formatNutritionJournalShareDay(day.entry_date, locale)}</h3>
                        <p className="text-sm text-zinc-600 dark:text-zinc-300">{copy.loggedEntryCount}: {day.logged_entry_count}</p>
                      </header>

                      <section className="space-y-2">
                        <h4 className="font-medium">{copy.foodAndSupplements}</h4>
                        {day.items.length === 0 ? (
                          <p className="text-sm text-zinc-600 dark:text-zinc-300">{copy.noFoodEntries}</p>
                        ) : (
                          <ul className="space-y-2">
                            {day.items.map((item, index) => {
                              const amount = item.amount === null
                                ? null
                                : Number(item.amount).toLocaleString(locale) +
                                  (item.amountUnit ? " " + copy.amountUnits[item.amountUnit] : "");
                              const mealSlot = item.mealSlot ? copy.mealSlots[item.mealSlot] : null;
                              const details = [mealSlot, amount].filter(Boolean).join(" · ");
                              return (
                                <li key={item.name + index} className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-900">
                                  <p className="font-medium">{item.name}</p>
                                  {details ? <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-300">{details}</p> : null}
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </section>

                      {Number(day.water_ml) > 0 ? (
                        <p className="text-sm"><span className="font-medium">{copy.water}:</span> {Number(day.water_ml).toLocaleString(locale)} ml</p>
                      ) : null}

                      <form action={saveSharedNutritionJournalFeedback} className="space-y-3 border-t border-zinc-200 pt-4 dark:border-zinc-700">
                        <input type="hidden" name="member_id" value={review.selectedMember.member_id} />
                        <input type="hidden" name="entry_date" value={day.entry_date} />
                        <label className="grid gap-1 text-sm font-medium">
                          {copy.reaction}
                          <select
                            className="min-h-10 rounded-md border border-zinc-300 bg-white px-3 dark:border-zinc-700 dark:bg-zinc-900"
                            name="reaction"
                            defaultValue={day.reaction ?? ""}
                          >
                            <option value="">{copy.noReaction}</option>
                            {copy.reactionValues.map((value, index) => (
                              <option key={value} value={value}>{copy.reactions[index]}</option>
                            ))}
                          </select>
                        </label>
                        <label className="grid gap-1 text-sm font-medium">
                          {copy.note}
                          <textarea
                            className="min-h-20 rounded-md border border-zinc-300 bg-white p-3 dark:border-zinc-700 dark:bg-zinc-900"
                            name="day_note"
                            maxLength={300}
                            placeholder={copy.notePlaceholder}
                            defaultValue={day.day_note ?? ""}
                          />
                        </label>
                        <button className="rounded-md bg-zinc-900 px-4 py-2 font-medium text-white dark:bg-white dark:text-zinc-950" type="submit">
                          {copy.saveFeedback}
                        </button>
                      </form>
                    </article>
                  ))}
                </div>
              )}
            </section>
          ) : null}
        </>
      )}
    </section>
  );
}
