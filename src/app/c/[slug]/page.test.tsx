import { beforeEach, describe, expect, it, vi } from "vitest";

const { getPublicCoachPage, notFound } = vi.hoisted(() => ({
  getPublicCoachPage: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));

vi.mock("@/lib/public-coach-pages", () => ({ getPublicCoachPage }));
vi.mock("next/navigation", () => ({ notFound }));
vi.mock("next/link", () => ({ default: () => null }));
vi.mock("@/components/game-parts", () => ({ BadgeRow: () => null }));
vi.mock("@/lib/achievements-data", () => ({ loadBadges: vi.fn() }));
vi.mock("@/lib/armory", () => ({ formatMoney: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentAccount: vi.fn() }));
vi.mock("@/lib/onboarding", () => ({ goalLabel: vi.fn() }));
vi.mock("@/lib/programs", () => ({ weeksLabel: vi.fn() }));
vi.mock("@/lib/public-pages", () => ({
  ratingSummary: vi.fn(),
  reviewerName: vi.fn(),
  stars: vi.fn(),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/env", () => ({ getSiteUrl: () => "https://gymx2.test" }));

import PublicCoachPage, { generateMetadata } from "./page";

describe("public coach route visibility", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getPublicCoachPage.mockResolvedValue(null);
  });

  it("returns not-found metadata when the visibility lookup returns no coach", async () => {
    await expect(
      generateMetadata({ params: Promise.resolve({ slug: "hidden-coach" }) }),
    ).resolves.toEqual({ title: "Coach not found" });
  });

  it("does not render a coach page when the visibility lookup returns no coach", async () => {
    await expect(
      PublicCoachPage({ params: Promise.resolve({ slug: "hidden-coach" }) }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
