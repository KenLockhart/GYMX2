import { describe, expect, it } from "vitest";
import {
  filterPrintfulApparelProducts,
  parsePrintfulArmorySaleLinks,
  printfulApparelHref,
  printfulSaleHrefForItem,
  selectPrintfulApparelProduct,
} from "./armory-printful-links";

const ITEM_ID = "11111111-1111-4111-8111-111111111111";
const PRODUCT_ID = "22222222-2222-4222-8222-222222222222";

describe("Printful Armory sale links", () => {
  it("parses exact local UUID mappings and builds an encoded-by-validation product route", () => {
    const links = parsePrintfulArmorySaleLinks([{ item_id: ITEM_ID.toUpperCase(), product_id: PRODUCT_ID }]);
    expect(printfulSaleHrefForItem(links, ITEM_ID)).toBe(`/armory/apparel?product=${PRODUCT_ID}`);
    expect(printfulSaleHrefForItem(links, "33333333-3333-4333-8333-333333333333")).toBeNull();
  });

  it.each([
    null,
    { item_id: ITEM_ID, product_id: "external-printful-id" },
    [{ item_id: ITEM_ID, product_id: PRODUCT_ID }, { item_id: ITEM_ID, product_id: PRODUCT_ID }],
    [
      { item_id: ITEM_ID, product_id: PRODUCT_ID },
      { item_id: "33333333-3333-4333-8333-333333333333", product_id: PRODUCT_ID },
    ],
  ])("rejects malformed or conflicting mapping payloads", (payload) => {
    expect(parsePrintfulArmorySaleLinks(payload)).toBeNull();
  });

  it("fails closed on malformed identifiers and selects only an exact requested product", () => {
    expect(printfulApparelHref("not-a-uuid")).toBeNull();
    const products = [{ product_id: PRODUCT_ID }, { product_id: ITEM_ID }];
    expect(filterPrintfulApparelProducts(products, selectPrintfulApparelProduct(undefined))).toHaveLength(2);
    expect(filterPrintfulApparelProducts(products, selectPrintfulApparelProduct(PRODUCT_ID))).toEqual([products[0]]);
    expect(filterPrintfulApparelProducts(products, selectPrintfulApparelProduct("bad"))).toEqual([]);
    expect(filterPrintfulApparelProducts(products, selectPrintfulApparelProduct([PRODUCT_ID]))).toEqual([]);
    expect(filterPrintfulApparelProducts(products, selectPrintfulApparelProduct("33333333-3333-4333-8333-333333333333"))).toEqual([]);
  });
});
