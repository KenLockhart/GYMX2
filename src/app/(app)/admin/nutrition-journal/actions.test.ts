import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  save: vi.fn(),
  revalidatePath: vi.fn(),
  redirect: vi.fn((path: string) => { throw new Error(`redirect:${path}`); }),
}));

vi.mock("@/lib/auth", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/lib/nutrition-journal-photo-server", () => ({
  saveNutritionJournalPhotoQuotaSettings: mocks.save,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

import { saveNutritionJournalPhotoQuotaAction } from "./actions";

function form(basic: string, premium: string): FormData {
  const data = new FormData();
  data.set("basic_weekly_limit", basic);
  data.set("premium_daily_limit", premium);
  return data;
}

describe("admin nutrition journal photo quota action", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAdmin.mockResolvedValue({
      profile: { id: "c7000000-0000-4000-8000-000000000004", role: "admin", locale: "en" },
    });
    mocks.save.mockResolvedValue(true);
  });

  it("rejects out-of-range or fractional limits with a localized action status", async () => {
    mocks.requireAdmin.mockResolvedValue({
      profile: { id: "c7000000-0000-4000-8000-000000000004", role: "admin", locale: "es" },
    });
    await expect(saveNutritionJournalPhotoQuotaAction(form("3.5", "10")))
      .rejects.toThrow("redirect:/admin/nutrition-journal?status=invalid");
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("saves the two limits under the authenticated admin identity", async () => {
    await expect(saveNutritionJournalPhotoQuotaAction(form("3", "10")))
      .rejects.toThrow("redirect:/admin/nutrition-journal?status=saved");
    expect(mocks.save).toHaveBeenCalledWith({
      basicWeeklyLimit: 3,
      premiumDailyLimit: 10,
      adminId: "c7000000-0000-4000-8000-000000000004",
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/nutrition-journal");
  });

  it("accepts adjustable quota limits at both supported bounds", async () => {
    await expect(saveNutritionJournalPhotoQuotaAction(form("0", "1000")))
      .rejects.toThrow("redirect:/admin/nutrition-journal?status=saved");
    expect(mocks.save).toHaveBeenCalledWith({
      basicWeeklyLimit: 0,
      premiumDailyLimit: 1000,
      adminId: "c7000000-0000-4000-8000-000000000004",
    });
  });

  it("shows a localized error status when the settings write fails", async () => {
    mocks.save.mockResolvedValue(false);
    await expect(saveNutritionJournalPhotoQuotaAction(form("0", "0")))
      .rejects.toThrow("redirect:/admin/nutrition-journal?status=error");
  });
});
