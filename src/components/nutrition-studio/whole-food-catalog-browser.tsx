import Link from "next/link";
import { ActionForm, Field, FormStatus, SubmitButton } from "@/components/form-parts";
import { NUTRIENTS } from "@/lib/nutrition-studio";
import {
  WHOLE_FOOD_ALLERGENS,
  WHOLE_FOOD_CATEGORIES,
  type WholeFoodAllergen,
  type WholeFoodCategory,
} from "@/lib/whole-food-catalog";
import { T } from "@/i18n/t";
import { copyApprovedUsdaFood } from "@/app/(app)/nutrition-studio/catalog-actions";

const CATALOG_PAGE_SIZE = 50;
const CATALOG_MAX_OFFSET = 100_000;

export type WholeFoodSearchRow = {
  food_id: string;
  name: string;
  category: WholeFoodCategory;
  subcategory: "vegetables" | "fruits" | null;
  allergens: string[];
  allergen_review_status: "unknown" | "needs_review" | "reviewed";
  is_single_ingredient_confirmed: boolean;
  nutrients_per_100g: Record<string, number | null>;
  full_nutrients: Record<string, { amount: number | null; unit: string; name?: string }>;
  portions_grams: { label: string; grams: number }[];
  source: "usda" | "admin" | "nutritionist";
  status: "private" | "pending" | "approved" | "rejected" | "retired";
  revision: number;
  facts_revision: number;
};

const CATEGORY_LABELS: Record<WholeFoodCategory, string> = {
  meat: "Meat",
  poultry: "Poultry",
  seafood: "Seafood",
  produce: "Produce",
  dairy_eggs: "Dairy and eggs",
  whole_grains: "Whole grains",
  legumes: "Legumes",
  nuts_seeds: "Nuts and seeds",
  spices_herbs: "Spices and herbs",
  oils_fats: "Oils and fats",
  other: "Other",
};

const ALLERGEN_LABELS: Record<WholeFoodAllergen, string> = {
  milk: "Milk",
  eggs: "Eggs",
  fish: "Fish",
  shellfish: "Crustacean shellfish",
  tree_nuts: "Tree nuts",
  peanuts: "Peanuts",
  wheat: "Wheat",
  soy: "Soy",
  sesame: "Sesame",
};

function sourceStatus(row: WholeFoodSearchRow) {
  if (row.status === "private") return "My food · Private";
  if (row.status === "pending") return "My food · Pending review";
  if (row.source === "usda") return "USDA catalog · Approved";
  if (row.source === "admin") return "Admin catalog · Approved";
  return "Nutritionist catalog · Approved";
}

function allergenSummary(row: WholeFoodSearchRow) {
  const names = row.allergens
    .filter((tag) => tag !== "unknown" && (WHOLE_FOOD_ALLERGENS as readonly string[]).includes(tag))
    .map((tag) => ALLERGEN_LABELS[tag as WholeFoodAllergen]);
  if (row.allergen_review_status === "unknown") return "Unknown; not reviewed";
  if (row.allergen_review_status === "needs_review") {
    return names.length ? `Needs review · ${names.join(", ")} · unknown` : "Needs review · unknown";
  }
  return names.length ? `Reviewed · ${names.join(", ")}` : "Reviewed · no allergens listed";
}

function nutrientValue(value: number | null | undefined, unit: string) {
  return typeof value === "number" && Number.isFinite(value) ? `${value} ${unit}` : "Unknown";
}

function pageHref({ q, category, allergen, offset }: { q: string; category: string; allergen: string; offset: number }) {
  const params = new URLSearchParams({ tab: "foods" });
  if (q) params.set("catalog_q", q);
  if (category) params.set("catalog_category", category);
  if (allergen) params.set("catalog_allergen", allergen);
  if (offset > 0) params.set("catalog_offset", String(offset));
  return `/nutrition-studio?${params.toString()}`;
}

export function WholeFoodCatalogBrowser({
  q,
  category,
  allergen,
  offset,
  rows,
  error,
  searched,
  canDraft,
}: {
  q: string;
  category: string;
  allergen: string;
  offset: number;
  rows: WholeFoodSearchRow[] | null;
  error?: string;
  searched: boolean;
  canDraft: boolean;
}) {
  return (
    <section className="space-y-5 rounded-2xl border border-border bg-surface p-5" aria-labelledby="whole-food-catalog-title">
      <div>
        <h2 id="whole-food-catalog-title" className="text-3xl"><T>Whole-food catalog</T></h2>
        <p className="text-sm text-muted"><T>Search reviewed USDA foods and your own private or pending entries. Shared USDA foods become recipe-ready after you add a private snapshot to My Foods.</T></p>
      </div>
      <form method="get" action="/nutrition-studio" className="grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-2 lg:grid-cols-4">
        <input type="hidden" name="tab" value="foods" />
        <Field label="Search whole foods" name="catalog_q" maxLength={100} defaultValue={q} disabled={!canDraft} />
        <label className="block space-y-1.5">
          <span className="text-sm font-medium"><T>Category</T></span>
          <select name="catalog_category" className="field-input min-h-11" defaultValue={category} disabled={!canDraft}>
            <option value=""><T>All categories</T></option>
            {WHOLE_FOOD_CATEGORIES.map((item) => <option key={item} value={item}>{CATEGORY_LABELS[item]}</option>)}
          </select>
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium"><T>Allergen filter</T></span>
          <select name="catalog_allergen" className="field-input min-h-11" defaultValue={allergen} disabled={!canDraft}>
            <option value=""><T>Any allergen status</T></option>
            <option value="unknown"><T>Unknown or needs review</T></option>
            {WHOLE_FOOD_ALLERGENS.map((item) => <option key={item} value={item}>{ALLERGEN_LABELS[item]}</option>)}
          </select>
        </label>
        <div className="flex items-end gap-3">
          <button type="submit" disabled={!canDraft} className="btn-secondary min-h-11 px-4 py-2"><T>Search catalog</T></button>
          {(q || category || allergen || offset > 0) && <Link href="/nutrition-studio?tab=foods" className="inline-flex min-h-11 items-center px-2 text-sm text-link"><T>Clear</T></Link>}
        </div>
      </form>

      {!canDraft && <p role="status" className="rounded-xl border border-border p-3 text-sm text-muted"><T>Catalog search and food drafting are available in the Nutritionist workspace while authoring access is current.</T></p>}
      {error && <p role="alert" className="rounded-xl border border-danger p-4 text-sm text-danger">{error}</p>}
      {!error && searched && rows?.length === 0 && <p role="status" className="rounded-xl border border-border p-4 text-sm text-muted"><T>No whole foods matched this page of results.</T></p>}
      {!searched && !error && <p className="rounded-xl border border-border p-4 text-sm text-muted"><T>Enter a name or choose a category or allergen filter to search. Search results are paged and do not show a fabricated total.</T></p>}

      {!error && rows && rows.length > 0 && <>
        <div className="grid gap-4 lg:grid-cols-2">
          {rows.map((row) => {
            const copyable = row.source === "usda"
              && row.status === "approved"
              && row.allergen_review_status === "reviewed"
              && row.is_single_ingredient_confirmed
              && row.revision === row.facts_revision;
            return (
              <article key={`${row.food_id}:${row.revision}`} className="space-y-3 rounded-xl border border-border p-4">
                <header>
                  <h3 className="text-lg font-semibold">{row.name}</h3>
                  <p className="text-xs text-muted">{sourceStatus(row)} · Revision {row.revision}</p>
                  <p className="text-sm text-muted">{CATEGORY_LABELS[row.category]}{row.subcategory ? ` · ${row.subcategory}` : ""}</p>
                </header>
                <div className="grid gap-x-3 gap-y-1 text-sm sm:grid-cols-2">
                  {NUTRIENTS.map(({ key, label, unit }) => (
                    <p key={key}><span className="font-medium">{label}:</span> {nutrientValue(row.nutrients_per_100g?.[key], unit)} <span className="text-muted">per 100 g</span></p>
                  ))}
                </div>
                <p className="text-sm"><span className="font-medium"><T>Allergen information:</T></span> {allergenSummary(row)}</p>
                <p className="text-xs text-muted">{row.is_single_ingredient_confirmed ? <T>Single ingredient confirmed</T> : <T>Single ingredient not confirmed</T>}</p>
                {row.portions_grams.length > 0 && <p className="text-xs text-muted"><T>Known gram portions:</T> {row.portions_grams.map((portion) => `${portion.label} (${portion.grams} g)`).join(" · ")}</p>}
                {copyable && canDraft ? (
                  <ActionForm action={copyApprovedUsdaFood} className="flex flex-wrap items-center gap-3">
                    <input type="hidden" name="food_id" value={row.food_id} />
                    <input type="hidden" name="expected_revision" value={row.revision} />
                    <SubmitButton pendingText="Adding…" className="btn-primary min-h-11 px-4 py-2"><T>Add to My Foods</T></SubmitButton>
                    <FormStatus />
                  </ActionForm>
                ) : row.status === "approved" ? (
                  <p className="rounded-lg bg-surface-raised p-3 text-sm text-muted"><T>Approved catalog food · Read-only here. Add to My Foods is available for reviewed USDA records.</T></p>
                ) : (
                  <p className="rounded-lg bg-surface-raised p-3 text-sm text-muted"><T>This is your private catalog entry. It is already listed in My Foods.</T></p>
                )}
              </article>
            );
          })}
        </div>
        <nav aria-label="Whole-food search pages" className="flex items-center justify-between gap-3">
          {offset > 0
            ? <Link href={pageHref({ q, category, allergen, offset: Math.max(0, offset - CATALOG_PAGE_SIZE) })} className="btn-secondary inline-flex min-h-11 items-center px-4 py-2"><T>Previous results</T></Link>
            : <span />}
          {rows.length === CATALOG_PAGE_SIZE && offset + CATALOG_PAGE_SIZE <= CATALOG_MAX_OFFSET && <Link href={pageHref({ q, category, allergen, offset: offset + CATALOG_PAGE_SIZE })} className="btn-secondary inline-flex min-h-11 items-center px-4 py-2"><T>Next results</T></Link>}
        </nav>
      </>}
    </section>
  );
}
