import "server-only";
import { notFound } from "next/navigation";
import {
  collectCompleteNutritionPages,
  collectCompleteNutritionPagesForIdChunks,
  MEAL_PLAN_MAX_MEALS,
  readStableNutritionSnapshot,
  requireStablePlanRevision,
  type NutritionPageResponse,
} from "@/lib/nutrition-meal-plans";
import { createClient } from "@/lib/supabase/server";

const PAGE_SIZE = 1000;
const MAX_PAGE_COUNT = 100;

async function allRows<T>(
  fetchPage: (from: number, to: number) => PromiseLike<NutritionPageResponse<T>>,
  maximum = PAGE_SIZE * MAX_PAGE_COUNT,
): Promise<T[]> {
  return collectCompleteNutritionPages(fetchPage, (row) => {
    const candidate = row as { id?: string; plan_id?: string; day_index?: number };
    return candidate.id ?? `${candidate.plan_id ?? ""}:${candidate.day_index ?? ""}`;
  }, maximum, PAGE_SIZE);
}

export type NutritionMealPlan = {
  id: string;
  owner_id: string;
  title: string;
  duration_days: number;
  revision: number;
  is_template: boolean;
  created_at: string;
  updated_at: string;
};

export type NutritionMealPlanDay = {
  plan_id: string;
  owner_id: string;
  day_index: number;
  day_type: "training" | "rest";
};

export type NutritionPlanMeal = {
  id: string;
  plan_id: string;
  owner_id: string;
  day_index: number;
  slot: string;
  position: number;
  recipe_id: string | null;
  portions: number;
  recipe_snapshot: {
    title: string;
    description: string;
    instructions: string;
    servings: number;
    prep_minutes: number | null;
    cook_minutes: number | null;
    dietary_tags: string[];
    allergen_statement: string;
  };
};

export type NutritionPlanMealIngredient = {
  id: string;
  meal_id: string;
  owner_id: string;
  source_ingredient_id: string;
  source_food_id: string | null;
  amount: number;
  amount_unit: "g" | "ml" | "serving";
  food_name_snapshot: string;
  food_brand_snapshot: string;
  food_facts_snapshot: Record<string, unknown>;
};

export type OwnNutritionRecipe = { id: string; title: string; servings: number };

export type NutritionGroceryList = {
  id: string;
  plan_id: string;
  owner_id: string;
  generation: number;
  revision: number;
  source_revision: number;
  first_day: number;
  last_day: number;
  household_scale: number;
  created_at: string;
};

export type NutritionGroceryItem = {
  id: string;
  list_id: string;
  owner_id: string;
  origin: "generated" | "manual";
  category: string;
  name: string;
  brand: string;
  amount: number | null;
  amount_unit: "g" | "ml" | "serving" | null;
  source_food_id: string | null;
  source_ingredient_id: string | null;
  food_facts_snapshot: Record<string, unknown> | null;
  checked: boolean;
};

export async function loadOwnNutritionMealPlans(ownerId: string, page = 0) {
  const supabase = await createClient();
  const pageSize = 50;
  const [{ data, count, error }, recipes] = await Promise.all([
    supabase.from("nutrition_meal_plans")
      .select("id, owner_id, title, duration_days, revision, is_template, created_at, updated_at", { count: "exact" })
      .eq("owner_id", ownerId).order("updated_at", { ascending: false }).order("id")
      .range(Math.max(0, page) * pageSize, Math.max(0, page) * pageSize + pageSize - 1),
    allRows<OwnNutritionRecipe>((from, to) =>
      supabase.from("nutrition_recipes")
        .select("id, title, servings", { count: "exact" }).eq("owner_id", ownerId)
        .order("title").order("id").range(from, to)),
  ]);
  if (error) throw new Error("Unable to load private nutrition meal plans.");
  const total = count ?? 0;
  return { plans: (data ?? []) as NutritionMealPlan[], recipes, total, pageSize };
}

export async function loadOwnNutritionMealPlan(planId: string, ownerId: string) {
  const supabase = await createClient();
  const { data: plan, error } = await supabase.from("nutrition_meal_plans")
    .select("id, owner_id, title, duration_days, revision, is_template, created_at, updated_at")
    .eq("id", planId).eq("owner_id", ownerId).maybeSingle();
  if (error) throw new Error("Unable to load this private nutrition plan.");
  if (!plan) notFound();

  const snapshot = await readStableNutritionSnapshot(plan.revision, async () => {
    const [days, meals, recipes] = await Promise.all([
      allRows<NutritionMealPlanDay>((from, to) =>
        supabase.from("nutrition_meal_plan_days")
          .select("plan_id, owner_id, day_index, day_type", { count: "exact" })
          .eq("plan_id", planId).eq("owner_id", ownerId).order("day_index").order("plan_id").range(from, to), 366),
      allRows<NutritionPlanMeal>((from, to) =>
        supabase.from("nutrition_plan_meals")
          .select("id, plan_id, owner_id, day_index, slot, position, recipe_id, portions, recipe_snapshot", { count: "exact" })
          .eq("plan_id", planId).eq("owner_id", ownerId)
          .order("day_index").order("slot").order("position").order("id").range(from, to), MEAL_PLAN_MAX_MEALS),
      allRows<OwnNutritionRecipe>((from, to) =>
        supabase.from("nutrition_recipes").select("id, title, servings", { count: "exact" })
          .eq("owner_id", ownerId).order("title").order("id").range(from, to)),
    ]);
    const mealIds = meals.map((meal) => meal.id);
    let ingredients: NutritionPlanMealIngredient[] = [];
    if (mealIds.length) {
      ingredients = await collectCompleteNutritionPagesForIdChunks(
        mealIds,
        (mealIdChunk, from, to) => supabase.from("nutrition_plan_meal_ingredients")
          .select("id, meal_id, owner_id, source_ingredient_id, source_food_id, amount, amount_unit, food_name_snapshot, food_brand_snapshot, food_facts_snapshot", { count: "exact" })
          .eq("owner_id", ownerId).in("meal_id", [...mealIdChunk])
          .order("meal_id").order("food_name_snapshot").order("id").range(from, to),
        (row) => row.id,
        MEAL_PLAN_MAX_MEALS * 100,
      );
    }
    return { days, meals, recipes, ingredients };
  }, async () => {
    const { data: currentRevision, error: revisionError } = await supabase.from("nutrition_meal_plans")
      .select("revision").eq("id", planId).eq("owner_id", ownerId).maybeSingle();
    return revisionError || !currentRevision ? null : currentRevision.revision;
  });
  return { plan: plan as NutritionMealPlan, ...snapshot };
}

export async function loadOwnNutritionGroceryList(
  planId: string,
  ownerId: string,
  listId?: string,
) {
  const supabase = await createClient();
  const { data: plan, error: planError } = await supabase.from("nutrition_meal_plans")
    .select("id, title, duration_days, revision")
    .eq("id", planId).eq("owner_id", ownerId).maybeSingle();
  if (planError) throw new Error("Unable to load this private nutrition plan.");
  if (!plan) notFound();

  let listQuery = supabase.from("nutrition_grocery_lists")
    .select("id, plan_id, owner_id, generation, revision, source_revision, first_day, last_day, household_scale, created_at")
    .eq("plan_id", planId).eq("owner_id", ownerId);
  if (listId) listQuery = listQuery.eq("id", listId);
  else listQuery = listQuery.order("generation", { ascending: false }).limit(1);
  const { data: list, error: listError } = await listQuery.maybeSingle();
  if (listError) throw new Error("Unable to load this private grocery list.");
  if (!list) return { plan, list: null, items: [] as NutritionGroceryItem[] };
  const items = await allRows<NutritionGroceryItem>((from, to) =>
    supabase.from("nutrition_grocery_items")
      .select("id, list_id, owner_id, origin, category, name, brand, amount, amount_unit, source_food_id, source_ingredient_id, food_facts_snapshot, checked", { count: "exact" })
      .eq("list_id", list.id).eq("owner_id", ownerId)
      .order("category").order("name").order("id").range(from, to));
  const [{ data: latestList, error: latestError }, { data: latestPlan, error: latestPlanError }] = await Promise.all([
    supabase.from("nutrition_grocery_lists").select("revision")
      .eq("id", list.id).eq("owner_id", ownerId).maybeSingle(),
    supabase.from("nutrition_meal_plans").select("revision")
      .eq("id", planId).eq("owner_id", ownerId).maybeSingle(),
  ]);
  if (latestError || !latestList || latestPlanError || !latestPlan) {
    throw new Error("Private grocery data changed while it was loading. Reload and try again.");
  }
  requireStablePlanRevision(plan.revision, latestPlan.revision);
  requireStablePlanRevision(list.revision, latestList.revision);
  return { plan, list: list as NutritionGroceryList, items };
}

export async function loadNutritionGroceryHistory(planId: string, ownerId: string) {
  const supabase = await createClient();
  return allRows<NutritionGroceryList>((from, to) =>
    supabase.from("nutrition_grocery_lists")
      .select("id, plan_id, owner_id, generation, revision, source_revision, first_day, last_day, household_scale, created_at", { count: "exact" })
      .eq("plan_id", planId).eq("owner_id", ownerId)
      .order("generation", { ascending: false }).order("id").range(from, to));
}
