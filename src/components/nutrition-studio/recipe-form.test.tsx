import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { NutritionFoodRecord } from "./food-entry-form";
import type { SavedRecipe } from "./recipe-form";

vi.mock("@/components/form-parts", () => ({
  ActionForm: ({ children }: { children: ReactNode }) => createElement("form", {}, children),
  Field: ({ label, ...props }: { label: string } & Record<string, unknown>) =>
    createElement("label", {}, label, createElement("input", props)),
  FormStatus: () => null,
  SubmitButton: ({ children }: { children: ReactNode }) =>
    createElement("button", { type: "submit" }, children),
}));

import { RecipeForm, resolveSelectedRecipeFoodId } from "./recipe-form";

const food: NutritionFoodRecord = {
  id: "food-oats",
  foodId: "food-oats",
  name: "Rolled oats",
  brand: "Test brand",
  basis: "per_100g",
  basisAmount: 100,
  basisUnit: "g",
  servingMassG: null,
  servingVolumeMl: null,
  nutrients: { protein_g: 20 },
  allergenStatement: "May contain wheat",
  dietaryTags: [],
  basis_kind: "per_100g",
  basis_amount: 100,
  basis_unit: "g",
  serving_label: "",
  serving_mass_g: null,
  serving_volume_ml: null,
  allergen_statement: "May contain wheat",
  dietary_tags: [],
  is_favorite: false,
};

const savedRecipe: SavedRecipe = {
  id: "recipe-oats",
  updated_at: "2026-12-02T12:00:00.000Z",
  title: "Oat bowl",
  description: "",
  instructions: "Mix.",
  servings: 2,
  prep_minutes: null,
  cook_minutes: null,
  dietary_tags: [],
  allergen_statement: "",
  ingredients: [{
    id: "ingredient-oats",
    food_id: "food-oats",
    amount: 50,
    amount_unit: "g",
    food_name_snapshot: "Rolled oats",
    food_brand_snapshot: "Test brand",
    basis_kind_snapshot: "per_100g",
    basis_amount_snapshot: 100,
    basis_unit_snapshot: "g",
    serving_mass_g_snapshot: null,
    serving_volume_ml_snapshot: null,
    nutrients_snapshot: { protein_g: 8 },
    allergen_statement_snapshot: "May contain wheat",
    dietary_tags_snapshot: [],
  }],
};

function render(initial: SavedRecipe) {
  return renderToStaticMarkup(createElement(RecipeForm, {
    action: async () => ({}),
    foods: [food],
    initial,
  }));
}

describe("RecipeForm food selection reconciliation", () => {
  const oats = { id: "food-oats" };
  const yogurt = { id: "food-yogurt" };

  it("resolves the first new food when the retained selection is empty", () => {
    const retainedId = resolveSelectedRecipeFoodId([], "");
    expect(retainedId).toBe("");
    expect(resolveSelectedRecipeFoodId([oats], retainedId)).toBe(oats.id);
  });

  it("retains a valid non-first selection when foods are appended or reordered", () => {
    expect(resolveSelectedRecipeFoodId([oats, yogurt], yogurt.id)).toBe(yogurt.id);
    expect(resolveSelectedRecipeFoodId([yogurt, oats], yogurt.id)).toBe(yogurt.id);
  });

  it("falls back when a selection disappears and returns empty when no foods remain", () => {
    expect(resolveSelectedRecipeFoodId([oats], yogurt.id)).toBe(oats.id);
    expect(resolveSelectedRecipeFoodId([], yogurt.id)).toBe("");
  });
});
describe("RecipeForm saved snapshot flow", () => {
  it("keeps the persisted ingredient id and old label facts when the current food was edited", () => {
    const html = render(savedRecipe);

    expect(html).toContain('name="recipe_id" value="recipe-oats"');
    expect(html).toContain("ingredient-oats");
    expect(html).toContain("Rolled oats");
    expect(html).toContain('value="1.76"');
    expect(html).toContain("&quot;amount&quot;:50");
    expect(html).toContain("2 g");
    expect(html).not.toMatch(/>\s*5 g(?:<|$)/);
  });

  it("uses a refreshed server snapshot while keeping its ingredient identity", () => {
    const refreshed = {
      ...savedRecipe,
      updated_at: "2026-12-02T12:01:00.000Z",
      ingredients: savedRecipe.ingredients.map((item) => ({
        ...item,
        nutrients_snapshot: { protein_g: 20 },
      })),
    };
    const html = render(refreshed);

    expect(html).toContain("ingredient-oats");
    expect(html).toContain("5 g");
  });
});
