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
    mocks.requireAccount.mockResolvedValue({ profile: { id: ownerId, role: "coach" } });
    mocks.canDraft.mockResolvedValue(true);
    mocks.createClient.mockImplementation(async () => ({ from: (table: string) => makeQuery(table) }));
    mocks.redirect.mockImplementation((path: string) => { throw new Error(`redirect:${path}`); });
  });

  it("defaults to Foods, keeps the workspace routes one click away, and scopes reads to the account owner", async () => {
    const html = await render();

    expect(html).toContain("Nutrition workspace");
    expect(html).toContain("My food library");
    expect(html).toContain("Add a label-based food");
    expect(html).toContain('data-testid="food-entry-form"');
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
});
