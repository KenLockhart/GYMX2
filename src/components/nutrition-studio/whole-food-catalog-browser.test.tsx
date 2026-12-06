import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/form-parts", () => ({
  ActionForm: ({ children }: { children: ReactNode }) => <form>{children}</form>,
  Field: ({ label, name }: { label: string; name: string }) => <label>{label}<input name={name} /></label>,
  FormStatus: () => <span />,
  SubmitButton: ({ children }: { children: ReactNode }) => <button>{children}</button>,
}));
vi.mock("@/app/(app)/nutrition-studio/catalog-actions", () => ({ copyApprovedUsdaFood: vi.fn() }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/i18n/t", () => ({ T: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

import { WholeFoodCatalogBrowser, type WholeFoodSearchRow } from "./whole-food-catalog-browser";

function row(overrides: Partial<WholeFoodSearchRow> = {}): WholeFoodSearchRow {
  return {
    food_id: "a4300000-0000-4000-8000-000000000707",
    name: "Rolled oats",
    category: "whole_grains",
    subcategory: null,
    allergens: ["unknown"],
    allergen_review_status: "reviewed",
    is_single_ingredient_confirmed: true,
    nutrients_per_100g: { protein_g: 13.15 },
    full_nutrients: {},
    portions_grams: [],
    source: "usda",
    status: "approved",
    revision: 2,
    facts_revision: 2,
    ...overrides,
  };
}

function visibleText(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function buttonLabels(html: string): string[] {
  return [...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)]
    .map(([, label]) => visibleText(label));
}

describe("WholeFoodCatalogBrowser", () => {
  it("shows reviewed USDA facts per 100 grams and carries the exact source revision into Add to My Foods", () => {
    const html = renderToStaticMarkup(<WholeFoodCatalogBrowser
      q="oats" category="" allergen="" offset={0} rows={[row()]}
      searched canDraft
    />);

    expect(html).toContain("USDA catalog · Approved · Revision 2");
    expect(visibleText(html)).toContain("13.15 g per 100 g");
    expect(html).toContain("Reviewed · no allergens listed");
    expect(html).toContain('name="food_id" value="a4300000-0000-4000-8000-000000000707"');
    expect(html).toContain('name="expected_revision" value="2"');
    expect(html).toContain("Add to My Foods");
    expect(html).not.toContain("0 kcal");
  });

  it("does not offer a shared-food copy control for approved non-USDA rows", () => {
    const html = renderToStaticMarkup(<WholeFoodCatalogBrowser
      q="beans" category="legumes" allergen="" offset={0}
      rows={[row({ source: "admin", name: "Admin beans" })]}
      searched canDraft
    />);

    expect(html).toContain("Admin catalog · Approved");
    expect(html).toContain("Approved catalog food · Read-only here");
    expect(buttonLabels(html)).not.toContain("Add to My Foods");
  });

  it("separates unknown allergens from reviewed empty allergen lists", () => {
    const html = renderToStaticMarkup(<WholeFoodCatalogBrowser
      q="lentil" category="" allergen="" offset={0}
      rows={[row({ allergen_review_status: "unknown", allergens: ["unknown"] })]}
      searched canDraft
    />);

    expect(html).toContain("Unknown; not reviewed");
    expect(html).toContain("Unknown");
  });

  it("shows an unavailable error without presenting a false empty result", () => {
    const html = renderToStaticMarkup(<WholeFoodCatalogBrowser
      q="oats" category="" allergen="" offset={0} rows={null}
      error="Catalog search is temporarily unavailable." searched canDraft
    />);

    expect(html).toContain('role="alert"');
    expect(html).toContain("Catalog search is temporarily unavailable.");
    expect(html).not.toContain("No whole foods matched");
  });
});
