import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));

import { loadAdminCounts, loadAdminUsers, queueTotal, sidebarBadges } from "./admin-console-server";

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

describe("loadAdminUsers", () => {
  beforeEach(() => vi.clearAllMocks());

  const person = (n: number) => ({
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    email: `p${n}@example.test`,
    display_name: `Person ${n}`,
    role: "member",
    access_state: "paid",
    coach_requested: false,
    created_at: "2026-12-01T00:00:00Z",
  });

  function pagedRpc(total: number, failAt?: number) {
    const everyone = Array.from({ length: total }, (_, i) => person(i));
    const ranges: [number, number][] = [];
    const rpc = vi.fn((name: string, _args: unknown, options: unknown) => {
      expect(name).toBe("admin_registration_roster_with_owner");
      expect(options).toEqual({ count: "exact" });
      const builder = {
        order: () => builder,
        range: (from: number, to: number) => {
          ranges.push([from, to]);
          if (failAt !== undefined && from >= failAt)
            return Promise.resolve({ data: null, error: { code: "57014" }, count: null });
          // The API caps every response at 1,000 rows.
          return Promise.resolve({ data: everyone.slice(from, Math.min(to + 1, from + 1000)), error: null, count: total });
        },
      };
      return builder;
    });
    return { rpc, ranges };
  }

  it("reads past the API's 1,000-row cap", async () => {
    const client = pagedRpc(2_345);
    mocks.createClient.mockResolvedValue(client);
    const { users, error } = await loadAdminUsers();
    expect(error).toBe(false);
    expect(users).toHaveLength(2_345);
    expect(client.ranges).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it("keeps unpaid, unverified, closed and unknown rows out of active counts", async () => {
    const statuses = ["paid", "invite", "house", "admin", "pending", "verify", "closed", "unknown"];
    const data = statuses.map((access_state, i) => ({ ...person(i), access_state }));
    const client = { rpc: () => ({ order: () => ({ range: async () => ({ data, count: data.length, error: null }) }) }) };
    mocks.createClient.mockResolvedValue(client);
    const { users } = await loadAdminUsers();
    expect(users.map((row) => row.access_state)).toEqual(["paid", "invite", "house", "admin"]);
  });

  it("reports an error instead of a partial list", async () => {
    mocks.createClient.mockResolvedValue(pagedRpc(1_500, 1000));
    expect(await loadAdminUsers()).toEqual({ users: [], error: true });
  });
});
