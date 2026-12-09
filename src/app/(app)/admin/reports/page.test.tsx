import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ requireAdmin: vi.fn(), results: [] as unknown[] }));

vi.mock("@/lib/auth", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/components/report-decision", () => ({
  CoachReportDecision: () => null,
  ReviewReportDecision: () => null,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      const result = mocks.results.shift();
      const builder = {
        select: () => builder,
        eq: () => builder,
        neq: () => builder,
        order: () => builder,
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
      };
      return builder;
    },
  }),
}));

import ReportsPage from "./page";

describe("Admin review and coach reports", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAdmin.mockResolvedValue({ profile: { role: "admin" } });
  });

  it("shows an error, not an empty queue, when reports can't be read", async () => {
    mocks.results = [
      { data: null, error: { code: "57014" } },
      { data: null, error: { code: "57014" } },
      { count: 4, error: null },
    ];
    const html = renderToStaticMarkup(await ReportsPage());
    expect(html).toContain("We couldn&#x27;t load review reports");
    expect(html).toContain("We couldn&#x27;t load coach reports");
    expect(html).not.toContain("No open review reports");
    expect(html).not.toContain("No open coach reports");
  });

  it("still shows empty queues when the reads succeed", async () => {
    mocks.results = [
      { data: [], error: null },
      { data: [], error: null },
      { count: 4, error: null },
    ];
    const html = renderToStaticMarkup(await ReportsPage());
    expect(html).toContain("No open review reports.");
    expect(html).toContain("No open coach reports. 4 handled so far.");
  });
});
