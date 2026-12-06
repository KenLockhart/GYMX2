import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  createClient: vi.fn(),
  rpc: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));

import { reviewWholeFoodCatalogEntry } from "./actions";

const FOOD_ID = "a4300000-0000-4000-8000-000000000707";
const REVIEW_ID = "a4400000-0000-4000-8000-000000000707";

function form(values: Record<string, string | string[]>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) {
    if (Array.isArray(value)) value.forEach((item) => data.append(key, item));
    else data.set(key, value);
  }
  return data;
}

describe("Admin whole-food catalog review action", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAdmin.mockResolvedValue(undefined);
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    mocks.createClient.mockResolvedValue({ rpc: mocks.rpc });
  });

  it("uses the exact USDA food revision with explicit category, allergen, and single-ingredient decisions", async () => {
    mocks.rpc.mockResolvedValue({ data: FOOD_ID, error: null });
    await expect(reviewWholeFoodCatalogEntry({}, form({
      review_kind: "usda_import",
      decision: "approve",
      food_id: FOOD_ID,
      expected_revision: "9",
      category: "produce",
      subcategory: "fruits",
      reviewed_allergen: ["milk", "peanuts"],
      single_ingredient: "true",
      confirm_review: "true",
      note: "Reviewed against source facts.",
    }))).resolves.toEqual({ message: "Catalog review approved." });

    expect(mocks.requireAdmin).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenCalledWith("review_usda_whole_food", {
      p_food_id: FOOD_ID,
      p_expected_revision: 9,
      p_approve: true,
      p_category: "produce",
      p_subcategory: "fruits",
      p_reviewed_allergens: ["milk", "peanuts"],
      p_is_single_ingredient_confirmed: true,
      p_note: "Reviewed against source facts.",
    });
  });

  it("uses the exact review queue ID for a Nutritionist submission", async () => {
    await reviewWholeFoodCatalogEntry({}, form({
      review_kind: "nutritionist_submission",
      decision: "reject",
      review_id: REVIEW_ID,
      reviewed_allergen: ["soy"],
      note: "Source is unclear.",
    }));

    expect(mocks.rpc).toHaveBeenCalledWith("review_nutritionist_whole_food_submission", {
      p_review_id: REVIEW_ID,
      p_approve: false,
      p_reviewed_allergens: ["soy"],
      p_note: "Source is unclear.",
    });
  });

  it("requires an explicit allergen review and single-ingredient confirmation before USDA approval", async () => {
    const result = await reviewWholeFoodCatalogEntry({}, form({
      review_kind: "usda_refresh",
      decision: "approve",
      food_id: FOOD_ID,
      expected_revision: "2",
      category: "legumes",
    }));

    expect(result.error).toContain("Confirm that you reviewed");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("maps stale revisions to a reload instruction without exposing database details", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "raw backend detail" } });

    const result = await reviewWholeFoodCatalogEntry({}, form({
      review_kind: "usda_refresh",
      decision: "reject",
      food_id: FOOD_ID,
      expected_revision: "2",
      category: "legumes",
    }));

    expect(result.error).toContain("revision changed");
    expect(result.error).not.toContain("raw backend detail");
  });

  it("does not report approval success when the review RPC returns no published food ID", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });

    const result = await reviewWholeFoodCatalogEntry({}, form({
      review_kind: "usda_import",
      decision: "approve",
      food_id: FOOD_ID,
      expected_revision: "4",
      category: "legumes",
      confirm_review: "true",
      single_ingredient: "true",
    }));

    expect(result.error).toContain("could not be confirmed");
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("accepts a legitimate null result for rejection", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });

    await expect(reviewWholeFoodCatalogEntry({}, form({
      review_kind: "usda_refresh",
      decision: "reject",
      food_id: FOOD_ID,
      expected_revision: "4",
      category: "legumes",
    }))).resolves.toEqual({ message: "Catalog review rejected." });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/food-catalog");
  });

  it("does not reach catalog review persistence if the Admin guard rejects", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("redirect:/dashboard"));

    await expect(reviewWholeFoodCatalogEntry({}, form({ review_kind: "usda_import", decision: "reject" })))
      .rejects.toThrow("redirect:/dashboard");
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
