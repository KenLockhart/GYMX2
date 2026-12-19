"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAccount, requireAuthenticatedAccount } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

const SHARING_PATH = "/nutrition-journal/sharing";
const REVIEW_PATH = "/nutrition-journal/shared";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const REACTIONS = new Set(["", "💚", "👏", "💪", "✨"]);

export async function saveNutritionJournalSharingChoice(formData: FormData) {
  const account = await requireAuthenticatedAccount();
  if (account.profile.role !== "member") redirect("/dashboard");

  const professionalId = formData.get("professional_id");
  const share = formData.get("share");
  if (typeof professionalId !== "string" || !UUID.test(professionalId) ||
      (share !== "true" && share !== "false")) {
    redirect(SHARING_PATH + "?error=invalid");
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("set_my_nutrition_journal_sharing_consent", {
    p_professional_id: professionalId,
    p_share: share === "true",
  });
  if (error) redirect(SHARING_PATH + "?error=save");

  revalidatePath(SHARING_PATH);
  revalidatePath(REVIEW_PATH);
  redirect(SHARING_PATH + "?updated=" + (share === "true" ? "yes" : "no"));
}

export async function saveSharedNutritionJournalFeedback(formData: FormData) {
  const account = await requireAccount();
  if (account.profile.role !== "coach") redirect("/dashboard");

  const memberId = formData.get("member_id");
  const entryDate = formData.get("entry_date");
  const reaction = formData.get("reaction");
  const note = formData.get("day_note");
  if (typeof memberId !== "string" || !UUID.test(memberId) ||
      typeof entryDate !== "string" || !DAY.test(entryDate) ||
      typeof reaction !== "string" || !REACTIONS.has(reaction) ||
      typeof note !== "string" || note.trim().length > 300) {
    redirect(REVIEW_PATH + "?error=invalid");
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("save_shared_nutrition_journal_day_feedback", {
    p_member_id: memberId,
    p_entry_date: entryDate,
    p_reaction: reaction,
    p_day_note: note.trim(),
  });
  if (error) redirect(REVIEW_PATH + "?member=" + encodeURIComponent(memberId) + "&error=save");

  revalidatePath(REVIEW_PATH);
  revalidatePath(SHARING_PATH);
  redirect(REVIEW_PATH + "?member=" + encodeURIComponent(memberId) + "&updated=saved");
}
