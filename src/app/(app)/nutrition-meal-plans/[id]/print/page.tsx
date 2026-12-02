import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/nutrition-meal-plans/print-button";
import { formatPlanQuantity, MEAL_SLOTS, scalePlanIngredientAmount } from "@/lib/nutrition-meal-plans";
import { requireAuthenticatedAccount } from "@/lib/auth";
import {
  loadOwnNutritionGroceryList,
  loadOwnNutritionMealPlan,
} from "@/lib/nutrition-meal-plans-server";

export const metadata: Metadata = { title: "Print private meal plan" };

export default async function NutritionMealPlanPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ listId?: string }>;
}) {
  const { profile } = await requireAuthenticatedAccount();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  if (query.listId) {
    if (!/^[0-9a-f-]{36}$/i.test(query.listId)) notFound();
    const { plan, list, items } = await loadOwnNutritionGroceryList(id, profile.id, query.listId);
    if (!list) notFound();
    return (
      <main className="mx-auto max-w-4xl space-y-6 bg-white p-6 text-black sm:p-10">
        <div className="flex flex-wrap items-start justify-between gap-3 print:hidden">
          <Link className="text-link" href={`/nutrition-meal-plans/${id}/groceries?listId=${encodeURIComponent(list.id)}`}>Back to grocery checklist</Link>
          <PrintButton />
        </div>
        <header className="border-b border-gray-300 pb-4">
          <p className="text-sm uppercase tracking-wider">GYMX2 · private grocery list</p>
          <h1 className="mt-2 text-3xl font-bold">{plan.title}</h1>
          <p className="mt-2 text-sm">List {list.generation} · days {list.first_day}–{list.last_day} · household scale ×{list.household_scale}</p>
        </header>
        <ul className="grid gap-3 sm:grid-cols-2">
          {items.map((item) => (
            <li key={item.id} className="flex items-start gap-3 border-b border-gray-200 py-2">
              <span className="mt-0.5 inline-block size-4 border border-gray-600" aria-hidden="true" />
              <span>
                <strong>{item.name}</strong>{item.brand ? ` · ${item.brand}` : ""}
                <span className="block text-sm">{formatPlanQuantity(item.amount, item.amount_unit ?? "")}</span>
                <span className="block text-xs">{item.category}{item.origin === "manual" ? " · manual item" : " · saved recipe facts"}</span>
              </span>
            </li>
          ))}
        </ul>
      </main>
    );
  }

  const data = await loadOwnNutritionMealPlan(id, profile.id);
  return (
    <main className="mx-auto max-w-5xl space-y-6 bg-white p-6 text-black sm:p-10">
      <div className="flex flex-wrap items-start justify-between gap-3 print:hidden">
        <Link className="text-link" href={`/nutrition-meal-plans/${id}`}>Back to plan editor</Link>
        <PrintButton />
      </div>
      <header className="border-b border-gray-300 pb-4">
        <p className="text-sm uppercase tracking-wider">GYMX2 · private meal plan</p>
        <h1 className="mt-2 text-3xl font-bold">{data.plan.title}</h1>
        <p className="mt-2 text-sm">{data.plan.duration_days} days · revision {data.plan.revision}</p>
      </header>
      <div className="space-y-6">
        {data.days.map((day) => (
          <section key={day.day_index} className="break-inside-avoid border-b border-gray-300 pb-4">
            <h2 className="text-xl font-bold">Day {day.day_index} · {day.day_type === "training" ? "Training day" : "Rest day"}</h2>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              {MEAL_SLOTS.map((slot) => {
                const meals = data.meals.filter((meal) => meal.day_index === day.day_index && meal.slot === slot.value)
                  .sort((a, b) => a.position - b.position);
                if (!meals.length) return null;
                return (
                  <section key={slot.value}>
                    <h3 className="font-semibold">{slot.label}</h3>
                    {meals.map((meal) => (
                      <article key={meal.id} className="mt-2 rounded border border-gray-300 p-3">
                        <p className="font-semibold">{meal.recipe_snapshot.title} · {meal.portions} portions</p>
                        {meal.recipe_snapshot.description && <p className="mt-1 text-sm">{meal.recipe_snapshot.description}</p>}
                        <ul className="mt-1 list-inside list-disc text-sm">
                          {data.ingredients.filter((ingredient) => ingredient.meal_id === meal.id).map((ingredient) => (
                            <li key={ingredient.id}>{formatPlanQuantity(scalePlanIngredientAmount(ingredient.amount, meal.portions, meal.recipe_snapshot.servings), ingredient.amount_unit)} {ingredient.food_name_snapshot}{ingredient.food_brand_snapshot ? ` · ${ingredient.food_brand_snapshot}` : ""}</li>
                          ))}
                        </ul>
                        {meal.recipe_snapshot.instructions && <p className="mt-2 whitespace-pre-wrap text-sm">{meal.recipe_snapshot.instructions}</p>}
                        {meal.recipe_snapshot.allergen_statement && <p className="mt-2 text-xs">Saved allergen statement: {meal.recipe_snapshot.allergen_statement}</p>}
                      </article>
                    ))}
                  </section>
                );
              })}
            </div>
          </section>
        ))}
      </div>
      <p className="text-xs">This private plan is based on saved recipe snapshots. Verify food labels for current ingredients and allergens.</p>
    </main>
  );
}
