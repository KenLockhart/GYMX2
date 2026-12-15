import { describe, expect, it, vi } from "vitest";
import {
  createCaptureProviderReader,
  readAllStripePages,
  type CaptureStripeReadClient,
} from "./capture-provider";

async function* pageItems<T>(...pages: readonly (readonly T[])[]): AsyncGenerator<T> {
  for (const page of pages) {
    for (const item of page) yield item;
  }
}

describe("readAllStripePages", () => {
  it("consumes every SDK async-iterator page, including collections larger than the first page", async () => {
    const result = await readAllStripePages(pageItems([1, 2], [3], [4, 5]));

    expect(result).toEqual({ items: [1, 2, 3, 4, 5], complete: true, safe_code: null });
  });

  it("marks a cap overflow incomplete after probing for an additional item", async () => {
    const result = await readAllStripePages(pageItems([1, 2], [3]), 2);

    expect(result).toEqual({ items: [1, 2], complete: false, safe_code: "provider_collection_incomplete" });
  });

  it("treats an exactly full final page as complete", async () => {
    const result = await readAllStripePages(pageItems([1, 2]), 2);

    expect(result).toEqual({ items: [1, 2], complete: true, safe_code: null });
  });

  it("preserves already-read items but reports a rejected later page as incomplete", async () => {
    async function* failingPages() {
      yield "first";
      throw new Error("provider detail must not escape");
    }

    const result = await readAllStripePages(failingPages());
    expect(result).toEqual({
      items: ["first"],
      complete: false,
      safe_code: "provider_collection_incomplete",
    });
    expect(JSON.stringify(result)).not.toContain("provider detail");
  });

  it("rejects invalid safety bounds", async () => {
    await expect(readAllStripePages(pageItems([1]), 0)).rejects.toThrow(/positive bounded integer/);
  });
});

describe("createCaptureProviderReader", () => {
  it("uses full read endpoints and never requests a one-item page", async () => {
    const args: unknown[][] = [];
    const list = vi.fn((...values: unknown[]) => {
      args.push(values);
      return pageItems([{ id: "item_1" }, { id: "item_2" }]);
    });
    const client = {
      invoices: { retrieve: vi.fn() },
      checkout: { sessions: { retrieve: vi.fn() } },
      invoicePayments: { list },
      paymentIntents: { retrieve: vi.fn() },
      subscriptions: { retrieve: vi.fn() },
      charges: { retrieve: vi.fn(), list },
      refunds: { retrieve: vi.fn(), list },
      disputes: { retrieve: vi.fn(), list },
      balanceTransactions: { retrieve: vi.fn(), list },
      payouts: { retrieve: vi.fn(), list },
      transfers: { retrieve: vi.fn(), list, listReversals: list },
      applicationFees: { retrieve: vi.fn(), listRefunds: list },
    } as unknown as CaptureStripeReadClient;
    const reader = createCaptureProviderReader(client);

    const invoicePayments = await reader.listInvoicePayments("in_synthetic");
    const invoicePaymentsForIntent = await reader.listInvoicePaymentsForPaymentIntent("pi_synthetic");
    const charges = await reader.listChargesForPaymentIntent("pi_synthetic");
    const refunds = await reader.listRefundsForCharge("ch_synthetic");
    const disputes = await reader.listDisputesForCharge("ch_synthetic");
    const sourceTransactions = await reader.listBalanceTransactionsForSource("dp_synthetic");
    const payoutTransactions = await reader.listBalanceTransactionsForPayout("po_synthetic");
    const transfers = await reader.listTransfersForGroup("group_synthetic");
    const reversals = await reader.listTransferReversals("tr_synthetic");
    const applicationFeeRefunds = await reader.listApplicationFeeRefunds("fee_synthetic");

    for (const result of [invoicePayments, invoicePaymentsForIntent, charges, refunds, disputes, sourceTransactions, payoutTransactions, transfers, reversals, applicationFeeRefunds]) {
      expect(result.items).toHaveLength(2);
      expect(result.complete).toBe(true);
    }
    expect(args).toEqual([
      [{ invoice: "in_synthetic" }],
      [{ payment: { type: "payment_intent", payment_intent: "pi_synthetic" } }],
      [{ payment_intent: "pi_synthetic" }],
      [{ charge: "ch_synthetic" }],
      [{ charge: "ch_synthetic" }],
      [{ source: "dp_synthetic" }],
      [{ payout: "po_synthetic" }],
      [{ transfer_group: "group_synthetic" }],
      ["tr_synthetic"],
      ["fee_synthetic"],
    ]);
    expect(args.flat().some((value) =>
      typeof value === "object" && value !== null && "limit" in value && (value as { limit: unknown }).limit === 1,
    )).toBe(false);
  });

  it("fetches all fee refunds through the dedicated paginated resource, not embedded aggregate fields", async () => {
    const refundList = vi.fn(() => pageItems([{ id: "fr_first" }, { id: "fr_second" }]));
    const embeddedRefunds = [{ id: "fr_embedded_only" }];
    const client = {
      invoices: { retrieve: vi.fn() },
      checkout: { sessions: { retrieve: vi.fn() } },
      invoicePayments: { list: vi.fn(() => pageItems([])) },
      paymentIntents: { retrieve: vi.fn() },
      subscriptions: { retrieve: vi.fn() },
      charges: { retrieve: vi.fn(), list: vi.fn(() => pageItems([])) },
      refunds: { retrieve: vi.fn(), list: vi.fn(() => pageItems([])) },
      disputes: { retrieve: vi.fn(), list: vi.fn(() => pageItems([])) },
      balanceTransactions: { retrieve: vi.fn(), list: vi.fn(() => pageItems([])) },
      payouts: { retrieve: vi.fn(), list: vi.fn(() => pageItems([])) },
      transfers: { retrieve: vi.fn(), list: vi.fn(() => pageItems([])), listReversals: vi.fn(() => pageItems([])) },
      applicationFees: {
        retrieve: vi.fn(async () => ({ id: "fee_synthetic", amount_refunded: 999, refunds: { data: embeddedRefunds } })),
        listRefunds: refundList,
      },
    } as unknown as CaptureStripeReadClient;
    const reader = createCaptureProviderReader(client);

    const fee = await reader.retrieveApplicationFee("fee_synthetic");
    const refunds = await reader.listApplicationFeeRefunds(fee.id);

    expect(refunds.items.map((refund) => refund.id)).toEqual(["fr_first", "fr_second"]);
    expect(refunds.items).not.toEqual(embeddedRefunds);
    expect(refundList).toHaveBeenCalledWith("fee_synthetic");
  });

  it("retrieves subscriptions through a read-only SDK method", async () => {
    const retrieve = vi.fn(async (id: string) => ({ id, object: "subscription" }));
    const client = {
      invoices: { retrieve: vi.fn() },
      checkout: { sessions: { retrieve: vi.fn() } },
      invoicePayments: { list: vi.fn(() => pageItems([])) },
      paymentIntents: { retrieve: vi.fn() },
      subscriptions: { retrieve },
      charges: { retrieve: vi.fn(), list: vi.fn(() => pageItems([])) },
      refunds: { retrieve: vi.fn(), list: vi.fn(() => pageItems([])) },
      disputes: { retrieve: vi.fn(), list: vi.fn(() => pageItems([])) },
      balanceTransactions: { retrieve: vi.fn(), list: vi.fn(() => pageItems([])) },
      payouts: { retrieve: vi.fn(), list: vi.fn(() => pageItems([])) },
      transfers: { retrieve: vi.fn(), list: vi.fn(() => pageItems([])), listReversals: vi.fn(() => pageItems([])) },
      applicationFees: { retrieve: vi.fn(), listRefunds: vi.fn(() => pageItems([])) },
    } as unknown as CaptureStripeReadClient;

    const subscription = await createCaptureProviderReader(client).retrieveSubscription("sub_synthetic");

    expect(subscription.id).toBe("sub_synthetic");
    expect(retrieve).toHaveBeenCalledWith("sub_synthetic");
  });
});
