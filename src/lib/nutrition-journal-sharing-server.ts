import "server-only";

import { currentNutritionJournalWeekStart, formatNutritionJournalWeek, isNutritionJournalShareUuid, nutritionJournalWeekEnd } from "@/lib/nutrition-journal-sharing";
import type { NutritionJournalSharingLocale } from "@/lib/nutrition-journal-sharing-copy";
import { createClient } from "@/lib/supabase/server";

export type NutritionJournalSharingChoice = {
  professional_id: string;
  professional_name: string;
  professional_kind: "coach" | "nutritionist" | "joint";
  consent_status: "pending" | "yes" | "no" | "revoked";
  eligible: boolean;
};

export type NutritionJournalShareFeedback = {
  professional_id: string;
  professional_name: string;
  entry_date: string;
  reaction: string | null;
  day_note: string;
};

export type SharedNutritionJournalMember = {
  member_id: string;
  member_name: string;
};

export type SharedNutritionJournalItem = {
  kind: "food" | "recipe";
  name: string;
  mealSlot: "breakfast" | "lunch" | "dinner" | "snack" | null;
  amount: number | null;
  amountUnit: "g" | "ml" | "serving" | null;
};

export type SharedNutritionJournalDay = {
  entry_date: string;
  logged_entry_count: number;
  items: SharedNutritionJournalItem[];
  water_ml: number;
  reaction: string | null;
  day_note: string | null;
};

function failedRead(message: string): Error {
  return new Error(message);
}

export async function loadMyNutritionJournalSharing() {
  const supabase = await createClient();
  const [choicesResult, feedbackResult] = await Promise.all([
    supabase.rpc("list_my_nutrition_journal_sharing_choices"),
    supabase.rpc("list_my_nutrition_journal_share_feedback"),
  ]);
  if (choicesResult.error || feedbackResult.error) {
    throw failedRead("Could not load nutrition journal sharing settings.");
  }

  return {
    choices: (choicesResult.data ?? []) as NutritionJournalSharingChoice[],
    feedback: (feedbackResult.data ?? []) as NutritionJournalShareFeedback[],
    weekStart: currentNutritionJournalWeekStart(),
    weekEnd: nutritionJournalWeekEnd(currentNutritionJournalWeekStart()),
  };
}

export async function loadSharedNutritionJournalReview(
  requestedMemberId: unknown,
  locale: NutritionJournalSharingLocale,
) {
  const supabase = await createClient();
  const { data: memberData, error: membersError } = await supabase.rpc(
    "list_shared_nutrition_journal_members",
  );
  if (membersError) throw failedRead("Could not load shared journal members.");

  const members = (memberData ?? []) as SharedNutritionJournalMember[];
  const selectedMember = members.find((member) => member.member_id === requestedMemberId)
    ?? members[0]
    ?? null;
  let days: SharedNutritionJournalDay[] = [];
  if (selectedMember && isNutritionJournalShareUuid(selectedMember.member_id)) {
    const { data, error } = await supabase.rpc("get_shared_nutrition_journal_current_week", {
      p_member_id: selectedMember.member_id,
    });
    if (error) throw failedRead("Could not load the shared journal summary.");
    days = (data ?? []) as SharedNutritionJournalDay[];
  }

  const weekStart = currentNutritionJournalWeekStart();
  return {
    members,
    selectedMember,
    days,
    weekStart,
    weekEnd: nutritionJournalWeekEnd(weekStart),
    weekLabel: formatNutritionJournalWeek(weekStart, locale),
  };
}
