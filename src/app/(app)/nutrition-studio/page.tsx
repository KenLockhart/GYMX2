import type { Metadata } from "next";
import Link from "next/link";
import { createNutritionFood, deleteNutritionFood, setNutritionFoodFavorite, updateNutritionFood } from "./food-actions";
import {
  deletePrivateNutritionRecipe,
  duplicatePrivateNutritionRecipe,
  savePrivateNutritionRecipe,
} from "./recipe-actions";
import { requireAccount } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { NUTRIENTS, type NutrientValues } from "@/lib/nutrition-studio";
import { FoodEntryForm, type NutritionFoodRecord } from "@/components/nutrition-studio/food-entry-form";
import { RecipeForm } from "@/components/nutrition-studio/recipe-form";
import { ActionForm, Field, FormStatus, SubmitButton } from "@/components/form-parts";
import { T } from "@/i18n/t";
import { canManagePrivateNutritionDrafts } from "@/lib/nutrition-authoring-server";
import { NutritionWorkspaceTabs } from "@/components/nutrition-workspace-tabs";
import { redirect } from "next/navigation";
import { loadCompletePages } from "@/lib/complete-pages";
import { WHOLE_FOOD_ALLERGENS, WHOLE_FOOD_CATEGORIES } from "@/lib/whole-food-catalog";
import { PrivateWholeFoodForm } from "@/components/nutrition-studio/private-whole-food-form";
import { WholeFoodCatalogBrowser, type WholeFoodSearchRow } from "@/components/nutrition-studio/whole-food-catalog-browser";

export const metadata: Metadata = { title: "Nutrition Studio" };
export const dynamic = "force-dynamic";
const CATALOG_PAGE_SIZE = 50;
const CATALOG_MAX_OFFSET = 100_000;

type FoodRow = {
  id: string;
  name: string;
  brand: string;
  basis_kind: "per_100g" | "per_label_serving";
  basis_amount: number | string;
  basis_unit: "g" | "ml" | "serving";
  serving_label: string;
  serving_mass_g: number | string | null;
  serving_volume_ml: number | string | null;
  nutrients: NutrientValues;
  allergen_statement: string;
  dietary_tags: string[];
  is_favorite: boolean;
  category?: string;
  subcategory?: string | null;
  allergens?: string[];
  allergen_review_status?: string;
  is_single_ingredient_confirmed?: boolean;
  nutrients_per_100g?: Record<string, number | null>;
  full_nutrients?: Record<string, { amount: number | null; unit: string; name?: string }>;
  portions_grams?: { label: string; grams: number }[];
  catalog_source?: string;
  catalog_status?: string;
  catalog_revision?: number;
  catalog_facts_revision?: number;
  copied_from_food_id?: string | null;
  copied_from_revision?: number | null;
};

type StudioFood = NutritionFoodRecord & Pick<FoodRow,
  "category" | "subcategory" | "allergens" | "allergen_review_status" | "is_single_ingredient_confirmed"
  | "nutrients_per_100g" | "full_nutrients" | "portions_grams" | "catalog_source" | "catalog_status"
  | "catalog_revision" | "catalog_facts_revision" | "copied_from_food_id" | "copied_from_revision"
>;

type RecipeRow = {
  id: string;
  title: string;
  description: string;
  servings: number;
  prep_minutes: number | null;
  cook_minutes: number | null;
  allergen_statement: string;
};

function mapFood(row: FoodRow): StudioFood {
  return {
    id: row.id,
    foodId: row.id,
    name: row.name,
    brand: row.brand,
    basis: row.basis_kind,
    basisAmount: Number(row.basis_amount),
    basisUnit: row.basis_unit,
    servingMassG: row.serving_mass_g === null ? null : Number(row.serving_mass_g),
    servingVolumeMl: row.serving_volume_ml === null ? null : Number(row.serving_volume_ml),
    nutrients: row.nutrients,
    allergenStatement: row.allergen_statement,
    dietaryTags: row.dietary_tags,
    basis_kind: row.basis_kind,
    basis_amount: Number(row.basis_amount),
    basis_unit: row.basis_unit,
    serving_label: row.serving_label,
    serving_mass_g: row.serving_mass_g === null ? null : Number(row.serving_mass_g),
    serving_volume_ml: row.serving_volume_ml === null ? null : Number(row.serving_volume_ml),
    allergen_statement: row.allergen_statement,
    dietary_tags: row.dietary_tags,
    is_favorite: row.is_favorite,
    category: row.category,
    subcategory: row.subcategory,
    allergens: row.allergens,
    allergen_review_status: row.allergen_review_status,
    is_single_ingredient_confirmed: row.is_single_ingredient_confirmed,
    nutrients_per_100g: row.nutrients_per_100g,
    full_nutrients: row.full_nutrients,
    portions_grams: row.portions_grams,
    catalog_source: row.catalog_source,
    catalog_status: row.catalog_status,
    catalog_revision: row.catalog_revision,
    catalog_facts_revision: row.catalog_facts_revision,
    copied_from_food_id: row.copied_from_food_id,
    copied_from_revision: row.copied_from_revision,
  };
}

function FoodCard({ food, canDraft }: { food: StudioFood; canDraft: boolean }) {
  const isWholeFood = (food.catalog_facts_revision ?? 0) > 0;
  const basisLabel = food.basis_kind === "per_100g"
    ? "Per 100 g"
    : `Per ${food.basis_amount} ${food.basis_unit}${food.serving_label ? ` · ${food.serving_label}` : ""}`;
  return (
    <article className="space-y-3 rounded-2xl border border-border bg-surface p-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold">{food.name}</h3>
          {food.brand && <p className="text-sm text-muted">{food.brand}</p>}
          {isWholeFood ? (
            <p className="text-xs text-muted">
              <T>My food · Private whole food</T> · {food.catalog_status === "pending" ? <T>Pending catalog review</T> : <T>Private</T>} · {food.category?.replaceAll("_", " ")}
            </p>
          ) : <p className="text-xs text-muted"><T>My food · Draft · User-entered label</T> · {basisLabel}</p>}
          {food.copied_from_food_id && food.copied_from_revision && <p className="text-xs text-muted"><T>USDA source snapshot, catalog revision</T> {food.copied_from_revision}</p>}
        </div>
        {canDraft && <ActionForm action={setNutritionFoodFavorite} className="flex items-center gap-2">
          <input type="hidden" name="food_id" value={food.id} />
          <input type="hidden" name="is_favorite" value={food.is_favorite ? "false" : "true"} />
          <FormStatus />
          <SubmitButton pendingText="Saving…" className="btn-secondary px-3 py-1.5 text-sm">
            {food.is_favorite ? <T>Remove favorite</T> : <T>Add favorite</T>}
          </SubmitButton>
        </ActionForm>}
      </header>
      <div className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-4">
        {NUTRIENTS.map(({ key, label, unit }) => {
          const value = food.nutrients[key];
          return <p key={key}><span className="font-medium">{label}:</span> {value === null || value === undefined ? <T>Unknown</T> : `${value} ${unit}`}</p>;
        })}
      </div>
      <p className="text-sm"><span className="font-medium"><T>Allergen information:</T></span> {isWholeFood
        ? food.allergen_review_status === "reviewed"
          ? food.allergens?.length
            ? food.allergens.filter((tag) => tag !== "unknown").map((tag) => tag.replaceAll("_", " ")).join(", ") || "Reviewed · no allergens listed"
            : "Reviewed · no allergens listed"
          : food.allergen_review_status === "needs_review" ? `Needs review · ${food.allergens?.filter((tag) => tag !== "unknown").map((tag) => tag.replaceAll("_", " ")).join(", ") || "unknown"} · unknown` : "Unknown · not reviewed"
        : food.allergen_statement ? <><T>User-entered:</T> {food.allergen_statement}</> : <T>Unknown</T>}</p>
      {food.dietary_tags.length > 0 && <p className="text-xs text-muted"><T>User-entered dietary labels:</T> {food.dietary_tags.join(", ")}</p>}
      {isWholeFood && <p className="text-xs text-muted">{food.is_single_ingredient_confirmed ? <T>Single ingredient confirmed</T> : <T>Single ingredient not confirmed</T>}</p>}
      {canDraft && !isWholeFood ? <details className="rounded-xl border border-border p-3">
        <summary className="cursor-pointer text-sm font-semibold"><T>Edit food label</T></summary>
        <div className="mt-4">
          <FoodEntryForm action={updateNutritionFood} initial={food} />
        </div>
      </details> : <p className="text-xs text-muted"><T>Food labels are read-only until your nutrition authoring access is approved and current.</T></p>}
      <ActionForm
        action={deleteNutritionFood}
        confirmMessage="Delete this food? Saved recipes keep their ingredient snapshots."
        className="flex items-center gap-3"
      >
        <input type="hidden" name="food_id" value={food.id} />
        <SubmitButton pendingText="Deleting…" className="text-sm text-danger underline">
          <T>Delete food</T>
        </SubmitButton>
        <FormStatus />
      </ActionForm>
    </article>
  );
}

function isWholeFoodSearchRow(value: unknown): value is WholeFoodSearchRow {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return typeof row.food_id === "string"
    && typeof row.name === "string"
    && (WHOLE_FOOD_CATEGORIES as readonly unknown[]).includes(row.category)
    && (row.subcategory === null || row.subcategory === "vegetables" || row.subcategory === "fruits")
    && Array.isArray(row.allergens)
    && (row.allergen_review_status === "unknown" || row.allergen_review_status === "needs_review" || row.allergen_review_status === "reviewed")
    && typeof row.is_single_ingredient_confirmed === "boolean"
    && !!row.nutrients_per_100g && typeof row.nutrients_per_100g === "object" && !Array.isArray(row.nutrients_per_100g)
    && Array.isArray(row.portions_grams)
    && (row.source === "usda" || row.source === "admin" || row.source === "nutritionist")
    && (row.status === "private" || row.status === "pending" || row.status === "approved" || row.status === "rejected" || row.status === "retired")
    && Number.isSafeInteger(row.revision) && Number(row.revision) > 0
    && Number.isSafeInteger(row.facts_revision) && Number(row.facts_revision) >= 0;
}

export default async function NutritionStudioPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string | string[]; favorites?: string | string[]; tab?: string | string[];
    catalog_q?: string | string[]; catalog_category?: string | string[];
    catalog_allergen?: string | string[]; catalog_offset?: string | string[];
  }>;
}) {
  const { profile } = await requireAccount();
  const canDraft = await canManagePrivateNutritionDrafts(profile.role);
  const params = await searchParams;
  if (params.tab === "plans") redirect("/nutrition-meal-plans");
  const activeTab = params.tab === "recipes" ? "recipes" : "foods";
  const query = activeTab === "foods" && typeof params.q === "string"
    ? params.q.trim().slice(0, 100).toLocaleLowerCase()
    : "";
  const favoritesOnly = activeTab === "foods" && params.favorites === "1";
  const catalogQuery = activeTab === "foods" && typeof params.catalog_q === "string"
    ? params.catalog_q.trim().slice(0, 100)
    : "";
  const rawCatalogCategory = activeTab === "foods" && typeof params.catalog_category === "string" ? params.catalog_category : "";
  const catalogCategory = (WHOLE_FOOD_CATEGORIES as readonly string[]).includes(rawCatalogCategory) ? rawCatalogCategory : "";
  const rawCatalogAllergen = activeTab === "foods" && typeof params.catalog_allergen === "string" ? params.catalog_allergen : "";
  const catalogAllergen = rawCatalogAllergen === "unknown" || (WHOLE_FOOD_ALLERGENS as readonly string[]).includes(rawCatalogAllergen) ? rawCatalogAllergen : "";
  const rawOffset = activeTab === "foods" && typeof params.catalog_offset === "string" ? Number(params.catalog_offset) : 0;
  const catalogOffset = Number.isSafeInteger(rawOffset) && rawOffset >= 0
    ? Math.floor(Math.min(rawOffset, CATALOG_MAX_OFFSET) / CATALOG_PAGE_SIZE) * CATALOG_PAGE_SIZE
    : 0;
  const catalogSearched = Boolean(catalogQuery.length >= 2 || catalogCategory || catalogAllergen);
  const supabase = await createClient();
  const foodColumns = "id,name,brand,basis_kind,basis_amount,basis_unit,serving_label,serving_mass_g,serving_volume_ml,nutrients,allergen_statement,dietary_tags,is_favorite,category,subcategory,allergens,allergen_review_status,is_single_ingredient_confirmed,nutrients_per_100g,full_nutrients,portions_grams,catalog_source,catalog_status,catalog_revision,catalog_facts_revision,copied_from_food_id,copied_from_revision";
  const makeFoodsPreviewQuery = () => {
    let request = supabase.from("nutrition_foods")
      .select(foodColumns, { count: "exact" })
      .eq("owner_id", profile.id);
    if (favoritesOnly) request = request.eq("is_favorite", true);
    return request.order("updated_at", { ascending: false }).limit(501);
  };
  const escapedQuery = query.replace(/[\\%_]/g, "\\$&");
  const foodRequests = activeTab === "foods"
    ? query
      ? [makeFoodsPreviewQuery().ilike("name", `%${escapedQuery}%`), makeFoodsPreviewQuery().ilike("brand", `%${escapedQuery}%`)]
      : [makeFoodsPreviewQuery()]
    : [];
  const recipeRequest = supabase.from("nutrition_recipes")
      .select("id,title,description,servings,prep_minutes,cook_minutes,allergen_statement")
      .eq("owner_id", profile.id)
      .order("updated_at", { ascending: false })
      .limit(200);
  const catalogRequest = activeTab === "foods" && canDraft && catalogSearched
    ? supabase.rpc("search_whole_food_catalog", {
        p_query: catalogQuery,
        p_category: catalogCategory || null,
        p_allergen: catalogAllergen || null,
        p_limit: CATALOG_PAGE_SIZE,
        p_offset: catalogOffset,
      })
    : Promise.resolve({ data: null, error: null });
  const foodReadPromise = activeTab === "recipes"
    ? loadCompletePages<FoodRow>(async (from, to) => {
        const result = await supabase.from("nutrition_foods")
          .select(foodColumns, { count: "exact" })
          .eq("owner_id", profile.id)
          .order("id", { ascending: true })
          .range(from, to);
        return { data: result.data as unknown as FoodRow[] | null, count: result.count, error: result.error };
      }, (row) => row.id).then((result) => ({ mode: "complete" as const, result }))
    : Promise.all(foodRequests).then((results) => ({ mode: "preview" as const, results }));
  const [{ data: recipeRows, error: recipeError }, foodRead, catalogRead] = await Promise.all([
    recipeRequest,
    foodReadPromise,
    catalogRequest,
  ]);
  const foodError = foodRead.mode === "complete"
    ? foodRead.result.error
    : foodRead.results.some((result) => result.error);
  const foodMatches = new Map<string, FoodRow>();
  if (foodRead.mode === "preview") {
    for (const result of foodRead.results) {
      for (const row of (result.data ?? []) as unknown as FoodRow[]) foodMatches.set(row.id, row);
    }
  }
  const allMatchingRows = [...foodMatches.values()].sort((left, right) =>
    left.name.localeCompare(right.name) || left.brand.localeCompare(right.brand),
  );
  const foodsAreTruncated = foodRead.mode === "preview" &&
    (foodMatches.size > 500 || foodRead.results.some((result) => (result.count ?? 0) > 500));
  const allFoods = foodRead.mode === "complete"
    ? foodRead.result.rows.map(mapFood)
    : allMatchingRows.slice(0, 500).map(mapFood);
  const foods = allFoods;
  const rawCatalogRows = Array.isArray(catalogRead.data) ? catalogRead.data : null;
  const catalogKeys = rawCatalogRows?.map((value) => {
    if (!isWholeFoodSearchRow(value)) return "";
    return `${value.food_id}:${value.revision}`;
  }) ?? [];
  const catalogRows = rawCatalogRows && rawCatalogRows.length <= 50
    && rawCatalogRows.every(isWholeFoodSearchRow)
    && new Set(catalogKeys).size === catalogKeys.length
    ? rawCatalogRows
    : null;
  const catalogError = catalogRead.error || (catalogSearched && canDraft && !catalogRows)
    ? "Catalog search is temporarily unavailable. Your existing My Foods list remains available."
    : null;
  const savedRecipes = (recipeRows ?? []) as unknown as RecipeRow[];

  return (
    <div className="mx-auto max-w-6xl space-y-10">
      <header className="space-y-3">
        <p className="text-xs font-bold uppercase tracking-widest text-accent">GYMX2 · Nutrition</p>
        <h1 className="text-4xl sm:text-5xl"><T>Nutrition workspace</T></h1>
        <p className="max-w-3xl text-muted"><T>Your food and recipe drafts stay in your account and are available to use in your own meal plans.</T></p>
        <NutritionWorkspaceTabs active={activeTab} query={query} favoritesOnly={favoritesOnly} />
        {activeTab === "foods" && <p className="max-w-3xl rounded-xl border border-border p-3 text-sm text-muted"><T>Nutrition values are estimates from user-entered labels. Unknown values remain unknown. Dietary labels and allergen statements are user-entered information, not verified facts or health advice.</T></p>}
        <div className="flex flex-wrap gap-2">
          <Link href="/nutrition-studio/calculator" className="btn-secondary inline-flex px-4 py-2"><T>Open the optional energy calculator</T></Link>
          <Link href="/nutrition-studio?tab=recipes" className="btn-secondary inline-flex px-4 py-2"><T>Create a recipe</T></Link>
          {activeTab === "foods" && <Link href="/nutrition-meal-plans" className="btn-primary inline-flex px-4 py-2">{canDraft ? "Build a meal plan" : "View meal plans"}</Link>}
        </div>
      </header>

      {(activeTab === "foods" ? foodError : recipeError || foodError) && <p role="alert" className="rounded-xl border border-danger p-4 text-sm text-danger"><T>Unable to load your nutrition workspace.</T></p>}

      {activeTab === "foods" && <>
      <section className="space-y-5">
        <div>
          <h2 className="text-3xl"><T>My food library</T></h2>
          <p className="text-sm text-muted">{canDraft ? <T>Add your own food label values. Blank nutrients and allergen information stay unknown. Private drafts remain private while review is pending.</T> : <T>Your food library is read-only. Draft editing is unavailable while your education authorization is revoked or not current.</T>}</p>
        </div>
        {canDraft ? <details className="rounded-2xl border border-border bg-surface p-5" open={allFoods.length === 0}>
          <summary className="cursor-pointer text-lg font-semibold"><T>Add a label-based food</T></summary>
          <div className="mt-5">
            <FoodEntryForm action={createNutritionFood} />
          </div>
        </details> : <p role="status" className="rounded-xl border border-border p-4 text-sm text-muted"><T>You can view or delete your existing private entries. Food labels and favorites cannot be changed without approved nutrition authoring access.</T></p>}
        {canDraft && <details className="rounded-2xl border border-border bg-surface p-5">
          <summary className="cursor-pointer text-lg font-semibold"><T>Add a whole food</T></summary>
          <div className="mt-5"><PrivateWholeFoodForm /></div>
        </details>}
        <form method="get" action="/nutrition-studio" className="flex flex-wrap items-end gap-3 rounded-xl border border-border p-4">
          <input type="hidden" name="tab" value="foods" />
          <Field label="Search your foods" name="q" maxLength={100} defaultValue={query} />
          <label className="flex items-center gap-2 py-2 text-sm">
            <input type="checkbox" name="favorites" value="1" defaultChecked={favoritesOnly} />
            <T>Favorites only</T>
          </label>
          <button type="submit" className="btn-secondary px-4 py-2"><T>Search</T></button>
          {(query || favoritesOnly) && <Link href="/nutrition-studio?tab=foods" className="text-link text-sm"><T>Clear</T></Link>}
        </form>
        <div className="grid gap-4 lg:grid-cols-2">
          {foods.map((food) => <FoodCard key={food.id} food={food} canDraft={canDraft} />)}
          {foods.length === 0 && <p className="rounded-xl border border-border p-4 text-sm text-muted">{query || favoritesOnly ? <T>No foods matched these filters.</T> : <T>Your private food library is empty.</T>}</p>}
        </div>
        {foodsAreTruncated && <p role="status" className="rounded-xl border border-border p-3 text-sm text-muted"><T>More than 500 foods match. Refine your search to see all matching entries.</T></p>}
      </section>
      <WholeFoodCatalogBrowser
        q={catalogQuery}
        category={catalogCategory}
        allergen={catalogAllergen}
        offset={catalogOffset}
        rows={catalogRows}
        error={catalogError ?? undefined}
        searched={catalogSearched}
        canDraft={canDraft}
      />
      </>}

      {activeTab === "recipes" && <>
      <section className="space-y-5">
        <div>
          <h2 className="text-3xl"><T>My recipes</T></h2>
          <p className="text-sm text-muted">{canDraft ? <T>Create, edit, scale, duplicate, print, or delete recipes using your own foods. Your recipe drafts are ready for your own meal plans.</T> : <T>Your saved recipes remain private and read-only while nutrition drafting is unavailable.</T>}</p>
        </div>
        {foodError && <p role="alert" className="rounded-xl border border-danger p-4 text-sm text-danger"><T>Your complete food list could not be loaded. Recipe creation is disabled until the list loads successfully.</T></p>}
        {canDraft && !foodError ? <details className="rounded-2xl border border-border bg-surface p-5" open={savedRecipes.length === 0}>
          <summary className="cursor-pointer text-lg font-semibold"><T>Create a private recipe</T></summary>
          <div className="mt-5">
            <RecipeForm action={savePrivateNutritionRecipe} foods={allFoods} />
          </div>
        </details> : <p role="status" className="rounded-xl border border-border p-4 text-sm text-muted"><T>You can view, print, or delete your own saved recipes. Creating, duplicating, and editing recipes requires approved nutrition authoring access.</T></p>}
        <div className="space-y-4">
          {savedRecipes.map((recipe) => (
            <article key={recipe.id} className="space-y-4 rounded-2xl border border-border bg-surface p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-xl font-semibold">{recipe.title}</h3>
                  <span className="mt-1 inline-flex rounded-full border border-border px-2 py-0.5 text-xs text-muted"><T>Draft</T></span>
                  <p className="text-sm text-muted">{recipe.servings} <T>servings</T>{recipe.prep_minutes !== null ? ` · ${recipe.prep_minutes} min prep` : ""}{recipe.cook_minutes !== null ? ` · ${recipe.cook_minutes} min cook` : ""}</p>
                </div>
                <div className="flex flex-wrap gap-3 text-sm">
                  <Link href={`/nutrition-studio/recipes/${recipe.id}`} className="text-link">{canDraft ? <T>Edit</T> : <T>View</T>}</Link>
                  <Link href={`/nutrition-studio/recipes/${recipe.id}/print`} className="text-link"><T>Printable view</T></Link>
                </div>
              </div>
              {recipe.description && <p className="text-sm text-muted">{recipe.description}</p>}
              <p className="text-xs text-muted">{recipe.allergen_statement ? <><T>User-entered allergen note:</T> {recipe.allergen_statement}</> : <T>Allergen information unknown</T>}</p>
              <p className="text-xs text-muted"><T>Open the recipe to review its complete saved ingredients and nutrition estimate.</T></p>
              <div className="flex flex-wrap items-start gap-4 border-t border-border pt-3">
                {canDraft && <ActionForm action={duplicatePrivateNutritionRecipe} className="flex items-center gap-2">
                  <input type="hidden" name="recipe_id" value={recipe.id} />
                  <SubmitButton pendingText="Duplicating…" className="text-sm text-link underline"><T>Duplicate</T></SubmitButton>
                  <FormStatus />
                </ActionForm>}
                <ActionForm action={deletePrivateNutritionRecipe} confirmMessage="Delete this private recipe?" className="flex items-center gap-2">
                  <input type="hidden" name="recipe_id" value={recipe.id} />
                  <SubmitButton pendingText="Deleting…" className="text-sm text-danger underline"><T>Delete recipe</T></SubmitButton>
                  <FormStatus />
                </ActionForm>
              </div>
            </article>
          ))}
          {savedRecipes.length === 0 && <div className="space-y-2 rounded-xl border border-border p-4 text-sm text-muted">
            <p><T>You have no private recipes yet.</T></p>
            <div className="flex flex-wrap gap-4">
              <Link className="text-link" href="/nutrition-studio?tab=foods"><T>Open My foods</T></Link>
              <Link className="text-link" href="/nutrition-meal-plans"><T>Create a meal plan</T></Link>
            </div>
          </div>}
        </div>
      </section>
      </>}
    </div>
  );
}
