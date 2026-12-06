import { describe, expect, it } from "vitest";
import {
  consolidateGroceryIngredients,
  collectCompleteNutritionPages,
  collectCompleteNutritionPagesForIdChunks,
  formatPlanQuantity,
  mealPlanPresetDays,
  readStableNutritionSnapshot,
  requireStablePlanRevision,
  scalePlanIngredientAmount,
  scaledGroceryAmount,
  type GrocerySourceIngredient,
} from "@/lib/nutrition-meal-plans";

const ingredient = (
  changes: Partial<GrocerySourceIngredient> = {},
): GrocerySourceIngredient => ({
  sourceFoodId: "food-oats",
  sourceIngredientId: "recipe-ingredient-oats",
  name: "Rolled oats",
  brand: "Mill",
  amount: 50,
  unit: "g",
  facts: {
    basis_kind: "per_100g",
    basis_amount: 100,
    basis_unit: "g",
    nutrients: { energy_kcal: null, protein_g: 10 },
    allergen_statement: "May contain wheat",
  },
  recipeServings: 2,
  portions: 2,
  householdScale: 1,
  ...changes,
});

describe("private nutrition meal plan grocery math", () => {
  it("scales an ingredient by plan portions and household size", () => {
    expect(
      scaledGroceryAmount(
        ingredient({ portions: 3, recipeServings: 2, householdScale: 2 }),
      ),
    ).toBe(150);
  });

  it("scales the plan display quantity by the recipe serving ratio", () => {
    expect(scalePlanIngredientAmount(50, 3, 2)).toBe(75);
    expect(scalePlanIngredientAmount(50, 1.5, 2)).toBe(37.5);
    expect(scalePlanIngredientAmount(50, 3, 0)).toBeNull();
  });

  it("formats U.S. and metric equivalents without rounding a supported positive amount to zero", () => {
    expect(formatPlanQuantity(100, "g")).toBe("3.53 oz (100 g)");
    expect(formatPlanQuantity(0.0001, "g")).toBe("0.00000353 oz (0.0001 g)");
    expect(formatPlanQuantity(0.000000001, "g")).toBe("0.000000001 g");
    expect(formatPlanQuantity(1, "serving")).toBe("1 serving");
    expect(formatPlanQuantity(null, "g")).toBe("Amount not specified");
  });

  it("rejects invalid source quantities instead of producing a false total", () => {
    expect(scaledGroceryAmount(ingredient({ amount: 0 }))).toBeNull();
    expect(scaledGroceryAmount(ingredient({ recipeServings: 0 }))).toBeNull();
  });

  it("consolidates only identical saved food facts and compatible units", () => {
    const consolidated = consolidateGroceryIngredients([
      ingredient(),
      ingredient({ sourceIngredientId: "another-recipe-oats", amount: 25 }),
      ingredient({ sourceIngredientId: "different-facts", facts: { nutrients: { protein_g: 12 } } }),
      ingredient({ sourceIngredientId: "different-unit", unit: "serving" }),
    ]);
    expect(consolidated).toHaveLength(3);
    expect(consolidated.find((row) => row.unit === "g" && row.facts.nutrients?.protein_g === 10)).toMatchObject({
      amount: 75,
      sourceCount: 2,
    });
  });

  it("keeps unknown nutrients and allergen facts intact", () => {
    const [row] = consolidateGroceryIngredients([
      ingredient({ facts: { nutrients: { energy_kcal: null }, allergen_statement: "Unknown" } }),
    ]);
    expect(row.facts.nutrients?.energy_kcal).toBeNull();
    expect(row.facts.allergen_statement).toBe("Unknown");
  });

  it("supports daily, weekly, monthly, and bounded custom plan durations", () => {
    expect(mealPlanPresetDays("daily")).toBe(1);
    expect(mealPlanPresetDays("weekly")).toBe(7);
    expect(mealPlanPresetDays("monthly")).toBe(30);
    expect(mealPlanPresetDays("custom", 90)).toBe(90);
    expect(mealPlanPresetDays("custom", 366)).toBe(366);
    expect(mealPlanPresetDays("custom", 367)).toBeNull();
  });

  it("loads all 1,001 rows across a stable paginated result with unique identities", async () => {
    const rows = Array.from({ length: 1001 }, (_, index) => ({
      id: `row-${String(index).padStart(4, "0")}`,
      name: "Same saved recipe title",
    }));
    const loaded = await collectCompleteNutritionPages(
      async (from, to) => ({ data: rows.slice(from, to + 1), count: rows.length, error: null }),
      (row) => row.id,
      2000,
    );
    expect(loaded).toHaveLength(1001);
    expect(new Set(loaded.map((row) => row.id)).size).toBe(1001);
    expect(loaded[0].name).toBe("Same saved recipe title");
    expect(loaded[1000].id).toBe("row-1000");
  });

  it("loads more than 1,000 ingredients through bounded parent-ID filters and the revision fence", async () => {
    const mealIds = Array.from({ length: 1200 }, (_, index) => `meal-${String(index).padStart(4, "0")}`);
    const filters = new Map<string, number>();
    let pageCalls = 0;
    const loaded = await readStableNutritionSnapshot(
      7,
      () => collectCompleteNutritionPagesForIdChunks(
        mealIds,
        async (chunk, from, to) => {
          pageCalls += 1;
          filters.set(chunk.join(","), chunk.length);
          const rows = chunk.flatMap((mealId) => [
            { id: `${mealId}-ingredient-1`, mealId, name: "Same food" },
            { id: `${mealId}-ingredient-2`, mealId, name: "Same food" },
          ]);
          return { data: rows.slice(from, to + 1), count: rows.length, error: null };
        },
        (row) => row.id,
        3000,
        100,
        100,
      ),
      async () => 7,
    );

    expect(loaded).toHaveLength(2400);
    expect(new Set(loaded.map((row) => row.id)).size).toBe(2400);
    expect([...filters.values()]).toHaveLength(12);
    expect([...filters.values()].every((size) => size <= 100)).toBe(true);
    expect(pageCalls).toBe(24);
  });

  it("propagates an ingredient chunk failure and rejects duplicate identities across chunks", async () => {
    const mealIds = Array.from({ length: 201 }, (_, index) => `meal-${index}`);
    await expect(collectCompleteNutritionPagesForIdChunks(
      mealIds,
      async (chunk) => chunk[0] === "meal-200"
        ? { data: null, count: null, error: new Error("synthetic transport failure") }
        : { data: chunk.map((mealId) => ({ id: mealId, mealId })), count: chunk.length, error: null },
      (row) => row.id,
      300,
      100,
    )).rejects.toThrow(/Unable to load the complete private nutrition view/);

    await expect(collectCompleteNutritionPagesForIdChunks(
      ["meal-a", "meal-b"],
      async () => ({ data: [{ id: "duplicate-ingredient" }], count: 1, error: null }),
      (row) => row.id,
      10,
      1,
    )).rejects.toThrow(/changed while it was loading/);
  });

  it("rejects duplicate, partial, or changing-count pages instead of presenting partial results", async () => {
    const duplicate = collectCompleteNutritionPages(
      async (from) => ({
        data: from === 0 ? [{ id: "same" }, { id: "next" }] : [{ id: "same" }],
        count: 3,
        error: null,
      }),
      (row) => row.id,
      10,
      2,
    );
    await expect(duplicate).rejects.toThrow(/changed while it was loading/);

    const partial = collectCompleteNutritionPages(
      async (from) => ({ data: from === 0 ? [{ id: "one" }, { id: "two" }] : [], count: 3, error: null }),
      (row) => row.id,
      10,
      2,
    );
    await expect(partial).rejects.toThrow(/complete private nutrition view/);

    const changingCount = collectCompleteNutritionPages(
      async (from) => ({
        data: from === 0 ? [{ id: "one" }, { id: "two" }] : [{ id: "three" }],
        count: from === 0 ? 3 : 4,
        error: null,
      }),
      (row) => row.id,
      10,
      2,
    );
    await expect(changingCount).rejects.toThrow(/changed while it was loading/);
  });

  it("requires a stable plan revision around multi-query reads", () => {
    expect(() => requireStablePlanRevision(7, 7)).not.toThrow();
    expect(() => requireStablePlanRevision(7, 8)).toThrow(/changed while it was loading/);
  });

  it("refuses a plan snapshot when its parent revision changes during the read", async () => {
    const load = readStableNutritionSnapshot(
      7,
      async () => ({ meals: [{ id: "meal-snapshot-at-7" }] }),
      async () => 8,
    );
    await expect(load).rejects.toThrow(/changed while it was loading/);
  });
});
