import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type Stripe from "stripe";
import {
  readCaptureEvidence as readCaptureEvidenceRaw,
  type CaptureEvidenceDependencies,
  type CaptureEvidenceInput,
  type CaptureEvidenceResult,
  type CaptureManagedPayerBinding,
  type CaptureManagedPayerBindingRequest,
} from "./capture-evidence";
import type { CaptureStripeReadClient } from "./capture-provider";

const PLATFORM = "acct_platform123";
const CONNECTED = "acct_connected456";
const OTHER_CONNECTED = "acct_delivery789";
const CUTOVER = "2026-12-14T00:00:00.000Z";
const NOW = new Date("2026-12-15T12:00:00.000Z");
const WIRE_NOW = new Date("2099-12-15T12:00:00.000Z");

interface FixtureData {
  readonly invoices: Map<string, unknown>;
  readonly checkoutSessions: Map<string, unknown>;
  readonly invoicePaymentsByInvoice: Map<string, unknown[]>;
  readonly invoicePaymentsByPaymentIntent: Map<string, unknown[]>;
  readonly paymentIntents: Map<string, unknown>;
  readonly subscriptions: Map<string, unknown>;
  readonly charges: Map<string, unknown>;
  readonly chargesByPaymentIntent: Map<string, unknown[]>;
  readonly refunds: Map<string, unknown>;
  readonly refundsByCharge: Map<string, unknown[]>;
  readonly disputes: Map<string, unknown>;
  readonly disputesByCharge: Map<string, unknown[]>;
  readonly balanceTransactions: Map<string, unknown>;
  readonly balanceTransactionsBySource: Map<string, unknown[]>;
  readonly balanceTransactionsByPayout: Map<string, unknown[]>;
  readonly payouts: Map<string, unknown>;
  readonly payoutsList: unknown[];
  readonly transfers: Map<string, unknown>;
  readonly transfersByGroup: Map<string, unknown[]>;
  readonly reversalsByTransfer: Map<string, unknown[]>;
  readonly applicationFees: Map<string, unknown>;
  readonly applicationFeeRefunds: Map<string, unknown[]>;
}

function fixtureData(): FixtureData {
  return {
    invoices: new Map(),
    checkoutSessions: new Map(),
    invoicePaymentsByInvoice: new Map(),
    invoicePaymentsByPaymentIntent: new Map(),
    paymentIntents: new Map(),
    subscriptions: new Map(),
    charges: new Map(),
    chargesByPaymentIntent: new Map(),
    refunds: new Map(),
    refundsByCharge: new Map(),
    disputes: new Map(),
    disputesByCharge: new Map(),
    balanceTransactions: new Map(),
    balanceTransactionsBySource: new Map(),
    balanceTransactionsByPayout: new Map(),
    payouts: new Map(),
    payoutsList: [],
    transfers: new Map(),
    transfersByGroup: new Map(),
    reversalsByTransfer: new Map(),
    applicationFees: new Map(),
    applicationFeeRefunds: new Map(),
  };
}

async function* stripeItems<T>(items: readonly T[], pageSize = 100): AsyncGenerator<T> {
  for (let start = 0; start < items.length; start += pageSize) {
    for (const item of items.slice(start, start + pageSize)) yield item;
  }
}

function from<T>(items: readonly unknown[], pageSize = 100): AsyncIterable<T> {
  return stripeItems(items as readonly T[], pageSize);
}

function lookup<T>(map: Map<string, unknown>, id: string): T {
  const value = map.get(id);
  if (value === undefined) throw new Error("fixture_missing_object");
  return value as T;
}

function stripeClient(data: FixtureData, pageSize = 100): CaptureStripeReadClient {
  const client = {
    invoices: { retrieve: vi.fn(async (id: string) => lookup<Stripe.Invoice>(data.invoices, id)) },
    checkout: { sessions: { retrieve: vi.fn(async (id: string) => lookup<Stripe.Checkout.Session>(data.checkoutSessions, id)) } },
    invoicePayments: {
      list: vi.fn((params: unknown) => {
        const query = params as { invoice?: string; payment?: { payment_intent?: string } };
        return from<Stripe.InvoicePayment>(
          query.invoice
            ? data.invoicePaymentsByInvoice.get(query.invoice) ?? []
            : data.invoicePaymentsByPaymentIntent.get(query.payment?.payment_intent ?? "") ?? [],
          pageSize,
        );
      }),
    },
    paymentIntents: { retrieve: vi.fn(async (id: string) => lookup<Stripe.PaymentIntent>(data.paymentIntents, id)) },
    subscriptions: { retrieve: vi.fn(async (id: string) => lookup<Stripe.Subscription>(data.subscriptions, id)) },
    charges: {
      retrieve: vi.fn(async (id: string) => lookup<Stripe.Charge>(data.charges, id)),
      list: vi.fn((params: unknown) => {
        const query = params as { payment_intent?: string };
        return from<Stripe.Charge>(data.chargesByPaymentIntent.get(query.payment_intent ?? "") ?? [], pageSize);
      }),
    },
    refunds: {
      retrieve: vi.fn(async (id: string) => lookup<Stripe.Refund>(data.refunds, id)),
      list: vi.fn((params: unknown) => {
        const query = params as { charge?: string };
        return from<Stripe.Refund>(data.refundsByCharge.get(query.charge ?? "") ?? [], pageSize);
      }),
    },
    disputes: {
      retrieve: vi.fn(async (id: string) => lookup<Stripe.Dispute>(data.disputes, id)),
      list: vi.fn((params: unknown) => {
        const query = params as { charge?: string };
        return from<Stripe.Dispute>(data.disputesByCharge.get(query.charge ?? "") ?? [], pageSize);
      }),
    },
    balanceTransactions: {
      retrieve: vi.fn(async (id: string) => lookup<Stripe.BalanceTransaction>(data.balanceTransactions, id)),
      list: vi.fn((params: unknown) => {
        const query = params as { source?: string; payout?: string };
        return from<Stripe.BalanceTransaction>(
          query.payout
            ? data.balanceTransactionsByPayout.get(query.payout) ?? []
            : data.balanceTransactionsBySource.get(query.source ?? "") ?? [],
          pageSize,
        );
      }),
    },
    payouts: {
      retrieve: vi.fn(async (id: string) => lookup<Stripe.Payout>(data.payouts, id)),
      list: vi.fn(() => from<Stripe.Payout>(data.payoutsList, pageSize)),
    },
    transfers: {
      retrieve: vi.fn(async (id: string) => lookup<Stripe.Transfer>(data.transfers, id)),
      list: vi.fn((params: unknown) => {
        const query = params as { transfer_group?: string };
        return from<Stripe.Transfer>(data.transfersByGroup.get(query.transfer_group ?? "") ?? [], pageSize);
      }),
      listReversals: vi.fn((id: string) => from<Stripe.TransferReversal>(data.reversalsByTransfer.get(id) ?? [], pageSize)),
    },
    applicationFees: {
      retrieve: vi.fn(async (id: string) => lookup<Stripe.ApplicationFee>(data.applicationFees, id)),
      listRefunds: vi.fn((id: string) => from<Stripe.FeeRefund>(data.applicationFeeRefunds.get(id) ?? [], pageSize)),
    },
  };
  return client as unknown as CaptureStripeReadClient;
}

function dependencies(data: FixtureData, extra: Partial<CaptureEvidenceDependencies> = {}): CaptureEvidenceDependencies {
  return {
    stripe: stripeClient(data),
    now: () => new Date(NOW),
    ...extra,
  };
}

function bookScope(extra: Partial<Pick<CaptureEvidenceInput, "account_id" | "livemode" | "forward_after">> = {}) {
  return {
    account_id: PLATFORM,
    livemode: false,
    forward_after: CUTOVER,
    ...extra,
  };
}

function providerEvent(
  type: string,
  objectKind: string,
  objectId: string,
  deliveryAccountId: string | null = null,
  applicationFeeId: string | null = null,
  eventId?: string,
): CaptureEvidenceInput {
  return {
    kind: "provider_event",
    event: {
      id: eventId ?? `evt_${type.replaceAll(".", "_")}_1`,
      type,
      created: 1_797_321_600,
      account_id: deliveryAccountId,
      livemode: false,
      object_id: objectId,
      object_kind: objectKind,
      application_fee_id: applicationFeeId,
    },
    ...bookScope(),
  };
}

function sourceInput(
  sourceKind: string,
  sourceId: string,
  facts: Readonly<Record<string, unknown>>,
  scope: ReturnType<typeof bookScope> = bookScope(),
): CaptureEvidenceInput {
  return { kind: "source", source_kind: sourceKind, source_id: sourceId, facts, ...scope };
}

function balanceTransaction(
  id: string,
  type: Stripe.BalanceTransaction["type"],
  amount: number,
  options: Readonly<{ created?: number; fee?: number; net?: number; currency?: string; feeDetails?: readonly unknown[] }> = {},
): Stripe.BalanceTransaction {
  const fee = options.fee ?? 0;
  return {
    id,
    object: "balance_transaction",
    type,
    amount,
    fee,
    net: options.net ?? amount - fee,
    currency: options.currency ?? "usd",
    created: options.created ?? 1_797_408_000,
    available_on: 1_797_500_000,
    balance_type: "payments",
    description: null,
    exchange_rate: null,
    fee_details: (options.feeDetails ?? (fee === 0 ? [] : [{ amount: fee, currency: options.currency ?? "usd", type: "stripe_fee", application: null, description: null }])) as Stripe.BalanceTransaction.FeeDetail[],
    reporting_category: "charge",
    source: null,
    status: "available",
  } as Stripe.BalanceTransaction;
}

function successfulCharge(
  id: string,
  paymentIntentId: string,
  balanceId: string,
  amount: number,
  currency = "usd",
): Stripe.Charge {
  return {
    id,
    object: "charge",
    amount,
    amount_captured: amount,
    amount_refunded: 0,
    balance_transaction: balanceId,
    captured: true,
    created: 1_797_408_000,
    currency,
    livemode: false,
    paid: true,
    payment_intent: paymentIntentId,
    status: "succeeded",
    application_fee: null,
  } as unknown as Stripe.Charge;
}

function successfulPaymentIntent(
  id: string,
  amount: number,
  currency = "usd",
  captureMethod: Stripe.PaymentIntent["capture_method"] = "automatic",
): Stripe.PaymentIntent {
  return {
    id,
    object: "payment_intent",
    amount,
    amount_received: amount,
    amount_capturable: 0,
    currency,
    capture_method: captureMethod,
    created: 1_797_407_000,
    livemode: false,
    status: "succeeded",
    latest_charge: "ch_must_not_be_used_as_complete_proof",
  } as unknown as Stripe.PaymentIntent;
}

function invoicePayment(
  id: string,
  invoiceId: string,
  paymentIntentId: string,
  amount: number,
  currency = "usd",
): Stripe.InvoicePayment {
  return {
    id,
    object: "invoice_payment",
    invoice: invoiceId,
    status: "paid",
    amount_paid: amount,
    amount_requested: amount,
    currency,
    created: 1_797_407_000,
    livemode: false,
    is_default: false,
    payment: { type: "payment_intent", payment_intent: paymentIntentId },
    status_transitions: { paid_at: 1_797_407_000, canceled_at: null },
  } as Stripe.InvoicePayment;
}

function invoiceObject(id: string, amount: number, currency = "usd"): Stripe.Invoice {
  return {
    id,
    object: "invoice",
    amount_paid: amount,
    amount_due: 0,
    total: amount,
    currency,
    created: 1_797_400_000,
    livemode: false,
    status: "paid",
    status_transitions: { paid_at: 1_797_407_000, finalized_at: 1_797_405_000, marked_uncollectible_at: null, voided_at: null },
    total_discount_amounts: [],
    total_taxes: [],
  } as unknown as Stripe.Invoice;
}

function subscriptionObject(
  id: string,
  latestInvoice: string | null,
  status: Stripe.Subscription.Status = "active",
): Stripe.Subscription {
  return {
    id,
    object: "subscription",
    created: 1_797_400_000,
    livemode: false,
    status,
    latest_invoice: latestInvoice,
  } as unknown as Stripe.Subscription;
}

function setupSinglePayment(data: FixtureData, options: Readonly<{ invoiceId?: string; paymentIntentId?: string; chargeId?: string; balanceId?: string; amount?: number }> = {}) {
  const invoiceId = options.invoiceId ?? "in_one";
  const paymentIntentId = options.paymentIntentId ?? "pi_one";
  const chargeId = options.chargeId ?? "ch_one";
  const balanceId = options.balanceId ?? "txn_one";
  const amount = options.amount ?? 10_000;
  const charge = successfulCharge(chargeId, paymentIntentId, balanceId, amount);
  const payment = invoicePayment(`inpay_${invoiceId}`, invoiceId, paymentIntentId, amount);
  data.invoices.set(invoiceId, invoiceObject(invoiceId, amount));
  data.invoicePaymentsByInvoice.set(invoiceId, [payment]);
  data.invoicePaymentsByPaymentIntent.set(paymentIntentId, [payment]);
  data.paymentIntents.set(paymentIntentId, successfulPaymentIntent(paymentIntentId, amount));
  data.charges.set(chargeId, charge);
  data.chargesByPaymentIntent.set(paymentIntentId, [charge]);
  data.balanceTransactions.set(balanceId, balanceTransaction(balanceId, "charge", amount, { fee: 175 }));
  data.refundsByCharge.set(chargeId, []);
  data.disputesByCharge.set(chargeId, []);
  return { invoiceId, paymentIntentId, chargeId, balanceId, amount };
}

function verifiedPayerBinding(request: CaptureManagedPayerBindingRequest): CaptureManagedPayerBinding {
  return {
    verified: true,
    platform_account_id: request.platform_account_id,
    livemode: request.livemode,
    connected_account_id: request.connected_account_id,
    originating_transaction_id: request.originating_transaction_id,
    managed_payer_account_id: "fcf00000-0000-4000-8000-000000000003",
  };
}

async function actualCoreWireFixtures(): Promise<Readonly<Record<string, CaptureEvidenceResult>>> {
  const zeroData = fixtureData();
  const zeroInvoice = {
    ...invoiceObject("in_zero", 0),
    status: "paid",
    amount_paid: 0,
    amount_due: 0,
    total: 0,
    status_transitions: { paid_at: 1_797_407_000, finalized_at: 1_797_405_000, marked_uncollectible_at: null, voided_at: null },
    total_discount_amounts: [{ amount: 250, discount: "di_synthetic" }],
    total_taxes: [{ amount: 0, tax_behavior: "inclusive", tax_rate: "txr_synthetic", type: "tax_rate_details" }],
  } as unknown as Stripe.Invoice;
  zeroData.invoices.set(zeroInvoice.id, zeroInvoice);
  zeroData.invoicePaymentsByInvoice.set(zeroInvoice.id, []);
  const zero = await readCaptureEvidence(sourceInput(
    "purchase", "purchase_zero", { stripe_invoice_id: zeroInvoice.id },
    bookScope({ account_id: "acct_finance_capture_test" }),
  ), dependencies(zeroData));

  const preZeroData = fixtureData();
  const preZeroInvoice = {
    ...invoiceObject("in_prezero", 0),
    status: "paid",
    amount_paid: 0,
    amount_due: 0,
    total: 0,
    status_transitions: { paid_at: 1_796_083_199, finalized_at: 1_796_083_198, marked_uncollectible_at: null, voided_at: null },
    total_discount_amounts: [],
    total_taxes: [],
  } as unknown as Stripe.Invoice;
  preZeroData.invoices.set(preZeroInvoice.id, preZeroInvoice);
  preZeroData.invoicePaymentsByInvoice.set(preZeroInvoice.id, []);
  const preZero = await readCaptureEvidence(sourceInput(
    "purchase", "purchase_pre_zero", { stripe_invoice_id: preZeroInvoice.id },
    bookScope({ account_id: "acct_finance_capture_test", forward_after: "2026-12-01T00:00:00.000Z" }),
  ), dependencies(preZeroData));

  const refundData = fixtureData();
  const pendingRefund = {
    id: "re_watch",
    object: "refund",
    amount: 450,
    balance_transaction: null,
    charge: "ch_watch",
    created: 1_797_408_000,
    currency: "usd",
    status: "pending",
    failure_balance_transaction: null,
  } as unknown as Stripe.Refund;
  refundData.refunds.set(pendingRefund.id, pendingRefund);
  refundData.refundsByCharge.set("ch_watch", [pendingRefund]);
  const refund = await readCaptureEvidence({
    ...providerEvent("refund.created", "refund", pendingRefund.id, null, null, "evt_refundcreated1"),
    account_id: "acct_finance_capture_test",
  }, dependencies(refundData, { now: () => new Date(WIRE_NOW) }));

  const laterRefundData = fixtureData();
  const succeededRefund = {
    ...pendingRefund,
    status: "succeeded",
    balance_transaction: "txn_late_refund",
  } as Stripe.Refund;
  laterRefundData.refunds.set(succeededRefund.id, succeededRefund);
  laterRefundData.refundsByCharge.set("ch_watch", [succeededRefund]);
  laterRefundData.balanceTransactions.set(
    "txn_late_refund",
    balanceTransaction("txn_late_refund", "refund", -succeededRefund.amount),
  );
  const refundWatchMovement = await readCaptureEvidence({
    kind: "future_watch",
    operation_kind: "refund",
    operation_id: succeededRefund.id,
    ...bookScope({ account_id: "acct_finance_capture_test" }),
  }, dependencies(laterRefundData, { now: () => new Date(WIRE_NOW) }));

  const commission = await readCaptureEvidence(sourceInput(
    "commission", "commission_source", {
      amount_cents: "1250",
      currency_code: "USD",
      status: "pending",
      created_at: "2026-12-14T12:00:00.000Z",
      stripe_invoice_id: "in_commission",
    },
    bookScope({ account_id: "acct_finance_capture_test" }),
  ), dependencies(fixtureData()));

  const commissionMicroseconds = await readCaptureEvidence(sourceInput(
    "commission", "commission_microseconds", {
      amount_cents: "1250",
      currency_code: "USD",
      status: "pending",
      created_at: "2026-12-14T12:00:00.123456Z",
    },
    bookScope({ account_id: "acct_finance_capture_test" }),
  ), dependencies(fixtureData()));

  const claim = await readCaptureEvidence(sourceInput(
    "affiliate_payout_claim", "attempt_core_claim:commission_core_claim", {
      attempt_id: "attempt_core_claim",
      commission_id: "commission_core_claim",
      status: "claimed",
    },
    bookScope({ account_id: "acct_finance_capture_test" }),
  ), dependencies(fixtureData()));

  const subscriptionData = fixtureData();
  const subscriptionId = "sub_without_invoice";
  subscriptionData.subscriptions.set(subscriptionId, subscriptionObject(subscriptionId, null));
  const subscriptionInput = providerEvent(
    "customer.subscription.created",
    "subscription",
    subscriptionId,
    null,
    null,
    "evt_customersubscriptioncreated1",
  );
  const subscription = await readCaptureEvidence(
    { ...subscriptionInput, account_id: "acct_finance_capture_test" },
    dependencies(subscriptionData),
  );

  return {
    zero_invoice: zero,
    historical_zero_invoice: preZero,
    subscription_no_invoice: subscription,
    refund_no_movement: refund,
    refund_watch_movement: refundWatchMovement,
    commission_no_movement: commission,
    commission_microseconds: commissionMicroseconds,
    claim_no_movement: claim,
  };
}

function readCoreWireFixture(name: string): unknown {
  const sql = readFileSync(new URL("../../../supabase/tests/finance_capture_core_test.sql", import.meta.url), "utf8");
  const fixture = new RegExp(
    `-- C_WIRE_FIXTURE:${name}\\r?\\nselect set_config\\('test\\.core_wire_${name}', \\$c_wire\\$([\\s\\S]*?)\\$c_wire\\$, true\\);`,
  ).exec(sql);
  if (!fixture) throw new Error(`Missing finance core wire fixture: ${name}`);
  return JSON.parse(fixture[1]) as unknown;
}

const SQL_OBSERVATION_KINDS = new Set([
  "invoice_payment", "invoice_discount", "invoice_tax", "invoice_shipping", "payment_lifecycle",
  "refund_lifecycle", "dispute_lifecycle", "payout_lifecycle", "transfer_lifecycle",
  "historical_movement", "provider_evidence",
]);
const SQL_PROOF_KEYS = new Set([
  "account_id", "amount_minor", "application_fee_id", "balance_transaction_id", "charge_id",
  "collection_count", "collection_kind", "connected_account_id", "connected_charge_id", "currency_code", "dispute_id",
  "event_id", "invoice_id", "managed_payer_account_id", "movement_ids", "movement_ids_digest",
  "movement_ids_truncated", "observed_at", "originating_transaction_id", "provider_object_id",
  "provider_object_kind", "provider_status", "refund_id", "source_candidate", "source_created_at_present",
  "status", "stripe_checkout_session_id", "stripe_invoice_id", "stripe_payment_intent_id", "stripe_transfer_id",
  "transfer_id", "verified", "verification_code",
]);

function expectSqlProof(proof: unknown, expectedKeys?: readonly string[]): void {
  expect(proof).toBeTypeOf("object");
  expect(Array.isArray(proof)).toBe(false);
  expect(proof).not.toBeNull();
  const record = proof as Record<string, unknown>;
  const keys = Object.keys(record);
  expect(keys.every((key) => SQL_PROOF_KEYS.has(key) || expectedKeys?.includes(key))).toBe(true);
  for (const [key, value] of Object.entries(record)) {
    if (key === "movement_ids") {
      expect(Array.isArray(value)).toBe(true);
      expect((value as unknown[]).length).toBeLessThanOrEqual(20);
      expect((value as unknown[]).every((id) => typeof id === "string" && /^[A-Za-z0-9_.:/-]{1,200}$/.test(id))).toBe(true);
    } else if (["verified", "movement_ids_truncated", "collection_complete", "source_candidate", "source_created_at_present"].includes(key)) {
      expect(typeof value).toBe("boolean");
    } else if (key.endsWith("_count")) {
      expect(Number.isSafeInteger(value) && (value as number) >= 0).toBe(true);
    } else if (key === "movement_ids_digest") {
      expect(typeof value === "string" && /^[a-f0-9]{64}$/.test(value)).toBe(true);
    } else if (key === "currency_code") {
      expect(typeof value === "string" && /^[A-Z]{3}$/.test(value)).toBe(true);
    } else if (key === "observed_at") {
      expect(typeof value === "string" && Number.isFinite(Date.parse(value))).toBe(true);
    } else if (key === "provider_status" || key === "status" || key === "collection_kind" || key === "provider_object_kind" || key === "verification_code") {
      expect(typeof value === "string" && /^[a-z][a-z0-9_.-]{0,79}$/.test(value)).toBe(true);
    } else {
      expect(value === null || (typeof value === "string" && /^[A-Za-z0-9_.:/-]{1,200}$/.test(value))).toBe(true);
    }
  }
}

function expectMaterializerShape(result: CaptureEvidenceResult): void {
  expect(Object.keys(result).sort()).toEqual(["events", "followups", "links", "observations", "outcome", "proof", "safe_code"].sort());
  expectSqlProof(result.proof, ["event_count", "observation_count", "link_count", "followup_count", "collection_complete"]);
  const resultProof = result.proof as Readonly<Record<string, unknown>>;
  expect(resultProof).toMatchObject({
    event_count: result.events.length,
    observation_count: result.observations.length,
    link_count: result.links.length,
    followup_count: result.followups.length,
    collection_complete: result.outcome !== "needs_evidence" && result.outcome !== "retryable_failure",
  });
  expect(Object.keys(resultProof).sort()).toEqual([
    "collection_complete", "event_count", "followup_count", "link_count", "observation_count",
  ].sort());

  for (const observation of result.observations) {
    expect(Object.keys(observation).sort()).toEqual([
      "account_id", "amount_minor", "currency_code", "kind", "livemode", "object_id", "object_kind",
      "occurred_at", "proof", "provider", "status",
    ].sort());
    expect(SQL_OBSERVATION_KINDS.has(observation.kind)).toBe(true);
    expectSqlProof(observation.proof);
  }
  for (const link of result.links) {
    const keys = Object.keys(link).sort();
    const expected = ["account_id", "identity_equivalent", "kind", "left_id", "left_kind", "livemode", "provider", "right_id", "right_kind"];
    if ("application_fee_context" in link) expected.push("application_fee_context");
    expect(keys).toEqual(expected.sort());
    expect(link.identity_equivalent).toBe(link.kind === "provider_alias");
    if ("application_fee_context" in link) {
      expect(Object.keys(link.application_fee_context as object).sort()).toEqual([
        "book_account_id", "connected_account_id", "connected_charge_id", "delivery_account_id",
        "application_fee_id", "managed_payer_account_id", "originating_transaction_id",
      ].sort());
    }
  }
  for (const followup of result.followups) {
    expect(Object.keys(followup).sort()).toEqual([
      "account_id", "collection_complete", "followup_id", "kind", "livemode", "next_attempt_at",
      "operation_id", "operation_kind", "proof", "provider", "safe_code", "terminal",
    ].sort());
    expectSqlProof(followup.proof);
  }
}

async function readCaptureEvidence(input: CaptureEvidenceInput, deps: CaptureEvidenceDependencies): Promise<CaptureEvidenceResult> {
  const result = await readCaptureEvidenceRaw(input, deps);
  expectMaterializerShape(result);
  return result;
}

function applicationFeeFixture(data: FixtureData, amount = 1_000, refunds: readonly number[] = []) {
  const feeId = "fee_destination1";
  const originChargeId = "ch_platform1";
  const connectedChargeId = "ch_connected1";
  const feeTransactionId = "txn_fee_income1";
  const originCharge = {
    id: originChargeId,
    object: "charge",
    livemode: false,
    transfer_data: { destination: CONNECTED },
  } as unknown as Stripe.Charge;
  data.charges.set(originChargeId, originCharge);
  data.applicationFees.set(feeId, {
    id: feeId,
    object: "application_fee",
    account: CONNECTED,
    amount,
    amount_refunded: refunds.reduce((total, value) => total + value, 0),
    application: "ca_synthetic",
    balance_transaction: amount === 0 ? null : feeTransactionId,
    charge: connectedChargeId,
    created: 1_797_408_000,
    currency: "usd",
    livemode: false,
    originating_transaction: originChargeId,
    refunded: refunds.length > 0,
    refunds: { object: "list", data: [], has_more: false, url: "" },
  } as unknown as Stripe.ApplicationFee);
  if (amount > 0) data.balanceTransactions.set(feeTransactionId, balanceTransaction(feeTransactionId, "application_fee", amount));

  const feeRefunds = refunds.map((refundAmount, index) => {
    const id = `fr_partial${index + 1}`;
    const transactionId = `txn_feerefund${index + 1}`;
    data.balanceTransactions.set(transactionId, balanceTransaction(transactionId, "application_fee_refund", -refundAmount));
    return {
      id,
      object: "fee_refund",
      amount: refundAmount,
      balance_transaction: transactionId,
      created: 1_797_409_000 + index,
      currency: "usd",
      fee: feeId,
      metadata: null,
    } as Stripe.FeeRefund;
  });
  data.applicationFeeRefunds.set(feeId, feeRefunds);
  return { feeId, originChargeId, connectedChargeId, feeTransactionId };
}

describe("readCaptureEvidence", () => {
  it("keeps SQL pgTAP fixtures equal to actual mocked Stripe reader results", async () => {
    const actual = await actualCoreWireFixtures();
    for (const [name, result] of Object.entries(actual)) {
      expect(result).toEqual(readCoreWireFixture(name));
      expectMaterializerShape(result);
    }
    expect(actual.zero_invoice.events[0]?.transaction.invoice_id).toBe("in_zero");
    expect(actual.zero_invoice.events[0]?.source.references.invoice_id).toBe("in_zero");
    expect(actual.historical_zero_invoice.outcome).toBe("needs_review");
    expect(actual.historical_zero_invoice.events).toEqual([]);
    expect(actual.historical_zero_invoice.observations).toContainEqual(expect.objectContaining({
      kind: "provider_evidence",
      object_kind: "historical_zero_paid_invoice",
      object_id: "in_prezero",
      status: "pre_cutover",
    }));
    expect(actual.subscription_no_invoice.outcome).toBe("no_movement");
    expect(actual.subscription_no_invoice.observations).toMatchObject([{
      kind: "provider_evidence",
      object_kind: "subscription",
      object_id: "sub_without_invoice",
      proof: { invoice_id: null, verified: true },
    }]);
    expect(actual.refund_watch_movement.outcome).toBe("ingested");
    expect(actual.refund_watch_movement.events).toHaveLength(1);
    expect(actual.refund_watch_movement.events[0]?.source.record_id).toBe("txn_late_refund");
    expect(actual.refund_watch_movement.followups[0]).toMatchObject({
      kind: "refund_movement_watch",
      operation_id: "re_watch",
      terminal: true,
      collection_complete: true,
    });
    expect(actual.commission_microseconds.observations).toContainEqual(expect.objectContaining({
      kind: "provider_evidence",
      object_kind: "source_candidate",
      object_id: "commission_microseconds",
      occurred_at: "2026-12-14T12:00:00.123456Z",
      proof: expect.objectContaining({ source_created_at_present: true }),
    }));
  });

  it("keeps charge-first and later invoice aliases on one immutable canonical movement", async () => {
    const data = fixtureData();
    const ids = setupSinglePayment(data);
    const deps = dependencies(data);

    const chargeFirst = await readCaptureEvidence(providerEvent("charge.succeeded", "charge", ids.chargeId), deps);
    const invoiceLater = await readCaptureEvidence(sourceInput("purchase", "purchase_1", {
      stripe_invoice_id: ids.invoiceId,
      currency_code: "USD",
      amount_cents: String(ids.amount),
    }), deps);

    expect(chargeFirst.outcome).toBe("ingested");
    expect(invoiceLater.outcome).toBe("ingested");
    expect(chargeFirst.events).toHaveLength(1);
    expect(invoiceLater.events).toHaveLength(1);
    expect(invoiceLater.events[0]).toEqual(chargeFirst.events[0]);
    expect(invoiceLater.events[0].source.record_id).toBe(ids.balanceId);
    expect(invoiceLater.links.some((link) => link.left_kind === "purchase" && link.right_kind === "balance_transaction")).toBe(true);
  });

  it("sorts identical native fee details before assigning component ordinals", async () => {
    const details = [60, 115].map((amount) => ({
      amount,
      currency: "usd",
      type: "stripe_fee",
      application: null,
      description: null,
    }));
    const inputs = [details, [...details].reverse()].map((feeDetails) => {
      const data = fixtureData();
      const ids = setupSinglePayment(data, {
        invoiceId: "in_fee_order",
        paymentIntentId: "pi_fee_order",
        chargeId: "ch_fee_order",
        balanceId: "txn_fee_order",
      });
      data.balanceTransactions.set(ids.balanceId, balanceTransaction(ids.balanceId, "charge", ids.amount, {
        fee: 175,
        feeDetails,
      }));
      return readCaptureEvidence(providerEvent("charge.succeeded", "charge", ids.chargeId), dependencies(data));
    });

    const [firstOrder, reversedOrder] = await Promise.all(inputs);

    expect(firstOrder.events).toHaveLength(1);
    expect(firstOrder.events[0].event_key).toBe(reversedOrder.events[0].event_key);
    expect(firstOrder.events[0].processor_components).toEqual(reversedOrder.events[0].processor_components);
    expect(firstOrder.events[0]).toEqual(reversedOrder.events[0]);
    expect(firstOrder.events[0].processor_components.filter((component) => component.kind === "fee").map((component) => component.amount_minor)).toEqual([
      "60", "115",
    ]);
  });

  it.each([
    "customer.subscription.created",
    "customer.subscription.updated",
    "customer.subscription.paused",
    "customer.subscription.resumed",
    "customer.subscription.deleted",
  ])("reads %s from Stripe and records explicit no-invoice lifecycle evidence", async (type) => {
    const data = fixtureData();
    const subscriptionId = "sub_lifecycle_no_invoice";
    data.subscriptions.set(subscriptionId, subscriptionObject(subscriptionId, null, type.endsWith("deleted") ? "canceled" : "active"));

    const result = await readCaptureEvidence(providerEvent(type, "subscription", subscriptionId), dependencies(data));

    expect(result.outcome).toBe("no_movement");
    expect(result.events).toEqual([]);
    expect(result.observations.some((item) => item.kind === "provider_evidence" && item.object_kind === "subscription" && item.proof.verified === true)).toBe(true);
    expect(result.links.some((link) => link.left_kind === "webhook_event" && link.right_kind === "subscription")).toBe(true);
  });

  it("captures actual invoice cash referenced by a subscription lifecycle event", async () => {
    const data = fixtureData();
    const ids = setupSinglePayment(data);
    const subscriptionId = "sub_with_current_invoice";
    data.subscriptions.set(subscriptionId, subscriptionObject(subscriptionId, ids.invoiceId));

    const result = await readCaptureEvidence(
      providerEvent("customer.subscription.updated", "subscription", subscriptionId),
      dependencies(data),
    );

    expect(result.outcome).toBe("ingested");
    expect(result.events).toHaveLength(1);
    expect(result.events[0].source.record_id).toBe(ids.balanceId);
    expect(result.links.some((link) => link.left_kind === "subscription" && link.right_kind === "invoice" && link.right_id === ids.invoiceId)).toBe(true);
  });

  it.each([
    { label: "automatic", captureMethod: "automatic" as const, expectedOutcome: "ingested" as const },
    { label: "manual", captureMethod: "manual" as const, expectedOutcome: "unsupported" as const },
    { label: "missing", captureMethod: undefined, expectedOutcome: "needs_evidence" as const },
  ])("requires capture-method proof for charge-backed invoice payments ($label)", async ({ label, captureMethod, expectedOutcome }) => {
    const data = fixtureData();
    const ids = setupSinglePayment(data, {
      invoiceId: `in_invoicecharge${label}`,
      paymentIntentId: `pi_invoicecharge${label}`,
      chargeId: `ch_invoicecharge${label}`,
      balanceId: `txn_invoicecharge${label}`,
    });
    const invoicePaymentRecord = data.invoicePaymentsByInvoice.get(ids.invoiceId)?.[0] as Stripe.InvoicePayment | undefined;
    expect(invoicePaymentRecord).toBeDefined();
    const chargeBackedPayment = {
      ...(invoicePaymentRecord as Stripe.InvoicePayment),
      payment: { type: "charge", charge: ids.chargeId },
    } as Stripe.InvoicePayment;
    data.invoicePaymentsByInvoice.set(ids.invoiceId, [chargeBackedPayment]);
    data.invoicePaymentsByPaymentIntent.set(ids.paymentIntentId, [chargeBackedPayment]);

    const paymentIntent = successfulPaymentIntent(ids.paymentIntentId, ids.amount, "usd", captureMethod);
    if (captureMethod === undefined) {
      const withoutCaptureMethod = { ...paymentIntent };
      Reflect.deleteProperty(withoutCaptureMethod, "capture_method");
      data.paymentIntents.set(ids.paymentIntentId, withoutCaptureMethod);
    } else {
      data.paymentIntents.set(ids.paymentIntentId, paymentIntent);
    }

    const result = await readCaptureEvidence(
      sourceInput("purchase", `purchase_invoicecharge${label}`, { stripe_invoice_id: ids.invoiceId }),
      dependencies(data),
    );

    expect(result.outcome).toBe(expectedOutcome);
    if (expectedOutcome === "ingested") {
      expect(result.events).toHaveLength(1);
      expect(result.events[0]?.source.record_id).toBe(ids.balanceId);
      expect(result.safe_code).toBeNull();
    } else {
      expect(result.events).toEqual([]);
      expect(result.safe_code).toBe(captureMethod === "manual"
        ? "payment_intent_manual_capture_unsupported"
        : "payment_intent_capture_method_unverified");
    }
  });

  it("holds a subscription's empty unpaid invoice until SQL accepts its exact lifecycle proof", async () => {
    const data = fixtureData();
    const subscriptionId = "sub_with_open_invoice";
    const invoiceId = "in_open_subscription";
    data.subscriptions.set(subscriptionId, subscriptionObject(subscriptionId, invoiceId));
    data.invoices.set(invoiceId, { ...invoiceObject(invoiceId, 10_000), amount_paid: 0, status: "open" });
    data.invoicePaymentsByInvoice.set(invoiceId, []);

    const result = await readCaptureEvidence(
      providerEvent("customer.subscription.created", "subscription", subscriptionId),
      dependencies(data),
    );

    expect(result.outcome).toBe("needs_evidence");
    expect(result.events).toEqual([]);
    expect(result.safe_code).toBe("subscription_invoice_without_payment");
  });

  it("reads all invoice payment and charge pages; a PaymentIntent latest_charge is not completeness proof", async () => {
    const data = fixtureData();
    const invoiceId = "in_multi";
    const paymentOne = invoicePayment("inpay_one", invoiceId, "pi_multi1", 4_000);
    const paymentTwo = invoicePayment("inpay_two", invoiceId, "pi_multi2", 6_000);
    data.invoices.set(invoiceId, invoiceObject(invoiceId, 10_000));
    data.invoicePaymentsByInvoice.set(invoiceId, [paymentOne, paymentTwo]);
    for (const [index, payment] of [paymentOne, paymentTwo].entries()) {
      const pi = payment.payment.payment_intent as string;
      const chargeId = `ch_multi${index + 1}`;
      const txnId = `txn_multi${index + 1}`;
      const failed = {
        ...successfulCharge(`ch_failed${index + 1}`, pi, `txn_failed${index + 1}`, 1_000),
        paid: false,
        captured: false,
        status: "failed",
        amount_captured: 0,
        balance_transaction: null,
      } as unknown as Stripe.Charge;
      const charge = successfulCharge(chargeId, pi, txnId, payment.amount_paid ?? 0);
      data.paymentIntents.set(pi, successfulPaymentIntent(pi, payment.amount_paid ?? 0));
      data.invoicePaymentsByPaymentIntent.set(pi, [payment]);
      data.chargesByPaymentIntent.set(pi, [failed, charge]);
      data.charges.set(chargeId, charge);
      data.balanceTransactions.set(txnId, balanceTransaction(txnId, "charge", payment.amount_paid ?? 0, { fee: 25 }));
      data.refundsByCharge.set(chargeId, []);
      data.disputesByCharge.set(chargeId, []);
    }

    const result = await readCaptureEvidence(sourceInput("program_payment", "program_payment_1", {
      stripe_invoice_id: invoiceId,
      merchant_account_id: PLATFORM,
      account_id: PLATFORM,
      currency_code: "USD",
      livemode: false,
    }), dependencies(data, { stripe: stripeClient(data, 1) }));

    expect(result.outcome).toBe("ingested");
    expect(result.events).toHaveLength(2);
    expect(result.events.map((event) => event.source.record_id)).toEqual(["txn_multi1", "txn_multi2"]);
    expect(result.observations.some((item) => item.object_id === "ch_failed1")).toBe(true);
  });

  it("holds customer payments with a currency mismatch instead of converting or guessing", async () => {
    const data = fixtureData();
    const ids = setupSinglePayment(data, { invoiceId: "in_fx", paymentIntentId: "pi_fx", chargeId: "ch_fx", balanceId: "txn_fx" });
    const invoice = invoiceObject(ids.invoiceId, ids.amount, "eur");
    const payment = invoicePayment("inpay_fx", ids.invoiceId, ids.paymentIntentId, ids.amount, "eur");
    data.invoices.set(ids.invoiceId, invoice);
    data.invoicePaymentsByInvoice.set(ids.invoiceId, [payment]);
    data.invoicePaymentsByPaymentIntent.set(ids.paymentIntentId, [payment]);
    data.paymentIntents.set(ids.paymentIntentId, successfulPaymentIntent(ids.paymentIntentId, ids.amount, "eur"));
    data.charges.set(ids.chargeId, successfulCharge(ids.chargeId, ids.paymentIntentId, ids.balanceId, ids.amount, "eur"));
    data.chargesByPaymentIntent.set(ids.paymentIntentId, [lookup<Stripe.Charge>(data.charges, ids.chargeId)]);
    data.balanceTransactions.set(ids.balanceId, balanceTransaction(ids.balanceId, "charge", ids.amount, { currency: "usd" }));

    const result = await readCaptureEvidence(sourceInput("purchase", "purchase_fx", { stripe_invoice_id: ids.invoiceId }), dependencies(data));

    expect(result.outcome).toBe("needs_evidence");
    expect(result.events).toEqual([]);
    expect(result.safe_code).toBe("charge_balance_transaction_mismatch");
  });

  it("serializes zero-paid invoices only from a paid invoice with complete empty payment history", async () => {
    const data = fixtureData();
    const invoice = {
      ...invoiceObject("in_zero", 0),
      status: "paid",
      amount_paid: 0,
      amount_due: 0,
      total: 0,
      status_transitions: { paid_at: 1_797_407_000, finalized_at: 1_797_405_000, marked_uncollectible_at: null, voided_at: null },
      total_discount_amounts: [{ amount: 250, discount: "di_synthetic" }],
      total_taxes: [{ amount: 0, tax_behavior: "inclusive", tax_rate: "txr_synthetic", type: "tax_rate_details" }],
    } as unknown as Stripe.Invoice;
    data.invoices.set(invoice.id, invoice);
    data.invoicePaymentsByInvoice.set(invoice.id, []);

    const result = await readCaptureEvidence(sourceInput(
      "purchase", "purchase_zero", { stripe_invoice_id: invoice.id }, bookScope({ account_id: "acct_finance_capture_test" }),
    ), dependencies(data));

    expect(result.outcome).toBe("zero_fact");
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({
      event_type: "processor.zero_payment",
      source: { record_kind: "invoice", record_id: invoice.id },
      transaction: { invoice_id: invoice.id, gross_amount_minor: "0", discount_amount_minor: "250", tax_amount_minor: "0", fee_basis: "unknown", processing_fee_minor: null },
      allocations: [],
      processor_components: [],
    });
  });

  it("keeps a mixed pre-cutover withdrawal as history and ingests only the post-cutover reinstatement", async () => {
    const data = fixtureData();
    const disputeId = "dp_mixed";
    const chargeId = "ch_disputed";
    const dispute = {
      id: disputeId,
      object: "dispute",
      charge: chargeId,
      amount: 5_000,
      currency: "usd",
      created: 1_797_000_000,
      livemode: false,
      status: "won",
      balance_transactions: [
        balanceTransaction("txn_old_withdrawal", "adjustment", -5_000, { created: Math.floor(Date.parse(CUTOVER) / 1000) - 1 }),
        balanceTransaction("txn_new_reinstatement", "adjustment", 5_000, { created: Math.floor(Date.parse(CUTOVER) / 1000) + 1 }),
      ],
    } as unknown as Stripe.Dispute;
    data.disputes.set(disputeId, dispute);
    data.disputesByCharge.set(chargeId, [dispute]);

    const result = await readCaptureEvidence(providerEvent("charge.dispute.updated", "dispute", disputeId), dependencies(data));

    expect(result.outcome).toBe("ingested");
    expect(result.events).toHaveLength(1);
    expect(result.events[0].event_type).toBe("processor.dispute_reinstatement");
    expect(result.events[0].source.record_id).toBe("txn_new_reinstatement");
    expect(result.observations.some((item) => item.kind === "historical_movement" && item.object_id === "txn_old_withdrawal")).toBe(true);
    expect(result.events.some((event) => event.source.record_id === "txn_old_withdrawal")).toBe(false);
  });

  it("captures a post-cutover refund of an old charge without manufacturing the original payment", async () => {
    const data = fixtureData();
    const refund = {
      id: "re_new_refund",
      object: "refund",
      amount: 900,
      balance_transaction: "txn_new_refund",
      charge: "ch_old_charge",
      created: 1_797_408_001,
      currency: "usd",
      status: "succeeded",
      failure_balance_transaction: null,
    } as unknown as Stripe.Refund;
    data.refunds.set(refund.id, refund);
    data.refundsByCharge.set("ch_old_charge", [refund]);
    data.balanceTransactions.set("txn_new_refund", balanceTransaction("txn_new_refund", "refund", -900, { fee: 0 }));

    const result = await readCaptureEvidence(providerEvent("refund.created", "refund", refund.id), dependencies(data));

    expect(result.outcome).toBe("ingested");
    expect(result.events).toHaveLength(1);
    expect(result.events[0].event_type).toBe("processor.refund_disbursed");
    expect(result.events[0].source.record_id).toBe("txn_new_refund");
    expect(result.events.some((event) => event.event_type === "processor.payment_received")).toBe(false);
  });

  it("acknowledges evidenced no movement with a durable pending refund watch, then captures later movement once", async () => {
    const data = fixtureData();
    const refundId = "re_watch";
    const pending = {
      id: refundId,
      object: "refund",
      amount: 450,
      balance_transaction: null,
      charge: "ch_watch",
      created: 1_797_408_000,
      currency: "usd",
      status: "pending",
      failure_balance_transaction: null,
    } as unknown as Stripe.Refund;
    data.refunds.set(refundId, pending);
    data.refundsByCharge.set("ch_watch", [pending]);
    const deps = dependencies(data, { now: () => new Date(WIRE_NOW) });

    const parent = await readCaptureEvidence({
      ...providerEvent("refund.created", "refund", refundId),
      account_id: "acct_finance_capture_test",
    }, deps);
    expect(parent.outcome).toBe("no_movement");
    expect(parent.events).toEqual([]);
    expect(parent.observations).toContainEqual(expect.objectContaining({
      kind: "refund_lifecycle",
      object_kind: "refund",
      object_id: refundId,
      status: "pending",
      proof: expect.objectContaining({
        provider_object_kind: "refund",
        provider_object_id: refundId,
        provider_status: "pending",
        collection_kind: "refund_balance_transaction",
        collection_count: 0,
        movement_ids: [],
        movement_ids_digest: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        movement_ids_truncated: false,
      }),
    }));
    expect(parent.observations).toContainEqual(expect.objectContaining({
      kind: "refund_lifecycle",
      object_kind: "refund",
      object_id: refundId,
      status: "pending",
      proof: expect.objectContaining({
        provider_object_kind: "refund",
        provider_object_id: refundId,
        provider_status: "pending",
        collection_kind: "refund_balance_transaction",
        collection_count: 0,
        movement_ids: [],
        movement_ids_digest: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        movement_ids_truncated: false,
      }),
    }));
    expect(parent.followups).toHaveLength(1);
    expect(parent.followups[0]).toMatchObject({
      kind: "refund_movement_watch",
      operation_kind: "refund",
      operation_id: refundId,
      terminal: false,
      collection_complete: true,
      safe_code: "refund_pending_future_movement",
    });

    const succeeded = { ...pending, status: "succeeded", balance_transaction: "txn_late_refund" } as Stripe.Refund;
    data.refunds.set(refundId, succeeded);
    data.refundsByCharge.set("ch_watch", [succeeded]);
    data.balanceTransactions.set("txn_late_refund", balanceTransaction("txn_late_refund", "refund", -450));
    const watchInput: CaptureEvidenceInput = {
      kind: "future_watch",
      operation_kind: "refund",
      operation_id: refundId,
      ...bookScope(),
    };
    const later = await readCaptureEvidence(watchInput, deps);
    const replay = await readCaptureEvidence(watchInput, deps);

    expect(later.outcome).toBe("ingested");
    expect(later.events).toHaveLength(1);
    expect(later.events[0].source.record_id).toBe("txn_late_refund");
    expect(later.followups[0]).toMatchObject({ terminal: true, collection_complete: true });
    expect(replay.events).toEqual(later.events);
    expect(replay.followups[0].followup_id).toBe(later.followups[0].followup_id);
  });

  it("does not call a no-movement result complete when any refund collection page is missing", async () => {
    const data = fixtureData();
    const ids = setupSinglePayment(data);
    const refundOne = {
      id: "re_page1", object: "refund", amount: 100, balance_transaction: null,
      charge: ids.chargeId, created: 1_797_408_000, currency: "usd", status: "pending", failure_balance_transaction: null,
    } as unknown as Stripe.Refund;
    const refundTwo = { ...refundOne, id: "re_page2", amount: 200 } as Stripe.Refund;
    data.refunds.set(refundOne.id, refundOne);
    data.refunds.set(refundTwo.id, refundTwo);
    data.refundsByCharge.set(ids.chargeId, [refundOne, refundTwo]);

    const result = await readCaptureEvidence(providerEvent("charge.succeeded", "charge", ids.chargeId), dependencies(data, {
      stripe: stripeClient(data, 1),
      maxCollectionItems: 1,
    }));

    expect(result.outcome).toBe("needs_evidence");
    expect(result.safe_code).toBe("provider_collection_incomplete");
    expect(result.followups.some((item) => item.terminal)).toBe(false);
  });

  it("reads app-fee income and each partial refund as independent platform balance movements", async () => {
    const data = fixtureData();
    const { feeId, feeTransactionId, originChargeId, connectedChargeId } = applicationFeeFixture(data, 1_000, [200, 300]);
    const bindingResolver = vi.fn(async (request: CaptureManagedPayerBindingRequest) => verifiedPayerBinding(request));
    const result = await readCaptureEvidence(
      providerEvent("application_fee.refunded", "application_fee", feeId, CONNECTED),
      dependencies(data, { resolveManagedPayerBinding: bindingResolver }),
    );

    expect(result.outcome).toBe("ingested");
    expect(result.events).toHaveLength(3);
    expect(result.events.map((event) => event.event_type)).toEqual([
      "processor.application_fee_received",
      "processor.application_fee_refunded",
      "processor.application_fee_refunded",
    ]);
    expect(result.events.find((event) => event.source.record_id === feeTransactionId)?.processor_components).toMatchObject([
      { kind: "principal", amount_minor: "1000", basis: "actual" },
      { kind: "fee", amount_minor: "0", basis: "actual" },
      { kind: "net", amount_minor: "1000", basis: "actual" },
    ]);
    expect(result.events.filter((event) => event.event_type === "processor.application_fee_refunded").map((event) =>
      event.processor_components.find((component) => component.kind === "principal")?.amount_minor,
    ).sort()).toEqual(["-200", "-300"]);
    const feeObservation = result.observations.find((item) => item.object_kind === "application_fee" && item.object_id === feeId);
    expect(feeObservation?.proof).toMatchObject({
      connected_account_id: CONNECTED,
      managed_payer_account_id: "fcf00000-0000-4000-8000-000000000003",
    });
    expect(Object.keys(feeObservation?.proof ?? {}).sort()).toContain("connected_account_id");
    expect(Object.keys(feeObservation?.proof ?? {}).sort()).toContain("managed_payer_account_id");
    const contextLink = result.links.find((link) => link.application_fee_context !== undefined);
    expect(contextLink).toMatchObject({
      kind: "source_binding",
      account_id: PLATFORM,
      left_kind: "application_fee",
      left_id: feeId,
      right_kind: "balance_transaction",
      identity_equivalent: false,
      application_fee_context: {
        book_account_id: PLATFORM,
        delivery_account_id: CONNECTED,
        application_fee_id: feeId,
        originating_transaction_id: originChargeId,
        connected_charge_id: connectedChargeId,
        connected_account_id: CONNECTED,
        managed_payer_account_id: "fcf00000-0000-4000-8000-000000000003",
      },
    });
    expect(bindingResolver).toHaveBeenCalledWith({
      platform_account_id: PLATFORM,
      livemode: false,
      connected_account_id: CONNECTED,
      originating_transaction_id: originChargeId,
    });

    const duplicateDelivery = await readCaptureEvidence(
      providerEvent("application_fee.created", "application_fee", feeId, CONNECTED),
      dependencies(data, { resolveManagedPayerBinding: bindingResolver }),
    );
    expect(duplicateDelivery.events).toEqual(result.events);
  });

  it.each(["charge", "invoice", "checkout", "purchase_source"] as const)(
    "binds nested application-fee cash from a %s payment evidence batch to the platform book",
    async (entryPoint) => {
      const data = fixtureData();
      const ids = setupSinglePayment(data, {
        invoiceId: `in_nested_${entryPoint}`,
        paymentIntentId: `pi_nested_${entryPoint}`,
        chargeId: `ch_nested_${entryPoint}`,
        balanceId: `txn_nested_${entryPoint}`,
      });
      const { feeId } = applicationFeeFixture(data, 700, []);
      const charge = data.charges.get(ids.chargeId) as Stripe.Charge;
      const chargeWithFee = { ...charge, application_fee: feeId } as Stripe.Charge;
      data.charges.set(ids.chargeId, chargeWithFee);
      data.chargesByPaymentIntent.set(ids.paymentIntentId, [chargeWithFee]);
      const sessionId = `cs_nested_${entryPoint}`;
      data.checkoutSessions.set(sessionId, {
        id: sessionId,
        object: "checkout.session",
        amount_total: ids.amount,
        currency: "usd",
        created: 1_797_408_000,
        invoice: ids.invoiceId,
        livemode: false,
        payment_intent: ids.paymentIntentId,
        payment_status: "paid",
        status: "complete",
      } as unknown as Stripe.Checkout.Session);

      const input = entryPoint === "charge"
        ? providerEvent("charge.succeeded", "charge", ids.chargeId)
        : entryPoint === "invoice"
          ? providerEvent("invoice.paid", "invoice", ids.invoiceId)
          : entryPoint === "checkout"
            ? providerEvent("checkout.session.completed", "checkout.session", sessionId)
            : sourceInput("purchase", "fcf10000-0000-4000-8000-000000000001", {
              stripe_invoice_id: ids.invoiceId,
              amount_cents: String(ids.amount),
              currency_code: "USD",
            });
      const result = await readCaptureEvidence(input, dependencies(data, {
        resolveManagedPayerBinding: async (request) => verifiedPayerBinding(request),
      }));

      expect(result.outcome).toBe("ingested");
      expect(result.events.map((event) => event.event_type)).toContain("processor.application_fee_received");
      const feeEvent = result.events.find((event) => event.event_type === "processor.application_fee_received");
      expect(feeEvent?.source).toMatchObject({
        provider: "stripe",
        account_id: PLATFORM,
        livemode: false,
        record_kind: "balance_transaction",
      });
      const feeBinding = result.links.find((link) =>
        link.application_fee_context !== undefined && link.right_id === feeEvent?.source.record_id,
      );
      expect(feeBinding).toMatchObject({
        kind: "source_binding",
        provider: "stripe",
        account_id: PLATFORM,
        left_kind: "application_fee",
        left_id: feeId,
        right_kind: "balance_transaction",
        identity_equivalent: false,
        application_fee_context: {
          book_account_id: PLATFORM,
          delivery_account_id: null,
          application_fee_id: feeId,
          connected_account_id: CONNECTED,
          managed_payer_account_id: "fcf00000-0000-4000-8000-000000000003",
        },
      });
    },
  );

  it("holds a zero application fee without fabricating a cash event or processor fee", async () => {
    const data = fixtureData();
    const { feeId } = applicationFeeFixture(data, 0, []);
    const result = await readCaptureEvidence(
      providerEvent("application_fee.created", "application_fee", feeId),
      dependencies(data, { resolveManagedPayerBinding: async (request) => verifiedPayerBinding(request) }),
    );

    expect(result.outcome).toBe("needs_evidence");
    expect(result.events).toEqual([]);
    expect(result.followups).toEqual([]);
    expect(result.observations.some((item) => item.object_kind === "zero_application_fee")).toBe(true);
  });

  it("holds direct or unbound application fees as needs_evidence and never books connected payer cash", async () => {
    const data = fixtureData();
    const { feeId } = applicationFeeFixture(data, 700, []);
    const fee = data.applicationFees.get(feeId) as Stripe.ApplicationFee;
    data.applicationFees.set(feeId, { ...fee, originating_transaction: null });
    const direct = await readCaptureEvidence(
      providerEvent("application_fee.created", "application_fee", feeId, CONNECTED),
      dependencies(data, { resolveManagedPayerBinding: async (request) => verifiedPayerBinding(request) }),
    );
    expect(direct.outcome).toBe("needs_evidence");
    expect(direct.events).toEqual([]);

    data.applicationFees.set(feeId, fee);
    const unbound = await readCaptureEvidence(
      providerEvent("application_fee.created", "application_fee", feeId, CONNECTED),
      dependencies(data, { resolveManagedPayerBinding: async () => null }),
    );
    expect(unbound.outcome).toBe("needs_evidence");
    expect(unbound.events).toEqual([]);
    expect(unbound.safe_code).toBe("application_fee_managed_binding_missing");
  });

  it("holds a foreign application-fee delivery scope that does not match the verified connected payer", async () => {
    const data = fixtureData();
    const { feeId } = applicationFeeFixture(data, 700, []);
    const result = await readCaptureEvidence(
      providerEvent("application_fee.created", "application_fee", feeId, OTHER_CONNECTED),
      dependencies(data, { resolveManagedPayerBinding: async (request) => verifiedPayerBinding(request) }),
    );

    expect(result.outcome).toBe("needs_evidence");
    expect(result.events).toEqual([]);
    expect(result.safe_code).toBe("application_fee_delivery_account_mismatch");
  });

  it("recovers a fee refund with the persisted signed parent ID after the raw event body is gone", async () => {
    const data = fixtureData();
    const { feeId } = applicationFeeFixture(data, 1_000, [250]);
    const refundId = "fr_partial1";
    const stripe = stripeClient(data);
    const result = await readCaptureEvidence(
      providerEvent("application_fee.refund.updated", "application_fee_refund", refundId, null, feeId),
      dependencies(data, {
        stripe,
        resolveManagedPayerBinding: async (request) => verifiedPayerBinding(request),
      }),
    );

    expect(result.outcome).toBe("ingested");
    expect(result.events.map((event) => event.event_type)).toEqual([
      "processor.application_fee_received",
      "processor.application_fee_refunded",
    ]);
    expect(result.events.some((event) => event.source.record_id === "txn_feerefund1")).toBe(true);
    expect(stripe.applicationFees.retrieve).toHaveBeenCalledWith(feeId);
    expect(stripe.applicationFees.listRefunds).toHaveBeenCalledWith(feeId);
    expect(result.observations.some((observation) =>
      observation.object_kind === "application_fee_refund" && observation.object_id === refundId,
    )).toBe(true);
  });

  it("holds a fee-refund recovery when its persisted parent fee reference is absent", async () => {
    const data = fixtureData();
    const result = await readCaptureEvidence(
      providerEvent("application_fee.refund.updated", "application_fee_refund", "fr_missing_parent"),
      dependencies(data),
    );

    expect(result.outcome).toBe("needs_evidence");
    expect(result.events).toEqual([]);
    expect(result.safe_code).toBe("application_fee_refund_parent_missing");
  });

  it("captures a platform transfer and its full paginated reversals without owning recipient cash", async () => {
    const data = fixtureData();
    const transferId = "tr_sent1";
    const transfer = {
      id: transferId,
      object: "transfer",
      amount: 1_000,
      balance_transaction: "txn_transfer_out",
      created: 1_797_408_000,
      currency: "usd",
      destination: CONNECTED,
      livemode: false,
      reversals: { object: "list", data: [], has_more: false, url: "" },
    } as unknown as Stripe.Transfer;
    const reversalOne = { id: "trr_one", amount: 300, balance_transaction: "txn_transfer_reverse1", created: 1_797_409_000, currency: "usd" } as unknown as Stripe.TransferReversal;
    const reversalTwo = { id: "trr_two", amount: 200, balance_transaction: "txn_transfer_reverse2", created: 1_797_409_001, currency: "usd" } as unknown as Stripe.TransferReversal;
    data.transfers.set(transferId, transfer);
    data.reversalsByTransfer.set(transferId, [reversalOne, reversalTwo]);
    data.balanceTransactions.set("txn_transfer_out", balanceTransaction("txn_transfer_out", "transfer", -1_000));
    data.balanceTransactions.set("txn_transfer_reverse1", balanceTransaction("txn_transfer_reverse1", "transfer", 300));
    data.balanceTransactions.set("txn_transfer_reverse2", balanceTransaction("txn_transfer_reverse2", "transfer", 200));

    const result = await readCaptureEvidence(sourceInput("affiliate_payout", "payout_1", {
      stripe_transfer_id: transferId,
      amount_cents: "1000",
    }), dependencies(data, { stripe: stripeClient(data, 1) }));

    expect(result.outcome).toBe("ingested");
    expect(result.events).toHaveLength(3);
    expect(result.events.map((event) => event.event_type)).toEqual([
      "processor.transfer_sent",
      "processor.transfer_reversed",
      "processor.transfer_reversed",
    ]);
    expect(result.events.every((event) => event.source.account_id === PLATFORM)).toBe(true);
  });

  it("captures both failed-payout withdrawal and return, applies cutover per movement, and deduplicates replays", async () => {
    const data = fixtureData();
    const payoutId = "po_failed";
    data.payouts.set(payoutId, {
      id: payoutId,
      object: "payout",
      amount: 1_500,
      balance_transaction: "txn_payout_debit_old",
      failure_balance_transaction: "txn_payout_return_new",
      arrival_date: 1_797_409_000,
      created: 1_797_408_000,
      currency: "usd",
      livemode: false,
      status: "failed",
    } as unknown as Stripe.Payout);
    data.balanceTransactionsByPayout.set(payoutId, []);
    data.balanceTransactions.set("txn_payout_debit_old", balanceTransaction("txn_payout_debit_old", "payout", -1_500, { created: Math.floor(Date.parse(CUTOVER) / 1000) - 1 }));
    data.balanceTransactions.set("txn_payout_return_new", balanceTransaction("txn_payout_return_new", "payout_failure", 1_500, { created: Math.floor(Date.parse(CUTOVER) / 1000) + 1 }));
    const input = providerEvent("payout.failed", "payout", payoutId);

    const first = await readCaptureEvidence(input, dependencies(data));
    const replay = await readCaptureEvidence(input, dependencies(data));

    expect(first.outcome).toBe("ingested");
    expect(first.events).toHaveLength(1);
    expect(first.events[0].event_type).toBe("processor.bank_payout_return");
    expect(first.events[0].source.record_id).toBe("txn_payout_return_new");
    expect(first.observations.some((item) => item.kind === "historical_movement" && item.object_id === "txn_payout_debit_old")).toBe(true);
    expect(replay.events).toEqual(first.events);
  });

  it("captures both actual balance movements when a failed payout has both references", async () => {
    const data = fixtureData();
    const payoutId = "po_failed_both";
    data.payouts.set(payoutId, {
      id: payoutId,
      object: "payout",
      amount: 1_500,
      balance_transaction: "txn_payout_debit_current",
      failure_balance_transaction: "txn_payout_return_current",
      arrival_date: 1_797_409_000,
      created: 1_797_408_000,
      currency: "usd",
      livemode: false,
      status: "failed",
    } as unknown as Stripe.Payout);
    data.balanceTransactionsByPayout.set(payoutId, []);
    data.balanceTransactions.set("txn_payout_debit_current", balanceTransaction("txn_payout_debit_current", "payout", -1_500));
    data.balanceTransactions.set("txn_payout_return_current", balanceTransaction("txn_payout_return_current", "payout_failure", 1_500));
    const input = providerEvent("payout.failed", "payout", payoutId);

    const first = await readCaptureEvidence(input, dependencies(data));
    const replay = await readCaptureEvidence(input, dependencies(data));

    expect(first.outcome).toBe("ingested");
    expect(first.events).toHaveLength(2);
    expect(first.events.map((event) => event.source.record_id).sort()).toEqual([
      "txn_payout_debit_current",
      "txn_payout_return_current",
    ]);
    expect(new Set(first.events.map((event) => event.event_key)).size).toBe(2);
    expect(replay.events).toEqual(first.events);
  });

  it("preserves an observed payout movement even while payout status is pending", async () => {
    const data = fixtureData();
    const payoutId = "po_pending_with_movement";
    data.payouts.set(payoutId, {
      id: payoutId,
      object: "payout",
      amount: 1_500,
      balance_transaction: "txn_payout_pending_debit",
      failure_balance_transaction: null,
      arrival_date: 1_797_409_000,
      created: 1_797_408_000,
      currency: "usd",
      livemode: false,
      status: "pending",
    } as unknown as Stripe.Payout);
    data.balanceTransactionsByPayout.set(payoutId, []);
    data.balanceTransactions.set("txn_payout_pending_debit", balanceTransaction("txn_payout_pending_debit", "payout", -1_500));

    const result = await readCaptureEvidence(providerEvent("payout.updated", "payout", payoutId), dependencies(data));

    expect(result.outcome).toBe("ingested");
    expect(result.events).toHaveLength(1);
    expect(result.events[0].source.record_id).toBe("txn_payout_pending_debit");
  });

  it("holds canceled payout evidence until SQL accepts its exact no-movement proof", async () => {
    const data = fixtureData();
    const payoutId = "po_canceled_empty";
    data.payouts.set(payoutId, {
      id: payoutId,
      object: "payout",
      amount: 1_500,
      balance_transaction: null,
      failure_balance_transaction: null,
      arrival_date: 1_797_409_000,
      created: 1_797_408_000,
      currency: "usd",
      livemode: false,
      status: "canceled",
    } as unknown as Stripe.Payout);
    data.balanceTransactionsByPayout.set(payoutId, []);

    const result = await readCaptureEvidence(providerEvent("payout.canceled", "payout", payoutId), dependencies(data));

    expect(result.outcome).toBe("needs_evidence");
    expect(result.events).toEqual([]);
    expect(result.observations.some((item) => item.object_kind === "payout_balance_transaction_collection" && item.status === "complete")).toBe(true);
  });

  it("holds a canceled payment intent even when complete collections contain no charge", async () => {
    const data = fixtureData();
    const intent = {
      ...successfulPaymentIntent("pi_canceled_empty", 1_500),
      amount_received: 0,
      status: "canceled",
    } as Stripe.PaymentIntent;
    data.paymentIntents.set(intent.id, intent);
    data.invoicePaymentsByPaymentIntent.set(intent.id, []);
    data.chargesByPaymentIntent.set(intent.id, []);

    const result = await readCaptureEvidence(
      providerEvent("payment_intent.canceled", "payment_intent", intent.id),
      dependencies(data),
    );

    expect(result.outcome).toBe("needs_evidence");
    expect(result.events).toEqual([]);
    expect(result.safe_code).toBe("payment_intent_canceled_without_movement");
    expect(result.observations.some((item) => item.object_kind === "charge_collection" && item.status === "complete")).toBe(true);
  });

  it("holds a paid zero-total checkout without a bound financial lifecycle proof", async () => {
    const data = fixtureData();
    const session = {
      id: "cs_zero_total",
      object: "checkout.session",
      amount_total: 0,
      created: 1_797_408_000,
      currency: "usd",
      livemode: false,
      payment_intent: null,
      invoice: null,
      payment_status: "paid",
      status: "complete",
    } as unknown as Stripe.Checkout.Session;
    data.checkoutSessions.set(session.id, session);

    const result = await readCaptureEvidence(
      providerEvent("checkout.session.completed", "checkout.session", session.id),
      dependencies(data),
    );

    expect(result.outcome).toBe("needs_evidence");
    expect(result.events).toEqual([]);
    expect(result.safe_code).toBe("zero_amount_checkout_session_no_movement");
  });

  it("does not emit refund cash for a pending refund that already references a balance transaction", async () => {
    const data = fixtureData();
    const refundId = "re_pending_bt";
    const refund = {
      id: refundId,
      object: "refund",
      amount: 450,
      balance_transaction: "txn_pending_refund",
      charge: "ch_pending_refund",
      created: 1_797_408_000,
      currency: "usd",
      status: "pending",
      failure_balance_transaction: null,
    } as unknown as Stripe.Refund;
    data.refunds.set(refundId, refund);
    data.refundsByCharge.set("ch_pending_refund", [refund]);
    data.balanceTransactions.set("txn_pending_refund", balanceTransaction("txn_pending_refund", "refund", -450));

    const result = await readCaptureEvidence(providerEvent("refund.created", "refund", refundId), dependencies(data));

    expect(result.outcome).toBe("needs_evidence");
    expect(result.safe_code).toBe("pending_refund_balance_transaction_unsettled");
    expect(result.events).toEqual([]);
    expect(result.followups).toContainEqual(expect.objectContaining({
      kind: "refund_movement_watch",
      operation_id: refundId,
      terminal: false,
      collection_complete: true,
      proof: expect.objectContaining({ movement_ids: ["txn_pending_refund"] }),
    }));
    expect(result.observations).toContainEqual(expect.objectContaining({
      kind: "provider_evidence",
      object_kind: "balance_transaction",
      object_id: "txn_pending_refund",
      amount_minor: "-450",
    }));
    expect(result.observations).toContainEqual(expect.objectContaining({
      kind: "refund_lifecycle",
      object_id: refundId,
      proof: expect.objectContaining({ movement_ids: ["txn_pending_refund"], collection_count: 1 }),
    }));
  });

  it("requires the retrieved automatic capture method before materializing a customer payment", async () => {
    const automaticAsyncData = fixtureData();
    const automaticAsyncIds = setupSinglePayment(automaticAsyncData, {
      invoiceId: "in_async", paymentIntentId: "pi_async", chargeId: "ch_async", balanceId: "txn_async",
    });
    automaticAsyncData.paymentIntents.set(automaticAsyncIds.paymentIntentId,
      successfulPaymentIntent(automaticAsyncIds.paymentIntentId, automaticAsyncIds.amount, "usd", "automatic_async"));
    const automaticAsync = await readCaptureEvidence(
      sourceInput("purchase", "purchase_async", { stripe_invoice_id: automaticAsyncIds.invoiceId }),
      dependencies(automaticAsyncData),
    );
    expect(automaticAsync.outcome).toBe("ingested");
    expect(automaticAsync.events).toHaveLength(1);

    for (const captureMethod of ["manual", undefined] as const) {
      const data = fixtureData();
      const suffix = captureMethod ?? "missing";
      const ids = setupSinglePayment(data, {
        invoiceId: `in_${suffix}`, paymentIntentId: `pi_${suffix}`, chargeId: `ch_${suffix}`, balanceId: `txn_${suffix}`,
      });
      const paymentIntent = successfulPaymentIntent(ids.paymentIntentId, ids.amount);
      if (captureMethod === undefined) {
        const withoutCaptureMethod = { ...paymentIntent };
        Reflect.deleteProperty(withoutCaptureMethod, "capture_method");
        data.paymentIntents.set(ids.paymentIntentId, withoutCaptureMethod);
      } else {
        data.paymentIntents.set(ids.paymentIntentId, { ...paymentIntent, capture_method: captureMethod });
      }
      const result = await readCaptureEvidence(
        sourceInput("purchase", `purchase_${suffix}`, { stripe_invoice_id: ids.invoiceId }),
        dependencies(data),
      );
      expect(result.events).toEqual([]);
      expect(result.outcome).toBe(captureMethod === "manual" ? "unsupported" : "needs_evidence");
      expect(result.safe_code).toBe(captureMethod === "manual"
        ? "payment_intent_manual_capture_unsupported"
        : "payment_intent_capture_method_unverified");
    }
  });

  it("holds a legacy captured charge without a PaymentIntent because capture method is unverified", async () => {
    const data = fixtureData();
    const chargeId = "ch_legacy_without_pi";
    const charge = {
      ...successfulCharge(chargeId, "pi_unverified_placeholder", "txn_legacy_without_pi", 2_500),
      payment_intent: null,
    } as unknown as Stripe.Charge;
    data.charges.set(chargeId, charge);
    data.balanceTransactions.set(
      "txn_legacy_without_pi",
      balanceTransaction("txn_legacy_without_pi", "charge", 2_500),
    );
    const stripe = stripeClient(data);

    const result = await readCaptureEvidence(
      providerEvent("charge.succeeded", "charge", chargeId),
      dependencies(data, { stripe }),
    );

    expect(result.outcome).toBe("needs_evidence");
    expect(result.safe_code).toBe("charge_payment_intent_binding_missing");
    expect(result.events).toEqual([]);
    expect(stripe.balanceTransactions.retrieve).not.toHaveBeenCalled();
  });

  it("preserves the C source-candidate evidence shape for a noncash commission", async () => {
    const sourceId = "commission_source";
    const source = sourceInput("commission", sourceId, {
      amount_cents: "1250",
      currency_code: "USD",
      status: "pending",
      created_at: "2026-12-14T12:00:00.000Z",
      stripe_invoice_id: "in_commission",
    }, bookScope({ account_id: "acct_finance_capture_test" }));

    const result = await readCaptureEvidence(source, dependencies(fixtureData()));

    expect(result.outcome).toBe("no_movement");
    expect(result.events).toEqual([]);
    expect(result.observations).toContainEqual(expect.objectContaining({
      kind: "provider_evidence",
      object_kind: "source_candidate",
      object_id: sourceId,
      status: "pending",
      amount_minor: "1250",
      currency_code: "USD",
      proof: {
        source_candidate: true,
        source_created_at_present: true,
        stripe_invoice_id: "in_commission",
        stripe_checkout_session_id: null,
        stripe_payment_intent_id: null,
        stripe_transfer_id: null,
      },
    }));
  });

  it("preserves PostgreSQL source-trigger microseconds in candidate evidence", async () => {
    const occurredAt = "2026-12-14T12:00:00.123456Z";
    const result = await readCaptureEvidence(sourceInput("commission", "commission_microseconds", {
      amount_cents: "1250",
      currency_code: "USD",
      status: "pending",
      created_at: occurredAt,
    }, bookScope({ account_id: "acct_finance_capture_test" })), dependencies(fixtureData()));

    expect(result.outcome).toBe("no_movement");
    expect(result.events).toEqual([]);
    expect(result.observations).toContainEqual(expect.objectContaining({
      kind: "provider_evidence",
      object_kind: "source_candidate",
      object_id: "commission_microseconds",
      occurred_at: "2026-12-14T12:00:00.123456Z",
      proof: expect.objectContaining({ source_created_at_present: true }),
    }));
  });

  it("preserves the C source-candidate evidence shape for a noncash payout claim", async () => {
    const sourceId = "attempt_core_claim:commission_core_claim";
    const source = sourceInput("affiliate_payout_claim", sourceId, {
      attempt_id: "attempt_core_claim",
      commission_id: "commission_core_claim",
      status: "claimed",
    }, bookScope({ account_id: "acct_finance_capture_test" }));

    const result = await readCaptureEvidence(source, dependencies(fixtureData()));

    expect(result.outcome).toBe("no_movement");
    expect(result.events).toEqual([]);
    expect(result.observations).toContainEqual(expect.objectContaining({
      kind: "provider_evidence",
      object_kind: "source_candidate",
      object_id: sourceId,
      status: "claimed",
      amount_minor: null,
      currency_code: null,
      proof: {
        source_candidate: true,
        source_created_at_present: false,
        stripe_invoice_id: null,
        stripe_checkout_session_id: null,
        stripe_payment_intent_id: null,
        stripe_transfer_id: null,
      },
    }));
  });

  it("keeps the dispute lifecycle observation bound to its complete balance collection", async () => {
    const data = fixtureData();
    const disputeId = "dp_lifecycle";
    const dispute = {
      id: disputeId,
      object: "dispute",
      charge: "ch_lifecycle",
      amount: 500,
      currency: "usd",
      created: 1_797_408_000,
      livemode: false,
      status: "needs_response",
      balance_transactions: [],
    } as unknown as Stripe.Dispute;
    data.disputes.set(disputeId, dispute);
    data.disputesByCharge.set("ch_lifecycle", [dispute]);

    const result = await readCaptureEvidence(providerEvent("charge.dispute.created", "dispute", disputeId), dependencies(data));
    const observation = result.observations.find((item) => item.kind === "dispute_lifecycle");

    expect(result.outcome).toBe("no_movement");
    expect(result.events).toEqual([]);
    expect(observation).toMatchObject({
      object_kind: "dispute",
      object_id: disputeId,
      status: "needs_response",
      proof: {
        provider_object_kind: "dispute",
        provider_object_id: disputeId,
        provider_status: "needs_response",
        collection_kind: "dispute_balance_transactions",
        collection_count: 0,
        movement_ids: [],
        movement_ids_digest: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        movement_ids_truncated: false,
      },
    });
    expect(result.followups).toContainEqual(expect.objectContaining({
      kind: "dispute_movement_watch",
      operation_id: disputeId,
      terminal: false,
      collection_complete: true,
    }));
  });

  it("does not turn a program hold or missing managed account binding into no movement", async () => {
    const data = fixtureData();
    const held = await readCaptureEvidence(sourceInput("program_hold", "hold_1", {
      attempt_id: "attempt_1",
      status: "held",
      hold_safe_code: "dispute_risk_hold",
      merchant_account_id: PLATFORM,
      livemode: false,
    }), dependencies(data));
    const unboundPayment = await readCaptureEvidence(sourceInput("program_payment", "program_payment_2", {
      stripe_invoice_id: "in_unbound",
      livemode: false,
    }), dependencies(data));

    expect(held.outcome).toBe("needs_evidence");
    expect(held.events).toEqual([]);
    expect(held.safe_code).toBe("program_hold_is_not_cash_proof");
    expect(unboundPayment.outcome).toBe("needs_evidence");
    expect(unboundPayment.events).toEqual([]);
    expect(unboundPayment.safe_code).toBe("program_payment_account_binding_missing");
  });

});
