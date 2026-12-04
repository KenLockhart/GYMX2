import {
  calculateRecipeNutrition,
  type FoodNutritionSnapshot,
  type RecipeIngredientAmount,
  type RecipeNutrition,
} from "@/lib/nutrition-studio";
import type { NutritionTemplateMeal } from "@/lib/nutrition-plan-assignments";

/** Return per-recipe-serving values using the same unknown-aware math as Nutrition Studio. */
export function nutritionForTemplateMeal(meal: NutritionTemplateMeal): RecipeNutrition {
  const ingredients: RecipeIngredientAmount[] = meal.ingredients.map((ingredient, index) => {
    const facts = ingredient.facts;
    const food: FoodNutritionSnapshot = {
      foodId: null,
      name: ingredient.food_name,
      brand: ingredient.food_brand,
      basis: facts.basis_kind === "per_100g" ? "per_100g" : "per_label_serving",
      basisAmount: facts.basis_amount ?? 0,
      basisUnit: facts.basis_unit ?? ingredient.amount_unit,
      servingMassG: facts.serving_mass_g ?? null,
      servingVolumeMl: facts.serving_volume_ml ?? null,
      nutrients: facts.nutrients ?? {},
      allergenStatement: facts.allergen_statement ?? "",
      dietaryTags: facts.dietary_tags ?? [],
    };
    return {
      id: `${meal.slot}-${meal.position}-${index}`,
      amount: ingredient.amount,
      unit: ingredient.amount_unit,
      food,
    };
  });

  return calculateRecipeNutrition(ingredients, meal.recipe.servings).perServing;
}
