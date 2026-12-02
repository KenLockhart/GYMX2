import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintRecipeButton } from "@/components/nutrition-studio/print-button";
import { requireAccount } from "@/lib/auth";
import { calculateRecipeNutrition, formatNutrientAmount, NUTRIENTS, type FoodNutritionSnapshot } from "@/lib/nutrition-studio";
import { createClient } from "@/lib/supabase/server";
import { T } from "@/i18n/t";

export const metadata: Metadata = { title: "Printable recipe" };
export const dynamic = "force-dynamic";

type RecipeRow = {
  id: string; title: string; description: string; instructions: string; servings: number;
  prep_minutes: number | null; cook_minutes: number | null; dietary_tags: string[];
  allergen_statement: string;
};
type IngredientRow = {
  id: string; amount: number | string; amount_unit: "g" | "ml" | "serving";
  food_id: string | null; food_name_snapshot: string; food_brand_snapshot: string;
  basis_kind_snapshot: "per_100g" | "per_label_serving"; basis_amount_snapshot: number | string;
  basis_unit_snapshot: "g" | "ml" | "serving"; serving_mass_g_snapshot: number | string | null;
  serving_volume_ml_snapshot: number | string | null; nutrients_snapshot: FoodNutritionSnapshot["nutrients"];
  allergen_statement_snapshot: string; dietary_tags_snapshot: string[];
};

export default async function PrintablePrivateNutritionRecipePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { profile } = await requireAccount();
  const { id } = await params;
  const supabase = await createClient();
  const { data: recipeRow } = await supabase.from("nutrition_recipes")
    .select("id,title,description,instructions,servings,prep_minutes,cook_minutes,dietary_tags,allergen_statement")
    .eq("id", id)
    .eq("owner_id", profile.id)
    .maybeSingle();
  if (!recipeRow) notFound();
  const { data: ingredientRows } = await supabase.from("nutrition_recipe_ingredients")
    .select("id,amount,amount_unit,food_id,food_name_snapshot,food_brand_snapshot,basis_kind_snapshot,basis_amount_snapshot,basis_unit_snapshot,serving_mass_g_snapshot,serving_volume_ml_snapshot,nutrients_snapshot,allergen_statement_snapshot,dietary_tags_snapshot")
    .eq("owner_id", profile.id)
    .eq("recipe_id", id)
    .order("created_at", { ascending: true });

  const recipe = recipeRow as unknown as RecipeRow;
  const ingredients = (ingredientRows ?? []) as unknown as IngredientRow[];
  const nutritionIngredients = ingredients.map((ingredient) => ({
    id: ingredient.id,
    amount: Number(ingredient.amount),
    unit: ingredient.amount_unit,
    food: {
      foodId: ingredient.food_id,
      name: ingredient.food_name_snapshot,
      brand: ingredient.food_brand_snapshot,
      basis: ingredient.basis_kind_snapshot,
      basisAmount: Number(ingredient.basis_amount_snapshot),
      basisUnit: ingredient.basis_unit_snapshot,
      servingMassG: ingredient.serving_mass_g_snapshot === null ? null : Number(ingredient.serving_mass_g_snapshot),
      servingVolumeMl: ingredient.serving_volume_ml_snapshot === null ? null : Number(ingredient.serving_volume_ml_snapshot),
      nutrients: ingredient.nutrients_snapshot,
      allergenStatement: ingredient.allergen_statement_snapshot,
      dietaryTags: ingredient.dietary_tags_snapshot,
    } satisfies FoodNutritionSnapshot,
  }));
  const nutrition = calculateRecipeNutrition(nutritionIngredients, recipe.servings);

  return (
    <main className="mx-auto max-w-3xl space-y-6 rounded-2xl border border-border bg-surface p-6 print:max-w-none print:space-y-4 print:border-0 print:bg-white print:p-0 print:text-black">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href={`/nutrition-studio/recipes/${id}`} className="text-link text-sm"><T>Back to recipe</T></Link>
        <PrintRecipeButton />
      </div>
      <header className="space-y-2 border-b border-border pb-4 print:border-black">
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-accent print:text-black">GYMX2 · Nutrition Studio</p>
        <h1 className="text-4xl font-bold">{recipe.title}</h1>
        {recipe.description && <p className="text-muted print:text-black">{recipe.description}</p>}
        <p className="text-sm text-muted print:text-black">
          {recipe.servings} <T>servings</T>
          {recipe.prep_minutes !== null ? ` · ${recipe.prep_minutes} min prep` : ""}
          {recipe.cook_minutes !== null ? ` · ${recipe.cook_minutes} min cook` : ""}
        </p>
      </header>

      <section className="space-y-3">
        <h2 className="text-2xl font-semibold"><T>Ingredients</T></h2>
        <ul className="list-disc space-y-1 pl-6">
          {ingredients.map((ingredient) => (
            <li key={ingredient.id}>
              {ingredient.amount} {ingredient.amount_unit} · {ingredient.food_name_snapshot}
              {ingredient.food_brand_snapshot ? ` (${ingredient.food_brand_snapshot})` : ""}
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-2xl font-semibold"><T>Instructions</T></h2>
        {recipe.instructions.trim() ? (
          <div className="whitespace-pre-wrap leading-relaxed">{recipe.instructions}</div>
        ) : <p className="text-sm text-muted print:text-black"><T>No instructions added.</T></p>}
      </section>

      <section className="space-y-3 rounded-xl border border-border p-4 print:border-black">
        <h2 className="text-xl font-semibold"><T>Nutrition estimate per serving</T></h2>
        <p className="text-xs text-muted print:text-black"><T>Calculated from saved user-entered label facts. Blank values and unconvertible units remain unknown; values are rounded for display.</T></p>
        <div className="grid gap-2 sm:grid-cols-2">
          {NUTRIENTS.map(({ key, label, unit }) => (
            <p key={key}><span className="font-medium">{label}:</span> {formatNutrientAmount(nutrition.perServing[key].amount, unit)}</p>
          ))}
        </div>
        {nutrition.warnings.map((warning) => <p key={warning} className="text-xs text-muted print:text-black">{warning}</p>)}
      </section>

      <section className="space-y-2 border-t border-border pt-4 text-sm print:border-black">
        <h2 className="font-semibold"><T>Dietary and allergen notes</T></h2>
        <p><span className="font-medium"><T>Dietary labels (user-entered):</T></span> {recipe.dietary_tags.length ? recipe.dietary_tags.join(", ") : <T>None entered</T>}</p>
        <p><span className="font-medium"><T>Allergen statement (user-entered):</T></span> {recipe.allergen_statement || <T>Unknown</T>}</p>
        <p className="text-xs text-muted print:text-black"><T>This private recipe is for personal food planning, not a medical prescription. Allergen and dietary information is not independently verified.</T></p>
      </section>
    </main>
  );
}
