import {
  calculateRecipeNutrition,
  convertAmountToBasis,
  NUTRIENTS,
  type FoodNutritionSnapshot,
  type NutrientKey,
  type NutrientTotal,
  type NutritionUnit,
  type RecipeIngredientAmount,
} from "@/lib/nutrition-studio";
import { convertNutritionInputToCanonical, type NutritionDisplayUnit } from "@/lib/nutrition-us-measurements";

export const JOURNAL_HISTORY_PAGE_SIZE = 20;
export const JOURNAL_MAX_HISTORY_PAGES = 1000;
export const JOURNAL_ENTRY_PAGE_SIZE = 100;
export const JOURNAL_MAX_AMOUNT = 1_000_000;
export const JOURNAL_MAX_RECIPE_PORTIONS = 1000;
export const JOURNAL_MAX_WATER_ML = 10_000;

export const JOURNAL_MEAL_SLOTS = [
  { value: "breakfast", label: "Breakfast" },
  { value: "lunch", label: "Lunch" },
  { value: "dinner", label: "Dinner" },
  { value: "snack", label: "Snack" },
] as const;

export type JournalMealSlot = (typeof JOURNAL_MEAL_SLOTS)[number]["value"];
export type JournalEntryType = "food" | "manual_food" | "recipe" | "water";

export type JournalRecipeSnapshot = {
  id: string;
  title: string;
  description: string;
  instructions: string;
  servings: number;
  prepMinutes: number | null;
  cookMinutes: number | null;
  dietaryTags: string[];
  allergenStatement: string;
  ingredients: RecipeIngredientAmount[];
};

export type JournalFoodChoice = {
  id: string;
  name: string;
  brand: string;
  basis_kind: FoodNutritionSnapshot["basis"];
  basis_amount: number | string;
  basis_unit: NutritionUnit;
  serving_label: string;
  serving_mass_g: number | string | null;
  serving_volume_ml: number | string | null;
  nutrients: FoodNutritionSnapshot["nutrients"];
  allergen_statement: string;
  dietary_tags: string[];
};

export type JournalRecipeChoice = {
  id: string;
  title: string;
  servings: number;
};

export type NutritionJournalEntry = {
  id: string;
  day_id: string;
  owner_id: string;
  entry_type: JournalEntryType;
  meal_slot: JournalMealSlot | null;
  source_food_id: string | null;
  source_recipe_id: string | null;
  amount: number | string | null;
  amount_unit: NutritionUnit | null;
  water_ml: number | string | null;
  personal_notes: string;
  food_snapshot: (FoodNutritionSnapshot & { textOnly?: boolean }) | null;
  recipe_snapshot: JournalRecipeSnapshot | null;
  created_at: string;
};

export type NutritionJournalDay = {
  id: string;
  owner_id: string;
  entry_date: string;
  revision: number;
  entry_count: number;
  hunger: number | null;
  energy: number | null;
  personal_notes: string;
  created_at: string;
  updated_at: string;
};

export type JournalNutrientTotals = Record<NutrientKey, NutrientTotal>;

export function easternJournalDay(date: Date): string {
  if (!Number.isFinite(date.getTime())) throw new Error("Invalid journal date.");
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((value) => value.type === type)?.value;
  const year = part("year");
  const month = part("month");
  const day = part("day");
  if (!year || !month || !day) throw new Error("Unable to determine the current Eastern journal day.");
  return `${year}-${month}-${day}`;
}

export function isCurrentJournalDay(submittedDay: string, now = new Date()): boolean {
  return submittedDay === easternJournalDay(now);
}

export function journalEditorIdentity(input: {
  ownerId: string;
  today: string;
  dayId: string | null;
  revision: number;
  historyPage: number;
  todayEntryPage: number;
  historyEntryPage: number;
  hideCalorieAmounts: boolean;
}): string {
  return [input.ownerId, input.today, input.dayId ?? "missing", input.revision, input.historyPage,
    input.todayEntryPage, input.historyEntryPage, input.hideCalorieAmounts ? "hidden" : "shown"].join(":");
}

export function journalHideCaloriesPreference(preference: boolean | null | undefined): boolean {
  return preference ?? true;
}

export function journalEntryIsPlainText(entry: NutritionJournalEntry): boolean {
  return entry.entry_type === "manual_food" && entry.food_snapshot?.textOnly === true;
}

export function journalEntryCountsMatch(
  days: readonly Pick<NutritionJournalDay, "id" | "entry_count">[],
  entries: readonly Pick<NutritionJournalEntry, "day_id">[],
): boolean {
  const counts = new Map<string, number>();
  for (const entry of entries) counts.set(entry.day_id, (counts.get(entry.day_id) ?? 0) + 1);
  return days.every((day) => (counts.get(day.id) ?? 0) === day.entry_count);
}

export function journalPageCount(total: number, pageSize = JOURNAL_ENTRY_PAGE_SIZE): number {
  if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(pageSize) || pageSize < 1) return 1;
  return Math.max(1, Math.ceil(total / pageSize));
}

export function journalPageIndex(requested: unknown, total: number, pageSize = JOURNAL_ENTRY_PAGE_SIZE): number {
  const page = typeof requested === "number" ? requested : Number(requested);
  if (!Number.isSafeInteger(page) || page < 0) return 0;
  return page < journalPageCount(total, pageSize) ? page : 0;
}

export function formatJournalQuantity(value: unknown, unit: string, locale = "en-US"): string {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) return "Unknown";
  const text = Number(amount.toFixed(8)).toLocaleString(locale, { maximumFractionDigits: 8 });
  return `${text} ${unit}`;
}

export function formatJournalNutrientAmount(
  value: number | null,
  unit: string,
  hidden = false,
  options: {
    locale?: string;
    hiddenLabel?: string;
    noDataLabel?: string;
    aboutLabel?: string;
    approximate?: boolean;
  } = {},
): string {
  if (hidden) return options.hiddenLabel ?? "Hidden";
  if (value === null || !Number.isFinite(value) || value < 0) return options.noDataLabel ?? "No data";
  const amount = value === 0 ? `0 ${unit}` : formatJournalQuantity(value, unit, options.locale);
  return options.approximate && value !== 0
    ? `${options.aboutLabel ?? "About"} ${amount}`
    : amount;
}

export function parsePositiveJournalAmount(value: unknown, maximum = JOURNAL_MAX_AMOUNT): number | null {
  const amount = typeof value === "number" ? value : Number(String(value ?? "").trim());
  return Number.isFinite(amount) && amount >= 0.0001 && amount <= maximum ? amount : null;
}

export function waterToMillilitres(value: unknown, unit: unknown): number | null {
  const amount = parsePositiveJournalAmount(value, JOURNAL_MAX_WATER_ML);
  if (amount === null) return null;
  let millilitres: number;
  if (unit === "L") {
    millilitres = amount * 1000;
  } else if (unit === "mL") {
    millilitres = amount;
  } else if (typeof unit === "string") {
    const converted = convertNutritionInputToCanonical(amount, unit as NutritionDisplayUnit);
    if (!converted.ok || converted.value.unit !== "ml") return null;
    millilitres = converted.value.amount;
  } else {
    return null;
  }
  return Number.isFinite(millilitres) && millilitres <= JOURNAL_MAX_WATER_ML ? millilitres : null;
}

export function journalEntryHasConvertiblePortion(entry: NutritionJournalEntry): boolean | null {
  if (
    (entry.entry_type !== "food" && entry.entry_type !== "manual_food") ||
    !entry.food_snapshot || entry.amount === null || !entry.amount_unit
  ) return null;
  return convertAmountToBasis(entry.food_snapshot, Number(entry.amount), entry.amount_unit) !== null;
}

export function formatJournalDay(day: string, locale = "en-US"): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(locale, {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function unknownNutrients(): JournalNutrientTotals {
  return Object.fromEntries(NUTRIENTS.map(({ key }) => [key, { amount: null, complete: false }])) as JournalNutrientTotals;
}

export function calculateJournalEntryNutrition(entry: NutritionJournalEntry): JournalNutrientTotals | null {
  if (entry.entry_type === "water") return null;
  if ((entry.entry_type === "food" || entry.entry_type === "manual_food") && entry.food_snapshot && entry.amount !== null && entry.amount_unit) {
    const amount = Number(entry.amount);
    const multiplier = convertAmountToBasis(entry.food_snapshot, amount, entry.amount_unit);
    if (multiplier === null) return unknownNutrients();
    const totals = unknownNutrients();
    for (const { key } of NUTRIENTS) {
      const value = entry.food_snapshot.nutrients[key];
      if (value === null || value === undefined || !Number.isFinite(value) || value < 0) continue;
      const scaled = value * multiplier;
      if (Number.isFinite(scaled)) totals[key] = { amount: scaled, complete: true };
    }
    return totals;
  }
  if (entry.entry_type === "recipe" && entry.recipe_snapshot && entry.amount !== null) {
    const portions = Number(entry.amount);
    if (!Number.isFinite(portions) || portions <= 0 || portions > JOURNAL_MAX_RECIPE_PORTIONS) return unknownNutrients();
    const calculated = calculateRecipeNutrition(
      entry.recipe_snapshot.ingredients,
      entry.recipe_snapshot.servings,
    ).perServing;
    return Object.fromEntries(NUTRIENTS.map(({ key }) => {
      const value = calculated[key];
      const amount = value.amount === null ? null : value.amount * portions;
      return [key, value.complete && amount !== null && Number.isFinite(amount)
        ? { amount, complete: true }
        : { amount: null, complete: false }];
    })) as JournalNutrientTotals;
  }
  return unknownNutrients();
}

export function sumJournalNutrition(entries: readonly NutritionJournalEntry[]): JournalNutrientTotals {
  const totals = Object.fromEntries(NUTRIENTS.map(({ key }) => [key, { amount: 0, complete: true }])) as JournalNutrientTotals;
  let hasFoodEntries = false;
  for (const entry of entries) {
    const entryTotals = calculateJournalEntryNutrition(entry);
    if (!entryTotals) continue;
    hasFoodEntries = true;
    for (const { key } of NUTRIENTS) {
      const current = totals[key];
      const incoming = entryTotals[key];
      if (!current.complete || !incoming.complete || current.amount === null || incoming.amount === null) {
        totals[key] = { amount: null, complete: false };
      } else {
        const amount = current.amount + incoming.amount;
        totals[key] = Number.isFinite(amount) ? { amount, complete: true } : { amount: null, complete: false };
      }
    }
  }
  return hasFoodEntries ? totals : unknownNutrients();
}

export function totalJournalWaterMl(entries: readonly NutritionJournalEntry[]): number {
  return entries.reduce((sum, entry) => {
    if (entry.entry_type !== "water" || entry.water_ml === null) return sum;
    const amount = Number(entry.water_ml);
    return Number.isFinite(amount) && amount > 0 ? sum + amount : sum;
  }, 0);
}

export async function readStableJournalSnapshot<T>(
  initialToken: string,
  readSnapshot: () => Promise<T>,
  readCurrentToken: () => Promise<string | null>,
): Promise<T> {
  const snapshot = await readSnapshot();
  const currentToken = await readCurrentToken();
  if (currentToken === null || currentToken !== initialToken) {
    throw new Error("Your journal changed while it was loading. Reload and try again.");
  }
  return snapshot;
}

export function journalDayToken(day: Pick<NutritionJournalDay, "id" | "revision"> | null): string {
  return day ? `${day.id}:${day.revision}` : "missing:0";
}
