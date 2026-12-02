import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { RecipeForm, type SavedRecipe } from "@/components/nutrition-studio/recipe-form";
import { ActionForm, FormStatus, SubmitButton } from "@/components/form-parts";
import { requireAccount } from "@/lib/auth";
import type { NutritionFoodRecord } from "@/components/nutrition-studio/food-entry-form";
import { createClient } from "@/lib/supabase/server";
import { T } from "@/i18n/t";
import { refreshPrivateNutritionRecipeFacts, savePrivateNutritionRecipe } from "../../recipe-actions";

export const metadata: Metadata = { title: "Edit private recipe" };
export const dynamic = "force-dynamic";

type FoodRow = {
  id: string; name: string; brand: string; basis_kind: NutritionFoodRecord["basis_kind"];
  basis_amount: number | string; basis_unit: NutritionFoodRecord["basis_unit"];
  serving_label: string; serving_mass_g: number | string | null;
  serving_volume_ml: number | string | null; nutrients: NutritionFoodRecord["nutrients"];
  allergen_statement: string; dietary_tags: string[]; is_favorite: boolean;
};

function mapFood(row: FoodRow): NutritionFoodRecord {
  return {
    id: row.id, foodId: row.id, name: row.name, brand: row.brand,
    basis: row.basis_kind, basisAmount: Number(row.basis_amount), basisUnit: row.basis_unit,
    servingMassG: row.serving_mass_g === null ? null : Number(row.serving_mass_g),
    servingVolumeMl: row.serving_volume_ml === null ? null : Number(row.serving_volume_ml),
    nutrients: row.nutrients, allergenStatement: row.allergen_statement, dietaryTags: row.dietary_tags,
    basis_kind: row.basis_kind, basis_amount: Number(row.basis_amount), basis_unit: row.basis_unit,
    serving_label: row.serving_label,
    serving_mass_g: row.serving_mass_g === null ? null : Number(row.serving_mass_g),
    serving_volume_ml: row.serving_volume_ml === null ? null : Number(row.serving_volume_ml),
    allergen_statement: row.allergen_statement, dietary_tags: row.dietary_tags, is_favorite: row.is_favorite,
  };
}

export default async function EditPrivateNutritionRecipePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { profile } = await requireAccount();
  const { id } = await params;
  const supabase = await createClient();
  const [{ data: row }, { data: foodRows }] = await Promise.all([
    supabase.from("nutrition_recipes")
      .select("id,updated_at,title,description,instructions,servings,prep_minutes,cook_minutes,dietary_tags,allergen_statement")
      .eq("id", id)
      .eq("owner_id", profile.id)
      .maybeSingle(),
    supabase.from("nutrition_foods")
      .select("id,name,brand,basis_kind,basis_amount,basis_unit,serving_label,serving_mass_g,serving_volume_ml,nutrients,allergen_statement,dietary_tags,is_favorite")
      .eq("owner_id", profile.id)
      .order("name")
      .limit(500),
  ]);
  if (!row) notFound();
  const { data: ingredientRows } = await supabase.from("nutrition_recipe_ingredients")
    .select("id,recipe_id,food_id,amount,amount_unit,food_name_snapshot,food_brand_snapshot,basis_kind_snapshot,basis_amount_snapshot,basis_unit_snapshot,serving_mass_g_snapshot,serving_volume_ml_snapshot,nutrients_snapshot,allergen_statement_snapshot,dietary_tags_snapshot")
    .eq("owner_id", profile.id)
    .eq("recipe_id", id)
    .order("created_at", { ascending: true });
  const ingredients = (ingredientRows ?? []) as unknown as SavedRecipe["ingredients"];
  const recipe = { ...row, ingredients } as unknown as SavedRecipe;
  const foods = ((foodRows ?? []) as unknown as FoodRow[]).map(mapFood);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/nutrition-studio" className="text-link text-sm"><T>Back to my food and recipes</T></Link>
        <Link href={`/nutrition-studio/recipes/${id}/print`} className="text-link text-sm"><T>Printable view</T></Link>
      </div>
      <header className="space-y-2">
        <p className="text-xs font-bold uppercase tracking-widest text-accent">GYMX2 · Recipe Studio</p>
        <h1 className="text-3xl sm:text-4xl"><T>Edit private recipe</T></h1>
      </header>
      <section className="rounded-2xl border border-border bg-surface p-5">
        <RecipeForm key={recipe.updated_at} action={savePrivateNutritionRecipe} foods={foods} initial={recipe} />
      </section>
      <section className="rounded-2xl border border-border bg-surface p-5">
        <h2 className="text-xl font-semibold"><T>Ingredient facts</T></h2>
        <p className="my-2 text-sm text-muted"><T>Food label edits do not change the saved facts for this recipe. Refresh only when you want to replace the captured values with the current food labels.</T></p>
        <ActionForm
          action={refreshPrivateNutritionRecipeFacts}
          confirmMessage="Refresh every ingredient snapshot from the current food labels?"
          className="space-y-3"
        >
          <input type="hidden" name="recipe_id" value={id} />
          <FormStatus />
          <SubmitButton pendingText="Refreshing…" className="btn-secondary px-4 py-2">
            <T>Refresh saved ingredient facts</T>
          </SubmitButton>
        </ActionForm>
      </section>
    </div>
  );
}
