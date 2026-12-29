import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({ run: vi.fn(), close: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: mocks.rpc }) }));

vi.mock("@/lib/platform-membership-server", () => ({ closeDeferredCoachCheckout: mocks.close }));
vi.mock("@/lib/free-invite-lifecycle", () => ({ runFreeInviteLifecycleTick: mocks.run }));

function cronRequest(authorization?: string) {
  const headers = new Headers();
  if (authorization !== undefined) headers.set("authorization", authorization);
  return new Request("https://gymx2.example/api/cron/free-invites", { headers });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.rpc.mockResolvedValue({ error: null });
  vi.stubEnv("CRON_SECRET", "cron_synthetic_test_only");
  mocks.run.mockResolvedValue({ status: "ok", claimed: 0, sent: 0, retry: 0 });
});

afterEach(() => vi.unstubAllEnvs());

describe("Free Invite lifecycle cron route", () => {
  it.each([
    { secret: "", authorization: "Bearer cron_synthetic_test_only" },
    { secret: "cron_synthetic_test_only", authorization: undefined },
    { secret: "cron_synthetic_test_only", authorization: "Bearer wrong" },
  ])("rejects missing or invalid authorization", async ({ secret, authorization }) => {
    vi.stubEnv("CRON_SECRET", secret);
    const response = await GET(cronRequest(authorization) as never);

    expect(response.status).toBe(401);
    expect(mocks.run).not.toHaveBeenCalled();
    expect(mocks.close).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("runs lifecycle work only for the cron bearer and returns its report", async () => {
    const report = { status: "ok", claimed: 2, sent: 2, retry: 0, firstChargeCandidates: 1, firstChargesSet: 1 };
    mocks.run.mockResolvedValue(report);

    const response = await GET(cronRequest("Bearer cron_synthetic_test_only") as never);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(report);
    expect(mocks.run).toHaveBeenCalledOnce();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("asks Vercel to retry when durable work remains retryable", async () => {
    mocks.run.mockResolvedValue({ status: "retry", claimed: 1, sent: 0, retry: 1 });

    const response = await GET(cronRequest("Bearer cron_synthetic_test_only") as never);

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ status: "retry", retry: 1 });
  });

  it("does not expose internal service or Stripe errors", async () => {
    mocks.run.mockRejectedValue(new Error("private Stripe or database detail"));

    const response = await GET(cronRequest("Bearer cron_synthetic_test_only") as never);

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: "failed" });
  });
});
