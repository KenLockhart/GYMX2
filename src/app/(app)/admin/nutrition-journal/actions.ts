"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import {
  parseNutritionJournalPhotoQuotaLimit,
} from "@/lib/nutrition-journal-photo";
import { saveNutritionJournalPhotoQuotaSettings } from "@/lib/nutrition-journal-photo-server";

export async function saveNutritionJournalPhotoQuotaAction(formData: FormData): Promise<never> {
  const account = await requireAdmin();
  const basicWeeklyLimit = parseNutritionJournalPhotoQuotaLimit(formData.get("basic_weekly_limit"));
  const premiumDailyLimit = parseNutritionJournalPhotoQuotaLimit(formData.get("premium_daily_limit"));
  if (basicWeeklyLimit === null || premiumDailyLimit === null) {
    redirect("/admin/nutrition-journal?status=invalid");
  }

  let saved = false;
  try {
    saved = await saveNutritionJournalPhotoQuotaSettings({
      basicWeeklyLimit,
      premiumDailyLimit,
      adminId: account.profile.id,
    });
  } catch {
    saved = false;
  }
  if (!saved) redirect("/admin/nutrition-journal?status=error");

  revalidatePath("/admin/nutrition-journal");
  redirect("/admin/nutrition-journal?status=saved");
}
