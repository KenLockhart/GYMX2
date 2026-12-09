import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ ranges: [] as [number, number][] }));

// 2,500 visible ratings; every request is capped at 1,000 rows like the API.
const RATINGS = Array.from({ length: 2_500 }, (_, i) => ({ rating: (i % 5) + 1 }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const builder = {
        select: () => builder,
        eq: () => builder,
        not: () => builder,
        in: () => builder,
        order: () => builder,
        range: (from: number, to: number) => {
          mocks.ranges.push([from, to]);
          return Promise.resolve({ data: RATINGS.slice(from, Math.min(to + 1, from + 1000)), error: null });
        },
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({ data: table === "coach_reviews" ? RATINGS.slice(0, 1000) : [], error: null }).then(resolve),
      };
      return builder;
    },
    storage: { from: () => ({ createSignedUrls: async () => ({ data: [] }) }) },
  }),
}));

import { loadLeaderboardExtras } from "./load";

describe("loadLeaderboardExtras", () => {
  it("averages every visible rating, not only the first 1,000", async () => {
    const { ratings } = await loadLeaderboardExtras([]);
    expect(ratings).toHaveLength(2_500);
    expect(mocks.ranges).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });
});
