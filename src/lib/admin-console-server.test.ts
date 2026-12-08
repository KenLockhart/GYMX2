import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));

import { loadAdminCounts, queueTotal, sidebarBadges } from "./admin-console-server";

// A query builder that records its filters and resolves to a head count chosen per table.
function fakeClient(counts: Record<string, number>, templateRows: unknown) {
  const calls: { table: string; filters: unknown[][] }[] = [];
  const rpc = vi.fn(async () => ({ data: templateRows, error: null }));
  return {
    calls,
    rpc,
    from(table: string) {
      const call = { table, filters: [] as unknown[][] };
      calls.push(call);
      const builder = {
        select: () => builder,
        eq: (...args: unknown[]) => (call.filters.push(["eq", ...args]), builder),
        in: (...args: unknown[]) => (call.filters.push(["in", ...args]), builder),
        is: (...args: unknown[]) => (call.filters.push(["is", ...args]), builder),
        then: (resolve: (value: { count: number }) => unknown) =>
          Promise.resolve({ count: counts[table] ?? 0 }).then(resolve),
      };
      return builder;
    },
  };
}

describe("queueTotal", () => {
  it("reads total_count from the first row and treats errors and empty pages as zero", () => {
    expect(queueTotal({ data: [{ total_count: 7 }], error: null })).toBe(7);
    expect(queueTotal({ data: [{ total_count: "12" }], error: null })).toBe(12);
    expect(queueTotal({ data: [], error: null })).toBe(0);
    expect(queueTotal({ data: null, error: { code: "42501" } })).toBe(0);
    expect(queueTotal({ data: [{ total_count: -1 }], error: null })).toBe(0);
  });
});

describe("loadAdminCounts", () => {
  beforeEach(() => vi.clearAllMocks());

  it("counts Nutritionist applications with credentials and submitted nutrition templates", async () => {
    const client = fakeClient(
      { coach_credentials: 2, coach_professional_capabilities: 3, affiliates: 1 },
      [{ total_count: 4 }],
    );
    mocks.createClient.mockResolvedValue(client);

    const counts = await loadAdminCounts();

    expect(counts.credentialsPending).toBe(5);
    expect(counts.nutritionTemplates).toBe(4);
    expect(client.rpc).toHaveBeenCalledWith("list_admin_nutrition_plan_template_reviews", {
      p_status: "submitted",
      p_offset: 0,
      p_limit: 1,
    });
    const applications = client.calls.find((c) => c.table === "coach_professional_capabilities");
    expect(applications?.filters).toContainEqual(["eq", "capability", "nutrition_education"]);
    expect(applications?.filters).toContainEqual(["eq", "status", "requested"]);
    expect(sidebarBadges(counts)["/admin/nutrition-templates"]).toBe(4);
    expect(sidebarBadges(counts)["/admin/credentials"]).toBe(5);
  });
});
