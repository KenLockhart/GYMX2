import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NutritionWorkspaceTabs } from "./nutrition-workspace-tabs";

describe("Nutrition workspace tabs", () => {
  it("shows Foods as the selected default route and preserves food filters", () => {
    const html = renderToStaticMarkup(
      <NutritionWorkspaceTabs active="foods" query="rolled oats" favoritesOnly />,
    );
    expect(html).toContain('href="/nutrition-studio?tab=foods&amp;q=rolled+oats&amp;favorites=1"');
    expect(html).toContain('href="/nutrition-studio?tab=recipes"');
    expect(html).toContain('href="/nutrition-meal-plans"');
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  });

  it("keeps the current meal-plan page when moving between workspace tabs", () => {
    const html = renderToStaticMarkup(<NutritionWorkspaceTabs active="plans" page={3} />);
    expect(html).toContain('href="/nutrition-meal-plans?page=3"');
    expect(html).toContain('href="/nutrition-studio?tab=foods"');
    expect(html).toContain('href="/nutrition-studio?tab=recipes"');
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  });
});
