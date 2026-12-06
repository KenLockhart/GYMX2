import type { NutrientValues, NutritionUnit } from "@/lib/nutrition-studio";
import { formatNutritionUnitEquivalents } from "@/lib/nutrition-us-measurements";

export const MEAL_PLAN_MAX_DAYS = 366;
export const MEAL_PLAN_MAX_MEALS = 1000;

export const MEAL_SLOTS = [
  { value: "breakfast", label: "Breakfast" },
  { value: "lunch", label: "Lunch" },
  { value: "dinner", label: "Dinner" },
  { value: "snack", label: "Snack" },
  { value: "pre_workout", label: "Pre-workout" },
  { value: "post_workout", label: "Post-workout" },
] as const;

export type MealSlot = (typeof MEAL_SLOTS)[number]["value"];
export type PlanDayType = "training" | "rest";
export type GroceryCategory =
  | "produce"
  | "protein"
  | "dairy"
  | "grains"
  | "pantry"
  | "frozen"
  | "other";
export type MealPlanPreset = "daily" | "weekly" | "monthly" | "custom";

export type MealPlanFoodFacts = {
  basis_kind?: "per_100g" | "per_label_serving";
  basis_amount?: number;
  basis_unit?: NutritionUnit;
  serving_mass_g?: number | null;
  serving_volume_ml?: number | null;
  nutrients?: NutrientValues;
  allergen_statement?: string;
  dietary_tags?: string[];
};

export type GrocerySourceIngredient = {
  sourceFoodId: string | null;
  sourceIngredientId: string;
  name: string;
  brand: string;
  amount: number;
  unit: NutritionUnit;
  facts: MealPlanFoodFacts;
  recipeServings: number;
  portions: number;
  householdScale: number;
};

export type ConsolidatedGroceryIngredient = Omit<
  GrocerySourceIngredient,
  "recipeServings" | "portions" | "householdScale"
> & { amount: number; sourceCount: number };

export type NutritionPageResponse<T> = {
  data: T[] | null;
  count: number | null;
  error: unknown | null;
};

export async function collectCompleteNutritionPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<NutritionPageResponse<T>>,
  identity: (row: T) => string,
  maximum = 100_000,
  pageSize = 1000,
): Promise<T[]> {
  const pagesToCheck = Math.ceil(maximum / pageSize) + 1;
  const rows: T[] = [];
  const identities = new Set<string>();
  let expectedCount: number | null = null;
  for (let page = 0; page < pagesToCheck; page += 1) {
    const response = await fetchPage(page * pageSize, (page + 1) * pageSize - 1);
    if (response.error || !Number.isInteger(response.count) || response.count === null || response.count < 0) {
      throw new Error("Unable to load the complete private nutrition view.");
    }
    if (expectedCount === null) {
      expectedCount = response.count;
      if (expectedCount > maximum) throw new Error("This private nutrition view exceeds its complete pagination limit.");
    } else if (response.count !== expectedCount) {
      throw new Error("Private nutrition data changed while it was loading. Reload and try again.");
    }
    const current = response.data ?? [];
    for (const row of current) {
      const key = identity(row);
      if (!key || identities.has(key)) {
        throw new Error("Private nutrition data changed while it was loading. Reload and try again.");
      }
      identities.add(key);
      rows.push(row);
    }
    if (rows.length > expectedCount || rows.length > maximum) {
      throw new Error("Private nutrition data changed while it was loading. Reload and try again.");
    }
    if (rows.length === expectedCount) return rows;
    if (current.length < pageSize) {
      throw new Error("Unable to load the complete private nutrition view. Reload and try again.");
    }
  }
  throw new Error("This private nutrition view exceeds its complete pagination limit.");
}

export async function collectCompleteNutritionPagesForIdChunks<T>(
  parentIds: readonly string[],
  fetchPage: (parentIds: readonly string[], from: number, to: number) => PromiseLike<NutritionPageResponse<T>>,
  identity: (row: T) => string,
  maximumRows = 100_000,
  chunkSize = 100,
  pageSize = 1000,
): Promise<T[]> {
  if (!Number.isInteger(chunkSize) || chunkSize < 1 ||
      !Number.isInteger(maximumRows) || maximumRows < 0 ||
      !Number.isInteger(pageSize) || pageSize < 1) {
    throw new Error("Invalid private nutrition pagination limits.");
  }
  const parentIdsSeen = new Set<string>();
  for (const parentId of parentIds) {
    if (!parentId || parentIdsSeen.has(parentId)) {
      throw new Error("Private nutrition data changed while it was loading. Reload and try again.");
    }
    parentIdsSeen.add(parentId);
  }
  const chunks: string[][] = [];
  for (let index = 0; index < parentIds.length; index += chunkSize) {
    chunks.push(parentIds.slice(index, index + chunkSize));
  }
  const rowsByChunk = await Promise.all(chunks.map((chunk) =>
    collectCompleteNutritionPages(
      (from, to) => fetchPage(chunk, from, to),
      identity,
      maximumRows,
      pageSize,
    ),
  ));
  const rows = rowsByChunk.flat();
  const identities = new Set<string>();
  for (const row of rows) {
    const key = identity(row);
    if (!key || identities.has(key)) {
      throw new Error("Private nutrition data changed while it was loading. Reload and try again.");
    }
    identities.add(key);
  }
  if (rows.length > maximumRows) {
    throw new Error("This private nutrition view exceeds its complete pagination limit.");
  }
  return rows;
}

export function requireStablePlanRevision(before: number, after: number): void {
  if (!Number.isInteger(before) || !Number.isInteger(after) || before !== after) {
    throw new Error("Private nutrition plan changed while it was loading. Reload and try again.");
  }
}

export async function readStableNutritionSnapshot<T>(
  startingRevision: number,
  readSnapshot: () => Promise<T>,
  readCurrentRevision: () => Promise<number | null>,
): Promise<T> {
  const snapshot = await readSnapshot();
  const currentRevision = await readCurrentRevision();
  if (currentRevision === null) {
    throw new Error("Private nutrition plan changed while it was loading. Reload and try again.");
  }
  requireStablePlanRevision(startingRevision, currentRevision);
  return snapshot;
}

export function scalePlanIngredientAmount(
  amount: number,
  portions: number,
  recipeServings: number,
): number | null {
  if (
    !Number.isFinite(amount) || amount <= 0 || amount > 1_000_000 ||
    !Number.isFinite(portions) || portions <= 0 || portions > 1000 ||
    !Number.isFinite(recipeServings) || recipeServings <= 0 || recipeServings > 100
  ) return null;
  const scaled = (amount * portions) / recipeServings;
  return Number.isFinite(scaled) && scaled > 0 ? scaled : null;
}

export function formatPlanQuantity(amount: number | null, unit: string): string {
  if (amount === null || !Number.isFinite(amount) || amount <= 0) {
    return "Amount not specified";
  }
  if (unit.toLowerCase() === "g" || unit.toLowerCase() === "ml") {
    const canonicalUnit = unit.toLowerCase() as "g" | "ml";
    return formatNutritionUnitEquivalents(amount, canonicalUnit) ?? `${amount} ${unit}`;
  }
  // Database amounts and serving ratios can be fractional. Preserve values down to the
  // smallest supported source amount and portion scale instead of rounding them to zero.
  const formatted = amount.toLocaleString(undefined, { maximumFractionDigits: 9 });
  return unit ? `${formatted} ${unit}` : formatted;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, nested]) => `${JSON.stringify(key)}:${stableJson(nested)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function scaledGroceryAmount(
  ingredient: Pick<
    GrocerySourceIngredient,
    "amount" | "recipeServings" | "portions" | "householdScale"
  >,
): number | null {
  const values = [
    ingredient.amount,
    ingredient.recipeServings,
    ingredient.portions,
    ingredient.householdScale,
  ];
  if (
    values.some((value) => !Number.isFinite(value) || value <= 0) ||
    ingredient.amount > 1_000_000 ||
    ingredient.recipeServings > 100 ||
    ingredient.portions > 1000 ||
    ingredient.householdScale > 100
  ) {
    return null;
  }
  const total =
    (ingredient.amount * ingredient.portions * ingredient.householdScale) /
    ingredient.recipeServings;
  return Number.isFinite(total) && total > 0 ? total : null;
}

function sourceIdentity(ingredient: GrocerySourceIngredient): string {
  return ingredient.sourceFoodId ?? `ingredient:${ingredient.sourceIngredientId}`;
}

export function consolidateGroceryIngredients(
  ingredients: readonly GrocerySourceIngredient[],
): ConsolidatedGroceryIngredient[] {
  const grouped = new Map<string, ConsolidatedGroceryIngredient>();
  for (const ingredient of ingredients) {
    const amount = scaledGroceryAmount(ingredient);
    if (amount === null) continue;
    const key = [
      sourceIdentity(ingredient),
      ingredient.unit,
      ingredient.name,
      ingredient.brand,
      stableJson(ingredient.facts),
    ].join("\u001f");
    const current = grouped.get(key);
    if (current) {
      current.amount += amount;
      current.sourceCount += 1;
    } else {
      grouped.set(key, {
        sourceFoodId: ingredient.sourceFoodId,
        sourceIngredientId: ingredient.sourceIngredientId,
        name: ingredient.name,
        brand: ingredient.brand,
        amount,
        unit: ingredient.unit,
        facts: ingredient.facts,
        sourceCount: 1,
      });
    }
  }
  return [...grouped.values()].sort((a, b) =>
    `${a.name}\u001f${a.unit}`.localeCompare(`${b.name}\u001f${b.unit}`),
  );
}

export function mealPlanPresetDays(
  preset: MealPlanPreset,
  customDays?: number,
): number | null {
  if (preset === "daily") return 1;
  if (preset === "weekly") return 7;
  if (preset === "monthly") return 30;
  if (
    preset === "custom" &&
    Number.isInteger(customDays) &&
    customDays! >= 1 &&
    customDays! <= MEAL_PLAN_MAX_DAYS
  ) {
    return customDays!;
  }
  return null;
}
