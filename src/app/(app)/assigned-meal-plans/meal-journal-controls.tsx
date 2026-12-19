"use client";

import Link from "next/link";
import { useActionState } from "react";
import { useLocale } from "@/i18n/client";
import { markNutritionPlanMealEaten } from "@/lib/nutrition-journal-meal-plan-actions";
import {
  nutritionJournalMealOccurrenceKey,
  nutritionJournalPlanMealSlotLabel,
  type NutritionJournalMealSourceKind,
  type NutritionJournalPlanMealSlot,
} from "@/lib/nutrition-journal-meal-plan";
import {
  nutritionJournalMealPlanCopy,
  type NutritionJournalMealPlanCopy,
} from "@/lib/nutrition-journal-meal-plan-copy";

export type MealJournalItem = {
  dayIndex: number;
  mealSlot: NutritionJournalPlanMealSlot;
  mealPosition: number;
  sourceMealId?: string;
  title: string;
};

function MealJournalRow({
  sourceKind,
  sourceId,
  sourceRevision,
  occurrenceDate,
  meal,
  completed,
  locale,
  text,
}: {
  sourceKind: NutritionJournalMealSourceKind;
  sourceId: string;
  sourceRevision?: number;
  occurrenceDate: string;
  meal: MealJournalItem;
  completed: boolean;
  locale: string;
  text: NutritionJournalMealPlanCopy;
}) {
  const [state, formAction, pending] = useActionState(markNutritionPlanMealEaten, {});
  const message = state.message === "meal_logged" ? text.logged
    : state.message === "meal_already_logged" ? text.alreadyLogged
      : state.message ? "" : null;
  const error = state.error ? text.errors[state.error] ?? text.errors.save_failed : null;

  return (
    <li className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-border bg-background p-4">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-accent">
          {text.day} {meal.dayIndex} · {nutritionJournalPlanMealSlotLabel(meal.mealSlot, locale)}
        </p>
        <p className="mt-1 font-semibold">{meal.title}</p>
      </div>
      <div className="min-w-52 space-y-2">
        {completed ? (
          <p role="status" className="text-sm font-semibold text-success">{text.completed}</p>
        ) : (
          <form action={formAction} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="source_kind" value={sourceKind} />
            <input type="hidden" name="source_id" value={sourceId} />
            <input type="hidden" name="source_meal_id" value={meal.sourceMealId ?? ""} />
            <input type="hidden" name="source_revision" value={sourceRevision ?? ""} />
            <input type="hidden" name="entry_date" value={occurrenceDate} />
            <input type="hidden" name="day_index" value={meal.dayIndex} />
            <input type="hidden" name="meal_slot" value={meal.mealSlot} />
            <input type="hidden" name="meal_position" value={meal.mealPosition} />
            <button type="submit" disabled={pending} className="btn-secondary">
              {pending ? text.pending : text.eaten}
            </button>
          </form>
        )}
        {message && <p role="status" className="text-sm text-success">{message}</p>}
        {error && <p role="alert" className="text-sm text-muted">{error}</p>}
        <Link className="inline-flex min-h-10 items-center text-sm font-semibold text-link" href="/nutrition-journal#log-food">
          {text.other}
        </Link>
      </div>
    </li>
  );
}

export function MealJournalSection({
  sourceKind,
  sourceId,
  sourceRevision,
  occurrenceDate,
  meals,
  completedKeys,
}: {
  sourceKind: NutritionJournalMealSourceKind;
  sourceId: string;
  sourceRevision?: number;
  occurrenceDate: string;
  meals: readonly MealJournalItem[];
  completedKeys: readonly string[];
}) {
  const locale = useLocale();
  const text = nutritionJournalMealPlanCopy(locale);

  return (
    <section className="space-y-4 rounded-2xl border border-border bg-surface p-5">
      <header>
        <h2 className="text-xl font-semibold">{sourceKind === "assigned" ? text.assignedHeading : text.personalHeading}</h2>
        <p className="mt-1 text-sm text-muted">{text.intro}</p>
      </header>
      <ul className="space-y-3">
        {meals.map((meal) => {
          const occurrenceKey = nutritionJournalMealOccurrenceKey(meal);
          return (
            <MealJournalRow
              key={occurrenceKey}
              sourceKind={sourceKind}
              sourceId={sourceId}
              sourceRevision={sourceRevision}
              occurrenceDate={occurrenceDate}
              meal={meal}
              completed={completedKeys.includes(occurrenceKey)}
              locale={locale}
              text={text}
            />
          );
        })}
      </ul>
    </section>
  );
}
