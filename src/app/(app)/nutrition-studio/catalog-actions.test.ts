import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAccount: vi.fn(),
  canDraft: vi.fn(),
  createClient: vi.fn(),
  revalidatePath: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAccount: mocks.requireAccount }));
vi.mock("@/lib/nutrition-authoring-server", () => ({ canManagePrivateNutritionDrafts: mocks.canDraft }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));

import { copyApprovedUsdaFood, createPrivateWholeFood, submitPrivateWholeFood } from "./catalog-actions";

const OWNER_ID = "a4200000-0000-4000-8000-000000000707";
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

describe("whole-food nutrition actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAccount.mockResolvedValue({ profile: { id: OWNER_ID, role: "coach" } });
    mocks.canDraft.mockResolvedValue(true);
    mocks.rpc.mockResolvedValue({ data: FOOD_ID, error: null });
    mocks.createClient.mockResolvedValue({ rpc: mocks.rpc });
  });

  it("copies only the exact public USDA row and revision through the guarded RPC", async () => {
    await expect(copyApprovedUsdaFood({}, form({
      food_id: FOOD_ID,
      expected_revision: "7",
    }))).resolves.toEqual({ message: "Food added to My Foods. Its catalog facts are saved as a private snapshot." });

    expect(mocks.rpc).toHaveBeenCalledWith("copy_approved_usda_food_to_private", {
      p_food_id: FOOD_ID,
      p_expected_revision: 7,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/nutrition-studio");
  });

  it("does not call persistence for malformed IDs or revisions", async () => {
    await expect(copyApprovedUsdaFood({}, form({ food_id: "not-a-uuid", expected_revision: "1" })))
      .resolves.toEqual({ error: "Refresh the catalog result and try again." });
    await expect(submitPrivateWholeFood({}, form({ food_id: FOOD_ID, expected_revision: "0" })))
      .resolves.toEqual({ error: "Save the private food before submitting it for review." });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("leaves stale catalog copies unchanged with a refresh instruction", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "P0001" } });

    await expect(copyApprovedUsdaFood({}, form({ food_id: FOOD_ID, expected_revision: "1" })))
      .resolves.toEqual({ error: "This catalog revision changed. Search again before adding it." });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("blocks access before creating a food or copying shared facts", async () => {
    mocks.canDraft.mockResolvedValue(false);

    await expect(copyApprovedUsdaFood({}, form({ food_id: FOOD_ID, expected_revision: "1" })))
      .resolves.toEqual({ error: "Private food tools require current Nutritionist workspace access." });
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("saves blank core nutrients as null and keeps unknown allergens explicit", async () => {
    await expect(createPrivateWholeFood({}, form({
      name: "Apple",
      category: "produce",
      subcategory: "fruits",
      single_ingredient: "true",
      portion_label: "One medium apple",
      portion_grams: "182",
    }))).resolves.toMatchObject({
      message: expect.stringContaining("private entry"),
      createdFoodId: FOOD_ID,
      catalogRevision: 1,
    });

    expect(mocks.rpc).toHaveBeenCalledWith("create_private_whole_food", expect.objectContaining({
      p_name: "Apple",
      p_category: "produce",
      p_subcategory: "fruits",
      p_allergens: ["unknown"],
      p_allergen_review_status: "unknown",
      p_is_single_ingredient_confirmed: true,
      p_nutrients_per_100g: {
        energy_kcal: null,
        protein_g: null,
        carbohydrate_g: null,
        fiber_g: null,
        sugar_g: null,
        fat_g: null,
        saturated_fat_g: null,
        sodium_mg: null,
      },
      p_full_nutrients: {},
      p_portions_grams: [{ label: "One medium apple", grams: 182 }],
    }));
  });

  it("keeps an ounce-entered optional portion canonical as measured grams", async () => {
    await createPrivateWholeFood({}, form({
      name: "Measured serving",
      category: "other",
      subcategory: "",
      portion_label: "Measured portion",
      portion_grams: "28.349523125",
    }));

    expect(mocks.rpc).toHaveBeenCalledWith("create_private_whole_food", expect.objectContaining({
      p_portions_grams: [{ label: "Measured portion", grams: 28.349523125 }],
    }));
  });

  it("keeps manually selected allergens in needs-review with unknown retained", async () => {
    await createPrivateWholeFood({}, form({
      name: "Lentils",
      category: "legumes",
      subcategory: "",
      allergen: ["soy", "sesame"],
      protein_g: "9.02",
    }));

    expect(mocks.rpc).toHaveBeenCalledWith("create_private_whole_food", expect.objectContaining({
      p_allergens: ["soy", "sesame", "unknown"],
      p_allergen_review_status: "needs_review",
      p_nutrients_per_100g: expect.objectContaining({ protein_g: 9.02 }),
      p_full_nutrients: { protein_g: { amount: 9.02, unit: "g", name: "Protein" } },
    }));
  });

  it("rejects an incomplete portion and a produce row without its required subtype", async () => {
    const portion = await createPrivateWholeFood({}, form({
      name: "Apple",
      category: "produce",
      subcategory: "fruits",
      portion_label: "One apple",
    }));
    expect(portion.error).toContain("Check the food name");

    const subtype = await createPrivateWholeFood({}, form({ name: "Apple", category: "produce" }));
    expect(subtype.error).toContain("Check the food name");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("submits a saved private revision through the separate review RPC", async () => {
    mocks.rpc.mockResolvedValue({ data: REVIEW_ID, error: null });

    await expect(submitPrivateWholeFood({}, form({ food_id: FOOD_ID, expected_revision: "3" })))
      .resolves.toEqual({ message: "Food submitted for catalog review. Your private copy remains available in My Foods." });
    expect(mocks.rpc).toHaveBeenCalledWith("submit_private_whole_food_for_review", {
      p_food_id: FOOD_ID,
      p_expected_revision: 3,
    });
  });
});
