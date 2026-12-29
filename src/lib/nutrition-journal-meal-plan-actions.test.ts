import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAccount: vi.fn(),
  requireAuthenticatedAccount: vi.fn(),
  rpc: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  requireAccount: mocks.requireAccount,
  requireAuthenticatedAccount: mocks.requireAuthenticatedAccount,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ rpc: mocks.rpc }),
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));

import { markNutritionPlanMealEaten } from "./nutrition-journal-meal-plan-actions";

const assignmentId = "b9000000-0000-4000-8000-000000000001";
const planId = "b9000000-0000-4000-8000-000000000002";

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

function assignedForm(overrides: Record<string, string> = {}) {
  return form({
    source_kind: "assigned",
    source_id: assignmentId,
    source_meal_id: "",
    source_revision: "",
    entry_date: "2026-12-16",
    day_index: "1",
    meal_slot: "lunch",
    meal_position: "1",
    ...overrides,
  });
}

describe("markNutritionPlanMealEaten", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAccount.mockResolvedValue({ profile: { role: "member" } });
    mocks.requireAuthenticatedAccount.mockResolvedValue({ profile: { role: "member" } });
    mocks.rpc.mockResolvedValue({ data: [{ created: true }], error: null });
  });

  it("uses the assigned-member account gate and sends source coordinates and the form occurrence date", async () => {
    const result = await markNutritionPlanMealEaten({}, assignedForm({ meal_title: "forged title" }));

    expect(result).toEqual({ message: "meal_logged" });
    expect(mocks.requireAccount).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenCalledWith("mark_my_nutrition_plan_meal_eaten", {
      p_source_kind: "assigned",
      p_source_id: assignmentId,
      p_source_meal_id: null,
      p_source_revision: null,
      p_entry_date: "2026-12-16",
      p_day_index: 1,
      p_meal_slot: "lunch",
      p_meal_position: 1,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/nutrition-journal");
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/assigned-meal-plans/${assignmentId}`);
  });

  it("uses the authenticated-owner gate for personal plans and returns an idempotent status", async () => {
    mocks.rpc.mockResolvedValue({ data: [{ created: false }], error: null });
    const result = await markNutritionPlanMealEaten({}, form({
      source_kind: "personal",
      source_id: planId,
      source_meal_id: "b9450000-0000-4000-8000-000000000001",
      source_revision: "7",
      entry_date: "2026-12-16",
      day_index: "2",
      meal_slot: "pre_workout",
      meal_position: "3",
    }));

    expect(result).toEqual({ message: "meal_already_logged" });
    expect(mocks.requireAuthenticatedAccount).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenCalledWith("mark_my_nutrition_plan_meal_eaten", {
      p_source_kind: "personal",
      p_source_id: planId,
      p_source_meal_id: "b9450000-0000-4000-8000-000000000001",
      p_source_revision: 7,
      p_entry_date: "2026-12-16",
      p_day_index: 2,
      p_meal_slot: "pre_workout",
      p_meal_position: 3,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/nutrition-meal-plans/${planId}`);
  });

  it("rejects invalid dates and coordinates before authentication or database writes", async () => {
    const result = await markNutritionPlanMealEaten({}, assignedForm({ meal_slot: "water" }));

    expect(result).toEqual({ error: "invalid_meal" });
    expect(mocks.requireAccount).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("rejects malformed and impossible Eastern occurrence dates", async () => {
    const result = await markNutritionPlanMealEaten({}, assignedForm({ entry_date: "2026-02-30" }));

    expect(result).toEqual({ error: "invalid_meal" });
    expect(mocks.requireAccount).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("requires a stable owned-meal identifier for personal completions", async () => {
    const result = await markNutritionPlanMealEaten({}, form({
      source_kind: "personal",
      source_id: planId,
      source_revision: "7",
      entry_date: "2026-12-16",
      day_index: "2",
      meal_slot: "pre_workout",
      meal_position: "3",
    }));

    expect(result).toEqual({ error: "invalid_meal" });
    expect(mocks.requireAuthenticatedAccount).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("does not write when the existing assigned membership gate fails", async () => {
    mocks.requireAccount.mockRejectedValue(new Error("membership required"));

    await expect(markNutritionPlanMealEaten({}, assignedForm())).rejects.toThrow("membership required");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("returns a neutral error code when the journal entry cap is reached", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "54000" } });

    await expect(markNutritionPlanMealEaten({}, assignedForm())).resolves.toEqual({ error: "journal_limit" });
  });
});
