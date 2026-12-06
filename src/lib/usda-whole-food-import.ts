export const USDA_WHOLE_FOOD_MAPPING_VERSION = "gymx2-fdc-whole-food-v1" as const;

export const USDA_WHOLE_FOOD_ARTIFACTS = {
  Foundation: {
    release: "2026-10-29",
    archiveSha256: "dd414cc9f1a132626bad354ef6655972c78b44aff14f16114dc899708663c579",
    artifactSha256: "990e7731dcec30cecbbb212896a0fe4333f38c65ce7f525e2b679f0dc27658a1",
    archive: "foundation-2026-10-29.zip",
    json: "foundation-2026-10-29.json",
    rootKey: "FoundationFoods",
    recordCount: 424,
  },
  "SR Legacy": {
    release: "2018-04",
    archiveSha256: "0fe8ae486a2c8eb42cb96413f058deb51863a46c8fb8eeb4b1fb45006dd338ef",
    artifactSha256: "70d4235ae3a2bdf48a7b9eaa1286a83fa67b6f3270436c9ce8b008213f500129",
    archive: "sr-legacy-2018-04.zip",
    json: "sr-legacy-2018-04.json",
    rootKey: "SRLegacyFoods",
    recordCount: 7793,
  },
} as const;

export type UsdaDataType = keyof typeof USDA_WHOLE_FOOD_ARTIFACTS;
export type WholeFoodCategory =
  | "meat" | "poultry" | "seafood" | "produce" | "dairy_eggs"
  | "whole_grains" | "legumes" | "nuts_seeds" | "spices_herbs" | "oils_fats" | "other";
export type WholeFoodCoreNutrients = {
  energy_kcal: number | null;
  protein_g: number | null;
  carbohydrate_g: number | null;
  fiber_g: number | null;
  sugar_g: number | null;
  fat_g: number | null;
  saturated_fat_g: number | null;
  sodium_mg: number | null;
};
export type UsdaImportProvenance = {
  dataset: UsdaDataType;
  release: string;
  artifactSha256: string;
  mappingVersion: typeof USDA_WHOLE_FOOD_MAPPING_VERSION;
  recordSha256: string;
};
export type UsdaWholeFoodImport = {
  fdcId: number;
  dataType: UsdaDataType;
  name: string;
  category: WholeFoodCategory;
  subcategory: "vegetables" | "fruits" | null;
  allergens: ["unknown"];
  allergenReviewStatus: "unknown";
  isSingleIngredientConfirmed: false;
  nutrientsPer100g: WholeFoodCoreNutrients;
  fullNutrients: Record<string, { amount: number | null; unit: string; name?: string }>;
  portionsGrams: Array<{ label: string; grams: number }>;
  sourcePortions: Array<Record<string, unknown>>;
  importReviewFlags: string[];
};
export type UsdaMappedRecord = {
  payload: UsdaWholeFoodImport;
  provenance: UsdaImportProvenance;
};

export class UsdaImportHoldError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(reason);
    this.name = "UsdaImportHoldError";
    this.reason = reason;
  }
}

function hold(reason: string): never {
  throw new UsdaImportHoldError(reason);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function stableJsonStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJsonStringify).join(",")}]`;
  if (!isRecord(value)) {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) throw new Error("Value is not JSON serializable");
    return serialized;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableJsonStringify(value[key])}`).join(",")}}`;
}

function mapCategory(raw: Record<string, unknown>): {
  category: WholeFoodCategory;
  subcategory: "vegetables" | "fruits" | null;
  reviewFlag?: string;
} {
  const categoryRecord = isRecord(raw.foodCategory) ? raw.foodCategory : null;
  const description = typeof categoryRecord?.description === "string"
    ? categoryRecord.description.trim().toLowerCase()
    : "";
  if (/\b(poultry|chicken|turkey)\b/.test(description)) return { category: "poultry", subcategory: null };
  if (/\b(fish|finfish|shellfish|seafood)\b/.test(description)) return { category: "seafood", subcategory: null };
  if (/\b(beef|pork|lamb|veal|meat|game)\b/.test(description)) return { category: "meat", subcategory: null };
  if (/\bvegetable/.test(description)) return { category: "produce", subcategory: "vegetables" };
  if (/\bfruit/.test(description)) return { category: "produce", subcategory: "fruits" };
  if (/\b(dairy|milk|egg)\b/.test(description)) return { category: "dairy_eggs", subcategory: null };
  if (/\b(grain|cereal|wheat|rice|oat|barley|corn)\b/.test(description)) return { category: "whole_grains", subcategory: null };
  if (/\b(legume|bean|lentil|pea)\b/.test(description)) return { category: "legumes", subcategory: null };
  if (/\b(nut|seed)\b/.test(description)) return { category: "nuts_seeds", subcategory: null };
  if (/\b(spice|herb)\b/.test(description)) return { category: "spices_herbs", subcategory: null };
  if (/\b(fat|oil)\b/.test(description)) return { category: "oils_fats", subcategory: null };
  return { category: "other", subcategory: null, reviewFlag: "category_requires_admin_review" };
}

function isClearlyMixed(raw: Record<string, unknown>): string | null {
  const foodClass = typeof raw.foodClass === "string" ? raw.foodClass.toLowerCase() : "";
  if (foodClass.includes("branded") || raw.dataType === "Branded") return "branded_source";
  if (Array.isArray(raw.foodComponents) && raw.foodComponents.length > 1) return "multiple_food_components";
  const name = typeof raw.description === "string" ? raw.description.toLowerCase() : "";
  if (/\b(pizza|sandwich|soup|stew|casserole|salad|burger|lasagna|burrito|taco|pie|cake|cookie|muffin|prepared meal|restaurant meal)\b/.test(name)) {
    return "obvious_mixed_food_name";
  }
  return null;
}

type NutrientValue = { amount: number | null; unit: string; name?: string };

const supportedFdcNutrientUnits = new Set([
  "g", "mg", "µg", "μg", "mcg", "kcal", "kj", "iu", "%",
]);

function parseNutrients(raw: Record<string, unknown>): {
  fullNutrients: Record<string, NutrientValue>;
  nutrientsPer100g: WholeFoodCoreNutrients;
} {
  if (!Array.isArray(raw.foodNutrients)) hold("food_nutrients_not_array");
  if (raw.foodNutrients.length === 0) hold("no_nutrients");
  if (raw.foodNutrients.length > 500) hold("full_nutrient_limit_exceeded");

  const byId = new Map<string, NutrientValue>();
  for (const item of raw.foodNutrients) {
    if (!isRecord(item) || !isRecord(item.nutrient)) hold("invalid_nutrient_shape");
    const nutrient = item.nutrient;
    const id = nutrient.id;
    const unit = nutrient.unitName;
    const name = nutrient.name;
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) hold("invalid_nutrient_id");
    if (typeof unit !== "string" || unit.trim().length < 1 || unit.length > 24) hold("unsupported_nutrient_unit");
    if (!supportedFdcNutrientUnits.has(unit.trim().toLowerCase())) hold("unsupported_nutrient_unit");
    if (typeof name === "string" && name.length > 120) hold("nutrient_name_limit_exceeded");
    const amount = item.amount === undefined || item.amount === null ? null : item.amount;
    if (amount !== null && (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0 || amount > 1_000_000)) {
      hold("invalid_nutrient_amount");
    }
    const value: NutrientValue = {
      amount: amount as number | null,
      unit,
      ...(typeof name === "string" ? { name } : {}),
    };
    const key = String(id);
    const previous = byId.get(key);
    if (previous && stableJsonStringify(previous) !== stableJsonStringify(value)) {
      hold(`conflicting_duplicate_nutrient_${key}`);
    }
    byId.set(key, value);
  }

  const core: WholeFoodCoreNutrients = {
    energy_kcal: null,
    protein_g: null,
    carbohydrate_g: null,
    fiber_g: null,
    sugar_g: null,
    fat_g: null,
    saturated_fat_g: null,
    sodium_mg: null,
  };
  const mappings: Array<[keyof WholeFoodCoreNutrients, number[], string]> = [
    ["energy_kcal", [1008, 2047], "kcal"],
    ["protein_g", [1003], "g"],
    ["carbohydrate_g", [1005], "g"],
    ["fiber_g", [1079], "g"],
    ["sugar_g", [2000], "g"],
    ["fat_g", [1004], "g"],
    ["saturated_fat_g", [1258], "g"],
    ["sodium_mg", [1093], "mg"],
  ];
  for (const [key, ids, expectedUnit] of mappings) {
    for (const id of ids) {
      const candidate = byId.get(String(id));
      if (!candidate) continue;
      if (candidate.unit.trim().toLowerCase() !== expectedUnit) {
        hold(`unsupported_core_unit_${key}_${candidate.unit}`);
      }
      core[key] = candidate.amount;
      break;
    }
  }

  return { fullNutrients: Object.fromEntries(byId), nutrientsPer100g: core };
}

function parsePortions(raw: Record<string, unknown>): {
  portionsGrams: Array<{ label: string; grams: number }>;
  sourcePortions: Array<Record<string, unknown>>;
  reviewFlags: string[];
} {
  const rawPortions = raw.foodPortions === undefined || raw.foodPortions === null ? [] : raw.foodPortions;
  if (!Array.isArray(rawPortions)) hold("food_portions_not_array");
  if (rawPortions.length > 200) hold("portion_limit_exceeded");
  const sourcePortions: Array<Record<string, unknown>> = [];
  const portionsGrams: Array<{ label: string; grams: number }> = [];
  const reviewFlags: string[] = [];
  for (const item of rawPortions) {
    if (!isRecord(item)) hold("invalid_portion_shape");
    sourcePortions.push(item);
    const grams = item.gramWeight;
    if (typeof grams !== "number" || !Number.isFinite(grams) || grams <= 0) {
      reviewFlags.push("unmeasured_source_portion_preserved");
      continue;
    }
    if (grams > 1_000_000) hold("portion_gram_weight_limit_exceeded");
    const sourceDescription = item.portionDescription;
    let label = typeof sourceDescription === "string" ? sourceDescription.trim() : "";
    if (!label) {
      const amount = item.amount;
      const measureUnit = isRecord(item.measureUnit) ? item.measureUnit : null;
      const unitName = typeof measureUnit?.name === "string" && measureUnit.name.trim()
        ? measureUnit.name.trim()
        : typeof measureUnit?.abbreviation === "string" ? measureUnit.abbreviation.trim() : "";
      const modifier = typeof item.modifier === "string" ? item.modifier.trim() : "";
      if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0 || amount > 1_000_000 || !unitName) {
        reviewFlags.push("unlabeled_gram_portion_preserved_in_source_metadata");
        continue;
      }
      label = `${amount} ${unitName}${modifier ? ` (${modifier})` : ""}`;
    }
    if (label.length > 80) hold("portion_description_limit_exceeded");
    portionsGrams.push({ label, grams });
  }
  return { portionsGrams, sourcePortions, reviewFlags: [...new Set(reviewFlags)] };
}

export function mapUsdaWholeFoodRecord(
  input: unknown,
  dataType: UsdaDataType,
  recordSha256: string,
): UsdaMappedRecord | { excluded: string; fdcId: number | null } {
  if (!/^[a-f\d]{64}$/i.test(recordSha256)) hold("invalid_record_sha256");
  if (dataType !== "Foundation" && dataType !== "SR Legacy") hold("unsupported_usda_data_type");
  if (!isRecord(input)) hold("record_not_object");
  const mixedReason = isClearlyMixed(input);
  if (mixedReason) {
    return {
      excluded: mixedReason,
      fdcId: typeof input.fdcId === "number" && Number.isSafeInteger(input.fdcId) ? input.fdcId : null,
    };
  }
  if (typeof input.fdcId !== "number" || !Number.isSafeInteger(input.fdcId) || input.fdcId < 1) hold("invalid_fdc_id");
  if (typeof input.description !== "string" || input.description.trim().length === 0) hold("food_name_missing");
  if (input.description.length > 120) hold("food_name_limit_exceeded");
  const category = mapCategory(input);
  const nutrients = parseNutrients(input);
  const portions = parsePortions(input);
  const artifact = USDA_WHOLE_FOOD_ARTIFACTS[dataType];
  const reviewFlags = [
    "single_ingredient_requires_admin_confirmation",
    "allergen_status_requires_admin_review",
    ...(category.reviewFlag ? [category.reviewFlag] : []),
    ...portions.reviewFlags,
  ];
  const payload: UsdaWholeFoodImport = {
    fdcId: input.fdcId,
    dataType,
    name: input.description,
    category: category.category,
    subcategory: category.subcategory,
    allergens: ["unknown"],
    allergenReviewStatus: "unknown",
    isSingleIngredientConfirmed: false,
    nutrientsPer100g: nutrients.nutrientsPer100g,
    fullNutrients: nutrients.fullNutrients,
    portionsGrams: portions.portionsGrams,
    sourcePortions: portions.sourcePortions,
    importReviewFlags: [...new Set(reviewFlags)],
  };
  if (Object.keys(payload.fullNutrients).length > 500) hold("full_nutrient_limit_exceeded");
  if (payload.portionsGrams.length > 200) hold("portion_limit_exceeded");
  const provenance: UsdaImportProvenance = {
    dataset: dataType,
    release: artifact.release,
    artifactSha256: artifact.artifactSha256,
    mappingVersion: USDA_WHOLE_FOOD_MAPPING_VERSION,
    recordSha256: recordSha256.toLowerCase(),
  };
  return { payload, provenance };
}

export function isValidUsdaImportProvenance(value: unknown): value is UsdaImportProvenance {
  if (!isRecord(value)) return false;
  const dataType = value.dataset;
  if (dataType !== "Foundation" && dataType !== "SR Legacy") return false;
  const artifact = USDA_WHOLE_FOOD_ARTIFACTS[dataType];
  return value.release === artifact.release
    && value.artifactSha256 === artifact.artifactSha256
    && value.mappingVersion === USDA_WHOLE_FOOD_MAPPING_VERSION
    && typeof value.recordSha256 === "string"
    && /^[a-f\d]{64}$/i.test(value.recordSha256);
}
