import { describe, expect, it, vi } from "vitest";
import { createFinanceQueryApi } from "./queries";
import { financeAggregateMinorUnits, FINANCE_RPC, type FinanceRpcClient } from "./rpc";
import { moneyFromMinorUnits } from "./money";
import { serializeFinanceEvent, type FinanceEventInput } from "./events";
import { serializeCaptureEventV2, type CaptureEventInputV2 } from "./capture-events";

const EVENT_ID = "4f330000-0000-4000-8000-000000000001";
const ALLOCATION_ID = "4f330000-0000-4000-8000-000000000002";
const EXCEPTION_ID = "4f330000-0000-4000-8000-000000000003";
const TRANSACTION_ID = "GX-9223372036854775807";
const CAPTURE_ID = "4f330000-0000-4000-8000-000000000004";

function mockRpcClient(data: unknown) {
  const rpc = vi.fn().mockResolvedValue({ data, error: null });
  return { client: { rpc } as unknown as FinanceRpcClient, rpc };
}

function transactionDetail() {
  return {
    transaction: {
      transaction_id: TRANSACTION_ID,
      transaction_number: "9223372036854775807",
      source_event_id: EVENT_ID,
      original_order_id: null,
      invoice_id: "in_123",
      payment_processor_transaction_id: "pi_123",
      customer_account_id: "acct_customer",
      seller_account_id: null,
      professional_account_id: null,
      affiliate_account_id: null,
      vendor_account_id: null,
      product_or_service_id: "service_123",
      membership_subscription_id: null,
      occurred_at: "2026-12-10T10:00:00.000000Z",
      payment_confirmed_at: null,
      currency_code: "USD",
      gross_amount_minor: "9223372036854775807",
      discount_amount_minor: "0",
      promotional_adjustment_minor: "0",
      tax_amount_minor: "0",
      shipping_amount_minor: "0",
      processing_fee_minor: null,
      fee_basis: "unknown",
      refund_amount_minor: "0",
      chargeback_amount_minor: "0",
      compensation_rule_version: null,
      policy_version: "policy-1",
      settlement_reference: null,
      bank_deposit_reference: null,
      payout_references: [],
      general_ledger_references: [],
      supporting_document_references: [],
      financial_exception_references: [],
      additional_references: { settlement_reference: "settle_1" },
      reconciliation_status: "unreconciled",
    },
    source_event: {
      event_id: EVENT_ID,
      event_key: "provider:account:charge:charge_123",
      event_type: "payment.succeeded",
      schema_version: 1,
      occurred_at: "2026-12-10T10:00:00.000000Z",
      received_at: "2026-12-10T10:00:01.000000Z",
      source_provider: "stripe",
      source_account_id: "acct_123",
      source_livemode: false,
      source_record_kind: "charge",
      source_record_id: "ch_123",
      source_references: { charge_id: "ch_123" },
      payload_hash: "a".repeat(64),
      status: "allocated",
    },
    allocations: [{
      allocation_id: ALLOCATION_ID,
      allocation_type: "platform_revenue",
      amount_minor: "9223372036854775807",
      source_reference: null,
    }],
    exceptions: [{
      exception_id: EXCEPTION_ID,
      category: "reconciliation_review",
      details: { reason_code: "pending" },
      created_at: "2026-12-10T10:01:00.000000Z",
    }],
  };
}

function transactionDetailV2Cash(feeCurrency = "USD") {
  const detail = transactionDetail();
  detail.transaction.gross_amount_minor = "1000";
  detail.transaction.processing_fee_minor = null;
  detail.transaction.fee_basis = "componentized";
  detail.source_event.schema_version = 2;
  detail.source_event.event_type = "processor.payment_received";
  detail.source_event.source_record_kind = "balance_transaction";
  detail.source_event.source_record_id = "txn_detail_v2";
  detail.allocations[0]!.amount_minor = "1000";
  return {
    ...detail,
    processor_components: [
      { component_id: "principal", kind: "principal", amount_minor: "1000", currency_code: "USD", provider_balance_transaction_id: "txn_detail_v2", basis: "actual" },
      { component_id: "fee", kind: "fee", amount_minor: "30", currency_code: feeCurrency, provider_balance_transaction_id: "txn_detail_v2", basis: "actual" },
      { component_id: "net", kind: "net", amount_minor: "970", currency_code: "USD", provider_balance_transaction_id: "txn_detail_v2", basis: "actual" },
    ],
  };
}

function transactionDetailV2Zero() {
  const detail = transactionDetail();
  detail.transaction.gross_amount_minor = "0";
  detail.transaction.processing_fee_minor = null;
  detail.transaction.fee_basis = "unknown";
  detail.source_event.schema_version = 2;
  detail.source_event.event_type = "processor.zero_payment";
  detail.source_event.source_record_kind = "invoice";
  detail.source_event.source_record_id = "in_zero";
  detail.allocations = [];
  return { ...detail, processor_components: [] };
}

function captureRoot(acceptedEvent: unknown) {
  const acceptedEvents = acceptedEvent === null ? [] : Array.isArray(acceptedEvent) ? acceptedEvent : [acceptedEvent];
  return {
    capture_id: CAPTURE_ID,
    source: null,
    job: null,
    receipt: null,
    operation: null,
    accepted_events: acceptedEvents,
    accepted_event_count: String(acceptedEvents.length),
    accepted_events_truncated: false,
    links: [], link_count: 0, links_truncated: false,
    observations: [], observation_count: 0, observations_truncated: false,
    stages: [], stage_count: 0, stages_truncated: false,
    exceptions: [], exception_count: 0, exceptions_truncated: false,
    attempts: [], attempt_count: 0, attempts_truncated: false,
  };
}

function serializedV1CaptureEvent() {
  const event: FinanceEventInput = {
    schema_version: 1,
    event_key: "provider:account:charge:ch_v1",
    event_type: "payment.succeeded",
    occurred_at: "2026-12-10T10:00:00.000000Z",
    source: {
      provider: "stripe", account_id: "acct_123", livemode: false,
      record_kind: "charge", record_id: "ch_v1", references: { charge_id: "ch_v1" },
    },
    transaction: {
      currency_code: "USD", gross_amount_minor: moneyFromMinorUnits("USD", "1000"),
      processing_fee_minor: null, fee_basis: "unknown",
    },
    allocations: [{ allocation_type: "other", amount_minor: moneyFromMinorUnits("USD", "1000") }],
  };
  return serializeFinanceEvent(event);
}

function serializedV2CaptureEvent(feeCurrency = "EUR", balanceTransactionId = "txn_v2") {
  const currencies = { USD: 2, EUR: 2 } as const;
  const event: CaptureEventInputV2 = {
    schema_version: 2,
    event_key: `stripe:acct_123:test:balance_transaction:${balanceTransactionId}`,
    event_type: "processor.payment_received",
    occurred_at: "2026-12-10T10:00:00.000000Z",
    source: {
      provider: "stripe", account_id: "acct_123", livemode: false,
      record_kind: "balance_transaction", record_id: balanceTransactionId,
      references: { balance_transaction_id: balanceTransactionId },
    },
    transaction: {
      currency_code: "USD", gross_amount_minor: moneyFromMinorUnits("USD", "1000", currencies),
      processing_fee_minor: null, fee_basis: "componentized",
    },
    allocations: [{ allocation_type: "other", amount_minor: moneyFromMinorUnits("USD", "1000", currencies) }],
    processor_components: [
      { component_id: "principal", kind: "principal", amount_minor: moneyFromMinorUnits("USD", "1000", currencies), currency_code: "USD", provider_balance_transaction_id: balanceTransactionId, basis: "actual" },
      { component_id: "fee", kind: "fee", amount_minor: moneyFromMinorUnits(feeCurrency, "30", currencies), currency_code: feeCurrency, provider_balance_transaction_id: balanceTransactionId, basis: "actual" },
      { component_id: "net", kind: "net", amount_minor: moneyFromMinorUnits("USD", "970", currencies), currency_code: "USD", provider_balance_transaction_id: balanceTransactionId, basis: "actual" },
    ],
  };
  return serializeCaptureEventV2(event, currencies);
}

describe("finance session query wrappers", () => {
  it("accepts exact aggregate strings wider than signed bigint without combining currencies", () => {
    const fixture = [
      { currency_code: "USD", debit_total_minor: "18446744073709551614", credit_total_minor: "9223372036854775808" },
      { currency_code: "JPY", debit_total_minor: "9223372036854775808", credit_total_minor: "18446744073709551614" },
    ];

    const validated = fixture.map((row) => ({
      currency_code: row.currency_code,
      debit_total_minor: financeAggregateMinorUnits(row.debit_total_minor, FINANCE_RPC.trialBalance),
      credit_total_minor: financeAggregateMinorUnits(row.credit_total_minor, FINANCE_RPC.trialBalance),
    }));

    expect(validated).toEqual(fixture);
    expect(() => financeAggregateMinorUnits(18446744073709551614, FINANCE_RPC.trialBalance))
      .toThrow(/aggregate amount string/);
    expect(() => financeAggregateMinorUnits("01", FINANCE_RPC.trialBalance)).toThrow(/aggregate amount string/);
    expect(() => financeAggregateMinorUnits(`1${"0".repeat(128)}`, FINANCE_RPC.trialBalance))
      .toThrow(/aggregate amount string/);
  });

  it("preserves decimal strings for large transaction amounts and sequence cursors", async () => {
    const row = {
      transaction_id: TRANSACTION_ID,
      transaction_number: "9223372036854775807",
      source_event_id: EVENT_ID,
      event_type: "payment.succeeded",
      occurred_at: "2026-12-10T10:00:00Z",
      payment_confirmed_at: null,
      currency_code: "USD",
      gross_amount_minor: "9007199254740993",
      discount_amount_minor: "0",
      promotional_adjustment_minor: null,
      tax_amount_minor: "0",
      shipping_amount_minor: null,
      processing_fee_minor: null,
      fee_basis: "unknown",
      original_order_id: null,
      invoice_id: null,
      payment_processor_transaction_id: null,
      customer_account_id: null,
      seller_account_id: null,
      professional_account_id: null,
      affiliate_account_id: null,
      vendor_account_id: null,
      product_or_service_id: null,
      membership_subscription_id: null,
      settlement_reference: null,
      bank_deposit_reference: null,
      payout_references: [],
      general_ledger_references: [],
      supporting_document_references: [],
      financial_exception_references: [],
      reconciliation_status: "unreconciled",
    };
    const { client, rpc } = mockRpcClient([row]);
    const createSessionClient = vi.fn(async () => client);
    const api = createFinanceQueryApi(createSessionClient);

    const result = await api.listFinanceTransactions({ before_transaction_number: "9007199254740993", limit: 10 });

    expect(createSessionClient).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith(FINANCE_RPC.listTransactions, {
      p_before_transaction_number: "9007199254740993", p_limit: 10,
    });
    expect(result[0]?.gross_amount_minor).toBe("9007199254740993");
    expect(result[0]?.transaction_number).toBe("9223372036854775807");
  });

  it("reads a mixed v1/v2 transaction page with a componentized null scalar fee", async () => {
    const v1 = {
      transaction_id: TRANSACTION_ID,
      transaction_number: "9223372036854775807",
      source_event_id: EVENT_ID,
      event_type: "payment.succeeded",
      occurred_at: "2026-12-10T10:00:00Z",
      payment_confirmed_at: null,
      currency_code: "USD",
      gross_amount_minor: "1000",
      discount_amount_minor: null,
      promotional_adjustment_minor: null,
      tax_amount_minor: null,
      shipping_amount_minor: null,
      processing_fee_minor: null,
      fee_basis: "unknown",
      original_order_id: null,
      invoice_id: null,
      payment_processor_transaction_id: null,
      customer_account_id: null,
      seller_account_id: null,
      professional_account_id: null,
      affiliate_account_id: null,
      vendor_account_id: null,
      product_or_service_id: null,
      membership_subscription_id: null,
      settlement_reference: null,
      bank_deposit_reference: null,
      payout_references: [],
      general_ledger_references: [],
      supporting_document_references: [],
      financial_exception_references: [],
      reconciliation_status: "unreconciled",
    };
    const v2 = { ...v1, transaction_id: "GX-9223372036854775806", transaction_number: "9223372036854775806", fee_basis: "componentized" };
    const api = createFinanceQueryApi(async () => mockRpcClient([v1, v2]).client);

    const page = await api.listFinanceTransactions({ limit: 20 });

    expect(page.map((item) => ({ fee_basis: item.fee_basis, processing_fee_minor: item.processing_fee_minor }))).toEqual([
      { fee_basis: "unknown", processing_fee_minor: null },
      { fee_basis: "componentized", processing_fee_minor: null },
    ]);
  });

  it("reads the actual nested transaction DTO using the session client and validates allocations", async () => {
    const { client, rpc } = mockRpcClient(transactionDetail());
    const createSessionClient = vi.fn(async () => client);
    const api = createFinanceQueryApi(createSessionClient);

    const result = await api.getFinanceTransaction({
      transaction_id: TRANSACTION_ID,
      reason: "CPA reconciliation review",
    });

    expect(createSessionClient).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith(FINANCE_RPC.getTransaction, {
      p_transaction_id: TRANSACTION_ID,
      p_reason: "CPA reconciliation review",
    });
    expect(result.transaction.gross_amount_minor).toBe("9223372036854775807");
    expect(result.allocations[0]?.amount_minor).toBe("9223372036854775807");
    expect(result.source_event.status).toBe("allocated");
    expect(result.exceptions[0]?.exception_id).toBe(EXCEPTION_ID);
    expect(result).not.toHaveProperty("processor_components");
    expect(Object.keys(transactionDetail())).toEqual(["transaction", "source_event", "allocations", "exceptions"]);
  });

  it.each([
    { label: "same-currency fee", feeCurrency: "USD" },
    { label: "different-currency fee", feeCurrency: "EUR" },
  ])("reads schema-v2 cash transaction detail with a $label", async ({ feeCurrency }) => {
    const fixture = transactionDetailV2Cash(feeCurrency);
    const api = createFinanceQueryApi(async () => mockRpcClient(fixture).client);

    const detail = await api.getFinanceTransaction({ transaction_id: TRANSACTION_ID, reason: "Review v2 cash detail" });

    expect(detail.transaction).toMatchObject({ fee_basis: "componentized", processing_fee_minor: null });
    expect(detail.source_event.schema_version).toBe(2);
    expect(detail.processor_components).toEqual(fixture.processor_components);
  });

  it("reads schema-v2 zero-fact detail with an empty component array", async () => {
    const fixture = transactionDetailV2Zero();
    const api = createFinanceQueryApi(async () => mockRpcClient(fixture).client);

    const detail = await api.getFinanceTransaction({ transaction_id: TRANSACTION_ID, reason: "Review zero-fact detail" });

    expect(detail).toMatchObject({
      source_event: { schema_version: 2, event_type: "processor.zero_payment", source_record_kind: "invoice" },
      transaction: { gross_amount_minor: "0", fee_basis: "unknown", processing_fee_minor: null },
      processor_components: [],
      allocations: [],
    });
  });

  it("keeps the v1 transaction-detail root exact and rejects v1 componentized fee data", async () => {
    const v1WithUnexpectedComponents = { ...transactionDetail(), processor_components: [] };
    const api = createFinanceQueryApi(async () => mockRpcClient(v1WithUnexpectedComponents).client);

    await expect(api.getFinanceTransaction({ transaction_id: TRANSACTION_ID, reason: "Check v1 root" }))
      .rejects.toMatchObject({ kind: "invalid_response" });

    const v1WithComponentizedFee = transactionDetail();
    v1WithComponentizedFee.transaction.fee_basis = "componentized";
    const feeApi = createFinanceQueryApi(async () => mockRpcClient(v1WithComponentizedFee).client);
    await expect(feeApi.getFinanceTransaction({ transaction_id: TRANSACTION_ID, reason: "Check v1 fee enum" }))
      .rejects.toMatchObject({ kind: "invalid_response" });
  });

  it("preserves nullable component amounts from a minimal event detail DTO", async () => {
    const minimal = transactionDetail() as unknown as {
      transaction: Record<string, unknown>;
      exceptions: unknown[];
    };
    minimal.transaction.discount_amount_minor = null;
    minimal.transaction.promotional_adjustment_minor = null;
    minimal.transaction.tax_amount_minor = null;
    minimal.transaction.shipping_amount_minor = null;
    minimal.transaction.refund_amount_minor = null;
    minimal.transaction.chargeback_amount_minor = null;
    minimal.exceptions = [];
    const api = createFinanceQueryApi(async () => mockRpcClient(minimal).client);

    const result = await api.getFinanceTransaction({ transaction_id: TRANSACTION_ID, reason: "Inspect minimal event" });

    expect(result.transaction).toMatchObject({
      gross_amount_minor: "9223372036854775807",
      discount_amount_minor: null,
      promotional_adjustment_minor: null,
      tax_amount_minor: null,
      shipping_amount_minor: null,
      processing_fee_minor: null,
      refund_amount_minor: null,
      chargeback_amount_minor: null,
      fee_basis: "unknown",
    });
    expect(result.exceptions).toEqual([]);
  });

  it("uses the verified list-event, exception, and audit cursor arguments and validates event status", async () => {
    const eventRow = {
      event_id: EVENT_ID,
      event_key: "provider:account:charge:charge_123",
      event_type: "payment.succeeded",
      schema_version: 1,
      occurred_at: "2026-12-10T10:00:00Z",
      received_at: "2026-12-10T10:00:01Z",
      source_provider: "stripe",
      source_account_id: "acct_123",
      source_livemode: false,
      source_record_kind: "charge",
      source_record_id: "ch_123",
      source_references: { charge_id: "ch_123" },
      payload_hash: "b".repeat(64),
      status: "received",
      transaction_id: null,
    };
    const exceptionRow = {
      exception_id: EXCEPTION_ID,
      category: "ingestion.failed",
      event_id: EVENT_ID,
      details: { reason_code: "invalid_payload" },
      created_at: "2026-12-10T10:01:00Z",
    };
    const auditRow = {
      entry_no: "9007199254740993",
      actor_id: null,
      actor_role: "finance_auditor",
      actor_finance_roles: ["auditor"],
      action: "finance.read",
      entity_type: "source_event_register",
      entity_id: "event_list",
      old_values: {},
      new_values: { debit_minor: "18446744073709551614" },
      reason: "Quarterly review",
      recorded_at: "2026-12-10T10:02:00Z",
      prev_hash: "c".repeat(64),
      row_hash: "d".repeat(64),
    };
    const { client, rpc } = mockRpcClient([]);
    rpc.mockResolvedValueOnce({ data: [eventRow], error: null });
    rpc.mockResolvedValueOnce({ data: [exceptionRow], error: null });
    rpc.mockResolvedValueOnce({ data: [auditRow], error: null });
    const createSessionClient = vi.fn(async () => client);
    const api = createFinanceQueryApi(createSessionClient);

    await expect(api.listFinanceEvents({
      before_received_at: "2026-12-10T10:00:01Z", before_event_id: EVENT_ID, limit: 20,
    })).resolves.toMatchObject([{ status: "received", transaction_id: null }]);
    await expect(api.listFinanceExceptions({
      before_created_at: "2026-12-10T10:01:00Z", before_exception_id: EXCEPTION_ID, limit: 15,
    })).resolves.toMatchObject([{ exception_id: EXCEPTION_ID, category: "ingestion.failed" }]);
    await expect(api.listFinanceAudit({ before_entry_no: "9007199254740993", limit: 5 }))
      .resolves.toMatchObject([{
        entry_no: "9007199254740993",
        new_values: { debit_minor: "18446744073709551614" },
      }]);

    expect(rpc.mock.calls).toEqual([
      [FINANCE_RPC.listEvents, {
        p_before_received_at: "2026-12-10T10:00:01Z", p_before_event_id: EVENT_ID, p_limit: 20,
      }],
      [FINANCE_RPC.listExceptions, {
        p_before_created_at: "2026-12-10T10:01:00Z", p_before_exception_id: EXCEPTION_ID, p_limit: 15,
      }],
      [FINANCE_RPC.listAudit, { p_before_entry_no: "9007199254740993", p_limit: 5 }],
    ]);
    expect(createSessionClient).toHaveBeenCalledTimes(3);
  });

  it("rejects precision-losing numeric money inside audit JSON", async () => {
    const auditRow = {
      entry_no: "42",
      actor_id: null,
      actor_role: null,
      actor_finance_roles: [],
      action: "journal.posted",
      entity_type: "journal_entry",
      entity_id: "entry-42",
      old_values: {},
      new_values: { debit_minor: Number.MAX_SAFE_INTEGER + 1 },
      reason: "Post approved entry",
      recorded_at: "2026-12-10T10:02:00Z",
      prev_hash: "c".repeat(64),
      row_hash: "d".repeat(64),
    };
    const api = createFinanceQueryApi(async () => mockRpcClient([auditRow]).client);

    await expect(api.listFinanceAudit()).rejects.toMatchObject({ kind: "invalid_response" });
  });

  it("rejects JSON numeric money and allocation partitions that do not equal gross", async () => {
    const numeric = transactionDetail();
    numeric.transaction.gross_amount_minor = 9007199254740992 as unknown as string;
    const numericApi = createFinanceQueryApi(async () => mockRpcClient(numeric).client);
    await expect(numericApi.getFinanceTransaction({ transaction_id: TRANSACTION_ID, reason: "Review detail" }))
      .rejects.toMatchObject({ kind: "invalid_response" });

    const unbalanced = transactionDetail();
    unbalanced.allocations[0]!.amount_minor = "9223372036854775806";
    const unbalancedApi = createFinanceQueryApi(async () => mockRpcClient(unbalanced).client);
    await expect(unbalancedApi.getFinanceTransaction({ transaction_id: TRANSACTION_ID, reason: "Review detail" }))
      .rejects.toMatchObject({ kind: "invalid_response" });
  });

  it("rejects malformed transaction identifiers and empty sensitive-read reasons before RPC", async () => {
    const { client, rpc } = mockRpcClient(transactionDetail());
    const api = createFinanceQueryApi(async () => client);

    await expect(api.getFinanceTransaction({ transaction_id: "GX-123", reason: "detail" }))
      .rejects.toMatchObject({ kind: "invalid_request" });
    await expect(api.getFinanceTransaction({ transaction_id: TRANSACTION_ID, reason: "  " }))
      .rejects.toMatchObject({ kind: "invalid_request" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("reads a canonical schema-v1 capture detail without widening the legacy fee enum", async () => {
    const event = serializedV1CaptureEvent();
    const { client, rpc } = mockRpcClient(captureRoot(event));
    const createSessionClient = vi.fn(async () => client);
    const api = createFinanceQueryApi(createSessionClient);

    const result = await api.getFinanceCaptureDetail({ capture_id: CAPTURE_ID, reason: "Review capture evidence" });

    expect(createSessionClient).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith(FINANCE_RPC.captureDetail, {
      p_capture_id: CAPTURE_ID,
      p_reason: "Review capture evidence",
    });
    expect(result).toMatchObject({
      capture_id: CAPTURE_ID,
      accepted_events: [{ schema_version: 1, transaction: { fee_basis: "unknown" } }],
      accepted_event_count: "1",
      accepted_events_truncated: false,
    });

    const incompatibleV1 = { ...event, transaction: { ...event.transaction, fee_basis: "componentized" } };
    const invalidApi = createFinanceQueryApi(async () => mockRpcClient(captureRoot(incompatibleV1)).client);
    await expect(invalidApi.getFinanceCaptureDetail({ capture_id: CAPTURE_ID, reason: "Review invalid V1" }))
      .rejects.toMatchObject({ kind: "invalid_response" });
  });

  it("preserves safe opaque observation IDs, nullable provider scope, and stored proof", async () => {
    const proof = { reason_code: "source_money_conflict", observed_digest: "a".repeat(64) };
    const observation = {
      observation_id: "component:acct_synthetic:txn_synthetic:fee",
      kind: "source_money_conflict",
      provider: null,
      account_id: null,
      livemode: null,
      object_kind: null,
      object_id: null,
      occurred_at: null,
      status: null,
      amount_minor: null,
      currency_code: null,
      proof,
    };
    const sourceConflict = {
      ...observation,
      observation_id: "source-conflict:purchase:source_synthetic",
      kind: "source_money_conflict",
      proof: null,
    };
    const fixture = { ...captureRoot(null), observations: [observation, sourceConflict], observation_count: 2 };
    const api = createFinanceQueryApi(async () => mockRpcClient(fixture).client);

    const detail = await api.getFinanceCaptureDetail({ capture_id: CAPTURE_ID, reason: "Review persisted observation" });

    if (!("observations" in detail)) throw new Error("Expected the mocked capture detail row.");
    expect(detail).toMatchObject({ observations: [observation, sourceConflict], observation_count: 2, observations_truncated: false });
    expect(detail.observations[0]?.account_id).toBeNull();
    expect(detail.observations[1]?.proof).toBeNull();
  });

  it("rejects observation IDs outside the persisted safe text contract", async () => {
    const fixture = {
      ...captureRoot(null),
      observations: [{
        observation_id: "bad id", kind: "provider_evidence", provider: null, account_id: null, livemode: null,
        object_kind: null, object_id: null, occurred_at: null, status: null, amount_minor: null,
        currency_code: null, proof: {},
      }],
      observation_count: 1,
    };
    const api = createFinanceQueryApi(async () => mockRpcClient(fixture).client);

    await expect(api.getFinanceCaptureDetail({ capture_id: CAPTURE_ID, reason: "Review invalid observation" }))
      .rejects.toMatchObject({ kind: "invalid_response" });
  });

  it("accepts the remaining capture source fact keys pinned by SQL and validates provider and fee IDs", async () => {
    const facts = {
      apparel_order_id: "order_synthetic",
      book_account_id: "acct_book_synthetic",
      commission_kind: "sale",
      delivery_account_id: "acct_connected_synthetic",
      event_created_at: "2026-12-15T10:00:00Z",
      idempotency_key: "intent_synthetic",
      last_safe_error_code: "provider_read_failed",
      member_id: "member_synthetic",
      paid_at: "2026-12-15T10:00:00Z",
      payment_reference: "pi_synthetic",
      refund_marker_at: "2026-12-15T10:00:00Z",
      replayable: true,
      source_digest: "b".repeat(64),
      application_fee_id: "fee_synthetic",
      provider: "stripe",
      stripe_balance_transaction_id: "txn_synthetic",
      stripe_charge_id: "ch_synthetic",
      stripe_refund_id: "re_synthetic",
      transfer_group: "group_synthetic",
    };
    const source = {
      source_id: CAPTURE_ID,
      source_kind: "purchase",
      source_reference: CAPTURE_ID,
      change_kind: "purchase_refunded",
      occurred_at: null,
      observed_at: "2026-12-15T10:00:01Z",
      facts_digest: "c".repeat(64),
      adapter_version: "capture-v1",
      facts,
    };
    const api = createFinanceQueryApi(async () => mockRpcClient({ ...captureRoot(null), source }).client);

    const detail = await api.getFinanceCaptureDetail({ capture_id: CAPTURE_ID, reason: "Review source fact keys" });

    if (!("source" in detail)) throw new Error("Expected the mocked capture detail row.");
    expect(detail.source?.facts).toEqual(facts);

    const rejectedApi = createFinanceQueryApi(async () => mockRpcClient({
      ...captureRoot(null), source: { ...source, facts: { ...facts, provider: "other" } },
    }).client);
    await expect(rejectedApi.getFinanceCaptureDetail({ capture_id: CAPTURE_ID, reason: "Reject unsupported provider metadata" }))
      .rejects.toMatchObject({ kind: "invalid_response" });
    const invalidFeeApi = createFinanceQueryApi(async () => mockRpcClient({
      ...captureRoot(null), source: { ...source, facts: { ...facts, application_fee_id: "fee invalid" } },
    }).client);
    await expect(invalidFeeApi.getFinanceCaptureDetail({ capture_id: CAPTURE_ID, reason: "Reject invalid fee parent ID" }))
      .rejects.toMatchObject({ kind: "invalid_response" });
  });

  it.each([
    { label: "same currency", feeCurrency: "USD" },
    { label: "different currency", feeCurrency: "EUR" },
  ])("reads schema-v2 top-level components in capture detail and attention list with $label fees", async ({ feeCurrency }) => {
    const event = serializedV2CaptureEvent(feeCurrency);
    const detailRpc = mockRpcClient(captureRoot(event));
    const api = createFinanceQueryApi(async () => detailRpc.client, { USD: 2, EUR: 2 });

    const detail = await api.getFinanceCaptureDetail({ capture_id: CAPTURE_ID, reason: "Inspect processor components" });

    expect(detail).toMatchObject({
      accepted_events: [{
        schema_version: 2,
        transaction: { fee_basis: "componentized", processing_fee_minor: null },
        processor_components: [
          { kind: "principal", amount_minor: "1000", currency_code: "USD" },
          { kind: "fee", amount_minor: "30", currency_code: feeCurrency },
          { kind: "net", amount_minor: "970", currency_code: "USD" },
        ],
      }],
      accepted_event_count: "1",
      accepted_events_truncated: false,
    });
    expect(detailRpc.rpc).toHaveBeenCalledWith(FINANCE_RPC.captureDetail, {
      p_capture_id: CAPTURE_ID,
      p_reason: "Inspect processor components",
    });

    const attentionRow = {
      attention_cursor: 42,
      capture_id: CAPTURE_ID,
      source_kind: "program_payment",
      source_reference: "source-synthetic",
      job_id: null,
      receipt_id: null,
      operation_id: null,
      event_id: null,
      event_type: "processor.payment_received",
      schema_version: 2,
      status: "needs_review",
      safe_code: "capture_needs_review",
      exception_id: EXCEPTION_ID,
      created_at: "2026-12-14T10:00:00Z",
    };
    const attentionRpc = mockRpcClient([attentionRow]);
    const attentionApi = createFinanceQueryApi(async () => attentionRpc.client);
    await expect(attentionApi.listFinanceCaptureAttention({ before_cursor: 100, limit: 8, reason: "Review capture queue" }))
      .resolves.toEqual([attentionRow]);
    expect(attentionRpc.rpc).toHaveBeenCalledWith(FINANCE_RPC.captureAttention, {
      p_before: 100,
      p_limit: 8,
      p_reason: "Review capture queue",
    });
  });

  it("returns every canonical movement for a multi-movement capture", async () => {
    const events = [serializedV2CaptureEvent("USD", "txn_multi_1"), serializedV2CaptureEvent("EUR", "txn_multi_2")];
    const api = createFinanceQueryApi(async () => mockRpcClient(captureRoot(events)).client, { USD: 2, EUR: 2 });

    const detail = await api.getFinanceCaptureDetail({ capture_id: CAPTURE_ID, reason: "Inspect all captured movements" });

    if (!("accepted_events" in detail)) throw new Error("Expected the mocked capture detail row.");
    expect(detail.accepted_events).toEqual(events);
    expect(detail.accepted_event_count).toBe("2");
    expect(detail.accepted_events_truncated).toBe(false);
  });

  it("preserves decimal-string movement counts and validates the 25-event page", async () => {
    const events = Array.from({ length: 25 }, (_, index) => serializedV2CaptureEvent("USD", `txn_page_${index + 1}`));
    const fixture = { ...captureRoot(events), accepted_event_count: "9007199254740993", accepted_events_truncated: true };
    const api = createFinanceQueryApi(async () => mockRpcClient(fixture).client, { USD: 2 });

    const detail = await api.getFinanceCaptureDetail({ capture_id: CAPTURE_ID, reason: "Inspect bounded movement page" });

    if (!("accepted_events" in detail)) throw new Error("Expected the mocked capture detail row.");
    expect(detail.accepted_events).toHaveLength(25);
    expect(detail.accepted_event_count).toBe("9007199254740993");
    expect(detail.accepted_events_truncated).toBe(true);
  });

  it("rejects numeric, inconsistent, or legacy singular accepted-event DTOs", async () => {
    const event = serializedV1CaptureEvent();
    const numericCount = { ...captureRoot(event), accepted_event_count: 1 };
    const inconsistentPage = { ...captureRoot(event), accepted_event_count: "2" };
    const legacySingular = { ...captureRoot(null), accepted_event: event };

    for (const fixture of [numericCount, inconsistentPage, legacySingular]) {
      const api = createFinanceQueryApi(async () => mockRpcClient(fixture).client);
      await expect(api.getFinanceCaptureDetail({ capture_id: CAPTURE_ID, reason: "Reject invalid accepted-event DTO" }))
        .rejects.toMatchObject({ kind: "invalid_response" });
    }
  });

  it("handles capture not-found and rejects invalid capture read inputs before RPC", async () => {
    const { client, rpc } = mockRpcClient({ status: "not_found" });
    const api = createFinanceQueryApi(async () => client);

    await expect(api.getFinanceCaptureDetail({ capture_id: CAPTURE_ID, reason: "Review capture" }))
      .resolves.toEqual({ status: "not_found" });
    await expect(api.getFinanceCaptureDetail({ capture_id: "bad", reason: "Review capture" }))
      .rejects.toMatchObject({ kind: "invalid_request" });
    await expect(api.listFinanceCaptureAttention({ before_cursor: Number.MAX_SAFE_INTEGER + 1, reason: "Review queue" }))
      .rejects.toMatchObject({ kind: "invalid_request" });
    await expect(api.getFinanceCaptureDetail({ capture_id: CAPTURE_ID, reason: " " }))
      .rejects.toMatchObject({ kind: "invalid_request" });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
