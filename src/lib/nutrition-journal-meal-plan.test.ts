import { describe, expect, it } from "vitest";
import {
  isNutritionJournalPlanMealSlot,
  nutritionJournalMealOccurrenceKey,
  nutritionJournalPlanMealSlotLabel,
  parseNutritionJournalMealCompletionRows,
} from "./nutrition-journal-meal-plan";
import { nutritionJournalMealPlanCopy } from "./nutrition-journal-meal-plan-copy";

describe("nutrition journal meal plan helpers", () => {
  it("uses stable meal occurrence keys independent of display language", () => {
    const meal = { dayIndex: 2, mealSlot: "post_workout" as const, mealPosition: 3 };
    expect(nutritionJournalMealOccurrenceKey(meal)).toBe("2:post_workout:3");
    expect(nutritionJournalPlanMealSlotLabel(meal.mealSlot)).toBe("Post-workout");
    expect(nutritionJournalPlanMealSlotLabel(meal.mealSlot, "es-MX")).toBe("Después de entrenar");
  });

  it("parses valid current-day completions and removes duplicate keys", () => {
    expect(parseNutritionJournalMealCompletionRows([
      { day_index: 1, meal_slot: "lunch", meal_position: 1 },
      { day_index: 1, meal_slot: "lunch", meal_position: 1 },
      { day_index: 2, meal_slot: "snack", meal_position: 2 },
    ])).toEqual(["1:lunch:1", "2:snack:2"]);
  });

  it.each([
    null,
    [{ day_index: 0, meal_slot: "lunch", meal_position: 1 }],
    [{ day_index: 1, meal_slot: "water", meal_position: 1 }],
    [{ day_index: 1, meal_slot: "lunch", meal_position: 0 }],
  ])("rejects malformed completion rows (%j)", (rows) => {
    expect(parseNutritionJournalMealCompletionRows(rows)).toBeNull();
  });

  it("accepts only plan meal slots", () => {
    expect(isNutritionJournalPlanMealSlot("pre_workout")).toBe(true);
    expect(isNutritionJournalPlanMealSlot("water")).toBe(false);
  });

  it("selects feature-local visible copy for English by default and Spanish at runtime", () => {
    expect(nutritionJournalMealPlanCopy("en-US").eaten).toBe("Ate it");
    expect(nutritionJournalMealPlanCopy("fr").eaten).toBe("Ate it");
    expect(nutritionJournalMealPlanCopy("es-MX").eaten).toBe("Lo comí");
    expect(nutritionJournalMealPlanCopy("es-MX").other).toContain("diario");
  });
});
