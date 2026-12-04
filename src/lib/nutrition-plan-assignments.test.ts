import { describe, expect, it } from "vitest";
import {
  collectCompleteNutritionPages,
  parseNutritionPlanTemplateSnapshot,
  parseNutritionTemplateAuthoringAccess,
  templateAccessState,
} from "@/lib/nutrition-plan-assignments";

function snapshot() {
  return {
    title: "Weeknight basics",
    duration_days: 1,
    source_plan_id: "must-not-leak",
    days: [{
      day_index: 1,
      day_type: "rest",
      meals: [{
        slot: "breakfast",
        position: 1,
        portions: 1,
        private_meal_id: "must-not-leak",
        recipe: {
          title: "Oats",
          description: "",
          instructions: "Stir together",
          servings: 1,
          prep_minutes: null,
          cook_minutes: null,
          dietary_tags: [],
          allergen_statement: "",
          recipe_id: "must-not-leak",
        },
        ingredients: [{
          amount: 50,
          amount_unit: "g",
          food_name: "Oats",
          food_brand: "",
          source_food_id: "must-not-leak",
          facts: {
            basis_kind: "per_100g",
            basis_amount: 100,
            basis_unit: "g",
            serving_mass_g: null,
            serving_volume_ml: null,
            nutrients: { energy_kcal: null, protein_g: 13 },
            allergen_statement: "May contain gluten",
            dietary_tags: ["plant_based"],
            food_id: "must-not-leak",
          },
        }],
      }],
    }],
  };
}

describe("nutrition plan assignment DTOs", () => {
  it("accepts only the closed authoring access states and fails closed otherwise", () => {
    expect(parseNutritionTemplateAuthoringAccess("approved")).toBe("approved");
    expect(parseNutritionTemplateAuthoringAccess("test_only")).toBe("test_only");
    expect(parseNutritionTemplateAuthoringAccess("none")).toBe("none");
    expect(parseNutritionTemplateAuthoringAccess("admin")).toBe("none");
    expect(parseNutritionTemplateAuthoringAccess(null)).toBe("none");
  });

  it("parses complete snapshots and strips every unexpected source identifier", () => {
    const parsed = parseNutritionPlanTemplateSnapshot(snapshot());
    expect(parsed).not.toBeNull();
    expect(parsed?.days[0].meals[0].ingredients[0].facts.nutrients).toEqual({
      energy_kcal: null,
      protein_g: 13,
    });
    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toContain("must-not-leak");
    expect(serialized).not.toContain("source_plan_id");
    expect(serialized).not.toContain("source_food_id");
  });

  it("fails closed on a missing day, an invalid meal, or a malformed nutrient value", () => {
    const missingDay = snapshot();
    missingDay.days = [];
    expect(parseNutritionPlanTemplateSnapshot(missingDay)).toBeNull();

    const invalidMeal = snapshot();
    invalidMeal.days[0].meals[0].slot = "unknown";
    expect(parseNutritionPlanTemplateSnapshot(invalidMeal)).toBeNull();

    const invalidFacts = JSON.parse(JSON.stringify(snapshot())) as unknown as {
      days: Array<{
        meals: Array<{
          ingredients: Array<{ facts: { nutrients: Record<string, unknown> } }>;
        }>;
      }>;
    };
    invalidFacts.days[0].meals[0].ingredients[0].facts.nutrients.energy_kcal = "unknown";
    expect(parseNutritionPlanTemplateSnapshot(invalidFacts)).toBeNull();
  });

  it("rejects content beyond complete-read limits instead of truncating it", () => {
    const oversized = snapshot();
    oversized.days[0].meals[0].recipe.instructions = "x".repeat(1_050_000);
    expect(parseNutritionPlanTemplateSnapshot(oversized)).toBeNull();

    const tooManyMeals = snapshot();
    tooManyMeals.days[0].meals = Array.from({ length: 1001 }, (_, position) => ({
      ...snapshot().days[0].meals[0], position: position + 1,
    }));
    expect(parseNutritionPlanTemplateSnapshot(tooManyMeals)).toBeNull();
  });

  it("keeps recall, country, and current membership as separate gates", () => {
    expect(templateAccessState({ recalled: true, country: "US" })).toBe("recalled");
    expect(templateAccessState({ recalled: false, country: null })).toBe("country_required");
    expect(templateAccessState({ recalled: false, country: "unknown" })).toBe("country_unavailable");
    expect(templateAccessState({ recalled: false, country: "other" })).toBe("country_unavailable");
    expect(templateAccessState({ recalled: false, country: "US" })).toBe("available");
    expect(templateAccessState({ recalled: false, country: "US", membershipRequired: true })).toBe("membership_required");
  });

  it("collects every stable page and rejects malformed, duplicated, or over-limit result sets", async () => {
    const rows = Array.from({ length: 3 }, (_, index) => ({ id: `row-${index + 1}`, total_count: 3 }));
    const calls: number[] = [];
    const result = await collectCompleteNutritionPages({
      pageSize: 2, maximum: 10, label: "fixture",
      fetchPage: async (offset, limit) => {
        calls.push(offset);
        return rows.slice(offset, offset + limit);
      },
      parse: (row) => {
        if (!row || typeof row !== "object" || !("id" in row) || typeof row.id !== "string" ||
            !("total_count" in row) || typeof row.total_count !== "number") return null;
        return { id: row.id, total_count: row.total_count };
      },
      identity: (row) => row.id,
    });
    expect(result.map((row) => row.id)).toEqual(["row-1", "row-2", "row-3"]);
    expect(calls).toEqual([0, 2]);

    await expect(collectCompleteNutritionPages({
      pageSize: 2, maximum: 10, label: "fixture",
      fetchPage: async () => [{ total_count: 1 }],
      parse: (row) => row && typeof row === "object" && "id" in row && typeof row.id === "string" &&
          "total_count" in row && typeof row.total_count === "number"
        ? { id: row.id, total_count: row.total_count }
        : null,
      identity: (row) => row.id,
    })).rejects.toThrow("fixture are unavailable");

    await expect(collectCompleteNutritionPages({
      pageSize: 2, maximum: 10, label: "fixture",
      fetchPage: async () => [{ id: "same", total_count: 2 }, { id: "same", total_count: 2 }],
      parse: (row) => row && typeof row === "object" && "id" in row && "total_count" in row
        ? { id: String(row.id), total_count: Number(row.total_count) }
        : null,
      identity: (row) => row.id,
    })).rejects.toThrow("fixture are unavailable");

    await expect(collectCompleteNutritionPages({
      pageSize: 100, maximum: 1000, label: "fixture",
      fetchPage: async (offset, limit) => Array.from({ length: Math.min(limit, 1001 - offset) }, (_, index) => ({
        id: `row-${offset + index}`, total_count: 1001,
      })),
      parse: (row) => row && typeof row === "object" && "id" in row && "total_count" in row
        ? { id: String(row.id), total_count: Number(row.total_count) }
        : null,
      identity: (row) => row.id,
    })).rejects.toThrow("exceed the complete-read limit");
  });
});
