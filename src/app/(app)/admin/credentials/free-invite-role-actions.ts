"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { reviewFreeInviteRoleAddition } from "@/lib/free-invites";

const reviewSchema = z.object({
  inviteId: z.string().uuid(),
  approve: z.boolean(),
  reviewNote: z.string().trim().max(500).optional(),
});

export async function reviewFreeInviteFitnessAddition(input: unknown): Promise<{ error?: string }> {
  await requireAdmin();
  const parsed = reviewSchema.safeParse(input);
  if (!parsed.success) return { error: "Check the review details and try again." };
  if (!parsed.data.approve && !parsed.data.reviewNote?.trim()) {
    return { error: "Add a note explaining why this request was declined." };
  }
  const result = await reviewFreeInviteRoleAddition(parsed.data);
  if (!result.ok) return { error: result.error };
  revalidatePath("/admin/credentials");
  revalidatePath("/profile");
  revalidatePath("/profile/coach");
  revalidatePath("/coaches");
  return {};
}
