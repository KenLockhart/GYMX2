"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAccount } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

const REMINDERS_PATH = "/nutrition-journal/reminders";

export async function saveNutritionJournalReminderPreference(formData: FormData) {
  const account = await requireAccount();
  if (account.profile.role !== "member") redirect("/dashboard");

  const rawEnabled = formData.get("enabled");
  if (rawEnabled !== "true" && rawEnabled !== "false") {
    redirect(REMINDERS_PATH + "?error=invalid");
  }

  const enabled = rawEnabled === "true";
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_nutrition_journal_daily_reminder", {
    p_enabled: enabled,
  });
  if (error) redirect(REMINDERS_PATH + "?error=save");

  revalidatePath(REMINDERS_PATH);
  redirect(REMINDERS_PATH + "?updated=" + (enabled ? "enabled" : "disabled"));
}