import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { isBookedIntroSession } from "./intro-session";

function client(result: { data: unknown[] | null; error: unknown }) {
  const filters: [string, unknown][] = [];
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return query;
    },
    limit: () => Promise.resolve(result),
  };
  return { supabase: { from: vi.fn(() => query) } as never, filters };
}

describe("isBookedIntroSession", () => {
  it("is true while the session belongs to a booked intro", async () => {
    const { supabase, filters } = client({ data: [{ id: "booking" }], error: null });
    await expect(isBookedIntroSession(supabase, "session-id")).resolves.toBe(true);
    expect(filters).toEqual([["session_id", "session-id"], ["status", "booked"]]);
  });

  it("is false for an ordinary session", async () => {
    const { supabase } = client({ data: [], error: null });
    await expect(isBookedIntroSession(supabase, "session-id")).resolves.toBe(false);
  });

  it("keeps the editor available if the lookup fails", async () => {
    const { supabase } = client({ data: null, error: { message: "boom" } });
    await expect(isBookedIntroSession(supabase, "session-id")).resolves.toBe(false);
  });
});
