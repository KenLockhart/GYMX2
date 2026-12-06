import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseUsdaImportProvenance, parseUsdaWholeFoodImport } from "./whole-food-catalog";
import {
  mapUsdaWholeFoodRecord,
  stableJsonStringify,
  UsdaImportHoldError,
  USDA_WHOLE_FOOD_ARTIFACTS,
  USDA_WHOLE_FOOD_MAPPING_VERSION,
} from "./usda-whole-food-import";

function nutrient(id: number, amount: number | null, unitName: string, name = `Nutrient ${id}`) {
  return { amount, nutrient: { id, name, unitName } };
}

function rawFood(overrides: Record<string, unknown> = {}) {
  return {
    fdcId: 900001,
    description: "Synthetic lentils, cooked",
    foodCategory: { description: "Legumes and Legume Products" },
    foodNutrients: [
      nutrient(1008, 0, "kcal", "Energy"),
      nutrient(1003, 0, "g", "Protein"),
      nutrient(1005, null, "g", "Carbohydrate, by difference"),
      nutrient(1079, 0, "g", "Fiber, total dietary"),
      nutrient(2000, null, "g", "Sugars, total"),
      nutrient(1004, 0, "g", "Total lipid"),
      nutrient(1258, null, "g", "Fatty acids, total saturated"),
      nutrient(1093, null, "mg", "Sodium"),
      nutrient(1062, 12, "kJ", "Energy"),
      nutrient(10000, null, "µg", "Synthetic trace nutrient"),
    ],
    foodPortions: [
      {
        amount: 1,
        gramWeight: 99,
        portionDescription: "1/2 cup",
        modifier: "cooked",
        measureUnit: { name: "cup", abbreviation: "cup" },
      },
      {
        amount: 1,
        gramWeight: null,
        portionDescription: "1 serving",
        measureUnit: { name: "serving" },
      },
      {
        amount: 0.5,
        gramWeight: 28,
        modifier: "sliced",
        measureUnit: { name: "cup", abbreviation: "cup" },
      },
      {
        amount: 1,
        gramWeight: 30,
        measureUnit: { name: "RACC", abbreviation: "RACC" },
      },
    ],
    ...overrides,
  };
}

function mapFood(raw: unknown, dataType: "Foundation" | "SR Legacy") {
  const recordSha256 = createHash("sha256")
    .update(stableJsonStringify(raw), "utf8")
    .digest("hex");
  return mapUsdaWholeFoodRecord(raw, dataType, recordSha256);
}

describe("offline USDA whole-food mapping", () => {
  it("keeps zero and unknown distinct, preserves nutrient units and source portion metadata", () => {
    const mapped = mapFood(rawFood(), "Foundation");
    if ("excluded" in mapped) throw new Error("Expected an importable synthetic food");
    expect(mapped.payload.nutrientsPer100g.energy_kcal).toBe(0);
    expect(mapped.payload.nutrientsPer100g.protein_g).toBe(0);
    expect(mapped.payload.nutrientsPer100g.carbohydrate_g).toBeNull();
    expect(mapped.payload.fullNutrients["10000"]).toEqual({
      amount: null,
      unit: "µg",
      name: "Synthetic trace nutrient",
    });
    expect(mapped.payload.portionsGrams).toEqual([
      { label: "1/2 cup", grams: 99 },
      { label: "0.5 cup (sliced)", grams: 28 },
      { label: "1 RACC", grams: 30 },
    ]);
    expect(mapped.payload.sourcePortions).toEqual(rawFood().foodPortions);
    expect(mapped.payload.allergens).toEqual(["unknown"]);
    expect(mapped.payload.isSingleIngredientConfirmed).toBe(false);
    expect(parseUsdaWholeFoodImport(mapped.payload).success).toBe(true);
    expect(parseUsdaImportProvenance(mapped.provenance).success).toBe(true);
    expect(mapped.provenance).toMatchObject({
      dataset: "Foundation",
      release: USDA_WHOLE_FOOD_ARTIFACTS.Foundation.release,
      artifactSha256: USDA_WHOLE_FOOD_ARTIFACTS.Foundation.artifactSha256,
      mappingVersion: USDA_WHOLE_FOOD_MAPPING_VERSION,
      recordSha256: createHash("sha256").update(stableJsonStringify(rawFood()), "utf8").digest("hex"),
    });
  });

  it("builds a portion label only from explicit amount, measure unit, modifier, and gram weight", () => {
    const mapped = mapFood(rawFood({
      foodPortions: [{
        amount: 2,
        gramWeight: 33.9,
        modifier: "",
        measureUnit: { name: "tablespoon", abbreviation: "tbsp" },
      }],
    }), "Foundation");
    if ("excluded" in mapped) throw new Error("Expected an importable synthetic food");
    expect(mapped.payload.portionsGrams).toEqual([{ label: "2 tablespoon", grams: 33.9 }]);
    expect(mapped.payload.sourcePortions).toEqual([{
      amount: 2,
      gramWeight: 33.9,
      modifier: "",
      measureUnit: { name: "tablespoon", abbreviation: "tbsp" },
    }]);

    expect(() => mapFood(rawFood({
      foodPortions: [{ amount: 1, gramWeight: 33.9, modifier: "x".repeat(80), measureUnit: { name: "cup" } }],
    }), "Foundation")).toThrow(/portion_description_limit_exceeded/);
  });

  it("prefers the explicit kcal energy ID without summing alternate or kJ values", () => {
    const withKcalAlternative = rawFood({
      foodNutrients: [
        nutrient(1008, 10, "kcal"),
        nutrient(2047, 15, "kcal"),
        nutrient(1062, 42, "kJ"),
      ],
    });
    const mapped = mapFood(withKcalAlternative, "Foundation");
    if ("excluded" in mapped) throw new Error("Expected an importable synthetic food");
    expect(mapped.payload.nutrientsPer100g.energy_kcal).toBe(10);

    const onlyKj = mapFood(rawFood({
      foodNutrients: [nutrient(1062, 42, "kJ")],
    }), "Foundation");
    if ("excluded" in onlyKj) throw new Error("Expected an importable synthetic food");
    expect(onlyKj.payload.nutrientsPer100g.energy_kcal).toBeNull();
    expect(onlyKj.payload.fullNutrients["1062"]).toEqual({ amount: 42, unit: "kJ", name: "Nutrient 1062" });
  });

  it("holds conflicting duplicate nutrient IDs and unsupported nutrient units", () => {
    expect(() => mapFood(rawFood({
      foodNutrients: [nutrient(1003, 1, "g"), nutrient(1003, 2, "g")],
    }), "Foundation")).toThrow(UsdaImportHoldError);
    expect(() => mapFood(rawFood({
      foodNutrients: [nutrient(1003, 1, "mg")],
    }), "Foundation")).toThrow(/unsupported_core_unit_protein_g/);
    expect(() => mapFood(rawFood({
      foodNutrients: [nutrient(10000, 1, "invented-unit")],
    }), "Foundation")).toThrow(/unsupported_nutrient_unit/);
  });

  it("holds overlong names, source limits, and portions that cannot be represented losslessly", () => {
    expect(() => mapFood(rawFood({ description: "x".repeat(121) }), "Foundation"))
      .toThrow(/food_name_limit_exceeded/);
    expect(() => mapFood(rawFood({
      foodNutrients: Array.from({ length: 501 }, (_, index) => nutrient(index + 1, 1, "g")),
    }), "Foundation")).toThrow(/full_nutrient_limit_exceeded/);
    expect(() => mapFood(rawFood({
      foodPortions: Array.from({ length: 201 }, (_, index) => ({ gramWeight: 1, portionDescription: `portion ${index}` })),
    }), "Foundation")).toThrow(/portion_limit_exceeded/);
    expect(() => mapFood(rawFood({
      foodPortions: [{ gramWeight: 1, portionDescription: "x".repeat(81) }],
    }), "Foundation")).toThrow(/portion_description_limit_exceeded/);
  });

  it("excludes branded and clearly mixed source foods, while leaving uncertain categories for review", () => {
    expect(mapFood(rawFood({ foodClass: "Branded Food" }), "Foundation"))
      .toMatchObject({ excluded: "branded_source" });
    expect(mapFood(rawFood({ description: "Synthetic lentil soup" }), "Foundation"))
      .toMatchObject({ excluded: "obvious_mixed_food_name" });
    const uncertain = mapFood(rawFood({ foodCategory: { description: "Other" } }), "SR Legacy");
    if ("excluded" in uncertain) throw new Error("Expected an importable synthetic food");
    expect(uncertain.payload.category).toBe("other");
    expect(uncertain.payload.importReviewFlags).toContain("category_requires_admin_review");
    expect(uncertain.payload.isSingleIngredientConfirmed).toBe(false);
  });
});
