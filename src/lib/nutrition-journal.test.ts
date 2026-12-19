import { describe, expect, it } from "vitest";
import { nutritionJournalCopy } from "@/lib/nutrition-journal-copy";
import { collectCompleteNutritionPages } from "@/lib/nutrition-meal-plans";
import {
  calculateJournalEntryNutrition,
  easternJournalDay,
  formatJournalNutrientAmount,
  formatJournalQuantity,
  isCurrentJournalDay,
  journalEditorIdentity,
  journalEntryHasConvertiblePortion,
  journalEntryIsPlainText,
  journalEntryCountsMatch,
  journalHideCaloriesPreference,
  journalPageCount,
  journalPageIndex,
  JOURNAL_MAX_WATER_ML,
  readStableJournalSnapshot,
  sumJournalNutrition,
  totalJournalWaterMl,
  waterToMillilitres,
  type NutritionJournalEntry,
} from "@/lib/nutrition-journal";

const manualEntry = (changes: Partial<NutritionJournalEntry> = {}): NutritionJournalEntry => ({
  id: "00000000-0000-4000-8000-000000000001",
  day_id: "00000000-0000-4000-8000-000000000002",
  owner_id: "00000000-0000-4000-8000-000000000003",
  entry_type: "manual_food",
  meal_slot: "snack",
  source_food_id: null,
  source_recipe_id: null,
  amount: 50,
  amount_unit: "g",
  water_ml: null,
  personal_notes: "",
  food_snapshot: {
    foodId: null,
    name: "Oats entered in diary",
    brand: "",
    basis: "per_100g",
    basisAmount: 100,
    basisUnit: "g",
    servingMassG: null,
    servingVolumeMl: null,
    nutrients: { energy_kcal: 380, protein_g: 10, carbohydrate_g: null },
    allergenStatement: "Unknown",
    dietaryTags: [],
  },
  recipe_snapshot: null,
  created_at: "2026-12-02T17:00:00.000Z",
  ...changes,
});

describe("private nutrition journal helpers", () => {
  it("uses America/New_York for date changes, including DST boundaries", () => {
    expect(easternJournalDay(new Date("2026-03-08T04:59:59.000Z"))).toBe("2026-03-07");
    expect(easternJournalDay(new Date("2026-03-08T05:00:00.000Z"))).toBe("2026-03-08");
    expect(easternJournalDay(new Date("2026-11-01T04:59:59.000Z"))).toBe("2026-11-01");
    expect(easternJournalDay(new Date("2026-11-02T04:59:59.000Z"))).toBe("2026-11-01");
    expect(isCurrentJournalDay("2026-11-02", new Date("2026-11-02T05:00:00.000Z"))).toBe(true);
    expect(isCurrentJournalDay("2026-11-01", new Date("2026-11-02T05:00:00.000Z"))).toBe(false);
  });

  it("converts metric and U.S. water measures to canonical millilitres and enforces the entry cap", () => {
    expect(waterToMillilitres("0.75", "L")).toBe(750);
    expect(waterToMillilitres("250", "mL")).toBe(250);
    expect(waterToMillilitres("1", "cup_us")).toBeCloseTo(236.5882365);
    expect(waterToMillilitres("1", "cup_label")).toBe(240);
    expect(waterToMillilitres("1", "fl_oz")).toBeCloseTo(236.5882365 / 8);
    expect(waterToMillilitres("11", "L")).toBeNull();
    expect(waterToMillilitres("1", "cup")).toBeNull();
    expect(waterToMillilitres("0", "mL")).toBeNull();
    expect(JOURNAL_MAX_WATER_ML).toBe(10_000);
  });

  it("calculates manual label amounts from a stored snapshot and preserves unknown values", () => {
    const totals = calculateJournalEntryNutrition(manualEntry());
    expect(totals?.energy_kcal).toEqual({ amount: 190, complete: true });
    expect(totals?.protein_g).toEqual({ amount: 5, complete: true });
    expect(totals?.carbohydrate_g).toEqual({ amount: null, complete: false });
    expect(sumJournalNutrition([manualEntry()]).carbohydrate_g).toEqual({ amount: null, complete: false });
  });

  it("recognizes text-only entries without exposing their internal serving amount", () => {
    const textEntry = manualEntry({
      amount: 1,
      amount_unit: "serving",
      food_snapshot: {
        ...manualEntry().food_snapshot!,
        nutrients: {},
        textOnly: true,
      },
    });
    expect(journalEntryIsPlainText(textEntry)).toBe(true);
    expect(journalEntryIsPlainText(manualEntry())).toBe(false);
    expect(journalEntryIsPlainText(manualEntry({ entry_type: "food" }))).toBe(false);
  });

  it("hides calorie amounts by default while retaining saved visibility choices", () => {
    expect(journalHideCaloriesPreference(undefined)).toBe(true);
    expect(journalHideCaloriesPreference(null)).toBe(true);
    expect(journalHideCaloriesPreference(true)).toBe(true);
    expect(journalHideCaloriesPreference(false)).toBe(false);
  });

  it("does not convert incompatible units using an assumed density", () => {
    const entry = manualEntry({ amount: 200, amount_unit: "ml" });
    expect(calculateJournalEntryNutrition(entry)?.energy_kcal).toEqual({ amount: null, complete: false });
    expect(journalEntryHasConvertiblePortion(entry)).toBe(false);
    expect(journalEntryHasConvertiblePortion(manualEntry())).toBe(true);
    expect(journalEntryHasConvertiblePortion(manualEntry({
      amount: 1,
      amount_unit: "ml",
      food_snapshot: {
        ...manualEntry().food_snapshot!,
        servingMassG: 240,
        servingVolumeMl: 240,
      },
    }))).toBe(true);
  });

  it("sums water snapshots without reading any aggregate tracking data", () => {
    const entries = [
      manualEntry({ entry_type: "water", water_ml: 250, amount: null, amount_unit: null, food_snapshot: null, meal_slot: null }),
      manualEntry({ entry_type: "water", water_ml: 750, amount: null, amount_unit: null, food_snapshot: null, meal_slot: null }),
      manualEntry({ entry_type: "manual_food", water_ml: null }),
    ];
    expect(totalJournalWaterMl(entries)).toBe(1000);
  });

  it("preserves small supported entry quantities in UI formatting", () => {
    expect(formatJournalQuantity(0.0001, "g")).toBe("0.0001 g");
    expect(formatJournalQuantity(0.00011, "mL")).toBe("0.00011 mL");
    expect(formatJournalQuantity(250, "mL")).toBe("250 mL");
  });

  it("uses neutral localized no-data labels and marks calculated nutrient amounts as approximate", () => {
    expect(formatJournalNutrientAmount(184, "kcal", true)).toBe("Hidden");
    expect(formatJournalNutrientAmount(184, "kcal", false)).toBe("184 kcal");
    expect(formatJournalNutrientAmount(null, "kcal", false)).toBe("No data");
    expect(formatJournalNutrientAmount(null, "kcal", false, {
      noDataLabel: nutritionJournalCopy.es.noData,
    })).toBe("Sin datos");
    expect(formatJournalNutrientAmount(184, "kcal", false, {
      locale: nutritionJournalCopy.en.dateLocale,
      aboutLabel: nutritionJournalCopy.en.about,
      approximate: true,
    })).toBe("About 184 kcal");
    expect(formatJournalNutrientAmount(184, "kcal", false, {
      locale: nutritionJournalCopy.es.dateLocale,
      aboutLabel: nutritionJournalCopy.es.about,
      approximate: true,
    })).toBe("Aprox. 184 kcal");
  });

  it("treats note-only and emptied days as complete zero-entry history days", () => {
    expect(journalEntryCountsMatch([
      { id: "notes", entry_count: 0 },
      { id: "last-entry-removed", entry_count: 0 },
    ], [])).toBe(true);
    expect(journalEntryCountsMatch([{ id: "expected-one", entry_count: 1 }], [])).toBe(false);
    expect(journalEntryCountsMatch([{ id: "with-entry", entry_count: 1 }], [{ day_id: "with-entry" }])).toBe(true);
  });

  it("matches a fully loaded day with more than the former 200-entry cap", () => {
    const entries = Array.from({ length: 201 }, () => ({ day_id: "large-day" }));
    expect(journalEntryCountsMatch([{ id: "large-day", entry_count: 201 }], entries)).toBe(true);
  });

  it("normalizes bounded entry-page navigation without imposing a total-row cap", () => {
    expect(journalPageCount(0)).toBe(1);
    expect(journalPageCount(201)).toBe(3);
    expect(journalPageIndex(2, 201)).toBe(2);
    expect(journalPageIndex(3, 201)).toBe(0);
    expect(journalPageIndex("-1", 201)).toBe(0);
    expect(journalPageIndex("500000", 100_000_000)).toBe(500000);
  });

  it("refuses a mixed today snapshot when the parent revision changes during the read", async () => {
    await expect(readStableJournalSnapshot(
      "day:7",
      async () => [manualEntry()],
      async () => "day:8",
    )).rejects.toThrow(/changed while it was loading/i);
  });

  it("collects a complete history page that exceeds the API's 1,000-row limit", async () => {
    const entries = Array.from({ length: 1001 }, (_, index) => ({
      id: `journal-${String(index).padStart(4, "0")}`,
      day_id: `day-${Math.floor(index / 167)}`,
    }));
    const result = await collectCompleteNutritionPages(
      async (from, to) => ({ data: entries.slice(from, to + 1), count: entries.length, error: null }),
      (entry) => entry.id,
      2_000,
      1000,
    );
    expect(result).toHaveLength(1001);
    expect(new Set(result.map((entry) => entry.id)).size).toBe(1001);
  });

  it("remounts uncontrolled editors when owner, Eastern day, revision, history page, or preference changes", () => {
    const base = { ownerId: "owner-a", today: "2026-11-01", dayId: "day-a", revision: 4, historyPage: 0, todayEntryPage: 0, historyEntryPage: 0, hideCalorieAmounts: false };
    const identity = journalEditorIdentity(base);
    expect(journalEditorIdentity({ ...base, ownerId: "owner-b" })).not.toBe(identity);
    expect(journalEditorIdentity({ ...base, today: "2026-11-02" })).not.toBe(identity);
    expect(journalEditorIdentity({ ...base, revision: 5 })).not.toBe(identity);
    expect(journalEditorIdentity({ ...base, historyPage: 1 })).not.toBe(identity);
    expect(journalEditorIdentity({ ...base, todayEntryPage: 1 })).not.toBe(identity);
    expect(journalEditorIdentity({ ...base, historyEntryPage: 1 })).not.toBe(identity);
    expect(journalEditorIdentity({ ...base, hideCalorieAmounts: true })).not.toBe(identity);
  });
});
