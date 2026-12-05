import { describe, expect, it, vi } from "vitest";
import {
  COMMISSION_HISTORY_PAGE_SIZE,
  loadAffiliateCommissionEligibility,
  loadCompleteAffiliateCommissionRows,
  MAX_COMMISSION_ELIGIBILITY_BATCH_SIZE,
} from "./affiliate-eligibility";

function eligibilityRow(
  commission_id: string,
  eligibility: "eligible" | "excluded_gear" | "excluded_apparel" | "unknown",
  status = "pending",
) {
  return { commission_id, status, eligibility };
}

describe("affiliate commission eligibility batches", () => {
  it("maps complete batches and preserves gear, apparel, accessory, and unknown results", async () => {
    const request = vi.fn(async (ids: string[]) => ({
      error: null,
      data: [
        eligibilityRow(ids[0]!, "excluded_gear"),
        eligibilityRow(ids[1]!, "excluded_apparel"),
        eligibilityRow(ids[2]!, "eligible"),
        eligibilityRow(ids[3]!, "unknown"),
      ],
    }));

    const result = await loadAffiliateCommissionEligibility(
      ["gear", "apparel", "accessory", "unverified"],
      request,
    );

    expect(result.complete).toBe(true);
    expect(result.eligibility).toEqual(
      new Map([
        ["gear", "excluded_gear"],
        ["apparel", "excluded_apparel"],
        ["accessory", "eligible"],
        ["unverified", "unknown"],
      ]),
    );
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("splits requests at the database limit", async () => {
    const ids = Array.from(
      { length: MAX_COMMISSION_ELIGIBILITY_BATCH_SIZE + 1 },
      (_, index) => `commission-${index}`,
    );
    const request = vi.fn(async (batch: string[]) => ({
      error: null,
      data: batch.map((id) => eligibilityRow(id, "eligible")),
    }));

    const result = await loadAffiliateCommissionEligibility(ids, request);

    expect(result.complete).toBe(true);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls.map(([batch]) => batch.length)).toEqual([
      1000,
      1,
    ]);
    expect(MAX_COMMISSION_ELIGIBILITY_BATCH_SIZE).toBe(1000);
  });

  it.each([
    ["RPC error", { data: null, error: new Error("unavailable") }],
    ["missing row", { data: [eligibilityRow("first", "eligible")], error: null }],
    ["duplicate row", {
      data: [
        eligibilityRow("first", "eligible"),
        eligibilityRow("first", "eligible"),
      ],
      error: null,
    }],
    ["unrequested row", {
      data: [
        eligibilityRow("first", "eligible"),
        eligibilityRow("other", "eligible"),
      ],
      error: null,
    }],
  ])("fails closed on a %s", async (_label, response) => {
    const request = async () => response;
    const result = await loadAffiliateCommissionEligibility(
      ["first", "second"],
      request,
    );

    expect(result.complete).toBe(false);
    expect(result.eligibility.get("first")).toBe("unknown");
    expect(result.eligibility.get("second")).toBe("unknown");
  });

  it("does not send an oversized eligibility request", async () => {
    const request = vi.fn();
    const ids = Array.from({ length: 50_001 }, (_, index) => `id-${index}`);

    const result = await loadAffiliateCommissionEligibility(ids, request);

    expect(result.complete).toBe(false);
    expect(request).not.toHaveBeenCalled();
    expect(result.eligibility.get("id-0")).toBe("unknown");
  });

  it("rejects payout rows whose status changed after the ready query", async () => {
    const result = await loadAffiliateCommissionEligibility(
      ["commission"],
      async () => ({
        error: null,
        data: [eligibilityRow("commission", "eligible", "paid")],
      }),
      "pending",
    );

    expect(result.complete).toBe(false);
    expect(result.eligibility.get("commission")).toBe("unknown");
  });
});

describe("complete affiliate commission reads", () => {
  it("accepts a complete multi-page read with a stable count", async () => {
    const total = COMMISSION_HISTORY_PAGE_SIZE + 2;
    const rows = Array.from({ length: total }, (_, index) => ({
      id: `commission-${index}`,
    }));
    const request = vi.fn(async (offset: number, pageSize: number) => ({
      error: null,
      count: total,
      data: rows.slice(offset, offset + pageSize),
    }));

    const result = await loadCompleteAffiliateCommissionRows<{ id: string }>(
      request,
    );

    expect(result.complete).toBe(true);
    expect(result.rows).toHaveLength(total);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("fails closed when a page is incomplete or the count changes", async () => {
    const missingPage = await loadCompleteAffiliateCommissionRows(
      async () => ({ error: null, count: 2, data: [{ id: "one" }] }),
    );
    expect(missingPage.complete).toBe(false);

    let call = 0;
    const changingCount = await loadCompleteAffiliateCommissionRows(
      async (offset, pageSize) => {
        call += 1;
        const count = call === 1 ? COMMISSION_HISTORY_PAGE_SIZE + 1 : 0;
        return {
          error: null,
          count,
          data:
            offset === 0
              ? Array.from({ length: pageSize }, (_, index) => ({ id: index }))
              : [],
        };
      },
    );
    expect(changingCount.complete).toBe(false);
  });

  it("reads 1,001 equal-timestamp rows across pages without overlap", async () => {
    const rows = Array.from({ length: 1001 }, (_, index) => ({
      id: `commission-${String(index).padStart(4, "0")}`,
      created_at: "2026-12-04T12:00:00.000Z",
      status: index % 2 === 0 ? "paid" : "pending",
    }));
    const request = vi.fn(async (offset: number, pageSize: number) => ({
      error: null,
      count: rows.length,
      data: rows.slice(offset, offset + pageSize),
    }));

    const result = await loadCompleteAffiliateCommissionRows<{
      id: string;
      created_at: string;
      status: string;
    }>(request);

    expect(result.complete).toBe(true);
    expect(result.rows).toHaveLength(1001);
    expect(new Set(result.rows.map((row) => row.id)).size).toBe(1001);
    expect(request.mock.calls.map(([offset]) => offset)).toEqual([0, 1000]);
  });

  it("rejects overlapping pages and malformed exact counts", async () => {
    const firstPage = Array.from({ length: 1000 }, (_, index) => ({
      id: `commission-${index}`,
    }));
    const overlap = await loadCompleteAffiliateCommissionRows(
      async (offset) => ({
        error: null,
        count: 1001,
        data: offset === 0 ? firstPage : [{ id: "commission-0" }],
      }),
    );
    expect(overlap.complete).toBe(false);

    const malformedCount = await loadCompleteAffiliateCommissionRows(
      async () => ({ error: null, count: Number.NaN, data: [] }),
    );
    expect(malformedCount.complete).toBe(false);
  });
});
