"use server";

import { revalidatePath } from "next/cache";
import { requireAuthenticatedAccount } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "@/lib/types";
import {
  easternJournalDay,
  JOURNAL_MEAL_SLOTS,
  JOURNAL_MAX_AMOUNT,
  JOURNAL_MAX_RECIPE_PORTIONS,
  parsePositiveJournalAmount,
  waterToMillilitres,
} from "@/lib/nutrition-journal";

const JOURNAL_PATH = "/nutrition-journal";
const mealSlots = new Set<string>(JOURNAL_MEAL_SLOTS.map((slot) => slot.value));
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function text(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function revision(formData: FormData): number | null {
  const raw = text(formData, "revision");
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 0 && value < 2147483646 ? value : null;
}

function validUuid(value: string): boolean {
  return uuidPattern.test(value);
}

function currentDayError(): ActionState {
  return { error: "Journal entries can only be changed for today in Eastern Time. Reload after the day changes." };
}

function rpcError(code?: string): ActionState {
  if (code === "40001") return { error: "This journal changed in another tab. Reload and try again." };
  if (code === "42501") return { error: "Use one of your own saved foods or recipes." };
  if (code === "P0002") return { error: "That journal entry is no longer available." };
  if (code === "54000") return { error: "This journal day has reached its entry limit." };
  if (code === "22023") return currentDayError();
  return { error: "We couldn't save that journal change. Please refresh and try again." };
}

async function todayClient(formData: FormData) {
  await requireAuthenticatedAccount();
  const today = easternJournalDay(new Date());
  const submitted = text(formData, "entry_date");
  if (submitted !== today) return { error: currentDayError() } as const;
  return { supabase: await createClient(), today } as const;
}

function success(message: string): ActionState {
  revalidatePath(JOURNAL_PATH);
  return { message };
}

export async function saveNutritionJournalDay(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const context = await todayClient(formData);
  if ("error" in context) return context.error ?? currentDayError();
  const expectedRevision = revision(formData);
  const hungerRaw = text(formData, "hunger");
  const energyRaw = text(formData, "energy");
  const scaleValue = (raw: string): number | null | false => {
    if (!raw) return null;
    const value = Number(raw);
    return Number.isSafeInteger(value) && value >= 1 && value <= 5 ? value : false;
  };
  const hunger = scaleValue(hungerRaw);
  const energy = scaleValue(energyRaw);
  const notes = text(formData, "personal_notes");
  if (expectedRevision === null || hunger === false || energy === false || notes.length > 1000) {
    return { error: "Use a current journal revision, 1–5 optional scales, and a note under 1,000 characters." };
  }
  const { error } = await context.supabase.rpc("save_private_nutrition_journal_day", {
    p_entry_date: context.today,
    p_expected_revision: expectedRevision,
    p_hunger: hunger,
    p_energy: energy,
    p_personal_notes: notes,
  });
  if (error) return rpcError(error.code);
  return success("Journal notes saved.");
}

export async function addNutritionJournalFoodOrRecipe(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const context = await todayClient(formData);
  if ("error" in context) return context.error ?? currentDayError();
  const expectedRevision = revision(formData);
  const sourceToken = text(formData, "source_id");
  const [entryType, sourceId] = sourceToken.split(":", 2);
  const slot = text(formData, "meal_slot");
  const amount = parsePositiveJournalAmount(text(formData, "amount"), entryType === "recipe" ? JOURNAL_MAX_RECIPE_PORTIONS : JOURNAL_MAX_AMOUNT);
  const unit = text(formData, "amount_unit");
  const notes = text(formData, "personal_notes");
  if (expectedRevision === null || !["food", "recipe"].includes(entryType) || !validUuid(sourceId) ||
      !mealSlots.has(slot) || amount === null || !["g", "ml", "serving"].includes(unit) ||
      (entryType === "recipe" && unit !== "serving") || notes.length > 500) {
    return { error: "Choose your own saved food or recipe, a meal slot, and a valid amount." };
  }
  const { error } = await context.supabase.rpc("add_private_nutrition_journal_entry", {
    p_entry_date: context.today,
    p_expected_revision: expectedRevision,
    p_entry_type: entryType,
    p_source_id: sourceId,
    p_meal_slot: slot,
    p_amount: amount,
    p_amount_unit: unit,
    p_water_ml: null,
    p_personal_notes: notes,
  });
  if (error) return rpcError(error.code);
  return success("Food entry added from your saved source facts.");
}

export async function addNutritionJournalManualFood(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const context = await todayClient(formData);
  if ("error" in context) return context.error ?? currentDayError();
  const expectedRevision = revision(formData);
  const name = text(formData, "food_name");
  const brand = text(formData, "food_brand");
  const slot = text(formData, "meal_slot");
  const amount = parsePositiveJournalAmount(text(formData, "amount"));
  const unit = text(formData, "amount_unit");
  const notes = text(formData, "personal_notes");
  const basis = text(formData, "label_basis");
  const basisUnit = text(formData, "label_basis_unit");
  const basisAmount = basis === "per_100g" ? 100 : parsePositiveJournalAmount(text(formData, "label_basis_amount"));
  const servingMass = text(formData, "serving_mass_g") ? parsePositiveJournalAmount(text(formData, "serving_mass_g")) : null;
  const servingVolume = text(formData, "serving_volume_ml") ? parsePositiveJournalAmount(text(formData, "serving_volume_ml")) : null;
  const nutrientKeys = ["energy_kcal", "protein_g", "carbohydrate_g", "fiber_g", "sugar_g", "fat_g", "saturated_fat_g", "sodium_mg"] as const;
  const nutrientValues: Record<string, number | null> = {};
  let hasNutrientFacts = false;
  for (const key of nutrientKeys) {
    const raw = text(formData, key);
    if (!raw) {
      nutrientValues[key] = null;
      continue;
    }
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0 || value > 1_000_000) {
      return { error: "Nutrient label values must be nonnegative numbers or left blank." };
    }
    nutrientValues[key] = value;
    hasNutrientFacts = true;
  }
  const allergen = text(formData, "allergen_statement");
  const basisIsValid = basis === "none" ||
    (basis === "per_100g" && basisUnit === "g") ||
    (basis === "per_label_serving" && basisAmount !== null && ["g", "ml", "serving"].includes(basisUnit));
  const servingNeedsMeasure = basis === "per_label_serving" && (
    (unit === "serving" && basisUnit === "g" && !servingMass) ||
    (unit === "serving" && basisUnit === "ml" && !servingVolume) ||
    (basisUnit === "serving" && unit === "g" && !servingMass) ||
    (basisUnit === "serving" && unit === "ml" && !servingVolume)
  );
  if (expectedRevision === null || !name || name.length > 120 || brand.length > 120 || !mealSlots.has(slot) ||
      amount === null || !["g", "ml", "serving"].includes(unit) || notes.length > 500 || allergen.length > 500 ||
      !basisIsValid || servingNeedsMeasure ||
      (servingMass !== null && servingMass > 1_000_000) || (servingVolume !== null && servingVolume > 1_000_000)) {
    return { error: "Enter a food name, amount, meal slot, and valid optional label details." };
  }
  if (basis === "none" && hasNutrientFacts) {
    return { error: "Choose whether label facts are per 100 g or per label serving." };
  }
  const { error } = await context.supabase.rpc("add_private_nutrition_journal_manual_entry", {
    p_entry_date: context.today,
    p_expected_revision: expectedRevision,
    p_name: name,
    p_brand: brand,
    p_meal_slot: slot,
    p_amount: amount,
    p_amount_unit: unit,
    p_basis_kind: basis === "none" ? null : basis,
    p_basis_amount: basis === "none" ? null : basisAmount,
    p_basis_unit: basis === "none" ? null : basisUnit,
    p_serving_mass_g: servingMass,
    p_serving_volume_ml: servingVolume,
    p_nutrients: basis === "none" ? {} : nutrientValues,
    p_allergen_statement: allergen,
    p_personal_notes: notes,
  });
  if (error) return rpcError(error.code);
  return success("Manual food entry added to your private journal.");
}

export async function addNutritionJournalWater(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const context = await todayClient(formData);
  if ("error" in context) return context.error ?? currentDayError();
  const expectedRevision = revision(formData);
  const waterMl = waterToMillilitres(text(formData, "water_amount"), text(formData, "water_unit"));
  const notes = text(formData, "personal_notes");
  if (expectedRevision === null || waterMl === null || notes.length > 500) {
    return { error: "Enter a positive water amount in mL, L, or a supported U.S. volume unit, up to 10 L per entry." };
  }
  const { error } = await context.supabase.rpc("add_private_nutrition_journal_entry", {
    p_entry_date: context.today,
    p_expected_revision: expectedRevision,
    p_entry_type: "water",
    p_source_id: null,
    p_meal_slot: null,
    p_amount: null,
    p_amount_unit: null,
    p_water_ml: waterMl,
    p_personal_notes: notes,
  });
  if (error) return rpcError(error.code);
  return success("Water entry added.");
}

export async function updateNutritionJournalEntry(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const context = await todayClient(formData);
  if ("error" in context) return context.error ?? currentDayError();
  const expectedRevision = revision(formData);
  const dayId = text(formData, "day_id");
  const entryId = text(formData, "entry_id");
  const mode = text(formData, "entry_type");
  const notes = text(formData, "personal_notes");
  if (expectedRevision === null || !validUuid(dayId) || !validUuid(entryId) || notes.length > 500) {
    return { error: "Reload today's journal and try that change again." };
  }
  let mealSlot: string | null = null;
  let amount: number | null = null;
  let amountUnit: string | null = null;
  let waterMl: number | null = null;
  if (mode === "water") {
    waterMl = waterToMillilitres(text(formData, "water_amount"), text(formData, "water_unit"));
    if (waterMl === null) return { error: "Enter a positive water amount in mL, L, or a supported U.S. volume unit, up to 10 L per entry." };
  } else if (mode === "food" || mode === "manual_food" || mode === "recipe") {
    mealSlot = text(formData, "meal_slot");
    amount = parsePositiveJournalAmount(text(formData, "amount"), mode === "recipe" ? JOURNAL_MAX_RECIPE_PORTIONS : JOURNAL_MAX_AMOUNT);
    amountUnit = text(formData, "amount_unit");
    if (!mealSlots.has(mealSlot) || amount === null || !["g", "ml", "serving"].includes(amountUnit) ||
        (mode === "recipe" && amountUnit !== "serving")) {
      return { error: "Choose a valid meal slot and amount." };
    }
  } else {
    return { error: "Reload today's journal and try that change again." };
  }
  const { error } = await context.supabase.rpc("update_private_nutrition_journal_entry", {
    p_entry_date: context.today,
    p_day_id: dayId,
    p_entry_id: entryId,
    p_expected_revision: expectedRevision,
    p_meal_slot: mealSlot,
    p_amount: amount,
    p_amount_unit: amountUnit,
    p_water_ml: waterMl,
    p_personal_notes: notes,
  });
  if (error) return rpcError(error.code);
  return success("Journal entry updated. Its saved source facts remain unchanged.");
}

export async function deleteNutritionJournalEntry(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const context = await todayClient(formData);
  if ("error" in context) return context.error ?? currentDayError();
  const expectedRevision = revision(formData);
  const dayId = text(formData, "day_id");
  const entryId = text(formData, "entry_id");
  if (expectedRevision === null || !validUuid(dayId) || !validUuid(entryId)) {
    return { error: "Reload today's journal and try that change again." };
  }
  const { error } = await context.supabase.rpc("delete_private_nutrition_journal_entry", {
    p_entry_date: context.today,
    p_day_id: dayId,
    p_entry_id: entryId,
    p_expected_revision: expectedRevision,
  });
  if (error) return rpcError(error.code);
  return success("Journal entry removed.");
}

export async function saveNutritionJournalPreference(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAuthenticatedAccount();
  const { data, error } = await (await createClient()).rpc("set_nutrition_journal_calorie_visibility", {
    p_hide_calories: formData.get("hide_calories") === "on",
  });
  if (error || typeof data !== "boolean") return { error: "We couldn't save your journal display preference." };
  revalidatePath(JOURNAL_PATH);
  return { message: data ? "Energy amounts are hidden in your journal." : "Energy amounts are shown in your journal." };
}
