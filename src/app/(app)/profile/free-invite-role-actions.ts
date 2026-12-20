"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { submitFreeInviteRoleAddition } from "@/lib/free-invites";
import { NUTRITION_CLASSIFICATIONS, US_STATES } from "@/lib/credentials";
import type { ActionState } from "@/lib/types";

const inviteIdSchema = z.string().uuid();
const nutritionInputSchema = z.object({
  classification: z.enum(NUTRITION_CLASSIFICATIONS.map((item) => item.value) as [string, ...string[]]),
  region: z.enum(US_STATES.map((state) => state.value) as [string, ...string[]]),
});

export async function submitFreeInviteNutritionAddition(
  inviteId: string,
  _state: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (!inviteIdSchema.safeParse(inviteId).success) return { error: "The application could not be found." };
  const parsed = nutritionInputSchema.safeParse({
    classification: formData.get("classification"),
    region: formData.get("region"),
  });
  if (!parsed.success) return { error: "Choose a qualification and US state." };

  const result = await submitFreeInviteRoleAddition({ inviteId, ...parsed.data });
  if (!result.ok) return { error: result.error };
  revalidatePath("/profile");
  revalidatePath("/profile/coach");
  revalidatePath("/admin/credentials");
  return { message: "Application saved for admin review." };
}

export async function requestFreeInviteFitnessAddition(
  inviteId: string,
): Promise<{ error?: string }> {
  if (!inviteIdSchema.safeParse(inviteId).success) return { error: "The application could not be found." };
  const result = await submitFreeInviteRoleAddition({ inviteId });
  if (!result.ok) return { error: result.error };
  revalidatePath("/profile");
  revalidatePath("/profile/coach");
  revalidatePath("/admin/credentials");
  return {};
}
