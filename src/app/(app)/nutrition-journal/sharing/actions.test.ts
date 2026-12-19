import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  saveNutritionJournalSharingChoice,
  saveSharedNutritionJournalFeedback,
} from "./actions";

const mocks = vi.hoisted(() => ({
  requireAccount: vi.fn(),
  requireAuthenticatedAccount: vi.fn(),
  createClient: vi.fn(),
  rpc: vi.fn(),
  revalidatePath: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  requireAccount: mocks.requireAccount,
  requireAuthenticatedAccount: mocks.requireAuthenticatedAccount,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

describe("nutrition journal sharing actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAccount.mockResolvedValue({ profile: { id: "member-id", role: "member" } });
    mocks.requireAuthenticatedAccount.mockResolvedValue({ profile: { id: "member-id", role: "member" } });
    mocks.createClient.mockResolvedValue({ rpc: mocks.rpc });
    mocks.rpc.mockResolvedValue({ error: null });
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error("REDIRECT:" + path);
    });
  });

  afterEach(() => vi.restoreAllMocks());

  it("saves a per-professional yes choice", async () => {
    await expect(saveNutritionJournalSharingChoice(form({
      professional_id: "c7300000-0000-4000-8000-000000000003",
      share: "true",
    }))).rejects.toThrow("REDIRECT:/nutrition-journal/sharing?updated=yes");

    expect(mocks.rpc).toHaveBeenCalledWith("set_my_nutrition_journal_sharing_consent", {
      p_professional_id: "c7300000-0000-4000-8000-000000000003",
      p_share: true,
    });
    expect(mocks.requireAuthenticatedAccount).toHaveBeenCalledOnce();
    expect(mocks.requireAccount).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/nutrition-journal/sharing");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/nutrition-journal/shared");
  });

  it("saves a per-professional no choice so sharing can be revoked", async () => {
    mocks.requireAccount.mockRejectedValue(new Error("membership entitlement required"));
    await expect(saveNutritionJournalSharingChoice(form({
      professional_id: "c7300000-0000-4000-8000-000000000003",
      share: "false",
    }))).rejects.toThrow("REDIRECT:/nutrition-journal/sharing?updated=no");

    expect(mocks.rpc).toHaveBeenCalledWith("set_my_nutrition_journal_sharing_consent", {
      p_professional_id: "c7300000-0000-4000-8000-000000000003",
      p_share: false,
    });
    expect(mocks.requireAuthenticatedAccount).toHaveBeenCalledOnce();
    expect(mocks.requireAccount).not.toHaveBeenCalled();
  });

  it("rejects malformed consent without calling the database", async () => {
    await expect(saveNutritionJournalSharingChoice(form({
      professional_id: "bad-id",
      share: "maybe",
    }))).rejects.toThrow("REDIRECT:/nutrition-journal/sharing?error=invalid");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("saves feedback for a coach and refreshes both views", async () => {
    mocks.requireAccount.mockResolvedValue({ profile: { id: "coach-id", role: "coach" } });
    await expect(saveSharedNutritionJournalFeedback(form({
      member_id: "c7300000-0000-4000-8000-000000000001",
      entry_date: "2026-12-21",
      reaction: "💚",
      day_note: "  Good progress.  ",
    }))).rejects.toThrow("REDIRECT:/nutrition-journal/shared?member=c7300000-0000-4000-8000-000000000001&updated=saved");

    expect(mocks.rpc).toHaveBeenCalledWith("save_shared_nutrition_journal_day_feedback", {
      p_member_id: "c7300000-0000-4000-8000-000000000001",
      p_entry_date: "2026-12-21",
      p_reaction: "💚",
      p_day_note: "Good progress.",
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/nutrition-journal/shared");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/nutrition-journal/sharing");
  });

  it("rejects feedback from a non-coach", async () => {
    await expect(saveSharedNutritionJournalFeedback(form({
      member_id: "c7300000-0000-4000-8000-000000000001",
      entry_date: "2026-12-21",
      reaction: "💚",
      day_note: "Good progress.",
    }))).rejects.toThrow("REDIRECT:/dashboard");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
