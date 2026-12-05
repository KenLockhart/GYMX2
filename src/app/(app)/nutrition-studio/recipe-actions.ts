"use server";

import { revalidatePath } from "next/cache";
import { requireAccount } from "@/lib/auth";
import { parsePositivePortion, type NutritionUnit } from "@/lib/nutrition-studio";
import {
  canManagePrivateNutritionDrafts,
} from "@/lib/nutrition-authoring-server";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "@/lib/types";

type SubmittedIngredient = { id?: string | null; food_id: string | null; amount: number; unit: NutritionUnit };

function textField(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function optionalInteger(formData: FormData, key: string): number | null | false {
  const raw = textField(formData, key);
  if (!raw) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 0 && value <= 1440 ? value : false;
}

function parseRecipe(formData: FormData) {
  const title = textField(formData, "title");
  const description = textField(formData, "description");
  const instructions = textField(formData, "instructions");
  const servings = Number(textField(formData, "servings"));
  const prepMinutes = optionalInteger(formData, "prep_minutes");
  const cookMinutes = optionalInteger(formData, "cook_minutes");
  const allergenStatement = textField(formData, "allergen_statement");
  const dietaryTags = textField(formData, "dietary_tags")
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
  const rawIngredients = formData.get("ingredients_json");

  if (!title || title.length > 120 || description.length > 2000 || instructions.length > 12000) {
    return { error: "Enter a recipe title and keep recipe text within the shown limits." } as const;
  }
  if (!Number.isSafeInteger(servings) || servings < 1 || servings > 100) {
    return { error: "Choose a whole-number yield from 1 to 100 servings." } as const;
  }
  if (prepMinutes === false || cookMinutes === false) {
    return { error: "Preparation and cooking times must be whole minutes from 0 to 1440." } as const;
  }
  if (allergenStatement.length > 1500 || dietaryTags.length > 20 || dietaryTags.some((tag) => tag.length > 50)) {
    return { error: "Keep allergen notes and dietary labels within the shown limits." } as const;
  }
  if (typeof rawIngredients !== "string") return { error: "Add at least one ingredient." } as const;

  let parsedIngredients: unknown;
  try {
    parsedIngredients = JSON.parse(rawIngredients);
  } catch {
    return { error: "Review the recipe ingredient list and try again." } as const;
  }
  if (!Array.isArray(parsedIngredients) || parsedIngredients.length < 1 || parsedIngredients.length > 100) {
    return { error: "A recipe needs between 1 and 100 ingredients." } as const;
  }

  const ingredients: SubmittedIngredient[] = [];
  for (const item of parsedIngredients as Record<string, unknown>[]) {
    if (!item || typeof item !== "object") return { error: "Review the recipe ingredient list." } as const;
    const id = typeof item.id === "string" && item.id ? item.id : null;
    const foodId = typeof item.food_id === "string" && item.food_id ? item.food_id : null;
    const amount = parsePositivePortion(item.amount);
    const unit = item.unit;
    if (amount === null || !["g", "ml", "serving"].includes(String(unit))) {
      return { error: "Ingredient portions must be finite positive amounts with a selected unit." } as const;
    }
    ingredients.push({ id, food_id: foodId, amount, unit: unit as NutritionUnit });
  }

  return {
    data: {
      recipeId: textField(formData, "recipe_id") || null,
      title,
      description,
      instructions,
      servings,
      prepMinutes,
      cookMinutes,
      dietaryTags,
      allergenStatement,
      ingredients,
    },
  } as const;
}

export async function savePrivateNutritionRecipe(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { profile } = await requireAccount();
  if (!await canManagePrivateNutritionDrafts(profile.role)) {
    return { error: "Private recipe drafts are available to your Nutritionist workspace." };
  }
  const parsed = parseRecipe(formData);
  if ("error" in parsed) return { error: parsed.error };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_private_nutrition_recipe", {
    p_recipe_id: parsed.data.recipeId,
    p_title: parsed.data.title,
    p_description: parsed.data.description,
    p_instructions: parsed.data.instructions,
    p_servings: parsed.data.servings,
    p_prep_minutes: parsed.data.prepMinutes,
    p_cook_minutes: parsed.data.cookMinutes,
    p_dietary_tags: parsed.data.dietaryTags,
    p_allergen_statement: parsed.data.allergenStatement,
    p_ingredients: parsed.data.ingredients,
    p_refresh_food_facts: false,
  });
  if (error || !data) return { error: "We couldn't save this recipe. Check its ingredients and try again." };
  revalidatePath("/nutrition-studio");
  revalidatePath(`/nutrition-studio/recipes/${data}`);
  return { message: "Private recipe saved. Ingredient facts stay as captured until you refresh them." };
}

export async function duplicatePrivateNutritionRecipe(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { profile } = await requireAccount();
  if (!await canManagePrivateNutritionDrafts(profile.role)) {
    return { error: "Private recipe drafts are available to your Nutritionist workspace." };
  }
  const recipeId = textField(formData, "recipe_id");
  if (!recipeId) return { error: "Choose a recipe to duplicate." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("duplicate_private_nutrition_recipe", {
    p_recipe_id: recipeId,
  });
  if (error || !data) return { error: "We couldn't duplicate this recipe." };
  revalidatePath("/nutrition-studio");
  return { message: "Private recipe duplicated." };
}

export async function deletePrivateNutritionRecipe(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAccount();
  const recipeId = textField(formData, "recipe_id");
  if (!recipeId) return { error: "Choose a recipe to delete." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("delete_private_nutrition_recipe", {
    p_recipe_id: recipeId,
  });
  if (error || data !== true) return { error: "We couldn't delete this recipe." };
  revalidatePath("/nutrition-studio");
  return { message: "Private recipe deleted." };
}

export async function refreshPrivateNutritionRecipeFacts(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { profile } = await requireAccount();
  if (!await canManagePrivateNutritionDrafts(profile.role)) {
    return { error: "Private recipe drafts are available to your Nutritionist workspace." };
  }
  const recipeId = textField(formData, "recipe_id");
  if (!recipeId) return { error: "Choose a recipe to refresh." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("refresh_private_nutrition_recipe_facts", {
    p_recipe_id: recipeId,
  });
  if (error || data === null) return { error: "We couldn't refresh the saved ingredient facts." };
  revalidatePath("/nutrition-studio");
  revalidatePath(`/nutrition-studio/recipes/${recipeId}`);
  return { message: `Refreshed saved facts for ${data} ingredient${data === 1 ? "" : "s"}.` };
}
