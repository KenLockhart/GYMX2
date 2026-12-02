"use server";

import { revalidatePath } from "next/cache";
import { requireAccount } from "@/lib/auth";
import { NUTRIENTS, parsePositivePortion, type NutrientKey } from "@/lib/nutrition-studio";
import { canAuthorPrivateNutritionContent } from "@/lib/nutrition-authoring-server";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "@/lib/types";

function textField(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function optionalAmount(formData: FormData, key: string): number | null | false {
  const value = textField(formData, key);
  if (!value) return null;
  const amount = parsePositivePortion(value);
  return amount === null ? false : amount;
}

function parseFood(formData: FormData) {
  const name = textField(formData, "name");
  const brand = textField(formData, "brand");
  const basisKind = textField(formData, "basis_kind");
  const rawBasisUnit = textField(formData, "basis_unit");
  const basisAmount = basisKind === "per_100g"
    ? 100
    : parsePositivePortion(textField(formData, "basis_amount"));
  const servingMassG = optionalAmount(formData, "serving_mass_g");
  const servingVolumeMl = optionalAmount(formData, "serving_volume_ml");
  const allergenStatement = textField(formData, "allergen_statement");
  const tags = textField(formData, "dietary_tags")
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);

  if (!name || name.length > 120 || brand.length > 120) {
    return { error: "Enter a food name and keep names under 120 characters." } as const;
  }
  if (basisKind !== "per_100g" && basisKind !== "per_label_serving") {
    return { error: "Choose a nutrition-label basis." } as const;
  }
  if (basisAmount === null || basisAmount < 0.0001) {
    return { error: "Enter a finite positive label serving amount." } as const;
  }
  if (
    basisKind === "per_label_serving" &&
    !["g", "ml", "serving"].includes(rawBasisUnit)
  ) {
    return { error: "Choose grams, milliliters, or servings for the label basis." } as const;
  }
  if (
    servingMassG === false || servingVolumeMl === false ||
    (typeof servingMassG === "number" && servingMassG < 0.0001) ||
    (typeof servingVolumeMl === "number" && servingVolumeMl < 0.0001)
  ) {
    return { error: "Serving mass and volume must be finite positive amounts." } as const;
  }
  if (allergenStatement.length > 1500 || tags.length > 20 || tags.some((tag) => tag.length > 50)) {
    return { error: "Keep allergen notes and dietary labels within the shown limits." } as const;
  }

  const nutrients: Partial<Record<NutrientKey, number | null>> = {};
  for (const { key } of NUTRIENTS) {
    const raw = textField(formData, key);
    if (!raw) continue;
    const amount = Number(raw);
    if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000) {
      return { error: "Nutrient values must be finite, nonnegative label amounts." } as const;
    }
    nutrients[key] = amount;
  }

  return {
    data: {
      name,
      brand,
      basis_kind: basisKind,
      basis_amount: basisAmount,
      basis_unit: basisKind === "per_100g" ? "g" : rawBasisUnit,
      serving_label: textField(formData, "serving_label").slice(0, 80),
      serving_mass_g: servingMassG,
      serving_volume_ml: servingVolumeMl,
      nutrients,
      allergen_statement: allergenStatement,
      dietary_tags: tags,
      is_favorite: textField(formData, "is_favorite") === "true",
    },
  } as const;
}

export async function createNutritionFood(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { profile } = await requireAccount();
  if (!await canAuthorPrivateNutritionContent(profile.role)) {
    return { error: "Food library authoring is limited to approved nutrition professionals." };
  }
  const parsed = parseFood(formData);
  if ("error" in parsed) return { error: parsed.error };
  const supabase = await createClient();
  const { error } = await supabase.from("nutrition_foods").insert({
    owner_id: profile.id,
    ...parsed.data,
  });
  if (error) return { error: "We couldn't save this food entry." };
  revalidatePath("/nutrition-studio");
  return { message: "Food saved to your private library." };
}

export async function updateNutritionFood(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { profile } = await requireAccount();
  if (!await canAuthorPrivateNutritionContent(profile.role)) {
    return { error: "Food library authoring is limited to approved nutrition professionals." };
  }
  const id = textField(formData, "food_id");
  if (!id) return { error: "Choose a food entry to update." };
  const parsed = parseFood(formData);
  if ("error" in parsed) return { error: parsed.error };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("nutrition_foods")
    .update(parsed.data)
    .eq("id", id)
    .eq("owner_id", profile.id)
    .select("id")
    .maybeSingle();
  if (error || !data) return { error: "We couldn't update this food entry." };
  revalidatePath("/nutrition-studio");
  return { message: "Food label saved. Existing recipes keep their saved facts until refreshed." };
}

export async function deleteNutritionFood(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { profile } = await requireAccount();
  const id = textField(formData, "food_id");
  if (!id) return { error: "Choose a food entry to delete." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("nutrition_foods")
    .delete()
    .eq("id", id)
    .eq("owner_id", profile.id)
    .select("id")
    .maybeSingle();
  if (error || !data) return { error: "We couldn't delete this food entry." };
  revalidatePath("/nutrition-studio");
  return { message: "Food removed. Saved recipes retain their ingredient facts." };
}

export async function setNutritionFoodFavorite(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { profile } = await requireAccount();
  if (!await canAuthorPrivateNutritionContent(profile.role)) {
    return { error: "Food library authoring is limited to approved nutrition professionals." };
  }
  const id = textField(formData, "food_id");
  const favorite = textField(formData, "is_favorite") === "true";
  if (!id) return { error: "Choose a food entry." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("nutrition_foods")
    .update({ is_favorite: favorite })
    .eq("id", id)
    .eq("owner_id", profile.id)
    .select("id")
    .maybeSingle();
  if (error || !data) return { error: "We couldn't update this favorite." };
  revalidatePath("/nutrition-studio");
  return { message: favorite ? "Added to favorites." : "Removed from favorites." };
}
