import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), sync: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/platform-membership-server", () => ({ syncPlatformSubscriptionById: mocks.sync }));
const check = (token: string) => GET(new Request("https://example.test/api/cron/platform-renewals", {
  headers: { authorization: "Bearer " + token },
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CRON_SECRET", "synthetic");
});
afterEach(() => vi.unstubAllEnvs());

describe("platform renewal reconciliation", () => {
  it("rejects unauthorized callers before touching the database", async () => {
    expect((await check("wrong")).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "");
    expect((await check("")).status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("reconciles the exact saved customer even when a different subscription is unavailable", async () => {
    mocks.rpc.mockResolvedValue({ data: ["a","b"].map(id => ({
      member_id: id, stripe_subscription_id: "sub_" + id, stripe_customer_id: "cus_" + id,
    })) });
    mocks.sync.mockRejectedValueOnce(new Error("Provider unavailable")).mockResolvedValueOnce(true);
    const response = await check("synthetic");
    expect(mocks.rpc).toHaveBeenCalledWith("service_due_platform_renewals");
    expect(mocks.sync).toHaveBeenCalledWith("sub_b", null, { customerId: "cus_b", memberId: "b" });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ checked: 2, failed: 1 });
  });
});
