import { NUTRIENTS, type NutrientKey } from "@/lib/nutrition-studio";
import type { MealPlanFoodFacts, PlanDayType } from "@/lib/nutrition-meal-plans";

export type NutritionResourceCountry = "US" | "other" | "unknown";
export type NutritionTemplateReviewStatus = "submitted" | "approved" | "rejected";
/** The Admin page's lists: the three review states, plus plans authors published themselves. */
export type AdminNutritionTemplateFilter = NutritionTemplateReviewStatus | "published";

/** What the author sees: an approved version is ready to assign, whether an Admin or the author approved it. */
export const NUTRITION_TEMPLATE_STATUS_LABELS: Record<NutritionTemplateReviewStatus, string> = {
  submitted: "waiting for Admin review",
  approved: "published",
  rejected: "rejected",
};
export type NutritionTemplateAuthoringAccess = "approved" | "test_only" | "none";

export function parseNutritionTemplateAuthoringAccess(value: unknown): NutritionTemplateAuthoringAccess {
  return value === "approved" || value === "test_only" ? value : "none";
}
export type NutritionTemplateAccessState =
  | "available"
  | "country_required"
  | "country_unavailable"
  | "recalled"
  | "membership_required";

export type NutritionTemplateIngredient = {
  amount: number;
  amount_unit: "g" | "ml" | "serving";
  food_name: string;
  food_brand: string;
  facts: MealPlanFoodFacts;
};

export type NutritionTemplateMeal = {
  slot: "breakfast" | "lunch" | "dinner" | "snack" | "pre_workout" | "post_workout";
  position: number;
  portions: number;
  recipe: {
    title: string;
    description: string;
    instructions: string;
    servings: number;
    prep_minutes: number | null;
    cook_minutes: number | null;
    dietary_tags: string[];
    allergen_statement: string;
  };
  ingredients: NutritionTemplateIngredient[];
};

export type NutritionTemplateDay = {
  day_index: number;
  day_type: PlanDayType;
  meals: NutritionTemplateMeal[];
};

/** Sanitized, immutable, ordered content. It intentionally contains no source row IDs. */
export type NutritionPlanTemplateSnapshot = {
  title: string;
  duration_days: number;
  days: NutritionTemplateDay[];
};

export type NutritionTemplateVersionStatus = {
  version_id: string;
  source_revision: number;
  title: string;
  review_status: NutritionTemplateReviewStatus;
  assignment_stopped: boolean;
  recalled: boolean;
  is_test_resource: boolean;
  submitted_at: string;
  review_note: string;
  assignment_count: number;
  total_count: number;
};

export type NutritionLinkedMemberIdentity = {
  id: string;
  display_name: string;
  total_count: number;
};

export type NutritionTemplateAssignmentStatus = {
  version_id: string;
  source_revision: number;
  title: string;
  review_status: NutritionTemplateReviewStatus;
  assignment_stopped: boolean;
  recalled: boolean;
  is_test_resource: boolean;
  submitted_at: string;
  review_note: string;
  assignment_count: number;
  total_count: number;
};

export type NutritionTemplateVersionDetail = {
  version_id: string;
  title: string;
  duration_days: number;
  review_status: NutritionTemplateReviewStatus;
  submitted_at: string;
  review_note: string;
  assignment_stopped: boolean;
  recalled: boolean;
  is_test_resource: boolean;
  can_assign: boolean;
  snapshot: NutritionPlanTemplateSnapshot;
};

export type AdminNutritionTemplateReviewItem = {
  version_id: string;
  title: string;
  duration_days: number;
  author_attribution: string;
  review_status: NutritionTemplateReviewStatus;
  submitted_at: string;
  review_note: string;
  assignment_stopped: boolean;
  recalled: boolean;
  is_test_resource: boolean;
  total_count: number;
};

export type AdminNutritionTemplateReviewDetail = Omit<
  AdminNutritionTemplateReviewItem,
  "total_count"
> & {
  snapshot: NutritionPlanTemplateSnapshot;
  /** The author published it alone (stored as approved); false for Admin-approved versions. */
  published_by_author: boolean;
};

/** Assignment list DTO is metadata only; it never contains the educational body. */
export type NutritionAssignedPlanSummary = {
  assignment_id: string;
  title: string;
  duration_days: number;
  author_attribution: string;
  assigned_at: string;
  recalled: boolean;
  is_test_resource: boolean;
  total_count: number;
};

export type NutritionAssignedPlanRead = Omit<
  NutritionAssignedPlanSummary,
  "total_count"
> & {
  country_state: NutritionResourceCountry | "not_set";
  access_state: NutritionTemplateAccessState;
  snapshot: NutritionPlanTemplateSnapshot | null;
};

export type NutritionTemplateAssignmentReceipt = {
  assignment_id: string;
  recipient_id: string;
  assigned_at: string;
  created: boolean;
  is_test_resource: boolean;
};

export type NutritionResourceExport = {
  country: Record<string, unknown>[];
  received_assignments: Record<string, unknown>[];
  submitted_templates: Record<string, unknown>[];
};

const slots = new Set<NutritionTemplateMeal["slot"]>([
  "breakfast", "lunch", "dinner", "snack", "pre_workout", "post_workout",
]);
const units = new Set<NutritionTemplateIngredient["amount_unit"]>(["g", "ml", "serving"]);

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function string(value: unknown): value is string {
  return typeof value === "string";
}

function parseFacts(value: unknown): MealPlanFoodFacts | null {
  if (!record(value)) return null;
  const facts: MealPlanFoodFacts = {};
  if ("basis_kind" in value) {
    if (value.basis_kind !== "per_100g" && value.basis_kind !== "per_label_serving") return null;
    facts.basis_kind = value.basis_kind;
  }
  if ("basis_amount" in value) {
    if (!finite(value.basis_amount) || value.basis_amount <= 0) return null;
    facts.basis_amount = value.basis_amount;
  }
  if ("basis_unit" in value) {
    if (!units.has(value.basis_unit as NutritionTemplateIngredient["amount_unit"])) return null;
    facts.basis_unit = value.basis_unit as NutritionTemplateIngredient["amount_unit"];
  }
  for (const key of ["serving_mass_g", "serving_volume_ml"] as const) {
    if (key in value) {
      if (value[key] !== null && (!finite(value[key]) || value[key] <= 0)) return null;
      facts[key] = value[key] as number | null;
    }
  }
  if ("nutrients" in value) {
    if (!record(value.nutrients)) return null;
    const nutrients: Partial<Record<NutrientKey, number | null>> = {};
    for (const nutrient of NUTRIENTS) {
      const item = value.nutrients[nutrient.key];
      if (item !== undefined) {
        if (item !== null && (!finite(item) || item < 0)) return null;
        nutrients[nutrient.key] = item as number | null;
      }
    }
    facts.nutrients = nutrients;
  }
  if ("allergen_statement" in value) {
    if (!string(value.allergen_statement)) return null;
    facts.allergen_statement = value.allergen_statement;
  }
  if ("dietary_tags" in value) {
    if (!Array.isArray(value.dietary_tags) || !value.dietary_tags.every(string)) return null;
    facts.dietary_tags = value.dietary_tags;
  }
  return facts;
}

function parseIngredient(value: unknown): NutritionTemplateIngredient | null {
  if (!record(value) || !finite(value.amount) || !units.has(value.amount_unit as NutritionTemplateIngredient["amount_unit"]) ||
      !string(value.food_name) || !string(value.food_brand)) return null;
  const facts = parseFacts(value.facts);
  if (!facts) return null;
  return {
    amount: value.amount,
    amount_unit: value.amount_unit as NutritionTemplateIngredient["amount_unit"],
    food_name: value.food_name,
    food_brand: value.food_brand,
    facts,
  };
}

function parseMeal(value: unknown): NutritionTemplateMeal | null {
  if (!record(value) || !slots.has(value.slot as NutritionTemplateMeal["slot"]) ||
      !Number.isInteger(value.position) || !finite(value.portions) || value.portions < 0.01 || value.portions > 1000 ||
      !record(value.recipe) || !Array.isArray(value.ingredients)) return null;
  const recipe = value.recipe;
  if (!string(recipe.title) || !string(recipe.description) || !string(recipe.instructions) ||
      !Number.isInteger(recipe.servings) || (recipe.servings as number) < 1 || (recipe.servings as number) > 100 || !Array.isArray(recipe.dietary_tags) ||
      !recipe.dietary_tags.every(string) || !string(recipe.allergen_statement) ||
      !(recipe.prep_minutes === null || Number.isInteger(recipe.prep_minutes)) ||
      !(recipe.cook_minutes === null || Number.isInteger(recipe.cook_minutes))) return null;
  const ingredients = value.ingredients.map(parseIngredient);
  if (ingredients.some((ingredient) => ingredient === null)) return null;
  return {
    slot: value.slot as NutritionTemplateMeal["slot"],
    position: value.position as number,
    portions: value.portions,
    recipe: {
      title: recipe.title,
      description: recipe.description,
      instructions: recipe.instructions,
      servings: recipe.servings as number,
      prep_minutes: recipe.prep_minutes as number | null,
      cook_minutes: recipe.cook_minutes as number | null,
      dietary_tags: recipe.dietary_tags,
      allergen_statement: recipe.allergen_statement,
    },
    ingredients: ingredients as NutritionTemplateIngredient[],
  };
}

/** Validate all nested arrays and fields; malformed or partial snapshots fail closed. */
export function parseNutritionPlanTemplateSnapshot(value: unknown): NutritionPlanTemplateSnapshot | null {
  if (!record(value) || !string(value.title) || !Number.isInteger(value.duration_days) ||
      (value.duration_days as number) < 1 || (value.duration_days as number) > 366 ||
      !Array.isArray(value.days) || value.days.length !== value.duration_days ||
      new TextEncoder().encode(JSON.stringify(value)).length > 1_048_576) return null;
  const days: NutritionTemplateDay[] = [];
  let mealCount = 0;
  let ingredientCount = 0;
  for (const candidate of value.days) {
    if (!record(candidate) || !Number.isInteger(candidate.day_index) ||
        !["training", "rest"].includes(String(candidate.day_type)) || !Array.isArray(candidate.meals)) return null;
    const meals = candidate.meals.map(parseMeal);
    if (meals.some((meal) => meal === null)) return null;
    mealCount += meals.length;
    ingredientCount += (meals as NutritionTemplateMeal[]).reduce((count, meal) => count + meal.ingredients.length, 0);
    if (mealCount > 1000 || ingredientCount > 10_000) return null;
    days.push({
      day_index: candidate.day_index as number,
      day_type: candidate.day_type as PlanDayType,
      meals: meals as NutritionTemplateMeal[],
    });
  }
  if (days.some((day, index) => day.day_index !== index + 1)) return null;
  return { title: value.title, duration_days: value.duration_days as number, days };
}

export function templateAccessState(input: {
  recalled: boolean;
  country: NutritionResourceCountry | null;
  membershipRequired?: boolean;
}): NutritionTemplateAccessState {
  if (input.membershipRequired) return "membership_required";
  if (input.recalled) return "recalled";
  if (input.country === null) return "country_required";
  if (input.country !== "US") return "country_unavailable";
  return "available";
}

export async function collectCompleteNutritionPages<T>(input: {
  pageSize: number;
  maximum: number;
  label: string;
  fetchPage: (offset: number, limit: number) => Promise<unknown>;
  parse: (row: unknown) => (T & { total_count: number }) | null;
  identity: (row: T) => string;
}): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  let expectedTotal: number | null = null;
  for (let offset = 0; offset <= input.maximum; offset += input.pageSize) {
    const data = await input.fetchPage(offset, input.pageSize);
    if (!Array.isArray(data)) throw new Error(`${input.label} are unavailable. Please refresh and try again.`);
    if (data.length === 0) {
      if (expectedTotal === null) return [];
      if (rows.length === expectedTotal) return rows;
      throw new Error(`${input.label} are unavailable. Please refresh and try again.`);
    }
    for (const raw of data) {
      const parsed = input.parse(raw);
      if (!parsed || !Number.isSafeInteger(parsed.total_count) || parsed.total_count < 0) {
        throw new Error(`${input.label} are unavailable. Please refresh and try again.`);
      }
      if (expectedTotal === null) expectedTotal = parsed.total_count;
      else if (parsed.total_count !== expectedTotal) {
        throw new Error(`${input.label} are unavailable. Please refresh and try again.`);
      }
      const key = input.identity(parsed);
      if (!key || seen.has(key)) throw new Error(`${input.label} are unavailable. Please refresh and try again.`);
      seen.add(key);
      rows.push(parsed);
    }
    if (expectedTotal === null) {
      throw new Error(`${input.label} are unavailable. Please refresh and try again.`);
    }
    if (expectedTotal > input.maximum || rows.length > input.maximum || rows.length > expectedTotal) {
      throw new Error(`${input.label} exceed the complete-read limit.`);
    }
    if (rows.length === expectedTotal) return rows;
    if (data.length !== input.pageSize) {
      throw new Error(`${input.label} are unavailable. Please refresh and try again.`);
    }
  }
  throw new Error(`${input.label} exceed the complete-read limit.`);
}
