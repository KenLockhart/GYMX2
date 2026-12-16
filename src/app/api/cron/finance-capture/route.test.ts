import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({ recover: vi.fn() }));

vi.mock("@/lib/finance/capture-server", () => ({
  recoverFinanceCaptureJobs: mocks.recover,
}));

function cronRequest(options: { authorization?: string; url?: string } = {}) {
  const headers = new Headers();
  if (options.authorization !== undefined) headers.set("authorization", options.authorization);
  return new Request(options.url ?? "https://gymx2.example/api/cron/finance-capture", { headers });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("CRON_SECRET", "cron_synthetic_test_only");
  mocks.recover.mockResolvedValue({ status: "processed", claimed: 0, materialized: 0, receipts_completed: 0, attention: 0, retryable: 0 });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("finance capture cron route", () => {
  it.each([
    { label: "missing CRON_SECRET", secret: "", authorization: "Bearer cron_synthetic_test_only" },
    { label: "missing bearer token", secret: "cron_synthetic_test_only", authorization: undefined },
    { label: "wrong bearer token", secret: "cron_synthetic_test_only", authorization: "Bearer wrong" },
  ])("denies requests with $label", async ({ secret, authorization }) => {
    vi.stubEnv("CRON_SECRET", secret);
    const response = await GET(cronRequest({ authorization }) as never);

    expect(response.status).toBe(401);
    expect(mocks.recover).not.toHaveBeenCalled();
  });

  it("reports paused processing without accepting query-based job selection", async () => {
    mocks.recover.mockResolvedValue({ status: "paused", claimed: 0, materialized: 0, receipts_completed: 0, attention: 0, retryable: 0 });
    const response = await GET(cronRequest({
      authorization: "Bearer cron_synthetic_test_only",
      url: "https://gymx2.example/api/cron/finance-capture?account_id=acct_untrusted&actor_id=someone&payout_id=po_untrusted",
    }) as never);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "paused", claimed: 0, materialized: 0, receipts_completed: 0, attention: 0, retryable: 0 });
    expect(mocks.recover).toHaveBeenCalledOnce();
    expect(mocks.recover).toHaveBeenCalledWith();
  });

  it("returns 503 when persisted recovery reports retryable work", async () => {
    mocks.recover.mockResolvedValue({ status: "processed", claimed: 2, materialized: 1, receipts_completed: 0, attention: 0, retryable: 1 });
    const response = await GET(cronRequest({ authorization: "Bearer cron_synthetic_test_only" }) as never);

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ claimed: 2, retryable: 1 });
  });

  it("keeps internal errors bounded and does not expose provider or database messages", async () => {
    mocks.recover.mockRejectedValue(new Error("private stripe token or database detail"));
    const response = await GET(cronRequest({ authorization: "Bearer cron_synthetic_test_only" }) as never);

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: "failed" });
  });
});
