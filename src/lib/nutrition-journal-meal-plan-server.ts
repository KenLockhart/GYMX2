import "server-only";

import { createClient } from "@/lib/supabase/server";
import {
  parseNutritionJournalMealCompletionRows,
  type NutritionJournalMealSourceKind,
} from "@/lib/nutrition-journal-meal-plan";

type RpcClient = {
  rpc(name: string, args?: Record<string, unknown>): PromiseLike<{
    data: unknown;
    error: { code?: string; message?: string } | null;
  }>;
};

export async function loadMyNutritionJournalMealCompletions(input: {
  sourceKind: NutritionJournalMealSourceKind;
  sourceId: string;
  sourceRevision?: number;
}): Promise<string[]> {
  const client = await createClient() as unknown as RpcClient;
  const { data, error } = await client.rpc("list_my_nutrition_plan_meal_completions", {
    p_source_kind: input.sourceKind,
    p_source_id: input.sourceId,
    p_source_revision: input.sourceRevision ?? null,
  });
  if (error) throw new Error("El estado de las comidas no está disponible. Recarga e inténtalo de nuevo.");
  const keys = parseNutritionJournalMealCompletionRows(data);
  if (!keys) throw new Error("El estado de las comidas no está disponible. Recarga e inténtalo de nuevo.");
  return keys;
}
