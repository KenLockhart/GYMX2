import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NutritionTestResourceNotice } from "./nutrition-test-resource-notice";

describe("NutritionTestResourceNotice", () => {
  it("explains the limited scope and credential limitation for DB-marked test resources", () => {
    const html = renderToStaticMarkup(createElement(NutritionTestResourceNotice, { isTestResource: true }));

    expect(html).toContain("GYMX2 test resource");
    expect(html).toContain("authorized test scope");
    expect(html).toContain("does not verify professional credentials");
  });

  it("does not label normal resources as test resources", () => {
    const html = renderToStaticMarkup(createElement(NutritionTestResourceNotice, { isTestResource: false }));

    expect(html).toBe("");
  });
});
