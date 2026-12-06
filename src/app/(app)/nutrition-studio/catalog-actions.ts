"use server";

import { revalidatePath } from "next/cache";
import { requireAccount } from "@/lib/auth";
import { canManagePrivateNutritionDrafts } from "@/lib/nutrition-authoring-server";
import { WHOLE_FOOD_NUTRIENT_KEYS, WHOLE_FOOD_CATEGORIES, WHOLE_FOOD_ALLERGENS, parseWholeFoodInput } from "@/lib/whole-food-catalog";
import { NUTRIENTS } from "@/lib/nutrition-studio";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "@/lib/types";

type CreateWholeFoodState = ActionState & {
  createdFoodId?: string;
  catalogRevision?: number;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function integer(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

async function canWriteWholeFoods() {
  const { profile } = await requireAccount();
  return await canManagePrivateNutritionDrafts(profile.role);
}

function nutrientsFromForm(formData: FormData) {
  const nutrients = Object.fromEntries(WHOLE_FOOD_NUTRIENT_KEYS.map((key) => {
    const raw = text(formData, key);
    if (!raw) return [key, null];
    const value = Number(raw);
    return [key, Number.isFinite(value) ? value : Number.NaN];
  }));
  return nutrients;
}

function portionFromForm(formData: FormData) {
  const label = text(formData, "portion_label");
  const gramsText = text(formData, "portion_grams");
  if (!label && !gramsText) return [];
  const grams = gramsText ? Number(gramsText) : Number.NaN;
  return [{ label, grams }];
}

export async function copyApprovedUsdaFood(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (!(await canWriteWholeFoods())) {
    return { error: "Private food tools require current Nutritionist workspace access." };
  }
  const foodId = text(formData, "food_id");
  const revision = integer(text(formData, "expected_revision"));
  if (!UUID.test(foodId) || revision === null) {
    return { error: "Refresh the catalog result and try again." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("copy_approved_usda_food_to_private", {
    p_food_id: foodId,
    p_expected_revision: revision,
  });
  if (error || typeof data !== "string" || !UUID.test(data)) {
    if (error?.code === "P0001") return { error: "This catalog revision changed. Search again before adding it." };
    if (error?.code === "42501") return { error: "This shared food cannot be added with the current account access." };
    return { error: "We couldn't add this food. Your private library was not changed." };
  }

  revalidatePath("/nutrition-studio");
  return { message: "Food added to My Foods. Its catalog facts are saved as a private snapshot." };
}

export async function createPrivateWholeFood(
  _: CreateWholeFoodState,
  formData: FormData,
): Promise<CreateWholeFoodState> {
  if (!(await canWriteWholeFoods())) {
    return { error: "Private food tools require current Nutritionist workspace access." };
  }

  const category = text(formData, "category");
  const checkedAllergens = formData.getAll("allergen")
    .filter((value): value is string => typeof value === "string" && (WHOLE_FOOD_ALLERGENS as readonly string[]).includes(value));
  const uniqueAllergens = [...new Set(checkedAllergens)];
  const allergens = uniqueAllergens.length ? [...uniqueAllergens, "unknown"] : ["unknown"];
  const nutrientsPer100g = nutrientsFromForm(formData);
  const fullNutrients = Object.fromEntries(NUTRIENTS.flatMap(({ key, label, unit }) => {
    const amount = nutrientsPer100g[key as keyof typeof nutrientsPer100g];
    return amount === null || !Number.isFinite(amount) ? [] : [[key, { amount, unit, name: label }]];
  }));
  const rawSubcategory = text(formData, "subcategory");
  const input = {
    name: text(formData, "name"),
    category,
    subcategory: category === "produce" ? rawSubcategory || null : null,
    allergens,
    allergenReviewStatus: uniqueAllergens.length ? "needs_review" : "unknown",
    isSingleIngredientConfirmed: text(formData, "single_ingredient") === "true",
    nutrientsPer100g,
    fullNutrients,
    portionsGrams: portionFromForm(formData),
  };
  const parsed = parseWholeFoodInput(input);
  if (!parsed.success) {
    return { error: "Check the food name, category, produce type, nutrient values and gram portion. Blank nutrients stay unknown." };
  }

  if (!(WHOLE_FOOD_CATEGORIES as readonly string[]).includes(parsed.data.category)) {
    return { error: "Choose a valid food category." };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_private_whole_food", {
    p_name: parsed.data.name,
    p_category: parsed.data.category,
    p_subcategory: parsed.data.subcategory,
    p_allergens: parsed.data.allergens,
    p_allergen_review_status: parsed.data.allergenReviewStatus,
    p_is_single_ingredient_confirmed: parsed.data.isSingleIngredientConfirmed,
    p_nutrients_per_100g: parsed.data.nutrientsPer100g,
    p_full_nutrients: parsed.data.fullNutrients,
    p_portions_grams: parsed.data.portionsGrams,
  });
  if (error || typeof data !== "string" || !UUID.test(data)) {
    return { error: "We couldn't save this private food. Check the fields and try again." };
  }

  revalidatePath("/nutrition-studio");
  return {
    message: "Whole food saved to My Foods as a private entry. Nutrients or allergens you did not verify remain unknown or need review.",
    createdFoodId: data,
    catalogRevision: 1,
  };
}

export async function submitPrivateWholeFood(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (!(await canWriteWholeFoods())) {
    return { error: "Private food tools require current Nutritionist workspace access." };
  }
  const foodId = text(formData, "food_id");
  const revision = integer(text(formData, "expected_revision"));
  if (!UUID.test(foodId) || revision === null) {
    return { error: "Save the private food before submitting it for review." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("submit_private_whole_food_for_review", {
    p_food_id: foodId,
    p_expected_revision: revision,
  });
  if (error || typeof data !== "string" || !UUID.test(data)) {
    if (error?.code === "42501") return { error: "This food is still private. Current Nutritionist review access is required before submission." };
    if (error?.code === "P0001") return { error: "This food changed. Reload My Foods before submitting it." };
    if (error?.code === "22023") return { error: "Confirm a single ingredient and complete the required unbranded per-100-gram facts before review." };
    return { error: "We couldn't submit this food. It remains in My Foods." };
  }

  revalidatePath("/nutrition-studio");
  return { message: "Food submitted for catalog review. Your private copy remains available in My Foods." };
}
