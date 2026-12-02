import { describe, expect, it } from "vitest";
import {
  calculateRecipeNutrition,
  convertAmountToBasis,
  formatNutrientAmount,
  parsePositivePortion,
  scaleRecipeIngredients,
  type FoodNutritionSnapshot,
  type RecipeIngredientAmount,
} from "./nutrition-studio";

const food = (
  overrides: Partial<FoodNutritionSnapshot> = {},
): FoodNutritionSnapshot => ({
  foodId: "food-oats",
  name: "Rolled oats",
  brand: "",
  basis: "per_100g",
  basisAmount: 100,
  basisUnit: "g",
  servingMassG: null,
  servingVolumeMl: null,
  nutrients: { energy_kcal: 380, protein_g: 10 },
  allergenStatement: "Unknown",
  dietaryTags: [],
  ...overrides,
});

const ingredient = (
  id: string,
  snapshot: FoodNutritionSnapshot,
  amount: number,
  unit: RecipeIngredientAmount["unit"],
): RecipeIngredientAmount => ({ id, food: snapshot, amount, unit });

describe("nutrition basis and recipe math", () => {
  it("calculates per-100g and labeled-serving amounts without rounding stored totals", () => {
    const oats = food();
    const yogurt = food({
      foodId: "food-yogurt",
      name: "Plain yogurt",
      basis: "per_label_serving",
      basisAmount: 170,
      basisUnit: "g",
      servingMassG: 170,
      nutrients: { energy_kcal: 100, protein_g: 17 },
    });
    const result = calculateRecipeNutrition(
      [ingredient("oats", oats, 50, "g"), ingredient("yogurt", yogurt, 1, "serving")],
      2,
    );
    expect(result.total.protein_g).toEqual({ amount: 22, complete: true });
    expect(result.perServing.protein_g).toEqual({ amount: 11, complete: true });
    expect(result.total.energy_kcal.amount).toBe(290);
  });

  it("keeps missing nutrient values unknown instead of treating them as zero", () => {
    const partial = food({ nutrients: { protein_g: 4, energy_kcal: null } });
    const result = calculateRecipeNutrition([ingredient("partial", partial, 100, "g")], 1);
    expect(result.total.protein_g).toEqual({ amount: 4, complete: true });
    expect(result.total.energy_kcal).toEqual({ amount: null, complete: false });
    expect(result.perServing.energy_kcal).toEqual({ amount: null, complete: false });
  });

  it("does not convert grams and milliliters without explicit serving mass and volume", () => {
    const plain = food();
    expect(convertAmountToBasis(plain, 30, "ml")).toBeNull();
    const result = calculateRecipeNutrition([ingredient("oats", plain, 30, "ml")], 1);
    expect(result.total.protein_g).toEqual({ amount: null, complete: false });
    expect(result.warnings).toHaveLength(1);
  });

  it("allows a mass-volume conversion only through explicit serving measurements", () => {
    const measured = food({ servingMassG: 20, servingVolumeMl: 30 });
    expect(convertAmountToBasis(measured, 15, "ml")).toBeCloseTo(0.1);
  });

  it("rejects NaN, infinity, zero, negative, and excessive portions", () => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, 0, -1, 1_000_001, ""]) {
      expect(parsePositivePortion(value)).toBeNull();
      expect(convertAmountToBasis(food(), Number(value), "g")).toBeNull();
    }
    expect(parsePositivePortion("2.5")).toBe(2.5);
  });

  it("rejects invalid serving measurements and overflowed computed nutrition", () => {
    expect(convertAmountToBasis(food({ servingMassG: Number.NaN }), 1, "serving")).toBeNull();
    expect(convertAmountToBasis(food({ servingVolumeMl: -1 }), 1, "serving")).toBeNull();
    expect(
      convertAmountToBasis(
        food({ basis: "per_label_serving", basisAmount: Number.MIN_VALUE }),
        1,
        "g",
      ),
    ).toBeNull();
    const huge = food({ nutrients: { protein_g: Number.MAX_VALUE } });
    const result = calculateRecipeNutrition(
      [ingredient("one", huge, 100, "g"), ingredient("two", huge, 100, "g")],
      1,
    );
    expect(result.total.protein_g).toEqual({ amount: null, complete: false });
  });

  it("does not report an empty recipe as a zero-nutrient recipe", () => {
    const result = calculateRecipeNutrition([], 1);
    expect(result.total.protein_g).toEqual({ amount: null, complete: false });
    expect(result.warnings).toContain("Add at least one ingredient to calculate nutrition.");
  });

  it("keeps recipe facts stable when the current food label changes", () => {
    const savedSnapshot = food({ nutrients: { protein_g: 10 } });
    const saved = ingredient("snapshot", savedSnapshot, 100, "g");
    const editedFood = { ...savedSnapshot, nutrients: { protein_g: 99 } };
    expect(calculateRecipeNutrition([saved], 1).total.protein_g.amount).toBe(10);
    expect(editedFood.nutrients.protein_g).toBe(99);
  });

  it("scales ingredient quantities by portion count and rounds only display output", () => {
    const one = [ingredient("oats", food(), 50, "g")];
    expect(scaleRecipeIngredients(one, 2, 4)?.[0].amount).toBe(100);
    expect(scaleRecipeIngredients(one, 0, 4)).toBeNull();
    expect(scaleRecipeIngredients([ingredient("huge", food(), 900_000, "g")], 1, 2)).toBeNull();
    expect(formatNutrientAmount(1.26, "g")).toBe("1.3 g");
    expect(formatNutrientAmount(null, "g")).toBe("Unknown");
  });
});
