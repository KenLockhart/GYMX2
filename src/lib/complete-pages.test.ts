import { describe, expect, it, vi } from "vitest";
import { loadCompletePages } from "./complete-pages";
import { calculateArmoryNetSalesCents } from "./nutritionist-workspace";

describe("complete paginated reads", () => {
  it("keeps 1001 pending purchases complete after unrelated decided records are filtered", async () => {
    const decided = Array.from({ length: 1000 }, (_, index) => ({
      id: `decided-${index}`,
      status: "approved",
      created_at: "2026-12-04T12:00:00.000Z",
      amount_cents: 10,
      fee_cents: 1,
    }));
    const olderPending = { id: "older-pending", status: "requested", created_at: "2020-01-01T00:00:00.000Z", amount_cents: 5, fee_cents: 1 };
    const purchases = Array.from({ length: 1001 }, (_, index) => ({
      id: `purchase-${index}`,
      amount_cents: 101,
      fee_cents: 1,
    }));
    const loadPendingPage = vi.fn(async (from: number, to: number) => {
      const pendingRows = [...decided, olderPending]
        .filter((row) => row.status === "requested" || row.status === "needs_info")
        .sort((left, right) => right.created_at.localeCompare(left.created_at) || right.id.localeCompare(left.id));
      return { data: pendingRows.slice(from, to + 1), count: pendingRows.length, error: null };
    });
    const loadPurchasePage = vi.fn(async (from: number, to: number) => ({
      data: purchases.slice(from, to + 1),
      count: purchases.length,
      error: null,
    }));

    const pendingResult = await loadCompletePages(loadPendingPage, (row) => row.id);
    const purchaseResult = await loadCompletePages(loadPurchasePage, (row) => row.id);

    expect(pendingResult).toEqual({ rows: [olderPending], error: false });
    expect(purchaseResult.error).toBe(false);
    expect(purchaseResult.rows).toHaveLength(1001);
    expect(calculateArmoryNetSalesCents(purchaseResult.rows, !purchaseResult.error))
      .toBe(100100);
    expect(loadPurchasePage).toHaveBeenCalledTimes(5);
    expect(calculateArmoryNetSalesCents(purchaseResult.rows, false)).toBeNull();
  });

  it("discards partial data when a page read fails or the exact count changes", async () => {
    const failed = await loadCompletePages(async () => ({
      data: [{ id: "partial" }], count: 2, error: new Error("read failed"),
    }), (row) => row.id, 1);
    const changed = await loadCompletePages(async (from) => ({
      data: from === 0 ? [{ id: "one" }] : [{ id: "two" }],
      count: from === 0 ? 2 : 3,
      error: null,
    }), (row) => row.id, 1);

    expect(failed).toEqual({ rows: [], error: true });
    expect(changed).toEqual({ rows: [], error: true });
    const overBound = await loadCompletePages<{ id: string }>(async () => ({
      data: [], count: 11, error: null,
    }), (row) => row.id, 5, 10);
    expect(overBound).toEqual({ rows: [], error: true });
  });
});
