import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAccount: vi.fn(),
  canAuthor: vi.fn(),
  canDraft: vi.fn(),
  createClient: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAccount: mocks.requireAccount }));
vi.mock("@/lib/nutrition-authoring-server", () => ({
  canAuthorPrivateNutritionContent: mocks.canAuthor,
  canManagePrivateNutritionDrafts: mocks.canDraft,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));

import { createNutritionFood, deleteNutritionFood, setNutritionFoodFavorite } from "./food-actions";
import { deletePrivateNutritionRecipe, refreshPrivateNutritionRecipeFacts, savePrivateNutritionRecipe } from "./recipe-actions";

const ownerId = "a4200000-0000-4000-8000-000000000709";
const foodId = "a4300000-0000-4000-8000-000000000709";
const recipeId = "a4400000-0000-4000-8000-000000000709";

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

function makeFoodDeleteClient() {
  const maybeSingle = vi.fn().mockResolvedValue({ data: { id: foodId }, error: null });
  const select = vi.fn(() => ({ maybeSingle }));
  const eqOwner = vi.fn(() => ({ select }));
  const eqId = vi.fn(() => ({ eq: eqOwner }));
  const del = vi.fn(() => ({ eq: eqId }));
  const from = vi.fn(() => ({ delete: del }));
  mocks.createClient.mockResolvedValue({ from });
  return { from, del, eqId, eqOwner, maybeSingle };
}

describe("nutrition authoring server actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAccount.mockResolvedValue({ profile: { id: ownerId, role: "coach" } });
    mocks.canAuthor.mockResolvedValue(false);
    mocks.canDraft.mockResolvedValue(false);
  });

  it("lets a revoked owner delete their own food while keeping the owner filter", async () => {
    const client = makeFoodDeleteClient();

    await expect(deleteNutritionFood({}, form({ food_id: foodId })))
      .resolves.toEqual({ message: "Food removed. Saved recipes retain their ingredient facts." });

    expect(mocks.canAuthor).not.toHaveBeenCalled();
    expect(client.eqId).toHaveBeenCalledWith("id", foodId);
    expect(client.eqOwner).toHaveBeenCalledWith("owner_id", ownerId);
  });

  it("lets a revoked owner delete their own recipe through the owner RPC", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    mocks.createClient.mockResolvedValue({ rpc });

    await expect(deletePrivateNutritionRecipe({}, form({ recipe_id: recipeId })))
      .resolves.toEqual({ message: "Private recipe deleted." });

    expect(mocks.canAuthor).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("delete_private_nutrition_recipe", { p_recipe_id: recipeId });
  });

  it("blocks favorites for revoked owners before database work", async () => {
    await expect(setNutritionFoodFavorite({}, form({
      food_id: foodId,
      is_favorite: "true",
    }))).resolves.toEqual({ error: "Private food drafts are available to your Nutritionist workspace." });

    expect(mocks.canDraft).toHaveBeenCalledWith("coach");
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("fails closed for non-coach accounts before recipe draft persistence", async () => {
    mocks.requireAccount.mockResolvedValue({ profile: { id: ownerId, role: "member" } });

    await expect(savePrivateNutritionRecipe({}, form({
      title: "Private breakfast",
      servings: "1",
      ingredients_json: JSON.stringify([{ food_id: foodId, amount: 50, unit: "g" }]),
    }))).resolves.toEqual({ error: "Private recipe drafts are available to your Nutritionist workspace." });

    expect(mocks.canDraft).toHaveBeenCalledWith("member");
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("allows a pending Nutritionist to save an owned private food draft", async () => {
    mocks.canDraft.mockResolvedValue(true);
    const insert = vi.fn().mockResolvedValue({ error: null });
    const from = vi.fn(() => ({ insert }));
    mocks.createClient.mockResolvedValue({ from });

    await expect(createNutritionFood({}, form({
      name: "Test oats",
      basis_kind: "per_100g",
      basis_amount: "100",
      basis_unit: "g",
    }))).resolves.toEqual({ message: "Food saved to your private library." });

    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ owner_id: ownerId, name: "Test oats" }));
    expect(mocks.canDraft).toHaveBeenCalledWith("coach");
  });

  it("persists converted food-form measurements as canonical grams and millilitres", async () => {
    mocks.canDraft.mockResolvedValue(true);
    const insert = vi.fn().mockResolvedValue({ error: null });
    mocks.createClient.mockResolvedValue({ from: vi.fn(() => ({ insert })) });

    await expect(createNutritionFood({}, form({
      name: "Test drink",
      basis_kind: "per_label_serving",
      basis_amount: "240",
      basis_unit: "ml",
      serving_mass_g: "28.349523125",
      serving_volume_ml: "240",
    }))).resolves.toEqual({ message: "Food saved to your private library." });

    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      basis_kind: "per_label_serving",
      basis_amount: 240,
      basis_unit: "ml",
      serving_mass_g: 28.349523125,
      serving_volume_ml: 240,
    }));
  });

  it("rejects display-only units if a client bypasses food-form canonical normalization", async () => {
    mocks.canDraft.mockResolvedValue(true);

    await expect(createNutritionFood({}, form({
      name: "Invalid label unit",
      basis_kind: "per_label_serving",
      basis_amount: "1",
      basis_unit: "cup_label",
    }))).resolves.toEqual({ error: "Choose grams, milliliters, or servings for the label basis." });

    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("rejects display-only recipe units before database persistence", async () => {
    mocks.canDraft.mockResolvedValue(true);

    await expect(savePrivateNutritionRecipe({}, form({
      title: "Private breakfast",
      servings: "1",
      ingredients_json: JSON.stringify([{ food_id: foodId, amount: 1, unit: "oz" }]),
    }))).resolves.toEqual({ error: "Ingredient portions must be finite positive amounts with a selected unit." });

    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("allows a pending Nutritionist to save a private recipe draft through the guarded RPC", async () => {
    mocks.canDraft.mockResolvedValue(true);
    const rpc = vi.fn().mockResolvedValue({ data: recipeId, error: null });
    mocks.createClient.mockResolvedValue({ rpc });

    await expect(savePrivateNutritionRecipe({}, form({
      title: "Private breakfast",
      servings: "1",
      ingredients_json: JSON.stringify([{ food_id: foodId, amount: 50, unit: "g" }]),
    }))).resolves.toEqual({ message: "Private recipe saved. Ingredient facts stay as captured until you refresh them." });

    expect(rpc).toHaveBeenCalledWith("save_private_nutrition_recipe", expect.objectContaining({ p_title: "Private breakfast" }));
    expect(mocks.canDraft).toHaveBeenCalledWith("coach");
    expect(mocks.canAuthor).not.toHaveBeenCalled();
  });

  it("blocks recipe refresh for owners without private draft access before database work", async () => {
    await expect(refreshPrivateNutritionRecipeFacts({}, form({ recipe_id: recipeId })))
      .resolves.toEqual({ error: "Private recipe drafts are available to your Nutritionist workspace." });

    expect(mocks.canDraft).toHaveBeenCalledWith("coach");
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("allows a pending Nutritionist to refresh snapshots on their own recipe via the guarded RPC", async () => {
    mocks.canDraft.mockResolvedValue(true);
    const rpc = vi.fn().mockResolvedValue({ data: 1, error: null });
    mocks.createClient.mockResolvedValue({ rpc });

    await expect(refreshPrivateNutritionRecipeFacts({}, form({ recipe_id: recipeId })))
      .resolves.toEqual({ message: "Refreshed saved facts for 1 ingredient." });

    expect(rpc).toHaveBeenCalledWith("refresh_private_nutrition_recipe_facts", { p_recipe_id: recipeId });
    expect(mocks.canAuthor).not.toHaveBeenCalled();
  });
});
