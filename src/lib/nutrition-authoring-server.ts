import "server-only";

import { createClient } from "@/lib/supabase/server";
import { hasNutritionAuthoringAccess } from "@/lib/nutrition-authoring";

export async function canAuthorPrivateNutritionContent(role: string): Promise<boolean> {
  if (role !== "coach") return false;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("can_author_private_nutrition_content");
  return hasNutritionAuthoringAccess(role, data, Boolean(error));
}
