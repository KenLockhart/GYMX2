export type NutritionJournalMealSourceKind = "assigned" | "personal";

export type NutritionJournalPlanMealSlot =
  | "breakfast"
  | "lunch"
  | "dinner"
  | "snack"
  | "pre_workout"
  | "post_workout";

const slotLabels: Record<NutritionJournalPlanMealSlot, { en: string; es: string }> = {
  breakfast: { en: "Breakfast", es: "Desayuno" },
  lunch: { en: "Lunch", es: "Almuerzo" },
  dinner: { en: "Dinner", es: "Cena" },
  snack: { en: "Snack", es: "Colación" },
  pre_workout: { en: "Pre-workout", es: "Antes de entrenar" },
  post_workout: { en: "Post-workout", es: "Después de entrenar" },
};

export function isNutritionJournalPlanMealSlot(value: unknown): value is NutritionJournalPlanMealSlot {
  return typeof value === "string" && Object.hasOwn(slotLabels, value);
}

export function nutritionJournalPlanMealSlotLabel(value: NutritionJournalPlanMealSlot, locale = "en"): string {
  return locale.toLowerCase().startsWith("es") ? slotLabels[value].es : slotLabels[value].en;
}

export function nutritionJournalMealOccurrenceKey(input: {
  dayIndex: number;
  mealSlot: NutritionJournalPlanMealSlot;
  mealPosition: number;
}): string {
  return `${input.dayIndex}:${input.mealSlot}:${input.mealPosition}`;
}

export function parseNutritionJournalMealCompletionRows(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const keys: string[] = [];
  for (const row of value) {
    if (row === null || typeof row !== "object" || Array.isArray(row)) return null;
    const candidate = row as Record<string, unknown>;
    if (!Number.isSafeInteger(candidate.day_index) || (candidate.day_index as number) < 1 ||
        !isNutritionJournalPlanMealSlot(candidate.meal_slot) ||
        !Number.isSafeInteger(candidate.meal_position) || (candidate.meal_position as number) < 1) return null;
    keys.push(nutritionJournalMealOccurrenceKey({
      dayIndex: candidate.day_index as number,
      mealSlot: candidate.meal_slot,
      mealPosition: candidate.meal_position as number,
    }));
  }
  return [...new Set(keys)];
}
