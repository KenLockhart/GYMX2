"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireCoach } from "@/lib/auth";
import { NUTRITION_CLASSIFICATIONS, US_STATES } from "@/lib/credentials";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "@/lib/types";

const applicationSchema = z.object({
  classification: z.enum(NUTRITION_CLASSIFICATIONS.map((item) => item.value) as [string, ...string[]]),
  region: z.enum(US_STATES.map((state) => state.value) as [string, ...string[]]),
});

export async function applyForNutritionEducation(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireCoach();
  const parsed = applicationSchema.safeParse({
    classification: formData.get("classification"),
    region: formData.get("region"),
  });
  if (!parsed.success) return { error: "Choose a qualification and US state." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("apply_for_nutrition_education", {
    p_classification: parsed.data.classification,
    p_region: parsed.data.region,
  });
  if (error)
    return { error: error.code === "42501" ? "Coach access required." : "We couldn't save the application." };

  revalidatePath("/nutrition");
  revalidatePath("/admin/credentials");
  revalidatePath("/", "layout");
  return { message: "Application saved for admin review." };
}
