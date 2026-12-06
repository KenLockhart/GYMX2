import { renderToStaticMarkup } from "react-dom/server";
import type { AriaAttributes, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ownerId = "a4200000-0000-4000-8000-000000000707";
const mocks = vi.hoisted(() => ({
  requireAccount: vi.fn(),
  canDraft: vi.fn(),
  createClient: vi.fn(),
  rowsByTable: {} as Record<string, unknown[]>,
  errorByTable: {} as Record<string, unknown>,
  queryLog: [] as { table: string; filters: unknown[][]; ranges: [number, number][] }[],
  redirect: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAccount: mocks.requireAccount }));
vi.mock("@/lib/nutrition-authoring-server", () => ({
  canManagePrivateNutritionDrafts: mocks.canDraft,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/link", () => ({
  default: ({ href, children, className, "aria-current": ariaCurrent }: {
    href: string;
    children?: ReactNode;
    className?: string;
  "aria-current"?: AriaAttributes["aria-current"];
  }) => <a href={href} className={className} aria-current={ariaCurrent}>{children}</a>,
}));
vi.mock("@/i18n/t", () => ({
  T: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/nutrition-studio/food-entry-form", () => ({
  FoodEntryForm: () => <div data-testid="food-entry-form">Food editor</div>,
}));
vi.mock("@/components/nutrition-studio/recipe-form", () => ({
  RecipeForm: ({ foods }: { foods: Array<{ name: string }> }) => <div data-testid="recipe-form">Recipe editor: {foods.length}:{foods[foods.length - 1]?.name ?? "none"}</div>,
}));
vi.mock("@/components/nutrition-studio/private-whole-food-form", () => ({
  PrivateWholeFoodForm: () => <div data-testid="private-whole-food-form">Whole-food entry</div>,
}));
vi.mock("@/components/form-parts", () => ({
  ActionForm: ({ children }: { children?: ReactNode }) => <form>{children}</form>,
  Field: ({ label }: { label: string }) => <label>{label}<input /></label>,
  FormStatus: () => <span />,
  SubmitButton: ({ children }: { children?: ReactNode }) => <button>{children}</button>,
}));
vi.mock("./food-actions", () => ({
  createNutritionFood: vi.fn(),
  deleteNutritionFood: vi.fn(),
  setNutritionFoodFavorite: vi.fn(),
  updateNutritionFood: vi.fn(),
}));
vi.mock("./recipe-actions", () => ({
  deletePrivateNutritionRecipe: vi.fn(),
  duplicatePrivateNutritionRecipe: vi.fn(),
  savePrivateNutritionRecipe: vi.fn(),
}));

import NutritionStudioPage from "./page";

function makeQuery(table: string) {
  const log = { table, filters: [] as unknown[][], ranges: [] as [number, number][] };
  mocks.queryLog.push(log);
  const rows = mocks.rowsByTable[table] ?? [];
  let page = { from: 0, to: Number.POSITIVE_INFINITY };
  const result = {
    data: rows.slice(page.from, page.to + 1),
    error: mocks.errorByTable[table] ?? null,
    count: rows.length,
  };
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "order", "limit", "eq", "ilike"]) {
    chain[method] = (...args: unknown[]) => {
      if (method === "eq" || method === "ilike") log.filters.push([method, ...args]);
      return chain;
    };
  }
  chain.range = (from: number, to: number) => {
    page = { from, to };
    log.ranges.push([from, to]);
    result.data = rows.slice(from, to + 1);
    return chain;
  };
  chain.then = (resolve: (value: typeof result) => unknown, reject?: (reason: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return chain;
}

function foodFixture() {
  return {
    id: "a4300000-0000-4000-8000-000000000707",
    name: "Rolled oats",
    brand: "",
    basis_kind: "per_100g",
    basis_amount: 100,
    basis_unit: "g",
    serving_label: "",
    serving_mass_g: null,
    serving_volume_ml: null,
    nutrients: {},
    allergen_statement: "",
    dietary_tags: [],
    is_favorite: false,
  };
}

async function render(search: Record<string, string | string[] | undefined> = {}) {
  const element = await NutritionStudioPage({ searchParams: Promise.resolve(search) });
  return renderToStaticMarkup(element);
}

describe("Nutrition Studio workspace route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queryLog.length = 0;
    mocks.rowsByTable = {};
    mocks.errorByTable = {};
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    mocks.requireAccount.mockResolvedValue({ profile: { id: ownerId, role: "coach" } });
    mocks.canDraft.mockResolvedValue(true);
    mocks.createClient.mockImplementation(async () => ({ from: (table: string) => makeQuery(table), rpc: mocks.rpc }));
    mocks.redirect.mockImplementation((path: string) => { throw new Error(`redirect:${path}`); });
  });

  it("defaults to Foods, keeps the workspace routes one click away, and scopes reads to the account owner", async () => {
    const html = await render();

    expect(html).toContain("Nutrition workspace");
    expect(html).toContain("My food library");
    expect(html).toContain("Add a label-based food");
    expect(html).toContain('data-testid="food-entry-form"');
    expect(html).toContain("Add a whole food");
    expect(html).toContain('data-testid="private-whole-food-form"');
    expect(html).toContain("Create a recipe");
    expect(html).toContain('href="/nutrition-studio?tab=recipes"');
    expect(html).toContain('href="/nutrition-meal-plans"');
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(mocks.queryLog.filter((query) => query.table === "nutrition_foods").length).toBeGreaterThan(0);
    for (const query of mocks.queryLog.filter((item) => item.table === "nutrition_foods" || item.table === "nutrition_recipes")) {
      expect(query.filters).toContainEqual(["eq", "owner_id", ownerId]);
    }
  });

  it("applies name, brand and favorites filters only to the Foods tab", async () => {
    await render({ q: "Rolled Oats", favorites: "1" });

    const foodQueries = mocks.queryLog.filter((query) => query.table === "nutrition_foods");
    expect(foodQueries).toHaveLength(2);
    for (const query of foodQueries) {
      expect(query.filters).toContainEqual(["eq", "owner_id", ownerId]);
      expect(query.filters).toContainEqual(["eq", "is_favorite", true]);
    }
    expect(foodQueries.flatMap((query) => query.filters)).toContainEqual(["ilike", "name", "%rolled oats%"]);
    expect(foodQueries.flatMap((query) => query.filters)).toContainEqual(["ilike", "brand", "%rolled oats%"]);
    expect(mocks.queryLog.filter((query) => query.table === "nutrition_recipes")).toHaveLength(1);
  });

  it("renders the recipe tab without applying the food search or favorite filters to ingredient options", async () => {
    mocks.rowsByTable.nutrition_foods = [foodFixture()];
    const html = await render({ tab: "recipes", q: "rolled oats", favorites: "1" });

    expect(html).toContain("My recipes");
    expect(html).toContain('data-testid="recipe-form"');
    expect(html).toContain("Open My foods");
    expect(html).toContain("Create a meal plan");
    expect(html).toContain('href="/nutrition-studio?tab=foods"');
    expect(html).toContain('href="/nutrition-meal-plans"');
    const foodQueries = mocks.queryLog.filter((query) => query.table === "nutrition_foods");
    expect(foodQueries.length).toBe(1);
    expect(foodQueries[0].filters).toContainEqual(["eq", "owner_id", ownerId]);
    expect(foodQueries[0].filters.some((filter) =>
      filter[0] === "ilike" || (filter[0] === "eq" && filter[1] === "is_favorite"),
    )).toBe(false);
  });

  it("loads ingredient options past the Foods preview cap before enabling recipe creation", async () => {
    mocks.rowsByTable.nutrition_foods = Array.from({ length: 501 }, (_, index) => ({
      ...foodFixture(),
      id: `a4300000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      name: index === 500 ? "Oldest complete-page food" : `Food ${index + 1}`,
    }));
    const html = await render({ tab: "recipes" });

    expect(html).toContain('data-testid="recipe-form"');
    expect(html).toContain("Recipe editor: 501:Oldest complete-page food");
    const foodQueries = mocks.queryLog.filter((query) => query.table === "nutrition_foods");
    expect(foodQueries).toHaveLength(3);
    expect(foodQueries.flatMap((query) => query.ranges)).toEqual([[0, 249], [250, 499], [500, 749]]);
  });

  it("fails closed on a food dependency error for Recipes", async () => {
    mocks.rowsByTable.nutrition_foods = [foodFixture()];
    mocks.errorByTable.nutrition_foods = new Error("injected food read failure");
    const html = await render({ tab: "recipes" });

    expect(html).toContain("Unable to load your nutrition workspace.");
    expect(html).toContain("Your complete food list could not be loaded");
    expect(html).toContain("Recipe creation is disabled");
    expect(html).not.toContain('data-testid="recipe-form"');
  });

  it("does not render draft creation controls for an actor without private draft access", async () => {
    mocks.canDraft.mockResolvedValue(false);
    mocks.rowsByTable.nutrition_foods = [foodFixture()];
    const html = await render();

    expect(html).toContain("read-only");
    expect(html).not.toContain('data-testid="food-entry-form"');
    expect(mocks.queryLog.filter((query) => query.table === "nutrition_foods")[0].filters)
      .toContainEqual(["eq", "owner_id", ownerId]);
  });

  it("routes the legacy plans tab to the canonical plans page", async () => {
    await expect(render({ tab: "plans" })).rejects.toThrow("redirect:/nutrition-meal-plans");
  });

  it("searches the shared catalog only through the bounded RPC and keeps the exact revision", async () => {
    mocks.rpc.mockResolvedValue({ data: [{
      food_id: "a4300000-0000-4000-8000-000000000707",
      name: "Rolled oats",
      category: "whole_grains",
      subcategory: null,
      allergens: [],
      allergen_review_status: "reviewed",
      is_single_ingredient_confirmed: true,
      nutrients_per_100g: { protein_g: 13.15 },
      full_nutrients: {},
      portions_grams: [],
      source: "usda",
      status: "approved",
      revision: 3,
      facts_revision: 3,
    }], error: null });

    const html = await render({ catalog_q: "oats", catalog_category: "whole_grains", catalog_allergen: "milk", catalog_offset: "50" });

    expect(mocks.rpc).toHaveBeenCalledWith("search_whole_food_catalog", {
      p_query: "oats",
      p_category: "whole_grains",
      p_allergen: "milk",
      p_limit: 50,
      p_offset: 50,
    });
    expect(html).toContain("USDA catalog · Approved · Revision 3");
    expect(html).toContain('name="expected_revision" value="3"');
    expect(mocks.queryLog.some((query) => /whole_food|catalog/i.test(query.table))).toBe(false);
  });

  it("keeps the private food library visible when catalog search fails", async () => {
    mocks.rowsByTable.nutrition_foods = [foodFixture()];
    mocks.rpc.mockResolvedValue({ data: null, error: new Error("injected catalog error") });

    const html = await render({ catalog_q: "oats" });

    expect(html).not.toContain("Unable to load your nutrition workspace.");
    expect(html).toContain("Rolled oats");
    expect(html).toContain("Catalog search is temporarily unavailable");
    expect(html).not.toContain("No whole foods matched this page");
  });

  it("renders a copied catalog revision from the private owner food list for recipe use", async () => {
    mocks.rowsByTable.nutrition_foods = [{
      ...foodFixture(),
      id: "a4300000-0000-4000-8000-000000000708",
      name: "USDA oats snapshot",
      category: "whole_grains",
      subcategory: null,
      allergens: [],
      allergen_review_status: "reviewed",
      is_single_ingredient_confirmed: true,
      nutrients_per_100g: { protein_g: 13.15 },
      full_nutrients: {},
      portions_grams: [],
      catalog_source: "nutritionist",
      catalog_status: "private",
      catalog_revision: 1,
      catalog_facts_revision: 1,
      copied_from_food_id: "a4300000-0000-4000-8000-000000000709",
      copied_from_revision: 5,
    }];

    const html = await render();

    expect(html).toContain("My food · Private whole food");
    expect(html).toContain("USDA source snapshot, catalog revision 5");
    expect(html).toContain("Single ingredient confirmed");
    expect(mocks.queryLog.some((query) => query.table === "nutrition_food_catalog")).toBe(false);
  });

  it("does not query shared catalog data when private authoring access is unavailable", async () => {
    mocks.canDraft.mockResolvedValue(false);

    const html = await render({ catalog_q: "oats" });

    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(html).toContain("Catalog search and food drafting are available");
  });

  it("clamps catalog pagination to the RPC maximum and omits Next at the bound", async () => {
    const template = {
      food_id: "catalog-food",
      name: "Oats",
      category: "whole_grains",
      subcategory: null,
      allergens: [],
      allergen_review_status: "reviewed",
      is_single_ingredient_confirmed: true,
      nutrients_per_100g: {},
      full_nutrients: {},
      portions_grams: [],
      source: "usda",
      status: "approved",
      revision: 1,
      facts_revision: 1,
    };
    mocks.rpc.mockResolvedValue({
      data: Array.from({ length: 50 }, (_, index) => ({ ...template, food_id: `catalog-food-${index}` })),
      error: null,
    });

    const html = await render({ catalog_q: "oats", catalog_offset: "100001" });

    expect(mocks.rpc).toHaveBeenCalledWith("search_whole_food_catalog", expect.objectContaining({ p_offset: 100000, p_limit: 50 }));
    expect(html).not.toContain("Next results");
  });
});
