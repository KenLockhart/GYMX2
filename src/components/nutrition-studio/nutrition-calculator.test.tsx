import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NutritionCalculator } from "./nutrition-calculator";

describe("NutritionCalculator privacy and controls", () => {
  it("starts with no profile values or estimates and has hide/clear controls without a submission form", () => {
    const html = renderToStaticMarkup(createElement(NutritionCalculator));

    expect(html).toContain("not saved, sent, or filled from your profile");
    expect(html).toContain('id="calculator-sex"');
    expect(html).toContain('value=""');
    expect(html).toContain("Weight (lb)");
    expect(html).toContain("Height (ft)");
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("Hide energy results");
    expect(html).toContain("Clear all inputs and results");
    expect(html).toContain("available only for adults age 18 or older");
    expect(html).toContain("Unavailable");
    expect(html).toContain("Enter all three macro values");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("action=");
    expect(html).not.toContain("localStorage");
  });
});
