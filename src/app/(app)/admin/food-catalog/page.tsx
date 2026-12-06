import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { WHOLE_FOOD_ALLERGENS, WHOLE_FOOD_CATEGORIES, type WholeFoodCategory } from "@/lib/whole-food-catalog";
import { NUTRIENTS } from "@/lib/nutrition-studio";
import { Field, FormStatus, ActionForm, SubmitButton } from "@/components/form-parts";
import { T } from "@/i18n/t";
import { reviewWholeFoodCatalogEntry } from "./actions";

export const metadata: Metadata = { title: "Whole-food catalog review" };
export const dynamic = "force-dynamic";
const REVIEW_PAGE_SIZE = 50;
const REVIEW_MAX_OFFSET = 100_000;

type ReviewRow = {
  review_id: string | null;
  food_id: string;
  revision: number;
  review_kind: "nutritionist_submission" | "usda_import" | "usda_refresh";
  source: "usda" | "admin" | "nutritionist";
  name: string;
  category: WholeFoodCategory;
  subcategory: "vegetables" | "fruits" | null;
  allergens: string[];
  allergen_review_status: "unknown" | "needs_review" | "reviewed";
  is_single_ingredient_confirmed?: boolean;
  nutrients_per_100g: Record<string, number | null>;
  full_nutrients: Record<string, { amount: number | null; unit: string; name?: string }>;
  portions_grams: { label: string; grams: number }[];
  submitted_by: string | null;
  submitted_at: string | null;
  snapshot: Record<string, unknown>;
};

const CATEGORY_LABELS: Record<WholeFoodCategory, string> = {
  meat: "Meat", poultry: "Poultry", seafood: "Seafood", produce: "Produce",
  dairy_eggs: "Dairy and eggs", whole_grains: "Whole grains", legumes: "Legumes",
  nuts_seeds: "Nuts and seeds", spices_herbs: "Spices and herbs", oils_fats: "Oils and fats", other: "Other",
};

const ALLERGEN_LABELS: Record<(typeof WHOLE_FOOD_ALLERGENS)[number], string> = {
  milk: "Milk", eggs: "Eggs", fish: "Fish", shellfish: "Crustacean shellfish",
  tree_nuts: "Tree nuts", peanuts: "Peanuts", wheat: "Wheat", soy: "Soy", sesame: "Sesame",
};

function href(q: string, category: string, offset: number) {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (category) params.set("category", category);
  if (offset > 0) params.set("offset", String(offset));
  const query = params.toString();
  return `/admin/food-catalog${query ? `?${query}` : ""}`;
}

function showNutrient(value: number | null | undefined, unit: string) {
  return typeof value === "number" && Number.isFinite(value) ? `${value} ${unit}` : "Unknown";
}

function AllergenReviewFields({ allergens, required }: { allergens: string[]; required: boolean }) {
  return (
    <fieldset className="space-y-2 rounded-xl border border-border p-3">
      <legend className="px-2 text-sm font-semibold"><T>Admin allergen review</T></legend>
      <p className="text-xs text-muted"><T>Select the allergens present in this exact revision. Leave all unchecked only after confirming none are listed.</T></p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {WHOLE_FOOD_ALLERGENS.map((allergen) => (
          <label key={allergen} className="flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
            <input type="checkbox" name="reviewed_allergen" value={allergen} defaultChecked={allergens.includes(allergen)} />
            <T>{ALLERGEN_LABELS[allergen]}</T>
          </label>
        ))}
      </div>
      {required && <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" name="confirm_review" value="true" />
        <T>I reviewed the allergen facts for this exact revision.</T>
      </label>}
    </fieldset>
  );
}

function ReviewCard({ row }: { row: ReviewRow }) {
  const sourceLabel = row.review_kind === "nutritionist_submission"
    ? "Nutritionist submission"
    : row.review_kind === "usda_refresh" ? "USDA refresh candidate" : "USDA import";
  const isUsda = row.review_kind === "usda_import" || row.review_kind === "usda_refresh";
  return (
    <article className="space-y-4 rounded-2xl border border-border bg-surface p-5">
      <header className="space-y-1">
        <h2 className="text-xl font-semibold">{row.name}</h2>
        <p className="text-sm text-muted">{sourceLabel} · revision {row.revision} · {CATEGORY_LABELS[row.category]}{row.subcategory ? ` · ${row.subcategory}` : ""}</p>
        <p className="text-xs text-muted">{row.submitted_at ? `Submitted ${new Date(row.submitted_at).toLocaleString()}` : "USDA catalog revision"}</p>
        {row.review_id && <p className="text-xs text-muted"><T>Review request</T> {row.review_id}</p>}
      </header>
      <div className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-4">
        {NUTRIENTS.map(({ key, label, unit }) => <p key={key}><span className="font-medium">{label}:</span> {showNutrient(row.nutrients_per_100g?.[key], unit)} <span className="text-muted">per 100 g</span></p>)}
      </div>
      <p className="text-sm"><span className="font-medium"><T>Current allergen status:</T></span> {row.allergen_review_status} · {row.allergens.join(", ") || "no tags"}</p>
      {row.portions_grams.length > 0 && <p className="text-xs text-muted"><T>Gram portions:</T> {row.portions_grams.map((portion) => `${portion.label} (${portion.grams} g)`).join(" · ")}</p>}
      <ActionForm action={reviewWholeFoodCatalogEntry} className="space-y-4 rounded-xl border border-border p-4">
        <input type="hidden" name="review_kind" value={row.review_kind} />
        {isUsda ? <>
          <input type="hidden" name="food_id" value={row.food_id} />
          <input type="hidden" name="expected_revision" value={row.revision} />
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium"><T>Admin category decision</T></span>
              <select name="category" className="field-input min-h-11" defaultValue={row.category}>
                {WHOLE_FOOD_CATEGORIES.map((category) => <option key={category} value={category}>{CATEGORY_LABELS[category]}</option>)}
              </select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium"><T>Produce type if applicable</T></span>
              <select name="subcategory" className="field-input min-h-11" defaultValue={row.subcategory ?? ""}>
                <option value=""><T>Not produce / choose if needed</T></option>
                <option value="vegetables"><T>Vegetables</T></option>
                <option value="fruits"><T>Fruits</T></option>
              </select>
            </label>
          </div>
          <AllergenReviewFields allergens={row.allergens} required />
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" name="single_ingredient" value="true" />
            <T>I confirm this exact revision is one ingredient in its natural form.</T>
          </label>
        </> : <>
          <input type="hidden" name="review_id" value={row.review_id ?? ""} />
          <p className="text-sm text-muted"><T>Nutritionist category:</T> {CATEGORY_LABELS[row.category]}{row.subcategory ? ` · ${row.subcategory}` : ""}</p>
          <p className="text-sm text-muted"><T>The submitted revision requires a single-ingredient confirmation before it enters this review queue.</T></p>
          <AllergenReviewFields allergens={row.allergens} required />
        </>}
        <Field label="Review note (optional)" name="note" maxLength={500} />
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" name="decision" value="approve" className="btn-primary min-h-11 px-4 py-2"><T>Approve exact revision</T></button>
          <button type="submit" name="decision" value="reject" className="btn-secondary min-h-11 px-4 py-2"><T>Reject revision</T></button>
          <FormStatus />
        </div>
      </ActionForm>
    </article>
  );
}

export default async function AdminWholeFoodCatalogPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[]; category?: string | string[]; offset?: string | string[] }>;
}) {
  await requireAdmin();
  const params = await searchParams;
  const query = typeof params.q === "string" ? params.q.trim().slice(0, 100) : "";
  const rawCategory = typeof params.category === "string" ? params.category : "";
  const category = (WHOLE_FOOD_CATEGORIES as readonly string[]).includes(rawCategory) ? rawCategory : "";
  const rawOffset = typeof params.offset === "string" ? Number(params.offset) : 0;
  const offset = Number.isSafeInteger(rawOffset) && rawOffset >= 0
    ? Math.floor(Math.min(rawOffset, REVIEW_MAX_OFFSET) / REVIEW_PAGE_SIZE) * REVIEW_PAGE_SIZE
    : 0;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("list_admin_whole_food_catalog_reviews", {
    p_limit: REVIEW_PAGE_SIZE,
    p_query: query,
    p_category: category || null,
    p_offset: offset,
  });
  const responseRows = Array.isArray(data) ? data as unknown as ReviewRow[] : null;
  const reviewKeys = responseRows?.map((row) => row && typeof row === "object"
    ? `${row.review_kind}:${row.review_id ?? row.food_id}:${row.revision}`
    : "") ?? [];
  const rows = !error && responseRows && responseRows.length <= 50
    && responseRows.every((row) => row && typeof row.food_id === "string" && Number.isSafeInteger(row.revision) && typeof row.review_kind === "string")
    && new Set(reviewKeys).size === reviewKeys.length
    ? responseRows
    : null;
  const queueUnavailable = Boolean(error || rows === null);

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <header className="space-y-3">
        <p className="text-xs font-bold uppercase tracking-widest text-accent"><T>Admin · Nutrition governance</T></p>
        <h1 className="text-4xl sm:text-5xl"><T>Whole-food catalog review</T></h1>
        <p className="max-w-3xl text-muted"><T>Review one immutable catalog revision at a time. Decisions here govern shared catalog facts; this page does not create recipes or edit anyone’s private foods.</T></p>
      </header>
      <form method="get" action="/admin/food-catalog" className="grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-3">
        <Field label="Search pending catalog reviews" name="q" maxLength={100} defaultValue={query} />
        <label className="block space-y-1.5">
          <span className="text-sm font-medium"><T>Category filter</T></span>
          <select name="category" className="field-input min-h-11" defaultValue={category}>
            <option value=""><T>All categories</T></option>
            {WHOLE_FOOD_CATEGORIES.map((item) => <option key={item} value={item}>{CATEGORY_LABELS[item]}</option>)}
          </select>
        </label>
        <div className="flex items-end"><button type="submit" className="btn-secondary min-h-11 px-4 py-2"><T>Filter queue</T></button></div>
      </form>
      {queueUnavailable && <p role="alert" className="rounded-xl border border-danger p-4 text-sm text-danger"><T>The catalog review queue is unavailable. No empty queue is being reported.</T></p>}
      {!queueUnavailable && rows?.length === 0 && <p role="status" className="rounded-xl border border-border p-4 text-sm text-muted"><T>No catalog reviews matched this page.</T></p>}
      {!queueUnavailable && rows && <div className="space-y-5">{rows.map((row) => <ReviewCard key={`${row.review_kind}:${row.review_id ?? row.food_id}:${row.revision}`} row={row} />)}</div>}
      {!queueUnavailable && rows && <nav aria-label="Catalog review pages" className="flex items-center justify-between gap-3">
        {offset > 0 ? <Link href={href(query, category, Math.max(0, offset - REVIEW_PAGE_SIZE))} className="btn-secondary inline-flex min-h-11 items-center px-4 py-2"><T>Previous results</T></Link> : <span />}
        {rows.length === REVIEW_PAGE_SIZE && offset + REVIEW_PAGE_SIZE <= REVIEW_MAX_OFFSET && <Link href={href(query, category, offset + REVIEW_PAGE_SIZE)} className="btn-secondary inline-flex min-h-11 items-center px-4 py-2"><T>Next results</T></Link>}
      </nav>}
    </div>
  );
}
