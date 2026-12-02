import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("@/lib/armory-waitlist-email-worker", () => ({ runArmoryWaitlistEmailTick: mocks.run }));

import { GET } from "./route";

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "synthetic-cron-secret");
  mocks.run.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Armory waitlist email cron route", () => {
  it("requires the existing bearer secret before running the worker", async () => {
    const response = await GET(new NextRequest("https://gymx2.com/api/cron/armory-waitlist-email"));
    expect(response.status).toBe(401);
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("emits only one aggregate summary for an authorized tick", async () => {
    const summary = { status: "ok", candidates: 3, claimed: 1, sent: 1, retry: 0, review: 0 };
    mocks.run.mockResolvedValue(summary);
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const response = await GET(new NextRequest("https://gymx2.com/api/cron/armory-waitlist-email", {
      headers: { authorization: "Bearer synthetic-cron-secret" },
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(summary);
    expect(info).toHaveBeenCalledOnce();
    expect(info).toHaveBeenCalledWith("armory_waitlist_email_tick", summary);
  });

  it("returns a generic failure without provider or recipient details", async () => {
    mocks.run.mockRejectedValue(new Error("synthetic private failure"));
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const response = await GET(new NextRequest("https://gymx2.com/api/cron/armory-waitlist-email", {
      headers: { authorization: "Bearer synthetic-cron-secret" },
    }));
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(JSON.stringify(body)).not.toContain("synthetic private failure");
    expect(info).toHaveBeenCalledOnce();
    expect(info.mock.calls[0][1]).toEqual({
      status: "failed", candidates: 0, claimed: 0, sent: 0, retry: 0, review: 0,
    });
  });
});
