import {
  MEAL_SLOTS,
  formatPlanQuantity,
  scalePlanIngredientAmount,
} from "@/lib/nutrition-meal-plans";
import { formatNutrientAmount, NUTRIENTS } from "@/lib/nutrition-studio";
import type { NutritionPlanTemplateSnapshot } from "@/lib/nutrition-plan-assignments";
import { nutritionForTemplateMeal } from "@/lib/nutrition-plan-template-view";

export function NutritionPlanTemplateSnapshotView({
  snapshot,
}: {
  snapshot: NutritionPlanTemplateSnapshot;
}) {
  return (
    <div className="space-y-6">
      <header className="border-b border-border pb-4">
        <p className="text-xs font-bold uppercase tracking-widest text-accent">Frozen version snapshot</p>
        <h2 className="mt-2 text-3xl font-semibold">{snapshot.title}</h2>
        <p className="mt-1 text-sm text-muted">{snapshot.duration_days} days · saved recipe and ingredient facts</p>
      </header>

      {snapshot.days.map((day) => (
        <section key={day.day_index} className="break-inside-avoid rounded-2xl border border-border bg-surface p-5">
          <h3 className="text-xl font-semibold">
            Day {day.day_index} · {day.day_type === "training" ? "Training day" : "Rest day"}
          </h3>
          {day.meals.length === 0 ? (
            <p className="mt-3 text-sm text-muted">No meals were included for this day.</p>
          ) : (
            <div className="mt-4 space-y-5">
              {day.meals.map((meal) => {
                const slot = MEAL_SLOTS.find((candidate) => candidate.value === meal.slot)?.label ?? "Meal";
                const nutrition = nutritionForTemplateMeal(meal);
                return (
                  <article key={`${day.day_index}:${meal.slot}:${meal.position}`} className="rounded-xl border border-border bg-background p-4">
                    <p className="text-xs font-bold uppercase tracking-wider text-accent">{slot}</p>
                    <h4 className="mt-1 text-lg font-semibold">{meal.recipe.title}</h4>
                    <p className="mt-1 text-sm text-muted">{meal.portions} planned portions · based on {meal.recipe.servings} recipe servings</p>
                    {meal.recipe.description && <p className="mt-3 whitespace-pre-wrap text-sm">{meal.recipe.description}</p>}
                    {meal.ingredients.length > 0 ? (
                      <ul className="mt-3 list-inside list-disc space-y-1 text-sm">
                        {meal.ingredients.map((ingredient, index) => (
                          <li key={`${index}:${ingredient.food_name}`}>
                            {formatPlanQuantity(
                              scalePlanIngredientAmount(ingredient.amount, meal.portions, meal.recipe.servings),
                              ingredient.amount_unit,
                            )} {ingredient.food_name}{ingredient.food_brand ? ` · ${ingredient.food_brand}` : ""}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-3 text-sm text-muted">No ingredients were included in this saved recipe.</p>
                    )}
                    {meal.recipe.instructions && (
                      <div className="mt-3">
                        <h5 className="text-sm font-semibold">Instructions</h5>
                        <p className="mt-1 whitespace-pre-wrap text-sm">{meal.recipe.instructions}</p>
                      </div>
                    )}
                    {meal.recipe.allergen_statement && (
                      <p className="mt-3 rounded-lg bg-surface-muted p-3 text-xs">Saved allergen statement: {meal.recipe.allergen_statement}</p>
                    )}
                    <div className="mt-4 border-t border-border pt-3">
                      <h5 className="text-sm font-semibold">Nutrition per recipe serving</h5>
                      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
                        {NUTRIENTS.map(({ key, label, unit }) => {
                          const total = nutrition[key];
                          return (
                            <div key={key}>
                              <dt className="text-muted">{label}</dt>
                              <dd>{formatNutrientAmount(total.complete ? total.amount : null, unit)}</dd>
                            </div>
                          );
                        })}
                      </dl>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ))}

      <p className="rounded-xl border border-border bg-surface-muted p-4 text-xs text-muted">
        General nutrition education only; this is not individualized medical advice or a treatment plan. Nutrient values use the saved source facts. Unknown values stay unknown, and food labels or allergens can change.
      </p>
    </div>
  );
}
