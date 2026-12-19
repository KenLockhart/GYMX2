import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  redirect: vi.fn((path: string) => { throw new Error(`REDIRECT:${path}`); }),
  revalidatePath: vi.fn(),
  requireAuthenticatedAccount: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth", () => ({ requireAuthenticatedAccount: mocks.requireAuthenticatedAccount }));
vi.mock("@/i18n/server", () => ({ getLocale: async () => "es" }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: mocks.rpc }) }));

import {
  addNutritionJournalFoodOrRecipe,
  addNutritionJournalManualFood,
  addNutritionJournalTextDescription,
  addNutritionJournalWater,
  saveNutritionJournalPreference,
  saveNutritionJournalDay,
} from "./actions";

const today = "2026-03-08";
const recipeId = "10000000-0000-4000-8000-000000000002";
const foodId = "10000000-0000-4000-8000-000000000001";

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-03-08T05:15:00.000Z"));
  vi.clearAllMocks();
  mocks.requireAuthenticatedAccount.mockResolvedValue({ profile: { id: "20000000-0000-4000-8000-000000000001", role: "member" } });
  mocks.rpc.mockResolvedValue({ data: [], error: null });
});

afterEach(() => vi.useRealTimers());

describe("private journal server actions", () => {
  it("normalizes an explicit label cup to canonical water millilitres", async () => {
    const result = await addNutritionJournalWater({}, form({
      entry_date: today,
      revision: "3",
      water_amount: "1",
      water_unit: "cup_label",
      personal_notes: "",
    }));

    expect(result.message).toMatch(/agua añadida/i);
    expect(mocks.rpc).toHaveBeenCalledWith("add_private_nutrition_journal_entry", expect.objectContaining({
      p_entry_type: "water",
      p_water_ml: 240,
      p_amount: null,
      p_amount_unit: null,
    }));
  });

  it("rejects forged prior and future days before making an RPC call", async () => {
    for (const entry_date of ["2026-03-07", "2026-03-09"]) {
      const result = await addNutritionJournalManualFood({}, form({
        entry_date, revision: "0", food_name: "Oats", amount: "50", amount_unit: "g", meal_slot: "breakfast", label_basis: "none",
      }));
      expect(result.error).toMatch(/solo se puede cambiar para el día de hoy/i);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("uses server Eastern day at the spring DST midnight boundary", async () => {
    vi.setSystemTime(new Date("2026-03-08T04:59:59.000Z"));
    const result = await saveNutritionJournalDay({}, form({
      entry_date: "2026-03-08", revision: "0", hunger: "", energy: "", personal_notes: "",
    }));
    expect(result.error).toMatch(/solo se puede cambiar para el día de hoy/i);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("revalidates and redirects after saving the check-in with normalized pagination and no private values in the URL", async () => {
    const data = form({
      entry_date: today,
      revision: "2",
      hunger: "3",
      energy: "4",
      personal_notes: "A quiet evening",
      history: "2",
      historyEntries: "1",
      todayEntries: "3",
    });

    await expect(saveNutritionJournalDay({}, data)).rejects.toThrow(
      "REDIRECT:/nutrition-journal?history=2&historyEntries=1&todayEntries=3&checkin=saved#check-in",
    );
    expect(mocks.rpc).toHaveBeenCalledWith("save_private_nutrition_journal_day", {
      p_entry_date: today,
      p_expected_revision: 2,
      p_hunger: 3,
      p_energy: 4,
      p_personal_notes: "A quiet evening",
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/nutrition-journal");
    expect(mocks.redirect).toHaveBeenCalledWith(
      "/nutrition-journal?history=2&historyEntries=1&todayEntries=3&checkin=saved#check-in",
    );
  });

  it("returns invalid check-in values without RPC, revalidation, or success redirect", async () => {
    const result = await saveNutritionJournalDay({}, form({
      entry_date: today,
      revision: "2",
      hunger: "6",
      energy: "4",
      personal_notes: "",
    }));

    expect(result.error).toBeDefined();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("writes a manual consumed-food snapshot request without any catalog write or client snapshot", async () => {
    const result = await addNutritionJournalManualFood({}, form({
      entry_date: today,
      revision: "3",
      food_name: "Oatmeal",
      food_brand: "Kitchen",
      amount: "125",
      amount_unit: "g",
      meal_slot: "breakfast",
      personal_notes: "Warm",
      label_basis: "per_100g",
      label_basis_unit: "g",
      energy_kcal: "71.5",
      protein_g: "2.5",
      food_snapshot: "{\"energy_kcal\":999999}",
      owner_id: "forged-owner",
    }));

    expect(result.message).toMatch(/descripción añadida/i);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith("add_private_nutrition_journal_manual_entry", expect.objectContaining({
      p_entry_date: today,
      p_expected_revision: 3,
      p_name: "Oatmeal",
      p_amount: 125,
      p_basis_kind: "per_100g",
      p_nutrients: expect.objectContaining({ energy_kcal: 71.5, protein_g: 2.5 }),
    }));
    expect(mocks.rpc.mock.calls[0][0]).not.toMatch(/nutrition_foods|nutrition_recipes/i);
    expect(JSON.stringify(mocks.rpc.mock.calls[0][1])).not.toContain("forged-owner");
    expect(JSON.stringify(mocks.rpc.mock.calls[0][1])).not.toContain("999999");
  });

  it("keeps absent label facts unknown and rejects malformed values before the RPC", async () => {
    const noFacts = await addNutritionJournalManualFood({}, form({
      entry_date: today, revision: "0", food_name: "Apple", amount: "1", amount_unit: "serving",
      meal_slot: "snack", label_basis: "none",
    }));
    expect(noFacts.message).toBeDefined();
    expect(mocks.rpc.mock.calls[0][1].p_nutrients).toEqual({});

    mocks.rpc.mockClear();
    const invalid = await addNutritionJournalManualFood({}, form({
      entry_date: today, revision: "0", food_name: "Apple", amount: "1", amount_unit: "serving",
      meal_slot: "snack", label_basis: "none", energy_kcal: "not-a-number",
    }));
    expect(invalid.error).toMatch(/valores de la etiqueta/i);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("saves a typed description through the unmeasured text-entry RPC", async () => {
    const result = await addNutritionJournalTextDescription({}, form({
      entry_date: today, revision: "0", description: "  Té de menta  ",
    }));

    expect(result.message).toMatch(/descripción añadida/i);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith("add_private_nutrition_journal_text_entry", {
      p_entry_date: today, p_expected_revision: 0, p_description: "Té de menta",
    });
  });

  it.each([
    ["on", false, "calorías están visibles"],
    ["", true, "calorías están ocultas"],
  ])("saves the calorie visibility choice with one preference action", async (value, hide, message) => {
    mocks.rpc.mockResolvedValueOnce({ data: hide, error: null });
    const result = await saveNutritionJournalPreference({}, form(value ? { show_calories: value } : {}));

    expect(result.message).toContain(message);
    expect(mocks.rpc).toHaveBeenCalledWith("set_nutrition_journal_calorie_visibility", {
      p_hide_calories: hide,
    });
  });

  it("rejects empty or overlong typed descriptions before the RPC", async () => {
    for (const description of ["   ", "x".repeat(121)]) {
      const result = await addNutritionJournalTextDescription({}, form({
        entry_date: today, revision: "0", description,
      }));
      expect(result.error).toMatch(/descripción de menos de 120 caracteres/i);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("still requires an amount when entering label facts", async () => {
    const result = await addNutritionJournalManualFood({}, form({
      entry_date: today,
      revision: "0",
      food_name: "Yogur",
      meal_slot: "snack",
      label_basis: "per_100g",
      label_basis_unit: "g",
      energy_kcal: "60",
    }));

    expect(result.error).toMatch(/descripción y elige un momento del día/i);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("routes saved item selection to the matching existing-source snapshot RPC", async () => {
    await addNutritionJournalFoodOrRecipe({}, form({
      entry_date: today, revision: "1", source_id: `food:${foodId}`,
      amount: "30", amount_unit: "g", meal_slot: "snack", personal_notes: "",
    }));
    expect(mocks.rpc).toHaveBeenLastCalledWith("add_private_nutrition_journal_entry", expect.objectContaining({
      p_entry_type: "food", p_source_id: foodId, p_amount: 30,
    }));
    await addNutritionJournalFoodOrRecipe({}, form({
      entry_date: today, revision: "1", source_id: `recipe:${recipeId}`,
      amount: "1.5", amount_unit: "serving", meal_slot: "dinner", personal_notes: "",
    }));
    expect(mocks.rpc).toHaveBeenCalledWith("add_private_nutrition_journal_entry", expect.objectContaining({
      p_entry_type: "recipe", p_source_id: recipeId, p_amount: 1.5,
    }));
    expect(mocks.rpc.mock.calls.at(-1)?.[0]).not.toContain("nutrition_foods");
  });
});
