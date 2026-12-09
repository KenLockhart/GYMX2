import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireTrainer: vi.fn(),
  createClient: vi.fn(),
  filters: [] as { table: string; column: string; value: unknown }[],
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ requireTrainer: mocks.requireTrainer }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("../actions", () => ({ createTask: vi.fn() }));
vi.mock("@/i18n/server", () => ({
  getT: vi.fn(async () => ({
    tasks: { give: "Give a Task", new: {} },
    options: { pillars: {} },
    common: { saving: "Saving" },
  })),
}));

import NewTaskPage from "./page";

// A chainable stand-in for the Supabase query builder that records every .eq() filter.
function table(name: string, rows: unknown[]) {
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => {
      mocks.filters.push({ table: name, column, value });
      return query;
    },
    order: () => query,
    then: (resolve: (value: { data: unknown[]; error: null }) => unknown) =>
      resolve({ data: rows, error: null }),
  };
  return query;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.filters = [];
  mocks.requireTrainer.mockResolvedValue({ profile: { id: "coach-id", role: "coach" } });
  mocks.createClient.mockResolvedValue({ from: (name: string) => table(name, []) });
});

describe("Give a Task page", () => {
  it("offers only the coach's ready videos that assigned members can open", async () => {
    await NewTaskPage();
    const videoFilters = mocks.filters.filter((filter) => filter.table === "videos");
    expect(videoFilters).toEqual(
      expect.arrayContaining([
        { table: "videos", column: "coach_id", value: "coach-id" },
        { table: "videos", column: "status", value: "ready" },
        // Private paid-program lessons are readable only by the Program's buyers.
        { table: "videos", column: "paid_program_exclusive", value: false },
      ]),
    );
  });
});
