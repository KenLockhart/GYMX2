import { describe, expect, it } from "vitest";
import { formatNutrientAmount, NUTRIENTS, type NutrientValues } from "@/lib/nutrition-studio";
import type { NutritionTemplateMeal } from "@/lib/nutrition-plan-assignments";
import { nutritionForTemplateMeal } from "@/lib/nutrition-plan-template-view";

function meal(nutrients: NutrientValues, amountUnit: "g" | "ml" | "serving" = "g"): NutritionTemplateMeal {
  return {
    slot: "lunch",
    position: 1,
    portions: 2,
    recipe: {
      title: "Test meal",
      description: "",
      instructions: "",
      servings: 2,
      prep_minutes: null,
      cook_minutes: null,
      dietary_tags: [],
      allergen_statement: "",
    },
    ingredients: [{
      amount: 100,
      amount_unit: amountUnit,
      food_name: "Test food",
      food_brand: "",
      facts: {
        basis_kind: "per_100g",
        basis_amount: 100,
        basis_unit: "g",
        nutrients,
      },
    }],
  };
}

describe("template nutrition display", () => {
  it("keeps a known zero distinct from an unknown saved nutrient", () => {
    const knownZeros = Object.fromEntries(NUTRIENTS.map(({ key }) => [key, 0])) as NutrientValues;
    const known = nutritionForTemplateMeal(meal(knownZeros)).energy_kcal;
    expect(known).toEqual({ amount: 0, complete: true });
    expect(formatNutrientAmount(known.complete ? known.amount : null, "kcal")).toBe("0 kcal");

    const unknown = nutritionForTemplateMeal(meal({ energy_kcal: null })).energy_kcal;
    expect(unknown).toEqual({ amount: null, complete: false });
    expect(formatNutrientAmount(unknown.complete ? unknown.amount : null, "kcal")).toBe("Unknown");
  });

  it("does not guess a conversion when saved units do not match the label basis", () => {
    const facts = Object.fromEntries(NUTRIENTS.map(({ key }) => [key, 10])) as NutrientValues;
    const result = nutritionForTemplateMeal(meal(facts, "serving")).energy_kcal;
    expect(result).toEqual({ amount: null, complete: false });
  });
});
