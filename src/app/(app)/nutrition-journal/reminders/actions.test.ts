import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveNutritionJournalReminderPreference } from "./actions";

const mocks = vi.hoisted(() => ({
  requireAccount: vi.fn(),
  createClient: vi.fn(),
  rpc: vi.fn(),
  revalidatePath: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAccount: mocks.requireAccount }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

function form(enabled: string) {
  const data = new FormData();
  data.set("enabled", enabled);
  return data;
}

describe("nutrition journal reminder action", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAccount.mockResolvedValue({ profile: { id: "member-id", role: "member" } });
    mocks.createClient.mockResolvedValue({ rpc: mocks.rpc });
    mocks.rpc.mockResolvedValue({ error: null });
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error("REDIRECT:" + path);
    });
  });

  afterEach(() => vi.restoreAllMocks());

  it.each([
    ["true", true, "enabled"],
    ["false", false, "disabled"],
  ])("stores %s for a member and confirms the new state", async (raw, enabled, status) => {
    await expect(saveNutritionJournalReminderPreference(form(raw)))
      .rejects.toThrow("REDIRECT:/nutrition-journal/reminders?updated=" + status);

    expect(mocks.rpc).toHaveBeenCalledWith("set_nutrition_journal_daily_reminder", {
      p_enabled: enabled,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/nutrition-journal/reminders");
  });

  it("rejects malformed values without calling the preference RPC", async () => {
    await expect(saveNutritionJournalReminderPreference(form("yes")))
      .rejects.toThrow("REDIRECT:/nutrition-journal/reminders?error=invalid");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("shows a neutral failure status when saving fails", async () => {
    mocks.rpc.mockResolvedValue({ error: { code: "XX000" } });
    await expect(saveNutritionJournalReminderPreference(form("true")))
      .rejects.toThrow("REDIRECT:/nutrition-journal/reminders?error=save");
  });

  it("does not allow a non-member to change the reminder preference", async () => {
    mocks.requireAccount.mockResolvedValue({ profile: { id: "coach-id", role: "coach" } });
    await expect(saveNutritionJournalReminderPreference(form("true")))
      .rejects.toThrow("REDIRECT:/dashboard");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});