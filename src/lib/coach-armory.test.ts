import { describe, expect, it } from "vitest";
import { isCoachEbookItem } from "./coach-armory";

describe("coach Armory authoring eligibility", () => {
  it.each(["download", "paid"])("allows an ebook %s", (kind) => {
    expect(isCoachEbookItem({ category: "ebook", kind })).toBe(true);
  });

  it.each([
    { category: "gear", kind: "paid" },
    { category: "ebook", kind: "link" },
    { category: "ebook", kind: "product" },
    { category: "ebook", kind: "preview" },
    { category: "partners", kind: "download" },
  ])("rejects a non-ebook or non-download item: $category/$kind", (item) => {
    expect(isCoachEbookItem(item)).toBe(false);
  });
});
