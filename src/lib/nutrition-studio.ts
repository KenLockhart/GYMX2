export const NUTRIENTS = [
  { key: "energy_kcal", label: "Energy", unit: "kcal" },
  { key: "protein_g", label: "Protein", unit: "g" },
  { key: "carbohydrate_g", label: "Carbohydrate", unit: "g" },
  { key: "fiber_g", label: "Fiber", unit: "g" },
  { key: "sugar_g", label: "Sugars", unit: "g" },
  { key: "fat_g", label: "Total fat", unit: "g" },
  { key: "saturated_fat_g", label: "Saturated fat", unit: "g" },
  { key: "sodium_mg", label: "Sodium", unit: "mg" },
] as const;

export type NutrientKey = (typeof NUTRIENTS)[number]["key"];
export type NutrientValues = Partial<Record<NutrientKey, number | null>>;
export type NutritionUnit = "g" | "ml" | "serving";
export type FoodBasis = "per_100g" | "per_label_serving";

export type FoodNutritionSnapshot = {
  foodId: string | null;
  name: string;
  brand: string;
  basis: FoodBasis;
  basisAmount: number;
  basisUnit: NutritionUnit;
  servingMassG: number | null;
  servingVolumeMl: number | null;
  nutrients: NutrientValues;
  allergenStatement: string;
  dietaryTags: string[];
};

export type RecipeIngredientAmount = {
  id: string;
  amount: number;
  unit: NutritionUnit;
  food: FoodNutritionSnapshot;
};

export type NutrientTotal = { amount: number | null; complete: boolean };
export type RecipeNutrition = Record<NutrientKey, NutrientTotal>;

const MAX_PORTION = 1_000_000;

export function parsePositivePortion(value: unknown): number | null {
  const amount = typeof value === "number" ? value : Number(String(value ?? "").trim());
  return Number.isFinite(amount) && amount > 0 && amount <= MAX_PORTION
    ? amount
    : null;
}

export function convertAmountToBasis(
  food: Pick<
    FoodNutritionSnapshot,
    "basis" | "basisAmount" | "basisUnit" | "servingMassG" | "servingVolumeMl"
  >,
  amount: number,
  unit: NutritionUnit,
): number | null {
  const measurementIsValid = (value: number | null) =>
    value === null ||
    (Number.isFinite(value) && value > 0 && value <= MAX_PORTION);
  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    amount > MAX_PORTION ||
    !Number.isFinite(food.basisAmount) ||
    food.basisAmount <= 0 ||
    food.basisAmount > MAX_PORTION ||
    !measurementIsValid(food.servingMassG) ||
    !measurementIsValid(food.servingVolumeMl) ||
    !["g", "ml", "serving"].includes(unit) ||
    !["g", "ml", "serving"].includes(food.basisUnit) ||
    !["per_100g", "per_label_serving"].includes(food.basis)
  ) {
    return null;
  }
  if (food.basis === "per_100g" && food.basisUnit !== "g") return null;

  const targetUnit = food.basis === "per_100g" ? "g" : food.basisUnit;
  let converted = amount;
  if (unit !== targetUnit) {
    if (unit === "serving" && targetUnit === "g" && food.servingMassG) {
      converted *= food.servingMassG;
    } else if (
      unit === "serving" &&
      targetUnit === "ml" &&
      food.servingVolumeMl
    ) {
      converted *= food.servingVolumeMl;
    } else if (unit === "g" && targetUnit === "serving" && food.servingMassG) {
      converted /= food.servingMassG;
    } else if (
      unit === "ml" &&
      targetUnit === "serving" &&
      food.servingVolumeMl
    ) {
      converted /= food.servingVolumeMl;
    } else if (
      unit === "g" &&
      targetUnit === "ml" &&
      food.servingMassG &&
      food.servingVolumeMl
    ) {
      converted = (amount / food.servingMassG) * food.servingVolumeMl;
    } else if (
      unit === "ml" &&
      targetUnit === "g" &&
      food.servingMassG &&
      food.servingVolumeMl
    ) {
      converted = (amount / food.servingVolumeMl) * food.servingMassG;
    } else {
      return null;
    }
  }

  if (!Number.isFinite(converted) || converted <= 0) return null;
  const multiplier = converted / (food.basis === "per_100g" ? 100 : food.basisAmount);
  return Number.isFinite(multiplier) && multiplier > 0 ? multiplier : null;
}

export function calculateRecipeNutrition(
  ingredients: RecipeIngredientAmount[],
  servings: number,
): { total: RecipeNutrition; perServing: RecipeNutrition; warnings: string[] } {
  const warnings: string[] = [];
  if (ingredients.length === 0) {
    warnings.push("Add at least one ingredient to calculate nutrition.");
  }
  const totals = Object.fromEntries(
    NUTRIENTS.map(({ key }) => [
      key,
      ingredients.length > 0
        ? { amount: 0, complete: true }
        : { amount: null, complete: false },
    ]),
  ) as RecipeNutrition;

  for (const ingredient of ingredients) {
    const multiplier = convertAmountToBasis(
      ingredient.food,
      ingredient.amount,
      ingredient.unit,
    );
    if (multiplier === null) {
      warnings.push(
        `${ingredient.food.name}: portion units do not match its label basis; no conversion was assumed.`,
      );
      for (const { key } of NUTRIENTS) totals[key] = { amount: null, complete: false };
      continue;
    }

    for (const { key } of NUTRIENTS) {
      const value = ingredient.food.nutrients[key];
      const current = totals[key];
      if (value === null || value === undefined || !Number.isFinite(value) || value < 0) {
        totals[key] = { amount: null, complete: false };
      } else if (current.complete && current.amount !== null) {
        const next = current.amount + value * multiplier;
        totals[key] = Number.isFinite(next)
          ? { amount: next, complete: true }
          : { amount: null, complete: false };
      }
    }
  }

  const validServings =
    ingredients.length > 0 &&
    Number.isSafeInteger(servings) &&
    servings > 0 &&
    servings <= 100;
  const perServing = Object.fromEntries(
    NUTRIENTS.map(({ key }) => {
      const total = totals[key];
      return [
        key,
        (() => {
          const perPortion = total.amount === null ? null : total.amount / servings;
          return validServings && total.complete && perPortion !== null && Number.isFinite(perPortion)
            ? { amount: perPortion, complete: true }
            : { amount: null, complete: false };
        })(),
      ];
    }),
  ) as RecipeNutrition;
  if (!validServings) warnings.push("Set a positive serving count to calculate per-serving values.");

  return { total: totals, perServing, warnings };
}

export function scaleRecipeIngredients(
  ingredients: RecipeIngredientAmount[],
  currentServings: number,
  targetServings: number,
): RecipeIngredientAmount[] | null {
  if (
    !Number.isSafeInteger(currentServings) ||
    currentServings <= 0 ||
    currentServings > 100 ||
    !Number.isSafeInteger(targetServings) ||
    targetServings <= 0 ||
    targetServings > 100 ||
    ingredients.some(
      (ingredient) =>
        !Number.isFinite(ingredient.amount) ||
        ingredient.amount <= 0 ||
        ingredient.amount > MAX_PORTION,
    )
  ) {
    return null;
  }
  const factor = targetServings / currentServings;
  const scaled = ingredients.map((ingredient) => ({
    ...ingredient,
    amount: ingredient.amount * factor,
  }));
  return scaled.every(
    (ingredient) =>
      Number.isFinite(ingredient.amount) &&
      ingredient.amount > 0 &&
      ingredient.amount <= MAX_PORTION,
  )
    ? scaled
    : null;
}

export function formatNutrientAmount(amount: number | null, unit: string): string {
  return amount === null || !Number.isFinite(amount)
    ? "Unknown"
    : `${Math.round(amount * 10) / 10} ${unit}`;
}
