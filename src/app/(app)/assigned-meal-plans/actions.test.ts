import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAccount: vi.fn(),
  setCountry: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAccount: mocks.requireAccount }));
vi.mock("@/lib/nutrition-plan-assignments-server", () => ({ setMyNutritionResourceCountry: mocks.setCountry }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));

import { declareNutritionResourceCountryAction } from "./actions";

const assignmentId = "b3000000-0000-4000-8000-000000000001";

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

describe("member resource-country action", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAccount.mockResolvedValue({ profile: { role: "member" } });
  });

  it("rejects unsupported country values before changing the saved preference", async () => {
    await expect(declareNutritionResourceCountryAction(assignmentId, {}, form({ country: "CA" })))
      .resolves.toMatchObject({ error: expect.any(String) });
    expect(mocks.setCountry).not.toHaveBeenCalled();
  });

  it("uses the membership gate before saving an expired member's country choice", async () => {
    mocks.requireAccount.mockRejectedValue(new Error("membership required"));
    await expect(declareNutritionResourceCountryAction(assignmentId, {}, form({ country: "US" })))
      .rejects.toThrow("membership required");
    expect(mocks.setCountry).not.toHaveBeenCalled();
  });

  it("lets a role-changed account update only its own self-reported availability", async () => {
    mocks.requireAccount.mockResolvedValue({ profile: { role: "admin" } });
    await expect(declareNutritionResourceCountryAction(assignmentId, {}, form({ country: "US" })))
      .resolves.toMatchObject({ message: expect.any(String) });
    expect(mocks.setCountry).toHaveBeenCalledWith("US");
  });

  it("stores only the member's own supported availability choice", async () => {
    mocks.requireAccount.mockResolvedValue({ profile: { role: "member" } });
    await expect(declareNutritionResourceCountryAction(assignmentId, {}, form({ country: "US" })))
      .resolves.toMatchObject({ message: expect.any(String) });
    expect(mocks.setCountry).toHaveBeenCalledWith("US");
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/assigned-meal-plans/${assignmentId}`);
  });
});
