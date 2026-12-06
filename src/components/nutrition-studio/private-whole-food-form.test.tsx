import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/(app)/nutrition-studio/catalog-actions", () => ({
  createPrivateWholeFood: vi.fn(),
  submitPrivateWholeFood: vi.fn(),
}));

import { PrivateWholeFoodForm } from "./private-whole-food-form";

describe("PrivateWholeFoodForm", () => {
  beforeEach(() => vi.clearAllMocks());

  it("offers private per-100-gram entry without treating blank nutrients or allergens as zero or verified", () => {
    const html = renderToStaticMarkup(<PrivateWholeFoodForm />);

    expect(html).toContain("Add a whole food");
    expect(html).toContain("Leave a nutrient blank if you do not know it");
    expect(html).toContain("Blank is saved as unknown, never as zero");
    expect(html).toContain("Manual entries remain unverified");
    expect(html).toContain('name="protein_g"');
    expect(html).toContain('name="category"');
    expect(html).toContain('name="allergen"');
    expect(html).toContain('name="portion_grams" value=""');
    expect(html).toContain("oz (weight)");
    expect(html).toContain("g");
    expect(html).toContain("Submission for catalog review is a separate step after saving.");
    expect(html).toContain("Add to My Foods");
    expect(html).not.toContain("Submit this revision for catalog review");
    expect(html).not.toContain('name="owner_id"');
  });
});
