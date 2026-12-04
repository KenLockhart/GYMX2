"use server";

import { revalidatePath } from "next/cache";
import { setMyNutritionResourceCountry } from "@/lib/nutrition-plan-assignments-server";
import { requireAccount } from "@/lib/auth";
import type { ActionState } from "@/lib/types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function declareNutritionResourceCountryAction(
  assignmentId: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const country = formData.get("country");
  if (!UUID.test(assignmentId) || (country !== "US" && country !== "other")) {
    return { error: "Choose one of the available country options." };
  }

  await requireAccount();

  try {
    await setMyNutritionResourceCountry(country);
  } catch {
    return { error: "Your country choice could not be saved. Refresh and try again." };
  }
  revalidatePath("/assigned-meal-plans");
  revalidatePath(`/assigned-meal-plans/${assignmentId}`);
  return { message: "Your availability choice was saved." };
}
