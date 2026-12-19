"use server";

import { revalidatePath } from "next/cache";
import { requireAccount, requireAuthenticatedAccount } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "@/lib/types";
import {
  isNutritionJournalPlanMealSlot,
  type NutritionJournalMealSourceKind,
} from "@/lib/nutrition-journal-meal-plan";

type RpcClient = {
  rpc(name: string, args?: Record<string, unknown>): PromiseLike<{
    data: unknown;
    error: { code?: string; message?: string } | null;
  }>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function validEntryDate(value: FormDataEntryValue | null): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + "T00:00:00.000Z");
  if (Number(value.slice(0, 4)) < 1 || Number.isNaN(date.getTime()) ||
      date.toISOString().slice(0, 10) !== value) return null;
  return value;
}

function positiveInteger(value: FormDataEntryValue | null): number | null {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function actionError(code?: string): ActionState {
  if (code === "40001") return { error: "plan_changed" };
  if (code === "42501") return { error: "unavailable" };
  if (code === "P0002") return { error: "not_found" };
  if (code === "54000") return { error: "journal_limit" };
  if (code === "22023") return { error: "today_only" };
  return { error: "save_failed" };
}

function isCompletionResult(value: unknown): value is { created: boolean } {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    typeof (value as Record<string, unknown>).created === "boolean";
}

export async function markNutritionPlanMealEaten(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const sourceKind = formData.get("source_kind");
  const sourceId = formData.get("source_id");
  const sourceMealIdValue = formData.get("source_meal_id");
  const sourceMealId = typeof sourceMealIdValue === "string" && UUID.test(sourceMealIdValue)
    ? sourceMealIdValue
    : null;
  const sourceRevision = formData.get("source_revision");
  const entryDate = validEntryDate(formData.get("entry_date"));
  const dayIndex = positiveInteger(formData.get("day_index"));
  const mealSlot = formData.get("meal_slot");
  const mealPosition = positiveInteger(formData.get("meal_position"));
  const revision = sourceRevision === "" || sourceRevision === null
    ? null
    : positiveInteger(sourceRevision);

  if (entryDate === null ||
      (sourceKind !== "assigned" && sourceKind !== "personal") ||
      typeof sourceId !== "string" || !UUID.test(sourceId) ||
      (sourceKind === "personal" && sourceMealId === null) ||
      (sourceKind === "assigned" && sourceMealIdValue !== null && sourceMealIdValue !== "") ||
      !isNutritionJournalPlanMealSlot(mealSlot) || dayIndex === null || mealPosition === null ||
      (sourceKind === "personal" && revision === null) ||
      (sourceKind === "assigned" && revision !== null)) {
    return { error: "invalid_meal" };
  }

  const source = sourceKind as NutritionJournalMealSourceKind;
  if (source === "assigned") await requireAccount();
  else await requireAuthenticatedAccount();

  const client = await createClient() as unknown as RpcClient;
  const { data, error } = await client.rpc("mark_my_nutrition_plan_meal_eaten", {
    p_source_kind: source,
    p_source_id: sourceId,
    p_source_meal_id: source === "personal" ? sourceMealId : null,
    p_source_revision: revision,
    p_entry_date: entryDate,
    p_day_index: dayIndex,
    p_meal_slot: mealSlot,
    p_meal_position: mealPosition,
  });
  if (error) return actionError(error.code);

  const result = Array.isArray(data) ? data[0] : data;
  if (!isCompletionResult(result)) return actionError();

  revalidatePath("/nutrition-journal");
  revalidatePath(source === "assigned"
    ? `/assigned-meal-plans/${sourceId}`
    : `/nutrition-meal-plans/${sourceId}`);
  return {
    message: result.created ? "meal_logged" : "meal_already_logged",
  };
}
