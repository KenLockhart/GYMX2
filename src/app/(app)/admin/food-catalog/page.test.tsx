import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  createClient: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/app/(app)/admin/food-catalog/actions", () => ({ reviewWholeFoodCatalogEntry: vi.fn() }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/i18n/t", () => ({ T: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("@/components/form-parts", () => ({
  ActionForm: ({ children }: { children: ReactNode }) => <form>{children}</form>,
  Field: ({ label, name }: { label: string; name: string }) => <label>{label}<input name={name} /></label>,
  FormStatus: () => <span />,
  SubmitButton: ({ children }: { children: ReactNode }) => <button>{children}</button>,
}));

import AdminWholeFoodCatalogPage from "./page";

const row = {
  review_id: null,
  food_id: "a4300000-0000-4000-8000-000000000707",
  revision: 4,
  review_kind: "usda_refresh",
  source: "usda",
  name: "Red lentils",
  category: "legumes",
  subcategory: null,
  allergens: ["unknown"],
  allergen_review_status: "unknown",
  is_single_ingredient_confirmed: false,
  nutrients_per_100g: { protein_g: null },
  full_nutrients: {},
  portions_grams: [],
  submitted_by: null,
  submitted_at: null,
  snapshot: {},
};

describe("Admin whole-food catalog review route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAdmin.mockResolvedValue(undefined);
    mocks.rpc.mockResolvedValue({ data: [row], error: null });
    mocks.createClient.mockResolvedValue({ rpc: mocks.rpc });
  });

  it("authenticates and loads a bounded filtered queue through the admin RPC", async () => {
    const element = await AdminWholeFoodCatalogPage({
      searchParams: Promise.resolve({ q: "lentil", category: "legumes", offset: "50" }),
    });
    const html = renderToStaticMarkup(element);

    expect(mocks.requireAdmin).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenCalledWith("list_admin_whole_food_catalog_reviews", {
      p_limit: 50,
      p_query: "lentil",
      p_category: "legumes",
      p_offset: 50,
    });
    expect(html).toContain("Red lentils");
    expect(html).toContain("USDA refresh candidate · revision 4");
    expect(html).toContain("Approve exact revision");
    expect(html).toContain('name="food_id" value="a4300000-0000-4000-8000-000000000707"');
    expect(html).toContain('name="expected_revision" value="4"');
    expect(html).not.toContain("Create a recipe");
  });

  it("does not turn a failed RPC into an empty review queue", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "injected" } });

    const element = await AdminWholeFoodCatalogPage({ searchParams: Promise.resolve({}) });
    const html = renderToStaticMarkup(element);

    expect(html).toContain("The catalog review queue is unavailable");
    expect(html).not.toContain("No catalog reviews matched");
  });

  it("clamps the queue offset to the RPC maximum and omits Next at the bound", async () => {
    mocks.rpc.mockResolvedValue({
      data: Array.from({ length: 50 }, (_, index) => ({ ...row, food_id: `food-${index}` })),
      error: null,
    });

    const element = await AdminWholeFoodCatalogPage({ searchParams: Promise.resolve({ offset: "100001" }) });
    const html = renderToStaticMarkup(element);

    expect(mocks.rpc).toHaveBeenCalledWith("list_admin_whole_food_catalog_reviews", expect.objectContaining({ p_offset: 100000, p_limit: 50 }));
    expect(html).not.toContain("Next results");
  });
});
