import { describe, expect, it } from "vitest";
import {
  isWholeFoodEligibleForAuthoring,
  parseUsdaImportBundle,
  parseUsdaImportProvenance,
  parseUsdaWholeFoodImport,
  parseWholeFoodInput,
  USDA_WHOLE_FOOD_ARTIFACTS,
  USDA_WHOLE_FOOD_MAPPING_VERSION,
  type WholeFoodInput,
} from "./whole-food-catalog";

const core = {
  energy_kcal: 0,
  protein_g: null,
  carbohydrate_g: 0,
  fiber_g: null,
  sugar_g: 0,
  fat_g: 0,
  saturated_fat_g: null,
  sodium_mg: null,
};

const food: WholeFoodInput = {
  name: "Synthetic apple",
  category: "produce",
  subcategory: "fruits",
  allergens: ["unknown"],
  allergenReviewStatus: "unknown",
  isSingleIngredientConfirmed: true,
  nutrientsPer100g: core,
  fullNutrients: {
    "1008": { amount: 0, unit: "kcal", name: "Energy" },
    "synthetic-unknown": { amount: null, unit: "mg", name: "Unreported mineral" },
  },
  portionsGrams: [{ label: "1 small apple", grams: 149 }],
};

describe("whole food catalog input", () => {
  it("keeps zero distinct from an unknown nutrient and requires every core nutrient key", () => {
    expect(parseWholeFoodInput(food).success).toBe(true);
    expect(parseWholeFoodInput({
      ...food,
      nutrientsPer100g: { ...core, sodium_mg: undefined },
    }).success).toBe(false);
    expect(parseWholeFoodInput({
      ...food,
      nutrientsPer100g: { ...core, protein_g: 0 },
    }).success).toBe(true);
  });

  it("rejects non-finite or negative nutrient values", () => {
    expect(parseWholeFoodInput({
      ...food,
      nutrientsPer100g: { ...core, energy_kcal: -1 },
    }).success).toBe(false);
    expect(parseWholeFoodInput({
      ...food,
      nutrientsPer100g: { ...core, energy_kcal: Number.POSITIVE_INFINITY },
    }).success).toBe(false);
  });

  it("requires explicit unknown allergen status and does not treat an empty list as safe by default", () => {
    expect(parseWholeFoodInput({ ...food, allergens: [] }).success).toBe(false);
    expect(parseWholeFoodInput({
      ...food,
      allergens: [],
      allergenReviewStatus: "reviewed",
    }).success).toBe(true);
    expect(parseWholeFoodInput({
      ...food,
      allergens: ["milk"],
      allergenReviewStatus: "reviewed",
    }).success).toBe(true);
  });

  it("rejects duplicate allergens and invalid produce subcategories", () => {
    expect(parseWholeFoodInput({ ...food, allergens: ["unknown", "unknown"] }).success).toBe(false);
    expect(parseWholeFoodInput({ ...food, subcategory: null }).success).toBe(false);
    expect(parseWholeFoodInput({
      ...food,
      category: "meat",
      subcategory: "fruits",
    }).success).toBe(false);
  });

  it("accepts only positive gram portions and does not infer volume density", () => {
    expect(parseWholeFoodInput({
      ...food,
      portionsGrams: [{ label: "1 cup", grams: 0 }],
    }).success).toBe(false);
    expect(parseWholeFoodInput({
      ...food,
      portionsGrams: [{ label: "1 cup", grams: 150, milliliters: 240 }],
    }).success).toBe(false);
  });

  it("allows USDA Foundation and SR Legacy data types but rejects Branded Foods", () => {
    expect(parseUsdaWholeFoodImport({ ...food, fdcId: 123, dataType: "Foundation", sourcePortions: [], importReviewFlags: [] }).success).toBe(true);
    expect(parseUsdaWholeFoodImport({ ...food, fdcId: 124, dataType: "SR Legacy", sourcePortions: [], importReviewFlags: [] }).success).toBe(true);
    expect(parseUsdaWholeFoodImport({ ...food, fdcId: 125, dataType: "Branded", sourcePortions: [], importReviewFlags: [] }).success).toBe(false);
  });

  it("keeps exact source portion metadata alongside measured gram portions", () => {
    const sourcePortion = { amount: 1, gramWeight: 149, portionDescription: "1 small apple", measureUnit: { name: "apple" } };
    const parsed = parseUsdaWholeFoodImport({
      ...food,
      fdcId: 126,
      dataType: "Foundation",
      sourcePortions: [sourcePortion],
      importReviewFlags: [],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.sourcePortions).toEqual([sourcePortion]);
    expect(parseUsdaWholeFoodImport({
      ...food,
      fdcId: 127,
      dataType: "Foundation",
      sourcePortions: Array.from({ length: 201 }, () => sourcePortion),
      importReviewFlags: [],
    }).success).toBe(false);
  });

  it("binds imports to the exact verified artifact and mapping version", () => {
    const provenance = {
      dataset: "Foundation",
      release: USDA_WHOLE_FOOD_ARTIFACTS.Foundation.release,
      artifactSha256: USDA_WHOLE_FOOD_ARTIFACTS.Foundation.artifactSha256,
      mappingVersion: USDA_WHOLE_FOOD_MAPPING_VERSION,
      recordSha256: "a".repeat(64),
    };
    expect(parseUsdaImportProvenance(provenance).success).toBe(true);
    expect(parseUsdaImportBundle({
      payload: { ...food, fdcId: 128, dataType: "Foundation", sourcePortions: [], importReviewFlags: [] },
      provenance,
    }).success).toBe(true);
    expect(parseUsdaImportProvenance({ ...provenance, artifactSha256: "b".repeat(64) }).success).toBe(false);
    expect(parseUsdaImportProvenance({ ...provenance, release: "2026-10-28" }).success).toBe(false);
    expect(parseUsdaImportProvenance({ ...provenance, mappingVersion: "unreviewed" }).success).toBe(false);
    expect(parseUsdaImportBundle({
      payload: { ...food, fdcId: 128, dataType: "SR Legacy", sourcePortions: [] },
      provenance,
    }).success).toBe(false);
  });
});

describe("whole food authoring eligibility", () => {
  const actorId = "nutrition-author-a";

  it("allows confirmed private or pending food only to its current nutrition author", () => {
    const ownPrivate = { ownerId: actorId, source: "nutritionist" as const, status: "private" as const, revision: 1, factsRevision: 1, isSingleIngredientConfirmed: true, allergenReviewStatus: "unknown" as const };
    const ownPending = { ...ownPrivate, status: "pending" as const };
    expect(isWholeFoodEligibleForAuthoring(ownPrivate, actorId, true)).toBe(true);
    expect(isWholeFoodEligibleForAuthoring(ownPending, actorId, true)).toBe(true);
    expect(isWholeFoodEligibleForAuthoring(ownPrivate, "different-author", true)).toBe(false);
    expect(isWholeFoodEligibleForAuthoring(ownPrivate, actorId, false)).toBe(false);
  });

  it("allows only confirmed approved global rows and excludes rejected, retired, unconfirmed, and pending rows", () => {
    const globalFood = { ownerId: null, source: "usda" as const, status: "approved" as const, revision: 1, factsRevision: 1, isSingleIngredientConfirmed: true, allergenReviewStatus: "reviewed" as const };
    expect(isWholeFoodEligibleForAuthoring(globalFood, actorId, true)).toBe(true);
    expect(isWholeFoodEligibleForAuthoring({ ...globalFood, status: "pending" }, actorId, true)).toBe(false);
    expect(isWholeFoodEligibleForAuthoring({ ...globalFood, status: "retired" }, actorId, true)).toBe(false);
    expect(isWholeFoodEligibleForAuthoring({ ...globalFood, isSingleIngredientConfirmed: false }, actorId, true)).toBe(false);
    expect(isWholeFoodEligibleForAuthoring({ ...globalFood, allergenReviewStatus: "unknown" }, actorId, true)).toBe(false);
    expect(isWholeFoodEligibleForAuthoring({ ...globalFood, factsRevision: 0 }, actorId, true)).toBe(false);
  });

  it("allows an approved global copy while keeping the nutritionist's original private row owner-scoped", () => {
    const approvedCopy = { ownerId: null, source: "nutritionist" as const, status: "approved" as const, revision: 1, factsRevision: 1, isSingleIngredientConfirmed: true, allergenReviewStatus: "reviewed" as const };
    const privateSource = { ...approvedCopy, ownerId: actorId, status: "private" as const };
    expect(isWholeFoodEligibleForAuthoring(approvedCopy, actorId, true)).toBe(true);
    expect(isWholeFoodEligibleForAuthoring(privateSource, "another-author", true)).toBe(false);
  });
});
