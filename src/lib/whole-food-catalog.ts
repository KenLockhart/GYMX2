import { z, type RefinementCtx } from "zod";
import {
  USDA_WHOLE_FOOD_ARTIFACTS,
  USDA_WHOLE_FOOD_MAPPING_VERSION,
} from "./usda-whole-food-import";

export {
  USDA_WHOLE_FOOD_ARTIFACTS,
  USDA_WHOLE_FOOD_MAPPING_VERSION,
} from "./usda-whole-food-import";
export type { UsdaDataType, UsdaImportProvenance, UsdaWholeFoodImport } from "./usda-whole-food-import";

export const WHOLE_FOOD_CATEGORIES = [
  "meat",
  "poultry",
  "seafood",
  "produce",
  "dairy_eggs",
  "whole_grains",
  "legumes",
  "nuts_seeds",
  "spices_herbs",
  "oils_fats",
  "other",
] as const;

export type WholeFoodCategory = (typeof WHOLE_FOOD_CATEGORIES)[number];

export const WHOLE_FOOD_ALLERGENS = [
  "milk",
  "eggs",
  "fish",
  "shellfish",
  "tree_nuts",
  "peanuts",
  "wheat",
  "soy",
  "sesame",
] as const;

export type WholeFoodAllergen = (typeof WHOLE_FOOD_ALLERGENS)[number];
export type WholeFoodAllergenTag = WholeFoodAllergen | "unknown";

export const WHOLE_FOOD_NUTRIENT_KEYS = [
  "energy_kcal",
  "protein_g",
  "carbohydrate_g",
  "fiber_g",
  "sugar_g",
  "fat_g",
  "saturated_fat_g",
  "sodium_mg",
] as const;

export type WholeFoodNutrientKey = (typeof WHOLE_FOOD_NUTRIENT_KEYS)[number];
export type WholeFoodCoreNutrients = Record<WholeFoodNutrientKey, number | null>;

export type WholeFoodAllergenReviewStatus = "unknown" | "needs_review" | "reviewed";
export type WholeFoodSource = "usda" | "admin" | "nutritionist";
export type WholeFoodCatalogStatus = "private" | "pending" | "approved" | "rejected" | "retired";

const nonNegativeValue = z.number().finite().min(0).max(1_000_000);
const coreNutrientsSchema = z.object({
  energy_kcal: nonNegativeValue.nullable(),
  protein_g: nonNegativeValue.nullable(),
  carbohydrate_g: nonNegativeValue.nullable(),
  fiber_g: nonNegativeValue.nullable(),
  sugar_g: nonNegativeValue.nullable(),
  fat_g: nonNegativeValue.nullable(),
  saturated_fat_g: nonNegativeValue.nullable(),
  sodium_mg: nonNegativeValue.nullable(),
}).strict();

const wholeFoodCategorySchema = z.enum(WHOLE_FOOD_CATEGORIES);
const wholeFoodAllergenSchema = z.enum([...WHOLE_FOOD_ALLERGENS, "unknown"]);

export const wholeFoodPortionSchema = z.object({
  label: z.string().trim().min(1).max(80),
  grams: z.number().finite().gt(0).max(1_000_000),
}).strict();

const fullNutrientSchema = z.object({
  amount: nonNegativeValue.nullable(),
  unit: z.string().trim().min(1).max(24),
  name: z.string().trim().min(1).max(120).optional(),
}).strict();

const fullNutrientsSchema = z.record(
  z.string().trim().min(1).max(40),
  fullNutrientSchema,
).superRefine((nutrients, context) => {
  if (Object.keys(nutrients).length > 500) {
    context.addIssue({ code: "custom", message: "Too many nutrient entries." });
  }
});

const wholeFoodInputBaseSchema = z.object({
  name: z.string().trim().min(1).max(120),
  category: wholeFoodCategorySchema,
  subcategory: z.enum(["vegetables", "fruits"]).nullable(),
  allergens: z.array(wholeFoodAllergenSchema).max(10),
  allergenReviewStatus: z.enum(["unknown", "needs_review", "reviewed"]),
  isSingleIngredientConfirmed: z.boolean(),
  nutrientsPer100g: coreNutrientsSchema,
  fullNutrients: fullNutrientsSchema,
  portionsGrams: z.array(wholeFoodPortionSchema).max(200),
}).strict();

function checkWholeFoodCrossFields(
  food: z.infer<typeof wholeFoodInputBaseSchema>,
  context: RefinementCtx,
) {
  if (new Set(food.allergens).size !== food.allergens.length) {
    context.addIssue({ code: "custom", path: ["allergens"], message: "Allergen tags must be unique." });
  }

  if (food.category === "produce" && food.subcategory === null) {
    context.addIssue({ code: "custom", path: ["subcategory"], message: "Produce must be classified as vegetables or fruits." });
  }
  if (food.category !== "produce" && food.subcategory !== null) {
    context.addIssue({ code: "custom", path: ["subcategory"], message: "Only produce has a subcategory." });
  }

  if (food.allergenReviewStatus === "unknown" && (food.allergens.length !== 1 || food.allergens[0] !== "unknown")) {
    context.addIssue({ code: "custom", path: ["allergens"], message: "Unknown allergen status must remain explicit." });
  }
  if (food.allergenReviewStatus === "reviewed" && food.allergens.includes("unknown")) {
    context.addIssue({ code: "custom", path: ["allergens"], message: "Reviewed allergen tags cannot include unknown." });
  }
  if (food.allergenReviewStatus === "needs_review" && !food.allergens.includes("unknown")) {
    context.addIssue({ code: "custom", path: ["allergens"], message: "Uncertain allergen data must retain the unknown tag." });
  }
}

export const wholeFoodInputSchema = wholeFoodInputBaseSchema.superRefine(checkWholeFoodCrossFields);

export type WholeFoodInput = z.infer<typeof wholeFoodInputSchema>;
export type WholeFoodPortion = z.infer<typeof wholeFoodPortionSchema>;

export type WholeFoodCatalogRecord = WholeFoodInput & {
  id: string;
  ownerId: string | null;
  source: WholeFoodSource;
  status: WholeFoodCatalogStatus;
  revision: number;
  factsRevision: number;
  fdcId: number | null;
  copiedFromFoodId?: string | null;
  copiedFromRevision?: number | null;
};

const sourcePortionMetadataSchema = z.record(z.string(), z.unknown());
const usdaImportSchema = wholeFoodInputBaseSchema.extend({
  fdcId: z.number().int().safe().positive(),
  dataType: z.enum(["Foundation", "SR Legacy"]),
  sourcePortions: z.array(sourcePortionMetadataSchema).max(200),
  importReviewFlags: z.array(z.string().trim().min(1).max(80)).max(20),
}).strict().superRefine(checkWholeFoodCrossFields);

const usdaImportProvenanceSchema = z.object({
  dataset: z.enum(["Foundation", "SR Legacy"]),
  release: z.string().min(1).max(20),
  artifactSha256: z.string().regex(/^[a-f\d]{64}$/i),
  mappingVersion: z.literal(USDA_WHOLE_FOOD_MAPPING_VERSION),
  recordSha256: z.string().regex(/^[a-f\d]{64}$/i),
}).strict().superRefine((provenance, context) => {
  const expected = USDA_WHOLE_FOOD_ARTIFACTS[provenance.dataset];
  if (provenance.release !== expected.release) {
    context.addIssue({ code: "custom", path: ["release"], message: "USDA release does not match the verified artifact." });
  }
  if (provenance.artifactSha256.toLowerCase() !== expected.artifactSha256) {
    context.addIssue({ code: "custom", path: ["artifactSha256"], message: "USDA artifact hash does not match the verified artifact." });
  }
});

const usdaImportBundleSchema = z.object({
  payload: usdaImportSchema,
  provenance: usdaImportProvenanceSchema,
}).strict().superRefine((bundle, context) => {
  if (bundle.payload.dataType !== bundle.provenance.dataset) {
    context.addIssue({ code: "custom", path: ["provenance", "dataset"], message: "USDA payload and provenance data types must match." });
  }
});

export function parseWholeFoodInput(value: unknown) {
  return wholeFoodInputSchema.safeParse(value);
}

export function parseUsdaWholeFoodImport(value: unknown) {
  return usdaImportSchema.safeParse(value);
}

export function parseUsdaImportProvenance(value: unknown) {
  return usdaImportProvenanceSchema.safeParse(value);
}

export function parseUsdaImportBundle(value: unknown) {
  return usdaImportBundleSchema.safeParse(value);
}

export function isWholeFoodEligibleForAuthoring(
  food: Pick<WholeFoodCatalogRecord, "ownerId" | "source" | "status" | "revision" | "factsRevision" | "isSingleIngredientConfirmed" | "allergenReviewStatus">,
  actorId: string,
  canManagePrivateNutritionDrafts: boolean,
): boolean {
  if (!canManagePrivateNutritionDrafts || !food.isSingleIngredientConfirmed || food.factsRevision !== food.revision) return false;

  if (food.ownerId === actorId && food.source === "nutritionist") {
    return food.status === "private" || food.status === "pending";
  }

  return food.ownerId === null
    && (food.source === "usda" || food.source === "admin" || food.source === "nutritionist")
    && food.status === "approved"
    && food.allergenReviewStatus === "reviewed";
}
