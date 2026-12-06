"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { WHOLE_FOOD_ALLERGENS, WHOLE_FOOD_CATEGORIES } from "@/lib/whole-food-catalog";
import type { ActionState } from "@/lib/types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function positiveInteger(value: string) {
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function reviewedAllergens(formData: FormData): string[] | null {
  const raw = formData.getAll("reviewed_allergen");
  if (raw.some((value) => typeof value !== "string" || !(WHOLE_FOOD_ALLERGENS as readonly string[]).includes(value))) return null;
  return [...new Set(raw as string[])];
}

export async function reviewWholeFoodCatalogEntry(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();
  const decision = text(formData, "decision");
  if (decision !== "approve" && decision !== "reject") return { error: "Choose approve or reject." };
  const approve = decision === "approve";
  const kind = text(formData, "review_kind");
  const allergens = reviewedAllergens(formData);
  const note = text(formData, "note");
  if (!allergens || note.length > 500) return { error: "Check the allergen review and keep the note under 500 characters." };
  if (approve && text(formData, "confirm_review") !== "true") {
    return { error: "Confirm that you reviewed the exact catalog facts before approving." };
  }

  const supabase = await createClient();
  let error: { code?: string } | null = null;
  let data: unknown = null;
  if (kind === "nutritionist_submission") {
    const reviewId = text(formData, "review_id");
    if (!UUID.test(reviewId)) return { error: "The review reference is missing. Reload the queue." };
    ({ data, error } = await supabase.rpc("review_nutritionist_whole_food_submission", {
      p_review_id: reviewId,
      p_approve: approve,
      p_reviewed_allergens: allergens,
      p_note: note,
    }));
  } else if (kind === "usda_import" || kind === "usda_refresh") {
    const foodId = text(formData, "food_id");
    const revision = positiveInteger(text(formData, "expected_revision"));
    const category = text(formData, "category");
    const rawSubcategory = text(formData, "subcategory");
    if (!UUID.test(foodId) || revision === null || !(WHOLE_FOOD_CATEGORIES as readonly string[]).includes(category)) {
      return { error: "The catalog revision or category is invalid. Reload the queue." };
    }
    const subcategory = category === "produce" ? rawSubcategory || null : null;
    if (category === "produce" && subcategory !== "vegetables" && subcategory !== "fruits") {
      return { error: "Choose vegetables or fruits for a produce item." };
    }
    const confirmedSingleIngredient = text(formData, "single_ingredient") === "true";
    if (approve && !confirmedSingleIngredient) {
      return { error: "Confirm that this is one ingredient before approving." };
    }
    ({ data, error } = await supabase.rpc("review_usda_whole_food", {
      p_food_id: foodId,
      p_expected_revision: revision,
      p_approve: approve,
      p_category: category,
      p_subcategory: subcategory,
      p_reviewed_allergens: allergens,
      p_is_single_ingredient_confirmed: confirmedSingleIngredient,
      p_note: note,
    }));
  } else {
    return { error: "This review type is not supported by the catalog queue." };
  }

  if (error) {
    if (error.code === "P0001") return { error: "This catalog revision changed. Reload the queue before reviewing it." };
    if (error.code === "42501") return { error: "Admin review access is required for this catalog item." };
    return { error: "We couldn't save this review. The queue item was not changed." };
  }
  if (approve && (typeof data !== "string" || !UUID.test(data))) {
    return { error: "The review result could not be confirmed. Reload the queue before continuing." };
  }
  if (!approve && data !== null && (typeof data !== "string" || !UUID.test(data))) {
    return { error: "The review result could not be confirmed. Reload the queue before continuing." };
  }

  revalidatePath("/admin/food-catalog");
  revalidatePath("/nutrition-studio");
  return { message: approve ? "Catalog review approved." : "Catalog review rejected." };
}
