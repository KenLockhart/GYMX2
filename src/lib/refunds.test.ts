import { beforeEach, describe, expect, it, vi } from "vitest";

type TableResult = { data: unknown; error: unknown };
type MockQuery = Promise<TableResult> & {
  select: (...args: unknown[]) => MockQuery;
  eq: (...args: unknown[]) => MockQuery;
  is: (...args: unknown[]) => MockQuery;
  update: (...args: unknown[]) => MockQuery;
  maybeSingle: () => Promise<TableResult>;
};

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  afterCallbacks: [] as Array<() => Promise<void> | void>,
  finance: vi.fn(),
  voidCommissions: vi.fn(),
  tableQuery: vi.fn(),
  tableResults: {} as Record<string, TableResult[]>,
  loadRecipient: vi.fn(),
  sendEmail: vi.fn(),
  refundEmail: vi.fn(),
  invoiceForPaymentIntent: vi.fn(),
  invoicePaymentIntent: vi.fn(),
  stripe: {
    checkout: { sessions: { retrieve: vi.fn(), list: vi.fn() } },
    paymentIntents: { retrieve: vi.fn() },
    refunds: { create: vi.fn() },
  },
}));

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("@/lib/finance/capture-server", () => ({
  recordFinanceDomainOutcome: mocks.finance,
}));
vi.mock("@/lib/affiliate-server", () => ({
  voidCommissionsForPurchase: mocks.voidCommissions,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => mocks.tableQuery(table),
  }),
}));
vi.mock("@/lib/supabase/env", () => ({ getSiteUrl: () => "https://gymx2.example.test" }));
vi.mock("@/lib/stripe", () => ({ getStripe: () => mocks.stripe }));
vi.mock("@/lib/membership-server", () => ({
  invoiceForPaymentIntent: mocks.invoiceForPaymentIntent,
  invoicePaymentIntent: mocks.invoicePaymentIntent,
}));
vi.mock("@/lib/email", () => ({
  loadRecipient: mocks.loadRecipient,
  sendEmail: mocks.sendEmail,
}));
vi.mock("@/lib/email-templates", () => ({ refundEmail: mocks.refundEmail }));
vi.mock("@/i18n/phrases", () => ({ translate: (phrase: string) => phrase }));

import { recordRefund, recordRefundFromCharge, refundPurchase } from "./refunds";

const PURCHASE_ID = "e3000000-0000-4000-8000-000000000003";
const MEMBER_ID = "e2000000-0000-4000-8000-000000000002";
const SELLER_ID = "e1000000-0000-4000-8000-000000000001";
const SESSION_ID = "cs_legacy_refund";
const PAYMENT_INTENT_ID = "pi_legacy_refund";

const purchase = {
  id: PURCHASE_ID,
  member_id: MEMBER_ID,
  seller_id: SELLER_ID,
  item_title: "Synthetic ebook",
  amount_cents: 10000,
  stripe_session_id: SESSION_ID,
  checkout_intent_id: null,
  fulfillment_status: "not_needed",
  refunded_at: null,
};

function queryFor(result: TableResult): MockQuery {
  const query = Object.assign(Promise.resolve(result), {
    select: () => query,
    eq: () => query,
    is: () => query,
    update: () => query,
    maybeSingle: async () => result,
  }) as MockQuery;
  return query;
}

function queueTable(table: string, ...results: TableResult[]) {
  mocks.tableResults[table] = results;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.afterCallbacks = [];
  mocks.tableResults = {};
  mocks.tableQuery.mockImplementation((table: string) =>
    queryFor(mocks.tableResults[table]?.shift() ?? { data: null, error: null }),
  );
  mocks.after.mockImplementation((callback: () => Promise<void> | void) => {
    mocks.afterCallbacks.push(callback);
  });
  mocks.finance.mockImplementation(async (input: { outcome: string }) => ({
    status: "recorded",
    outcome: input.outcome,
  }));
  mocks.voidCommissions.mockResolvedValue({
    outcome: "no_op",
    safeCode: "no_pending_commissions",
    decisionCode: "not_applicable",
    replayable: false,
    affectedCount: 0,
  });
  mocks.loadRecipient.mockImplementation(async (id: string) => ({
    id,
    email: `${id}@example.test`,
    name: "Synthetic recipient",
    locale: "en",
  }));
  mocks.sendEmail.mockResolvedValue(true);
  mocks.refundEmail.mockReturnValue({ html: "synthetic email" });
  mocks.stripe.checkout.sessions.retrieve.mockResolvedValue({
    payment_intent: { id: PAYMENT_INTENT_ID },
  });
  mocks.stripe.checkout.sessions.list.mockResolvedValue({ data: [{ id: SESSION_ID }] });
  mocks.stripe.paymentIntents.retrieve.mockResolvedValue({ metadata: { kind: "legacy" } });
  mocks.stripe.refunds.create.mockResolvedValue({ id: "re_synthetic" });
});

describe("recordRefund", () => {
  it("reports a purchase update error and stops before commission voiding or email", async () => {
    queueTable("purchases", { data: null, error: { code: "08006" } });

    await expect(recordRefund(purchase, "admin-synthetic")).rejects.toThrow(
      "Refund purchase update failed",
    );

    expect(mocks.finance).toHaveBeenCalledWith({
      source_kind: "purchase",
      source_id: PURCHASE_ID,
      stage: "refund.record",
      outcome: "retryable_failure",
      safe_code: "refund_update_retryable",
      safe_evidence: { decision_code: "not_applicable", replayable: true },
    });
    expect(mocks.voidCommissions).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it.each([
    ["a deleted purchase", { data: null, error: null }],
    ["a stale unrefunded purchase", { data: { id: PURCHASE_ID, refunded_at: null }, error: null }],
    ["a failed verification query", { data: null, error: { code: "08006" } }],
  ])("keeps a zero-row update unresolved for %s", async (_caseName, verificationResult) => {
    queueTable(
      "purchases",
      { data: [], error: null },
      verificationResult as TableResult,
    );

    await expect(recordRefund(purchase, "admin-synthetic")).rejects.toThrow(
      "Refund purchase update could not be verified",
    );

    expect(mocks.finance).toHaveBeenCalledWith(expect.objectContaining({
      stage: "refund.record",
      outcome: "retryable_failure",
      safe_code: "refund_update_retryable",
      safe_evidence: { decision_code: "not_applicable", replayable: true },
    }));
    expect(mocks.voidCommissions).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("does not hide failure to persist the refund result", async () => {
    queueTable("purchases", { data: [{ id: PURCHASE_ID }], error: null });
    mocks.finance.mockRejectedValue(new Error("capture database unavailable"));

    await expect(recordRefund(purchase, "admin-synthetic")).rejects.toThrow(
      "capture database unavailable",
    );
    expect(mocks.voidCommissions).not.toHaveBeenCalled();
    expect(mocks.after).toHaveBeenCalledOnce();
  });

  it("recovers a failed commission void on duplicate full-refund delivery without resending email", async () => {
    queueTable(
      "purchases",
      { data: [{ id: PURCHASE_ID }], error: null },
      { data: { ...purchase, refunded_at: "2026-12-02T00:00:00Z" }, error: null },
      { data: [], error: null },
      { data: { id: PURCHASE_ID, refunded_at: "2026-12-02T00:00:00Z" }, error: null },
    );
    mocks.voidCommissions
      .mockResolvedValueOnce({
        outcome: "retryable_failure",
        safeCode: "commission_void_retryable",
        decisionCode: "not_applicable",
        replayable: true,
      })
      .mockResolvedValueOnce({
        outcome: "recorded",
        safeCode: "affiliate_commissions_voided",
        decisionCode: "not_applicable",
        replayable: false,
        affectedCount: 1,
      });

    await expect(recordRefund(purchase, "admin-synthetic")).rejects.toThrow(
      "Refund commission update is pending",
    );
    expect(mocks.afterCallbacks).toHaveLength(1);

    await recordRefundFromCharge({
      id: "ch_synthetic_refund",
      refunded: true,
      amount_refunded: 10000,
      payment_intent: PAYMENT_INTENT_ID,
    } as never);

    expect(mocks.voidCommissions).toHaveBeenCalledTimes(2);
    expect(mocks.voidCommissions).toHaveBeenNthCalledWith(2, PURCHASE_ID);
    expect(mocks.afterCallbacks).toHaveLength(1);
    expect(mocks.stripe.refunds.create).not.toHaveBeenCalled();

    await mocks.afterCallbacks[0]?.();
    expect(mocks.sendEmail).toHaveBeenCalledTimes(2);
    expect(mocks.finance.mock.calls.map(([input]) => input.stage)).toEqual([
      "refund.record",
      "refund.record",
    ]);
  });

  it("keeps the committed refund and safely retries commission void after the no-row update path", async () => {
    queueTable(
      "purchases",
      { data: [], error: null },
      { data: { id: PURCHASE_ID, refunded_at: "2026-12-02T00:00:00Z" }, error: null },
    );
    mocks.voidCommissions.mockResolvedValueOnce({
      outcome: "recorded",
      safeCode: "affiliate_commissions_voided",
      decisionCode: "not_applicable",
      replayable: false,
      affectedCount: 1,
    });

    await expect(recordRefund({ ...purchase, refunded_at: "2026-12-02T00:00:00Z" }, null))
      .resolves.toBeUndefined();
    expect(mocks.finance).toHaveBeenCalledWith(expect.objectContaining({
      stage: "refund.record",
      outcome: "no_op",
      safe_code: "refund_already_recorded",
    }));
    expect(mocks.voidCommissions).toHaveBeenCalledWith(PURCHASE_ID);
    expect(mocks.after).not.toHaveBeenCalled();
  });
});

describe("recordRefundFromCharge", () => {
  it("retries the DB-only void on a duplicate full refund after refunded_at is set", async () => {
    queueTable(
      "purchases",
      { data: { ...purchase, refunded_at: "2026-12-02T00:00:00Z" }, error: null },
      { data: [], error: null },
      { data: { id: PURCHASE_ID, refunded_at: "2026-12-02T00:00:00Z" }, error: null },
    );
    mocks.voidCommissions.mockResolvedValueOnce({
      outcome: "no_op",
      safeCode: "no_pending_commissions",
      decisionCode: "not_applicable",
      replayable: false,
      affectedCount: 0,
    });

    await expect(recordRefundFromCharge({
      id: "ch_synthetic_refund",
      refunded: true,
      amount_refunded: 10000,
      payment_intent: PAYMENT_INTENT_ID,
    } as never)).resolves.toBeUndefined();

    expect(mocks.voidCommissions).toHaveBeenCalledOnce();
    expect(mocks.after).not.toHaveBeenCalled();
    expect(mocks.stripe.refunds.create).not.toHaveBeenCalled();
  });

  it("preserves the existing full-refund-only legacy policy", async () => {
    await expect(recordRefundFromCharge({
      id: "ch_synthetic_partial",
      refunded: false,
      amount_refunded: 250,
      payment_intent: PAYMENT_INTENT_ID,
    } as never)).resolves.toBeUndefined();

    expect(mocks.stripe.paymentIntents.retrieve).toHaveBeenCalledOnce();
    expect(mocks.stripe.checkout.sessions.list).not.toHaveBeenCalled();
    expect(mocks.tableQuery).not.toHaveBeenCalled();
    expect(mocks.voidCommissions).not.toHaveBeenCalled();
  });
});

describe("refundPurchase", () => {
  it("does not report refund success when the local refund update fails after Stripe succeeds", async () => {
    queueTable("purchases", { data: purchase, error: null }, {
      data: null,
      error: { code: "08006" },
    });

    await expect(refundPurchase(PURCHASE_ID, "admin-synthetic")).resolves.toMatchObject({
      error: expect.stringContaining("recording the refund and commission updates is still pending"),
    });

    expect(mocks.stripe.refunds.create).toHaveBeenCalledOnce();
    expect(mocks.voidCommissions).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
    expect(mocks.finance).toHaveBeenCalledWith(expect.objectContaining({
      stage: "refund.record",
      outcome: "retryable_failure",
    }));
  });
});
