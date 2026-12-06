import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { NutritionFoodRecord } from "./food-entry-form";

vi.mock("@/components/form-parts", () => ({
  ActionForm: ({ children }: { children: ReactNode }) => createElement("form", {}, children),
  Field: ({ label, ...props }: { label: string } & Record<string, unknown>) =>
    createElement("label", {}, label, createElement("input", props)),
  FormStatus: () => null,
  SubmitButton: ({ children }: { children: ReactNode }) => createElement("button", { type: "submit" }, children),
}));

import { FoodEntryForm } from "./food-entry-form";

const food: NutritionFoodRecord = {
  id: "food-label-cup",
  foodId: "food-label-cup",
  name: "Test drink",
  brand: "Test label",
  basis: "per_label_serving",
  basisAmount: 240,
  basisUnit: "ml",
  servingMassG: 28.349523125,
  servingVolumeMl: 240,
  nutrients: { energy_kcal: 10 },
  allergenStatement: "Unknown",
  dietaryTags: [],
  basis_kind: "per_label_serving",
  basis_amount: 240,
  basis_unit: "ml",
  serving_label: "1 label cup",
  serving_mass_g: 28.349523125,
  serving_volume_ml: 240,
  allergen_statement: "Unknown",
  dietary_tags: [],
  is_favorite: false,
};

describe("FoodEntryForm measurement preservation", () => {
  it("shows U.S. equivalents while retaining exact canonical label, mass, and volume fields", () => {
    const html = renderToStaticMarkup(createElement(FoodEntryForm, {
      action: async () => ({}),
      initial: food,
    }));

    expect(html).toContain('name="basis_amount" value="240"');
    expect(html).toContain('name="basis_unit" value="ml"');
    expect(html).toContain('name="serving_mass_g" value="28.349523125"');
    expect(html).toContain('name="serving_volume_ml" value="240"');
    expect(html).toContain('value="8.12"');
    expect(html).toContain('value="1"');
    expect(html).toContain("cup (US, 237 mL)");
    expect(html).toContain("cup (label, 240 mL)");
  });
});
