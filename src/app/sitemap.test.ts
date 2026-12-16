import { beforeEach, describe, expect, it, vi } from "vitest";

const { getSiteUrl, listPublicCoachPages } = vi.hoisted(() => ({
  getSiteUrl: vi.fn(),
  listPublicCoachPages: vi.fn(),
}));

vi.mock("@/lib/supabase/env", () => ({ getSiteUrl }));
vi.mock("@/lib/public-coach-pages", () => ({ listPublicCoachPages }));

import sitemap, * as sitemapRoute from "./sitemap";

describe("sitemap", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSiteUrl.mockReturnValue("https://gymx2.test");
  });

  it("uses request-time generation without a revalidation interval", () => {
    expect(sitemapRoute.dynamic).toBe("force-dynamic");
    expect("revalidate" in sitemapRoute).toBe(false);
  });

  it("keeps static URLs when there are no visible coach pages", async () => {
    listPublicCoachPages.mockResolvedValue([]);

    const entries = await sitemap();

    expect(entries.map((entry) => entry.url)).toEqual([
      "https://gymx2.test",
      "https://gymx2.test/terms",
      "https://gymx2.test/privacy",
      "https://gymx2.test/refunds",
    ]);
    expect(listPublicCoachPages).toHaveBeenCalledExactlyOnceWith();
  });

  it("adds coach URLs returned by the visibility-filtered loader", async () => {
    listPublicCoachPages.mockResolvedValue([
      {
        id: "10000000-0000-4000-8000-000000000001",
        display_name: "Visible Coach",
        bio: "",
        specialties: [],
        join_mode: "free",
        public_slug: "visible-coach",
        instagram_url: null,
        tiktok_url: null,
        youtube_url: null,
        x_url: null,
        website_url: null,
        updated_at: "2026-12-10T00:00:00Z",
      },
    ]);

    const entries = await sitemap();

    expect(entries.map((entry) => entry.url)).toContain(
      "https://gymx2.test/c/visible-coach",
    );
  });
});
