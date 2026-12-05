"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAuthenticatedAccount } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "@/lib/types";
import { MEAL_PLAN_MAX_DAYS, MEAL_SLOTS, type MealSlot, type PlanDayType } from "@/lib/nutrition-meal-plans";
import { canManagePrivateNutritionDrafts } from "@/lib/nutrition-authoring-server";

export type PlanMutationResult = ActionState & {
  ok: boolean;
  id?: string;
  revision?: number;
};

const BASE = "/nutrition-meal-plans";
const slots = new Set<string>(MEAL_SLOTS.map((slot) => slot.value));

function validUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function actionError(code?: string): string {
  if (code === "40001") return "This plan changed in another tab. Reload it and try again.";
  if (code === "42501") return "Use one of your own saved recipes and plans.";
  if (code === "P0002") return "That plan, meal, recipe, or grocery item is no longer available.";
  if (code === "23514") return "Move or remove meals beyond the shorter duration first.";
  if (code === "22023") return "Check the plan details and try again.";
  return "We couldn't save that change. Refresh the page and try again.";
}

async function authenticatedClient(requireNutritionDraftAccess = false) {
  const { profile } = await requireAuthenticatedAccount();
  if (requireNutritionDraftAccess && !await canManagePrivateNutritionDrafts(profile.role)) return null;
  return createClient();
}

async function runRpc(
  name: string,
  args: Record<string, unknown>,
  requireNutritionAuthor = false,
): Promise<PlanMutationResult> {
  const supabase = await authenticatedClient(requireNutritionAuthor);
  if (!supabase) return { ok: false, error: "Private meal-plan draft access is unavailable for this account." };
  const { data, error } = await supabase.rpc(name, args);
  if (error) return { ok: false, error: actionError(error.code) };
  const result: PlanMutationResult = { ok: true };
  if (typeof data === "string") result.id = data;
  else if (typeof data === "number" && Number.isInteger(data)) result.revision = data;
  else if (Array.isArray(data) && data[0] && typeof data[0] === "object") {
    const row = data[0] as { meal_id?: unknown; plan_revision?: unknown };
    if (typeof row.meal_id === "string") result.id = row.meal_id;
    if (typeof row.plan_revision === "number") result.revision = row.plan_revision;
  }
  return result;
}

function validRevision(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

function refreshPlanPaths(planId?: string) {
  revalidatePath(BASE);
  if (planId) {
    revalidatePath(`${BASE}/${planId}`);
    revalidatePath(`${BASE}/${planId}/groceries`);
    revalidatePath(`${BASE}/${planId}/print`);
  }
}

export async function createNutritionMealPlan(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const title = String(formData.get("title") ?? "").trim();
  const preset = String(formData.get("duration_preset") ?? "custom");
  const requestedDays = Number(formData.get("duration_days"));
  const durationDays = preset === "daily" ? 1 : preset === "weekly" ? 7 : preset === "monthly" ? 30 : requestedDays;
  const isTemplate = formData.get("is_template") === "on";
  if (!title || title.length > 120 || !Number.isInteger(durationDays) || durationDays < 1 || durationDays > MEAL_PLAN_MAX_DAYS) {
    return { error: "Enter a title and a duration from 1 to 366 days." };
  }
  const supabase = await authenticatedClient(true);
  if (!supabase) return { error: "Private meal-plan draft access is unavailable for this account." };
  const { data, error } = await supabase.rpc("create_private_nutrition_meal_plan", {
    p_title: title,
    p_duration_days: durationDays,
    p_is_template: isTemplate,
  });
  if (error || typeof data !== "string") return { error: actionError(error?.code) };
  refreshPlanPaths(data);
  redirect(`${BASE}/${data}`);
}

export async function updateNutritionMealPlan(input: {
  planId: string;
  revision: number;
  title: string;
  durationDays: number;
  isTemplate: boolean;
}): Promise<PlanMutationResult> {
  if (!isRecord(input) || !validUuid(input.planId) || !validRevision(input.revision) ||
      typeof input.title !== "string" || typeof input.isTemplate !== "boolean" ||
      !input.title.trim() || input.title.trim().length > 120 ||
      !Number.isInteger(input.durationDays) || input.durationDays < 1 ||
      input.durationDays > MEAL_PLAN_MAX_DAYS) {
    return { ok: false, error: "Enter a title and a duration from 1 to 366 days." };
  }
  const result = await runRpc("update_private_nutrition_meal_plan", {
    p_plan_id: input.planId,
    p_expected_revision: input.revision,
    p_title: input.title.trim(),
    p_duration_days: input.durationDays,
    p_is_template: input.isTemplate,
  }, true);
  refreshPlanPaths(input.planId);
  return result;
}

export async function setNutritionPlanDayType(input: {
  planId: string;
  revision: number;
  dayIndex: number;
  dayType: PlanDayType;
}): Promise<PlanMutationResult> {
  if (!isRecord(input) || !validUuid(input.planId) || !validRevision(input.revision) ||
      !Number.isInteger(input.dayIndex) || input.dayIndex < 1 ||
      !["training", "rest"].includes(input.dayType)) {
    return { ok: false, error: "Choose a valid plan day." };
  }
  const result = await runRpc("set_private_nutrition_meal_day_type", {
    p_plan_id: input.planId,
    p_expected_revision: input.revision,
    p_day_index: input.dayIndex,
    p_day_type: input.dayType,
  }, true);
  refreshPlanPaths(input.planId);
  return result;
}

export async function addNutritionPlanMeal(input: {
  planId: string;
  revision: number;
  recipeId: string;
  dayIndex: number;
  slot: MealSlot;
  portions: number;
}): Promise<PlanMutationResult> {
  if (!isRecord(input) || !validUuid(input.planId) || !validUuid(input.recipeId) ||
      !validRevision(input.revision) || !Number.isInteger(input.dayIndex) ||
      input.dayIndex < 1 || !slots.has(input.slot) || !Number.isFinite(input.portions) ||
      input.portions < 0.01 || input.portions > 1000) {
    return { ok: false, error: "Choose your saved recipe, day, meal slot, and a valid portion amount." };
  }
  const result = await runRpc("add_private_nutrition_plan_meal", {
    p_plan_id: input.planId,
    p_recipe_id: input.recipeId,
    p_expected_revision: input.revision,
    p_day_index: input.dayIndex,
    p_slot: input.slot,
    p_portions: input.portions,
  }, true);
  refreshPlanPaths(input.planId);
  return result;
}

export async function setNutritionPlanMealPortions(input: {
  planId: string;
  mealId: string;
  revision: number;
  portions: number;
}): Promise<PlanMutationResult> {
  if (!isRecord(input) || !validUuid(input.planId) || !validUuid(input.mealId) ||
      !validRevision(input.revision) || !Number.isFinite(input.portions) ||
      input.portions < 0.01 || input.portions > 1000) {
    return { ok: false, error: "Enter a portion amount from 0.01 to 1,000." };
  }
  const result = await runRpc("update_private_nutrition_plan_meal_portions", {
    p_plan_id: input.planId,
    p_meal_id: input.mealId,
    p_expected_revision: input.revision,
    p_portions: input.portions,
  }, true);
  refreshPlanPaths(input.planId);
  return result;
}

export async function moveNutritionPlanMeal(input: {
  planId: string;
  mealId: string;
  revision: number;
  targetDay: number;
  targetSlot: MealSlot;
  targetPosition: number;
}): Promise<PlanMutationResult> {
  if (!isRecord(input) || !validUuid(input.planId) || !validUuid(input.mealId) ||
      !validRevision(input.revision) || !Number.isInteger(input.targetDay) ||
      input.targetDay < 1 || !Number.isInteger(input.targetPosition) ||
      input.targetPosition < 1 || !slots.has(input.targetSlot)) {
    return { ok: false, error: "Choose a valid day, meal slot, and position." };
  }
  const result = await runRpc("move_private_nutrition_plan_meal", {
    p_plan_id: input.planId,
    p_meal_id: input.mealId,
    p_expected_revision: input.revision,
    p_target_day: input.targetDay,
    p_target_slot: input.targetSlot,
    p_target_position: input.targetPosition,
  }, true);
  refreshPlanPaths(input.planId);
  return result;
}

export async function deleteNutritionPlanMeal(input: {
  planId: string;
  mealId: string;
  revision: number;
}): Promise<PlanMutationResult> {
  if (!isRecord(input) || !validUuid(input.planId) || !validUuid(input.mealId) || !validRevision(input.revision)) {
    return { ok: false, error: "That meal could not be identified." };
  }
  const result = await runRpc("delete_private_nutrition_plan_meal", {
    p_plan_id: input.planId,
    p_meal_id: input.mealId,
    p_expected_revision: input.revision,
  }, true);
  refreshPlanPaths(input.planId);
  return result;
}

export async function refreshNutritionPlanMeal(input: {
  planId: string;
  mealId: string;
  revision: number;
}): Promise<PlanMutationResult> {
  if (!isRecord(input) || !validUuid(input.planId) || !validUuid(input.mealId) || !validRevision(input.revision)) {
    return { ok: false, error: "That meal could not be identified." };
  }
  const result = await runRpc("refresh_private_nutrition_plan_meal", {
    p_plan_id: input.planId,
    p_meal_id: input.mealId,
    p_expected_revision: input.revision,
  }, true);
  refreshPlanPaths(input.planId);
  return result;
}

export async function duplicateNutritionMealPlan(input: {
  planId: string;
  title: string;
  isTemplate: boolean;
}): Promise<PlanMutationResult> {
  if (!isRecord(input) || !validUuid(input.planId) || typeof input.title !== "string" ||
      typeof input.isTemplate !== "boolean" || !input.title.trim() || input.title.trim().length > 120) {
    return { ok: false, error: "Enter a plan title up to 120 characters." };
  }
  const result = await runRpc("duplicate_private_nutrition_meal_plan", {
    p_plan_id: input.planId,
    p_title: input.title.trim(),
    p_is_template: input.isTemplate,
  }, true);
  refreshPlanPaths();
  return result;
}

export async function deleteNutritionMealPlan(planId: string): Promise<PlanMutationResult> {
  if (!validUuid(planId)) return { ok: false, error: "That plan could not be identified." };
  const result = await runRpc("delete_private_nutrition_meal_plan", { p_plan_id: planId });
  refreshPlanPaths();
  return result;
}

export async function generateNutritionGroceries(input: {
  planId: string;
  revision: number;
  firstDay: number;
  lastDay: number;
  householdScale: number;
}): Promise<PlanMutationResult> {
  if (!isRecord(input) || !validUuid(input.planId) || !validRevision(input.revision) ||
      !Number.isInteger(input.firstDay) || !Number.isInteger(input.lastDay) ||
      input.firstDay < 1 || input.lastDay < input.firstDay ||
      !Number.isFinite(input.householdScale) || input.householdScale < 0.1 ||
      input.householdScale > 100) {
    return { ok: false, error: "Choose a valid day range and household scale." };
  }
  const result = await runRpc("generate_private_nutrition_grocery_list", {
    p_plan_id: input.planId,
    p_expected_revision: input.revision,
    p_first_day: input.firstDay,
    p_last_day: input.lastDay,
    p_household_scale: input.householdScale,
  });
  refreshPlanPaths(input.planId);
  if (result.ok) revalidatePath(`${BASE}/${input.planId}/groceries`);
  return result;
}

export async function setNutritionGroceryItemChecked(input: {
  listId: string;
  itemId: string;
  checked: boolean;
  planId: string;
}): Promise<PlanMutationResult> {
  if (!isRecord(input) || !validUuid(input.listId) || !validUuid(input.itemId) || !validUuid(input.planId) || typeof input.checked !== "boolean") {
    return { ok: false, error: "That grocery item could not be identified." };
  }
  const result = await runRpc("set_private_nutrition_grocery_item_checked", {
    p_list_id: input.listId,
    p_item_id: input.itemId,
    p_checked: input.checked,
  });
  revalidatePath(`${BASE}/${input.planId}/groceries`);
  revalidatePath(`${BASE}/${input.planId}/print`);
  return result;
}

export async function addNutritionGroceryItem(input: {
  listId: string;
  planId: string;
  name: string;
  amount: number | null;
  unit: string | null;
  category: string;
}): Promise<PlanMutationResult> {
  if (!isRecord(input) || !validUuid(input.listId) || !validUuid(input.planId) ||
      typeof input.name !== "string" || typeof input.category !== "string" ||
      (input.unit !== null && typeof input.unit !== "string") ||
      (input.amount !== null && typeof input.amount !== "number") ||
      !input.name.trim() || input.name.trim().length > 160 ||
      (input.amount !== null && (!Number.isFinite(input.amount) || input.amount <= 0)) ||
      ((input.amount === null) !== (input.unit === null)) ||
      (input.unit !== null && !["g", "ml", "serving"].includes(input.unit)) ||
      !["produce", "protein", "dairy", "grains", "pantry", "frozen", "other"].includes(input.category)) {
    return { ok: false, error: "Enter a grocery name and valid optional amount and category." };
  }
  const result = await runRpc("add_private_nutrition_grocery_item", {
    p_list_id: input.listId,
    p_name: input.name.trim(),
    p_amount: input.amount,
    p_amount_unit: input.unit,
    p_category: input.category,
  });
  revalidatePath(`${BASE}/${input.planId}/groceries`);
  revalidatePath(`${BASE}/${input.planId}/print`);
  return result;
}

export async function setNutritionGroceryItemCategory(input: {
  listId: string;
  itemId: string;
  planId: string;
  category: string;
}): Promise<PlanMutationResult> {
  if (!isRecord(input) || !validUuid(input.listId) || !validUuid(input.itemId) || !validUuid(input.planId) ||
      typeof input.category !== "string" ||
      !["produce", "protein", "dairy", "grains", "pantry", "frozen", "other"].includes(input.category)) {
    return { ok: false, error: "Choose a grocery category." };
  }
  const result = await runRpc("set_private_nutrition_grocery_item_category", {
    p_list_id: input.listId,
    p_item_id: input.itemId,
    p_category: input.category,
  });
  revalidatePath(`${BASE}/${input.planId}/groceries`);
  revalidatePath(`${BASE}/${input.planId}/print`);
  return result;
}

export async function deleteNutritionManualGroceryItem(input: {
  listId: string;
  itemId: string;
  planId: string;
}): Promise<PlanMutationResult> {
  if (!isRecord(input) || !validUuid(input.listId) || !validUuid(input.itemId) || !validUuid(input.planId)) {
    return { ok: false, error: "That grocery item could not be identified." };
  }
  const result = await runRpc("delete_private_nutrition_grocery_item", {
    p_list_id: input.listId,
    p_item_id: input.itemId,
  });
  revalidatePath(`${BASE}/${input.planId}/groceries`);
  revalidatePath(`${BASE}/${input.planId}/print`);
  return result;
}
