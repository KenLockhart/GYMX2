import { describe, expect, it, vi } from "vitest";
import { createFinanceQueryApi } from "./queries";
import { financeAggregateMinorUnits, FINANCE_RPC, type FinanceRpcClient } from "./rpc";

const EVENT_ID = "4f330000-0000-4000-8000-000000000001";
const ALLOCATION_ID = "4f330000-0000-4000-8000-000000000002";
const EXCEPTION_ID = "4f330000-0000-4000-8000-000000000003";
const TRANSACTION_ID = "GX-9223372036854775807";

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
});
