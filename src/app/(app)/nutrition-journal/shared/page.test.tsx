import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAccount: vi.fn(),
  redirect: vi.fn(),
  loadReview: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAccount: mocks.requireAccount }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/nutrition-journal-sharing-server", () => ({
  loadSharedNutritionJournalReview: mocks.loadReview,
}));
vi.mock("../sharing/actions", () => ({ saveSharedNutritionJournalFeedback: "save-feedback" }));

import SharedNutritionJournalPage from "./page";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAccount.mockResolvedValue({ profile: { id: "coach-id", role: "coach", locale: "en" } });
  mocks.redirect.mockImplementation((path: string) => { throw new Error("REDIRECT:" + path); });
  mocks.loadReview.mockResolvedValue({
    members: [{ member_id: "c7300000-0000-4000-8000-000000000001", member_name: "Taylor Member" }],
    selectedMember: { member_id: "c7300000-0000-4000-8000-000000000001", member_name: "Taylor Member" },
    days: [{
      entry_date: "2026-12-16",
      logged_entry_count: 3,
      items: [{ kind: "food", name: "Oatmeal", mealSlot: "breakfast", amount: 1, amountUnit: "serving" }],
      water_ml: 500,
      reaction: "💚",
      day_note: "Nice consistency.",
    }],
    weekStart: "2026-12-14",
    weekEnd: "2026-12-20",
    weekLabel: "Dec 14–20, 2026",
  });
});

describe("shared nutrition journal review page", () => {
  it("renders the shared weekly projection with the same feedback controls for a professional", async () => {
    const html = renderToStaticMarkup(await SharedNutritionJournalPage({ searchParams: Promise.resolve({}) }));

    expect(html).toContain("Shared journal summaries");
    expect(html).toContain("Taylor Member");
    expect(html).toContain("Dec 14–20, 2026");
    expect(html).toContain("Oatmeal");
    expect(html).toContain("Breakfast");
    expect(html).toContain("1 serving");
    expect(html).toContain("500 ml");
    expect(html).toContain("💚");
    expect(html).toContain("Nice consistency.");
    expect(html).toContain('name="reaction"');
    expect(html).toContain('name="day_note"');
    expect(html).toContain("Save reaction and note");
    expect(html).toContain("Professionals can see logged food, drinks, and supplements");
    expect(mocks.loadReview).toHaveBeenCalledOnce();
  });

  it("keeps the existing professional role gate", async () => {
    mocks.requireAccount.mockResolvedValue({ profile: { id: "member-id", role: "member", locale: "en" } });

    await expect(SharedNutritionJournalPage({ searchParams: Promise.resolve({}) }))
      .rejects.toThrow("REDIRECT:/dashboard");
    expect(mocks.loadReview).not.toHaveBeenCalled();
  });
});
