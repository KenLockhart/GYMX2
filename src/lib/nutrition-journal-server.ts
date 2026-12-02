import "server-only";
import {
  collectCompleteNutritionPages,
  collectCompleteNutritionPagesForIdChunks,
  type NutritionPageResponse,
} from "@/lib/nutrition-meal-plans";
import { createClient } from "@/lib/supabase/server";
import {
  easternJournalDay,
  JOURNAL_HISTORY_PAGE_SIZE,
  JOURNAL_MAX_HISTORY_PAGES,
  journalEntryCountsMatch,
  journalDayToken,
  readStableJournalSnapshot,
  type JournalFoodChoice,
  type JournalRecipeChoice,
  type NutritionJournalDay,
  type NutritionJournalEntry,
} from "@/lib/nutrition-journal";

const MAX_LIBRARY_ROWS = 100_000;

async function allRows<T>(
  fetchPage: (from: number, to: number) => PromiseLike<NutritionPageResponse<T>>,
  identity: (row: T) => string,
  maximum = MAX_LIBRARY_ROWS,
): Promise<T[]> {
  return collectCompleteNutritionPages(fetchPage, identity, maximum, 1000);
}

async function optionalOwnSources<T>(load: () => Promise<T[]>): Promise<T[]> {
  try {
    return await load();
  } catch {
    // The diary remains usable if an account cannot read any legacy catalog rows.
    return [];
  }
}

function loadError(message: string): Error {
  return new Error(message);
}

async function currentDayToken(ownerId: string, entryDate: string): Promise<string | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("nutrition_journal_days")
    .select("id,revision")
    .eq("owner_id", ownerId)
    .eq("entry_date", entryDate)
    .maybeSingle();
  if (error) return null;
  if (!data) return journalDayToken(null);
  return journalDayToken(data as Pick<NutritionJournalDay, "id" | "revision">);
}

async function loadTodayEntries(
  ownerId: string,
  entryDate: string,
  day: NutritionJournalDay | null,
): Promise<NutritionJournalEntry[]> {
  const initialToken = journalDayToken(day);
  return readStableJournalSnapshot(
    initialToken,
    async () => {
      if (!day) return [];
      const supabase = await createClient();
      return allRows<NutritionJournalEntry>((from, to) =>
        supabase.from("nutrition_journal_entries")
          .select("id,day_id,owner_id,entry_type,meal_slot,source_food_id,source_recipe_id,amount,amount_unit,water_ml,personal_notes,food_snapshot,recipe_snapshot,created_at", { count: "exact" })
          .eq("owner_id", ownerId).eq("day_id", day.id)
          .order("created_at").order("id").range(from, to),
      (row) => row.id, 200);
    },
    () => currentDayToken(ownerId, entryDate),
  );
}

async function loadHistory(
  ownerId: string,
  today: string,
  requestedPage: number,
) {
  const page = Number.isInteger(requestedPage) && requestedPage >= 0 && requestedPage < JOURNAL_MAX_HISTORY_PAGES
    ? requestedPage
    : 0;
  const offset = page * JOURNAL_HISTORY_PAGE_SIZE;
  const supabase = await createClient();
  const { data, count, error } = await supabase.from("nutrition_journal_days")
    .select("id,owner_id,entry_date,revision,entry_count,hunger,energy,personal_notes,created_at,updated_at", { count: "exact" })
    .eq("owner_id", ownerId)
    .lt("entry_date", today)
    .order("entry_date", { ascending: false }).order("id", { ascending: false })
    .range(offset, offset + JOURNAL_HISTORY_PAGE_SIZE - 1);
  if (error || count === null) throw loadError("Unable to load your private journal history.");
  const total = count ?? 0;
  const expectedRows = Math.max(0, Math.min(JOURNAL_HISTORY_PAGE_SIZE, total - offset));
  const days = (data ?? []) as NutritionJournalDay[];
  if (days.length !== expectedRows) throw loadError("Your journal changed while it was loading. Reload and try again.");
  if (!days.length) return { days, entries: [] as NutritionJournalEntry[], total, page, pageSize: JOURNAL_HISTORY_PAGE_SIZE };

  const dayIds = days.map((day) => day.id);
  const entries = await collectCompleteNutritionPagesForIdChunks(
    dayIds,
    (chunk, from, to) => supabase.from("nutrition_journal_entries")
      .select("id,day_id,owner_id,entry_type,meal_slot,source_food_id,source_recipe_id,amount,amount_unit,water_ml,personal_notes,food_snapshot,recipe_snapshot,created_at", { count: "exact" })
      .eq("owner_id", ownerId).in("day_id", [...chunk])
      .order("day_id").order("created_at").order("id").range(from, to),
    (entry) => entry.id,
    days.length * 200,
    100,
  );
  if (!journalEntryCountsMatch(days, entries)) {
    throw loadError("Your journal changed while it was loading. Reload and try again.");
  }
  const { data: latestDays, count: latestCount, error: latestError } = await supabase.from("nutrition_journal_days")
    .select("id,entry_date,revision", { count: "exact" })
    .eq("owner_id", ownerId).in("id", dayIds)
    .order("entry_date", { ascending: false }).order("id", { ascending: false });
  if (latestError || latestCount !== days.length || !latestDays || latestDays.length !== days.length) {
    throw loadError("Your journal changed while it was loading. Reload and try again.");
  }
  const latestById = new Map(latestDays.map((row) => [row.id, row]));
  for (const day of days) {
    const latest = latestById.get(day.id);
    if (!latest || latest.entry_date !== day.entry_date || latest.revision !== day.revision) {
      throw loadError("Your journal changed while it was loading. Reload and try again.");
    }
  }
  const { count: finalTotal, error: finalCountError } = await supabase.from("nutrition_journal_days")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", ownerId)
    .lt("entry_date", today);
  if (finalCountError || finalTotal !== total) {
    throw loadError("Your journal changed while it was loading. Reload and try again.");
  }
  return { days, entries, total, page, pageSize: JOURNAL_HISTORY_PAGE_SIZE };
}

export async function loadOwnNutritionJournal(ownerId: string, historyPage = 0) {
  const supabase = await createClient();
  const today = easternJournalDay(new Date());
  const [dayResult, foods, recipes, preferences, history] = await Promise.all([
    supabase.from("nutrition_journal_days")
      .select("id,owner_id,entry_date,revision,entry_count,hunger,energy,personal_notes,created_at,updated_at")
      .eq("owner_id", ownerId).eq("entry_date", today).maybeSingle(),
    optionalOwnSources(() => allRows<JournalFoodChoice>((from, to) =>
      supabase.from("nutrition_foods")
        .select("id,name,brand,basis_kind,basis_amount,basis_unit,serving_label,serving_mass_g,serving_volume_ml,nutrients,allergen_statement,dietary_tags", { count: "exact" })
        .eq("owner_id", ownerId).order("name").order("id").range(from, to),
    (row) => row.id)),
    optionalOwnSources(() => allRows<JournalRecipeChoice>((from, to) =>
      supabase.from("nutrition_recipes")
        .select("id,title,servings", { count: "exact" })
        .eq("owner_id", ownerId).order("title").order("id").range(from, to),
    (row) => row.id)),
    supabase.from("nutrition_journal_preferences")
      .select("hide_calorie_amounts").eq("owner_id", ownerId).maybeSingle(),
    loadHistory(ownerId, today, historyPage),
  ]);
  if (dayResult.error) throw loadError("Unable to load today's private journal.");
  if (preferences.error) throw loadError("Unable to load your journal preferences.");
  const day = (dayResult.data ?? null) as NutritionJournalDay | null;
  const entries = await loadTodayEntries(ownerId, today, day);
  if (entries.length !== (day?.entry_count ?? 0)) {
    throw loadError("Your journal changed while it was loading. Reload and try again.");
  }
  const preference = preferences.data as { hide_calorie_amounts: boolean } | null;
  return {
    today,
    day,
    entries,
    foods,
    recipes,
    hideCalorieAmounts: preference?.hide_calorie_amounts ?? false,
    history,
  };
}

