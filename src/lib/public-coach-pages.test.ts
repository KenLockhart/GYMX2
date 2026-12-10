import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc }),
}));

import { getPublicCoachPage, listPublicCoachPages } from "./public-coach-pages";

const coach = {
  id: "10000000-0000-4000-8000-000000000001",
  display_name: "Visible Coach",
  bio: "A public bio",
  specialties: ["Strength"],
  join_mode: "free",
  public_slug: "visible-coach",
  instagram_url: null,
  tiktok_url: null,
  youtube_url: null,
  x_url: null,
  website_url: null,
  updated_at: "2026-12-10T00:00:00Z",
};

describe("public coach page loading", () => {
  beforeEach(() => vi.clearAllMocks());

  it("uses the visibility-filtered RPC with a normalized slug", async () => {
    rpc.mockResolvedValueOnce({ data: [coach], error: null });

    await expect(getPublicCoachPage("Visible-Coach")).resolves.toEqual(coach);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("list_public_coach_pages", {
      target_slug: "visible-coach",
    });
  });

  it("fails closed on RPC errors and rejected lookups", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: new Error("database error") });
    await expect(getPublicCoachPage("hidden-coach")).resolves.toBeNull();

    rpc.mockRejectedValueOnce(new Error("client unavailable"));
    await expect(listPublicCoachPages()).resolves.toEqual([]);
  });
});
