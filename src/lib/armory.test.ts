import { describe, expect, it } from "vitest";
import {
  categoriesFor,
  categoryLabel,
  describeSize,
  fileExtension,
  addressLines,
  canAccessArmoryAudience,
  canAccessArmoryCategory,
  canAccessArmoryItemAudience,
  deliveryEstimate,
  formatMoney,
  formatPrice,
  orderStatusLabel,
  isCategory,
  parsePrice,
  parseSizes,
  platformFeeCents,
  publicImageUrl,
  safeFileName,
} from "./armory";

describe("formatPrice", () => {
  it("shows dollars", () => {
    expect(formatPrice(2499)).toBe("$24.99");
  });

  it("calls zero free", () => {
    expect(formatPrice(0)).toBe("Free");
  });

  it("hides a missing price", () => {
    expect(formatPrice(null)).toBeNull();
  });
});

describe("parsePrice", () => {
  it.each([
    ["24.99", 2499],
    ["$24.99", 2499],
    ["1,250", 125000],
    ["24", 2400],
    ["0", 0],
  ])("reads %s", (input, cents) => {
    expect(parsePrice(input)).toBe(cents);
  });

  it("treats blank as no price", () => {
    expect(parsePrice("  ")).toBeNull();
  });

  it.each(["ten", "24.999", "-5"])("rejects %s", (input) => {
    expect(parsePrice(input)).toBeNaN();
  });
});

describe("categories", () => {
  it("labels categories", () => {
    expect(categoryLabel("gear")).toBe("Gear");
    expect(categoryLabel("accessories")).toBe("Accessories");
    expect(categoryLabel("supplements")).toBe("Supplements");
    expect(categoryLabel("peptides")).toBe("Peptides");
    expect(categoryLabel("partners")).toBe("Partners");
    expect(categoryLabel("other_products")).toBe("Other");
    expect(categoryLabel("doctor_network")).toBe("Doctor Network");
    expect(categoryLabel("other")).toBe("Legacy / Other");
    expect(categoryLabel("unknown")).toBe("Other");
  });

  it("knows valid categories", () => {
    expect(isCategory("ebook")).toBe(true);
    expect(isCategory("accessories")).toBe(true);
    expect(isCategory("supplements")).toBe(true);
    expect(isCategory("peptides")).toBe(true);
    expect(isCategory("partners")).toBe(true);
    expect(isCategory("other_products")).toBe(true);
    expect(isCategory("doctor_network")).toBe(true);
    expect(isCategory("weapons")).toBe(false);
  });

  it("checks item audience independently from category", () => {
    expect(canAccessArmoryAudience("everyone", null)).toBe(true);
    expect(canAccessArmoryAudience("everyone", "regular")).toBe(true);
    expect(canAccessArmoryAudience("premium", "regular")).toBe(false);
    expect(canAccessArmoryAudience("premium", null)).toBe(false);
    expect(canAccessArmoryAudience("premium", "premium")).toBe(true);
    expect(canAccessArmoryAudience("unknown", "premium")).toBe(false);
  });

  it("limits Peptides, Doctor Network, and Partners to Premium members and professional/admin accounts", () => {
    for (const category of ["peptides", "doctor_network", "partners"]) {
      expect(canAccessArmoryCategory(category, null, null)).toBe(false);
      expect(canAccessArmoryCategory(category, "member", "regular")).toBe(false);
      expect(canAccessArmoryCategory(category, "member", null)).toBe(false);
      expect(canAccessArmoryCategory(category, "member", "premium")).toBe(true);
      // Nutritionists remain coach profiles; no new profile role is introduced.
      expect(canAccessArmoryCategory(category, "coach", null)).toBe(true);
      expect(canAccessArmoryItemAudience("premium", category, "coach", null)).toBe(true);
      expect(canAccessArmoryCategory(category, "admin", null)).toBe(true);
      expect(canAccessArmoryCategory(category, "unknown", "premium")).toBe(false);
      expect(canAccessArmoryItemAudience("everyone", category, "member", "regular")).toBe(false);
      expect(canAccessArmoryItemAudience("premium", category, "member", "premium")).toBe(true);
    }
  });

  it("keeps other category access and per-item audience rules separate", () => {
    expect(canAccessArmoryCategory("supplements", "member", "regular")).toBe(true);
    expect(canAccessArmoryAudience("premium", "regular")).toBe(false);
    expect(canAccessArmoryItemAudience("premium", "supplements", "coach", null)).toBe(false);
    expect(canAccessArmoryItemAudience("premium", "doctor_network", "admin", null)).toBe(false);
    expect(canAccessArmoryCategory("unknown", "member", "premium")).toBe(false);
  });
});

describe("file names", () => {
  it("finds the extension", () => {
    expect(fileExtension("Plan.Final.PDF")).toBe("pdf");
    expect(fileExtension("README")).toBe("");
  });

  it("makes a safe stored name", () => {
    expect(safeFileName("My Meal Plan (v2)!.PDF")).toBe("my-meal-plan-v2.pdf");
    expect(safeFileName("???.pdf")).toBe("file.pdf");
  });
});

describe("publicImageUrl", () => {
  it("builds the public address", () => {
    expect(publicImageUrl("https://x.supabase.co", "abc/cover 1.png")).toBe(
      "https://x.supabase.co/storage/v1/object/public/armory-images/abc/cover%201.png",
    );
  });

  it("returns nothing without an image", () => {
    expect(publicImageUrl("https://x.supabase.co", null)).toBeNull();
  });
});

describe("describeSize", () => {
  it("shows KB and MB", () => {
    expect(describeSize(2048)).toBe("2 KB");
    expect(describeSize(5 * 1024 * 1024)).toBe("5.0 MB");
  });
});

describe("platformFeeCents", () => {
  it.each([
    [1999, 200],
    [1000, 100],
    [105, 11],
    [0, 0],
  ])("takes 10%% of %i cents", (amount, fee) => {
    expect(platformFeeCents(amount)).toBe(fee);
  });
});

describe("formatMoney", () => {
  it("shows zero as dollars", () => {
    expect(formatMoney(0)).toBe("$0.00");
    expect(formatMoney(1799)).toBe("$17.99");
  });
});

describe("parseSizes", () => {
  it("reads a comma list", () => {
    expect(parseSizes("S, M, L, XL")).toEqual(["S", "M", "L", "XL"]);
  });

  it("drops blanks and repeats, and accepts one per line", () => {
    expect(parseSizes("S\n m \n\nM, ,L")).toEqual(["S", "m", "L"]);
  });

  it("allows no sizes", () => {
    expect(parseSizes("  ")).toEqual([]);
  });
});

describe("addressLines", () => {
  it("formats a US address", () => {
    expect(
      addressLines({ line1: "1 Main St", line2: null, city: "Atlanta", state: "GA", postal_code: "30301", country: "US" }),
    ).toEqual(["1 Main St", "Atlanta, GA 30301"]);
  });

  it("handles a missing address", () => {
    expect(addressLines(null)).toEqual([]);
  });
});

describe("categoriesFor", () => {
  it("keeps Gear out of digital items", () => {
    expect(categoriesFor("paid").map((c) => c.value)).not.toContain("gear");
    expect(categoriesFor("download").map((c) => c.value)).not.toContain("gear");
  });

  it("offers Gear for gear and shop links", () => {
    expect(categoriesFor("product").map((c) => c.value)).toContain("gear");
    expect(categoriesFor("link").map((c) => c.value)).toContain("gear");
  });

  it("offers new categories for every allowed kind and retains legacy Other only while editing it", () => {
    expect(categoriesFor("link").map((category) => category.value)).toEqual([
      "ebook",
      "gear",
      "accessories",
      "program",
      "supplements",
      "peptides",
      "doctor_network",
      "partners",
      "other_products",
    ]);
    expect(categoriesFor("link", "other").at(-1)?.value).toBe("other");
    expect(categoriesFor("paid").map((category) => category.value)).toContain("partners");
    expect(categoriesFor("paid", "other").map((category) => category.value)).not.toContain("gear");
  });
});

describe("deliveryEstimate", () => {
  it("shows a structured made-to-order delivery window", () => {
    expect(
      deliveryEstimate({
        made_to_order: true,
        delivery_min_weeks: 3,
        delivery_max_weeks: 4,
      }),
    ).toEqual({ minWeeks: 3, maxWeeks: 4 });
  });

  it("does not show a delivery estimate for ordinary items", () => {
    expect(
      deliveryEstimate({
        made_to_order: false,
        delivery_min_weeks: null,
        delivery_max_weeks: null,
      }),
    ).toBeNull();
  });
});

describe("orderStatusLabel", () => {
  const order = { fulfillment_status: "to_ship", tracking_number: null, refunded_at: null };

  it.each([
    [order, "Preparing to ship"],
    [{ ...order, fulfillment_status: "shipped", tracking_number: "1Z9" }, "Shipped · Tracking 1Z9"],
    [{ ...order, fulfillment_status: "cancelled", refunded_at: "2026-11-08" }, "Refunded"],
    [{ ...order, fulfillment_status: "shipped", refunded_at: "2026-11-08" }, "Shipped · Refunded"],
    [{ ...order, fulfillment_status: "not_needed" }, "Paid"],
  ])("labels %o", (input, label) => {
    expect(orderStatusLabel(input)).toBe(label);
  });
});
