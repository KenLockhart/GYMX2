import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { FinanceAllocationType } from "./events";
import { parseMinorUnits } from "./money";
import {
  FINANCE_RPC,
  FinanceRpcError,
  callFinanceRpc,
  financeAggregateMinorUnits,
  financeInputTransactionId,
  financeInputUuid,
  financeInteger,
  financeReason,
  financeTransactionId,
  financeUuid,
  type FinanceRpcClient,
  type FinanceRpcName,
} from "./rpc";

export interface FinanceTransactionSummary {
  readonly transaction_id: string;
  readonly transaction_number: string;
  readonly source_event_id: string;
  readonly event_type: string;
  readonly occurred_at: string;
  readonly payment_confirmed_at: string | null;
  readonly currency_code: string;
  readonly gross_amount_minor: string;
  readonly discount_amount_minor: string | null;
  readonly promotional_adjustment_minor: string | null;
  readonly tax_amount_minor: string | null;
  readonly shipping_amount_minor: string | null;
  readonly processing_fee_minor: string | null;
  readonly fee_basis: "actual" | "estimated" | "unknown";
  readonly original_order_id: string | null;
  readonly invoice_id: string | null;
  readonly payment_processor_transaction_id: string | null;
  readonly customer_account_id: string | null;
  readonly seller_account_id: string | null;
  readonly professional_account_id: string | null;
  readonly affiliate_account_id: string | null;
  readonly vendor_account_id: string | null;
  readonly product_or_service_id: string | null;
  readonly membership_subscription_id: string | null;
  readonly settlement_reference: string | null;
  readonly bank_deposit_reference: string | null;
  readonly payout_references: readonly string[];
  readonly general_ledger_references: readonly string[];
  readonly supporting_document_references: readonly string[];
  readonly financial_exception_references: readonly string[];
  readonly reconciliation_status: string;
}

export interface ListFinanceTransactionsInput {
  readonly before_transaction_number?: string | null;
  readonly limit?: number;
}

export interface FinanceEventSummary {
  readonly event_id: string;
  readonly event_key: string;
  readonly event_type: string;
  readonly schema_version: number;
  readonly occurred_at: string;
  readonly received_at: string;
  readonly source_provider: string;
  readonly source_account_id: string;
  readonly source_livemode: boolean;
  readonly source_record_kind: string;
  readonly source_record_id: string;
  readonly source_references: Readonly<Record<string, string | readonly string[]>>;
  readonly payload_hash: string;
  readonly status: "received" | "allocated" | "awaiting_mapping" | "posted" | "failed";
  readonly transaction_id: string | null;
}

export interface ListFinanceEventsInput {
  readonly before_received_at?: string | null;
  readonly before_event_id?: string | null;
  readonly limit?: number;
}

export interface FinanceExceptionSummary {
  readonly exception_id: string;
  readonly category: string;
  readonly event_id: string | null;
  readonly details: Readonly<Record<string, unknown>>;
  readonly created_at: string;
}

export interface ListFinanceExceptionsInput {
  readonly before_created_at?: string | null;
  readonly before_exception_id?: string | null;
  readonly limit?: number;
}

export interface FinanceAuditSummary {
  readonly entry_no: string;
  readonly actor_id: string | null;
  readonly actor_role: string | null;
  readonly actor_finance_roles: readonly string[];
  readonly action: string;
  readonly entity_type: string;
  readonly entity_id: string;
  readonly old_values: Readonly<Record<string, unknown>>;
  readonly new_values: Readonly<Record<string, unknown>>;
  readonly reason: string | null;
  readonly recorded_at: string;
  readonly prev_hash: string;
  readonly row_hash: string;
}

export interface ListFinanceAuditInput {
  readonly before_entry_no?: string | null;
  readonly limit?: number;
}

export interface FinanceQueryApi {
  listFinanceTransactions(input?: ListFinanceTransactionsInput): Promise<FinanceTransactionSummary[]>;
  getFinanceTransaction(input: GetFinanceTransactionInput): Promise<FinanceTransactionDetail>;
  listFinanceEvents(input?: ListFinanceEventsInput): Promise<FinanceEventSummary[]>;
  listFinanceExceptions(input?: ListFinanceExceptionsInput): Promise<FinanceExceptionSummary[]>;
  listFinanceAudit(input?: ListFinanceAuditInput): Promise<FinanceAuditSummary[]>;
}

export interface GetFinanceTransactionInput {
  readonly transaction_id: string;
  readonly reason: string;
}

export interface FinanceTransactionDetailRecord {
  readonly transaction_id: string;
  readonly transaction_number: string;
  readonly source_event_id: string;
  readonly original_order_id: string | null;
  readonly invoice_id: string | null;
  readonly payment_processor_transaction_id: string | null;
  readonly customer_account_id: string | null;
  readonly seller_account_id: string | null;
  readonly professional_account_id: string | null;
  readonly affiliate_account_id: string | null;
  readonly vendor_account_id: string | null;
  readonly product_or_service_id: string | null;
  readonly membership_subscription_id: string | null;
  readonly occurred_at: string;
  readonly payment_confirmed_at: string | null;
  readonly currency_code: string;
  readonly gross_amount_minor: string;
  readonly discount_amount_minor: string | null;
  readonly promotional_adjustment_minor: string | null;
  readonly tax_amount_minor: string | null;
  readonly shipping_amount_minor: string | null;
  readonly processing_fee_minor: string | null;
  readonly fee_basis: "actual" | "estimated" | "unknown";
  readonly refund_amount_minor: string | null;
  readonly chargeback_amount_minor: string | null;
  readonly compensation_rule_version: string | null;
  readonly policy_version: string | null;
  readonly settlement_reference: string | null;
  readonly bank_deposit_reference: string | null;
  readonly payout_references: readonly string[];
  readonly general_ledger_references: readonly string[];
  readonly supporting_document_references: readonly string[];
  readonly financial_exception_references: readonly string[];
  readonly additional_references: Readonly<Record<string, string | readonly string[]>>;
  readonly reconciliation_status: string;
}

export interface FinanceSourceEventDetail {
  readonly event_id: string;
  readonly event_key: string;
  readonly event_type: string;
  readonly schema_version: number;
  readonly occurred_at: string;
  readonly received_at: string;
  readonly source_provider: string;
  readonly source_account_id: string;
  readonly source_livemode: boolean;
  readonly source_record_kind: string;
  readonly source_record_id: string;
  readonly source_references: Readonly<Record<string, string | readonly string[]>>;
  readonly payload_hash: string;
  readonly status: FinanceEventSummary["status"];
}

export interface FinanceAllocationDetail {
  readonly allocation_id: string;
  readonly allocation_type: FinanceAllocationType;
  readonly amount_minor: string;
  readonly source_reference: string | null;
}

export interface FinanceLinkedExceptionDetail {
  readonly exception_id: string;
  readonly category: string;
  readonly details: Readonly<Record<string, unknown>>;
  readonly created_at: string;
}

export interface FinanceTransactionDetail {
  readonly transaction: FinanceTransactionDetailRecord;
  readonly source_event: FinanceSourceEventDetail;
  readonly allocations: readonly FinanceAllocationDetail[];
  readonly exceptions: readonly FinanceLinkedExceptionDetail[];
}

function invalid(functionName: FinanceRpcName, message: string): never {
  throw new FinanceRpcError("invalid_response", message, functionName);
}

function rowObject(value: unknown, functionName: FinanceRpcName): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return invalid(functionName, "Finance read RPC returned a malformed row.");
  }
  return value as Record<string, unknown>;
}

function assertExactKeys(
  row: Record<string, unknown>,
  expected: readonly string[],
  functionName: FinanceRpcName,
  label: string,
): void {
  const actual = Object.keys(row).sort();
  const allowed = [...expected].sort();
  if (actual.length !== allowed.length || actual.some((key, index) => key !== allowed[index])) {
    invalid(functionName, `Finance read RPC returned an unexpected ${label} shape.`);
  }
}

function requiredString(row: Record<string, unknown>, key: string, functionName: FinanceRpcName): string {
  const value = row[key];
  if (typeof value !== "string") return invalid(functionName, `Finance read RPC returned invalid ${key}.`);
  return value;
}

function nullableString(row: Record<string, unknown>, key: string, functionName: FinanceRpcName): string | null {
  const value = row[key];
  if (value === null) return null;
  if (typeof value !== "string") return invalid(functionName, `Finance read RPC returned invalid ${key}.`);
  return value;
}

function amountString(
  row: Record<string, unknown>,
  key: string,
  functionName: FinanceRpcName,
  nullable: boolean,
): string | null {
  const value = row[key];
  if (nullable && value === null) return null;
  if (typeof value !== "string") return invalid(functionName, `Finance read RPC must return ${key} as a decimal string.`);
  try {
    if (parseMinorUnits(value) < BigInt(0)) return invalid(functionName, `Finance read RPC returned negative ${key}.`);
  } catch {
    return invalid(functionName, `Finance read RPC returned invalid ${key}.`);
  }
  return value;
}

function stringArray(value: unknown, key: string, functionName: FinanceRpcName): readonly string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    return invalid(functionName, `Finance read RPC returned invalid ${key}.`);
  }
  return value as string[];
}

function plainJsonObject(value: unknown, key: string, functionName: FinanceRpcName): Readonly<Record<string, unknown>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return invalid(functionName, `Finance read RPC returned invalid ${key}.`);
  }
  return value as Record<string, unknown>;
}

function validateAuditMoneyStrings(
  value: unknown,
  functionName: FinanceRpcName,
  depth = 0,
): unknown {
  if (depth > 32) return invalid(functionName, "Finance audit values exceeded the supported nesting depth.");
  if (Array.isArray(value)) {
    if (value.length > 1000) return invalid(functionName, "Finance audit values exceeded the supported array size.");
    return value.map((item) => validateAuditMoneyStrings(item, functionName, depth + 1));
  }
  if (!value || typeof value !== "object") return value;
  const validated: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (key.endsWith("_minor") && item !== null) {
      validated[key] = financeAggregateMinorUnits(item, functionName);
    } else {
      validated[key] = validateAuditMoneyStrings(item, functionName, depth + 1);
    }
  }
  return validated;
}

function validateLimit(limit: number | undefined, functionName: FinanceRpcName): number {
  const value = limit ?? 50;
  if (!Number.isSafeInteger(value) || value < 1 || value > 100) {
    throw new FinanceRpcError("invalid_request", "Finance page limit must be between 1 and 100.", functionName);
  }
  return value;
}

function parseRows<T>(
  value: unknown,
  functionName: FinanceRpcName,
  parse: (row: Record<string, unknown>) => T,
): T[] {
  if (!Array.isArray(value)) return invalid(functionName, "Finance read RPC did not return a row array.");
  return value.map((row) => parse(rowObject(row, functionName)));
}

function parseTransaction(row: Record<string, unknown>): FinanceTransactionSummary {
  const functionName = FINANCE_RPC.listTransactions;
  const feeBasis = requiredString(row, "fee_basis", functionName);
  if (feeBasis !== "actual" && feeBasis !== "estimated" && feeBasis !== "unknown") {
    return invalid(functionName, "Finance read RPC returned an invalid fee_basis.");
  }
  const transactionId = financeTransactionId(row.transaction_id, functionName);
  const transactionNumber = requiredString(row, "transaction_number", functionName);
  try {
    const sequence = parseMinorUnits(transactionNumber);
    if (sequence < BigInt(1)) return invalid(functionName, "Finance read RPC returned an invalid transaction number.");
  } catch {
    return invalid(functionName, "Finance read RPC returned an invalid transaction number.");
  }
  if (transactionId !== `GX-${transactionNumber.padStart(12, "0")}`) {
    return invalid(functionName, "Finance read RPC returned inconsistent transaction identifiers.");
  }
  const currencyCode = requiredString(row, "currency_code", functionName);
  if (!/^[A-Z]{3}(?![\s\S])/.test(currencyCode)) {
    return invalid(functionName, "Finance read RPC returned an invalid currency code.");
  }
  const processingFee = amountString(row, "processing_fee_minor", functionName, true);
  if ((feeBasis === "unknown") !== (processingFee === null)) {
    return invalid(functionName, "Finance read RPC fee basis and processing fee disagree.");
  }

  return {
    transaction_id: transactionId,
    transaction_number: transactionNumber,
    source_event_id: financeUuid(row.source_event_id, functionName),
    event_type: requiredString(row, "event_type", functionName),
    occurred_at: requiredString(row, "occurred_at", functionName),
    payment_confirmed_at: nullableString(row, "payment_confirmed_at", functionName),
    currency_code: currencyCode,
    gross_amount_minor: amountString(row, "gross_amount_minor", functionName, false) as string,
    discount_amount_minor: amountString(row, "discount_amount_minor", functionName, true),
    promotional_adjustment_minor: amountString(row, "promotional_adjustment_minor", functionName, true),
    tax_amount_minor: amountString(row, "tax_amount_minor", functionName, true),
    shipping_amount_minor: amountString(row, "shipping_amount_minor", functionName, true),
    processing_fee_minor: processingFee,
    fee_basis: feeBasis,
    original_order_id: nullableString(row, "original_order_id", functionName),
    invoice_id: nullableString(row, "invoice_id", functionName),
    payment_processor_transaction_id: nullableString(row, "payment_processor_transaction_id", functionName),
    customer_account_id: nullableString(row, "customer_account_id", functionName),
    seller_account_id: nullableString(row, "seller_account_id", functionName),
    professional_account_id: nullableString(row, "professional_account_id", functionName),
    affiliate_account_id: nullableString(row, "affiliate_account_id", functionName),
    vendor_account_id: nullableString(row, "vendor_account_id", functionName),
    product_or_service_id: nullableString(row, "product_or_service_id", functionName),
    membership_subscription_id: nullableString(row, "membership_subscription_id", functionName),
    settlement_reference: nullableString(row, "settlement_reference", functionName),
    bank_deposit_reference: nullableString(row, "bank_deposit_reference", functionName),
    payout_references: stringArray(row.payout_references, "payout_references", functionName),
    general_ledger_references: stringArray(row.general_ledger_references, "general_ledger_references", functionName),
    supporting_document_references: stringArray(row.supporting_document_references, "supporting_document_references", functionName),
    financial_exception_references: stringArray(row.financial_exception_references, "financial_exception_references", functionName),
    reconciliation_status: requiredString(row, "reconciliation_status", functionName),
  };
}

function parseTransactionDetail(value: unknown): FinanceTransactionDetail {
  const functionName = FINANCE_RPC.getTransaction;
  const result = rowObject(value, functionName);
  assertExactKeys(result, ["transaction", "source_event", "allocations", "exceptions"], functionName, "detail");

  const transaction = rowObject(result.transaction, functionName);
  assertExactKeys(transaction, [
    "transaction_id", "transaction_number", "source_event_id", "original_order_id", "invoice_id",
    "payment_processor_transaction_id", "customer_account_id", "seller_account_id", "professional_account_id",
    "affiliate_account_id", "vendor_account_id", "product_or_service_id", "membership_subscription_id",
    "occurred_at", "payment_confirmed_at", "currency_code", "gross_amount_minor", "discount_amount_minor",
    "promotional_adjustment_minor", "tax_amount_minor", "shipping_amount_minor", "processing_fee_minor",
    "fee_basis", "refund_amount_minor", "chargeback_amount_minor", "compensation_rule_version", "policy_version",
    "settlement_reference", "bank_deposit_reference", "payout_references", "general_ledger_references",
    "supporting_document_references", "financial_exception_references", "additional_references", "reconciliation_status",
  ], functionName, "transaction");

  const transactionId = financeTransactionId(transaction.transaction_id, functionName);
  const transactionNumber = requiredString(transaction, "transaction_number", functionName);
  try {
    if (parseMinorUnits(transactionNumber) < BigInt(1)) return invalid(functionName, "Finance detail returned an invalid transaction number.");
  } catch {
    return invalid(functionName, "Finance detail returned an invalid transaction number.");
  }
  if (transactionId !== `GX-${transactionNumber.padStart(12, "0")}`) {
    return invalid(functionName, "Finance detail transaction identifiers are inconsistent.");
  }
  const feeBasis = requiredString(transaction, "fee_basis", functionName);
  if (feeBasis !== "actual" && feeBasis !== "estimated" && feeBasis !== "unknown") {
    return invalid(functionName, "Finance detail returned an invalid fee_basis.");
  }
  const transactionRecord: FinanceTransactionDetailRecord = {
    transaction_id: transactionId,
    transaction_number: transactionNumber,
    source_event_id: financeUuid(transaction.source_event_id, functionName),
    original_order_id: nullableString(transaction, "original_order_id", functionName),
    invoice_id: nullableString(transaction, "invoice_id", functionName),
    payment_processor_transaction_id: nullableString(transaction, "payment_processor_transaction_id", functionName),
    customer_account_id: nullableString(transaction, "customer_account_id", functionName),
    seller_account_id: nullableString(transaction, "seller_account_id", functionName),
    professional_account_id: nullableString(transaction, "professional_account_id", functionName),
    affiliate_account_id: nullableString(transaction, "affiliate_account_id", functionName),
    vendor_account_id: nullableString(transaction, "vendor_account_id", functionName),
    product_or_service_id: nullableString(transaction, "product_or_service_id", functionName),
    membership_subscription_id: nullableString(transaction, "membership_subscription_id", functionName),
    occurred_at: requiredString(transaction, "occurred_at", functionName),
    payment_confirmed_at: nullableString(transaction, "payment_confirmed_at", functionName),
    currency_code: requiredString(transaction, "currency_code", functionName),
    gross_amount_minor: amountString(transaction, "gross_amount_minor", functionName, false) as string,
    discount_amount_minor: amountString(transaction, "discount_amount_minor", functionName, true),
    promotional_adjustment_minor: amountString(transaction, "promotional_adjustment_minor", functionName, true),
    tax_amount_minor: amountString(transaction, "tax_amount_minor", functionName, true),
    shipping_amount_minor: amountString(transaction, "shipping_amount_minor", functionName, true),
    processing_fee_minor: amountString(transaction, "processing_fee_minor", functionName, true),
    fee_basis: feeBasis,
    refund_amount_minor: amountString(transaction, "refund_amount_minor", functionName, true),
    chargeback_amount_minor: amountString(transaction, "chargeback_amount_minor", functionName, true),
    compensation_rule_version: nullableString(transaction, "compensation_rule_version", functionName),
    policy_version: nullableString(transaction, "policy_version", functionName),
    settlement_reference: nullableString(transaction, "settlement_reference", functionName),
    bank_deposit_reference: nullableString(transaction, "bank_deposit_reference", functionName),
    payout_references: stringArray(transaction.payout_references, "payout_references", functionName),
    general_ledger_references: stringArray(transaction.general_ledger_references, "general_ledger_references", functionName),
    supporting_document_references: stringArray(transaction.supporting_document_references, "supporting_document_references", functionName),
    financial_exception_references: stringArray(transaction.financial_exception_references, "financial_exception_references", functionName),
    additional_references: parseReferences(transaction.additional_references, functionName),
    reconciliation_status: requiredString(transaction, "reconciliation_status", functionName),
  };
  if (!/^[A-Z]{3}(?![\s\S])/.test(transactionRecord.currency_code)) {
    return invalid(functionName, "Finance detail returned an invalid currency code.");
  }
  if ((feeBasis === "unknown") !== (transactionRecord.processing_fee_minor === null)) {
    return invalid(functionName, "Finance detail fee basis and processing fee disagree.");
  }

  const sourceEvent = rowObject(result.source_event, functionName);
  assertExactKeys(sourceEvent, [
    "event_id", "event_key", "event_type", "schema_version", "occurred_at", "received_at", "source_provider",
    "source_account_id", "source_livemode", "source_record_kind", "source_record_id", "source_references",
    "payload_hash", "status",
  ], functionName, "source event");
  const eventStatus = requiredString(sourceEvent, "status", functionName);
  if (!["received", "allocated", "awaiting_mapping", "posted", "failed"].includes(eventStatus)) {
    return invalid(functionName, "Finance detail returned an invalid event status.");
  }
  const payloadHash = requiredString(sourceEvent, "payload_hash", functionName);
  if (!/^[0-9a-f]{64}(?![\s\S])/.test(payloadHash)) {
    return invalid(functionName, "Finance detail returned an invalid payload hash.");
  }
  const sourceEventId = financeUuid(sourceEvent.event_id, functionName);
  if (sourceEventId !== transactionRecord.source_event_id) {
    return invalid(functionName, "Finance detail source event does not match its transaction.");
  }
  const sourceEventDetail: FinanceSourceEventDetail = {
    event_id: sourceEventId,
    event_key: requiredString(sourceEvent, "event_key", functionName),
    event_type: requiredString(sourceEvent, "event_type", functionName),
    schema_version: financeInteger(sourceEvent.schema_version, functionName),
    occurred_at: requiredString(sourceEvent, "occurred_at", functionName),
    received_at: requiredString(sourceEvent, "received_at", functionName),
    source_provider: requiredString(sourceEvent, "source_provider", functionName),
    source_account_id: requiredString(sourceEvent, "source_account_id", functionName),
    source_livemode: typeof sourceEvent.source_livemode === "boolean"
      ? sourceEvent.source_livemode
      : invalid(functionName, "Finance detail returned invalid source_livemode."),
    source_record_kind: requiredString(sourceEvent, "source_record_kind", functionName),
    source_record_id: requiredString(sourceEvent, "source_record_id", functionName),
    source_references: parseReferences(sourceEvent.source_references, functionName),
    payload_hash: payloadHash,
    status: eventStatus as FinanceEventSummary["status"],
  };

  if (!Array.isArray(result.allocations) || !Array.isArray(result.exceptions)) {
    return invalid(functionName, "Finance detail allocations and exceptions must be arrays.");
  }
  const allocations = result.allocations.map((value) => {
    const row = rowObject(value, functionName);
    assertExactKeys(row, ["allocation_id", "allocation_type", "amount_minor", "source_reference"], functionName, "allocation");
    const amount = amountString(row, "amount_minor", functionName, false) as string;
    if (parseMinorUnits(amount) <= BigInt(0)) return invalid(functionName, "Finance detail allocations must be positive.");
    const allocationType = requiredString(row, "allocation_type", functionName);
    const allowedAllocationTypes: readonly FinanceAllocationType[] = [
      "platform_revenue", "professional_compensation", "affiliate_compensation", "vendor_compensation",
      "tax", "processing_fee", "shipping", "rounding", "other",
    ];
    if (!allowedAllocationTypes.includes(allocationType as FinanceAllocationType)) {
      return invalid(functionName, "Finance detail returned an invalid allocation type.");
    }
    return {
      allocation_id: financeUuid(row.allocation_id, functionName),
      allocation_type: allocationType as FinanceAllocationType,
      amount_minor: amount,
      source_reference: nullableString(row, "source_reference", functionName),
    };
  });
  const allocationTotal = allocations.reduce((total, allocation) => total + BigInt(allocation.amount_minor), BigInt(0));
  if (allocationTotal !== BigInt(transactionRecord.gross_amount_minor)) {
    return invalid(functionName, "Finance detail allocations do not sum to charged gross.");
  }
  const exceptions = result.exceptions.map((value) => {
    const row = rowObject(value, functionName);
    assertExactKeys(row, ["exception_id", "category", "details", "created_at"], functionName, "exception");
    return {
      exception_id: financeUuid(row.exception_id, functionName),
      category: requiredString(row, "category", functionName),
      details: plainJsonObject(row.details, "exception details", functionName),
      created_at: requiredString(row, "created_at", functionName),
    };
  });
  return { transaction: transactionRecord, source_event: sourceEventDetail, allocations, exceptions };
}

function parseReferences(value: unknown, functionName: FinanceRpcName): Readonly<Record<string, string | readonly string[]>> {
  const references = plainJsonObject(value, "source_references", functionName);
  const result: Record<string, string | readonly string[]> = {};
  for (const [key, item] of Object.entries(references)) {
    if (typeof item === "string") result[key] = item;
    else if (Array.isArray(item) && item.every((entry) => typeof entry === "string")) result[key] = item as string[];
    else return invalid(functionName, "Finance read RPC returned invalid source references.");
  }
  return result;
}

function parseEvent(row: Record<string, unknown>): FinanceEventSummary {
  const functionName = FINANCE_RPC.listEvents;
  const status = requiredString(row, "status", functionName);
  if (!["received", "allocated", "awaiting_mapping", "posted", "failed"].includes(status)) {
    return invalid(functionName, "Finance read RPC returned an invalid event status.");
  }
  const transactionId = nullableString(row, "transaction_id", functionName);
  return {
    event_id: financeUuid(row.event_id, functionName),
    event_key: requiredString(row, "event_key", functionName),
    event_type: requiredString(row, "event_type", functionName),
    schema_version: financeInteger(row.schema_version, functionName),
    occurred_at: requiredString(row, "occurred_at", functionName),
    received_at: requiredString(row, "received_at", functionName),
    source_provider: requiredString(row, "source_provider", functionName),
    source_account_id: requiredString(row, "source_account_id", functionName),
    source_livemode: typeof row.source_livemode === "boolean" ? row.source_livemode : invalid(functionName, "Finance read RPC returned invalid source_livemode."),
    source_record_kind: requiredString(row, "source_record_kind", functionName),
    source_record_id: requiredString(row, "source_record_id", functionName),
    source_references: parseReferences(row.source_references, functionName),
    payload_hash: /^[0-9a-f]{64}(?![\s\S])/.test(requiredString(row, "payload_hash", functionName))
      ? row.payload_hash as string
      : invalid(functionName, "Finance read RPC returned invalid payload_hash."),
    status: status as FinanceEventSummary["status"],
    transaction_id: transactionId === null ? null : financeTransactionId(transactionId, functionName),
  };
}

function parseException(row: Record<string, unknown>): FinanceExceptionSummary {
  const functionName = FINANCE_RPC.listExceptions;
  const eventId = nullableString(row, "event_id", functionName);
  return {
    exception_id: financeUuid(row.exception_id, functionName),
    category: requiredString(row, "category", functionName),
    event_id: eventId === null ? null : financeUuid(eventId, functionName),
    details: plainJsonObject(row.details, "details", functionName),
    created_at: requiredString(row, "created_at", functionName),
  };
}

function parseAudit(row: Record<string, unknown>): FinanceAuditSummary {
  const functionName = FINANCE_RPC.listAudit;
  const entryNumber = requiredString(row, "entry_no", functionName);
  try {
    parseMinorUnits(entryNumber);
  } catch {
    return invalid(functionName, "Finance read RPC returned an invalid audit sequence number.");
  }
  const actorId = nullableString(row, "actor_id", functionName);
  const actorRole = nullableString(row, "actor_role", functionName);
  return {
    entry_no: entryNumber,
    actor_id: actorId === null ? null : financeUuid(actorId, functionName),
    actor_role: actorRole,
    actor_finance_roles: stringArray(row.actor_finance_roles, "actor_finance_roles", functionName),
    action: requiredString(row, "action", functionName),
    entity_type: requiredString(row, "entity_type", functionName),
    entity_id: requiredString(row, "entity_id", functionName),
    old_values: validateAuditMoneyStrings(plainJsonObject(row.old_values, "old_values", functionName), functionName) as Readonly<Record<string, unknown>>,
    new_values: validateAuditMoneyStrings(plainJsonObject(row.new_values, "new_values", functionName), functionName) as Readonly<Record<string, unknown>>,
    reason: nullableString(row, "reason", functionName),
    recorded_at: requiredString(row, "recorded_at", functionName),
    prev_hash: /^[0-9a-f]{64}(?![\s\S])/.test(requiredString(row, "prev_hash", functionName))
      ? row.prev_hash as string
      : invalid(functionName, "Finance read RPC returned invalid prev_hash."),
    row_hash: /^[0-9a-f]{64}(?![\s\S])/.test(requiredString(row, "row_hash", functionName))
      ? row.row_hash as string
      : invalid(functionName, "Finance read RPC returned invalid row_hash."),
  };
}

function validateBigintCursor(value: string | null | undefined, functionName: FinanceRpcName): string | null {
  if (value === undefined || value === null) return null;
  try {
    const parsed = parseMinorUnits(value);
    if (parsed < BigInt(0)) throw new Error("negative cursor");
  } catch {
    throw new FinanceRpcError("invalid_request", "Finance cursor must be a non-negative signed-bigint decimal string.", functionName);
  }
  return value;
}

/** User financial reads use the signed-in session client so SECURITY DEFINER RPCs
 * can enforce finance permissions and record any sensitive-read audit entries.
 */
export function createFinanceQueryApi(
  createSessionClient: () => Promise<FinanceRpcClient>,
): FinanceQueryApi {
  async function read<T>(
    functionName: FinanceRpcName,
    args: Readonly<Record<string, unknown>>,
    parse: (row: Record<string, unknown>) => T,
  ): Promise<T[]> {
    let client: FinanceRpcClient;
    try {
      client = await createSessionClient();
    } catch {
      throw new FinanceRpcError("transport", "Signed-in finance database client is unavailable.", functionName);
    }
    return parseRows(await callFinanceRpc(client, functionName, args), functionName, parse);
  }

  return {
    listFinanceTransactions(input = {}) {
      const functionName = FINANCE_RPC.listTransactions;
      return read(functionName, {
        p_before_transaction_number: validateBigintCursor(input.before_transaction_number, functionName),
        p_limit: validateLimit(input.limit, functionName),
      }, parseTransaction);
    },
    async getFinanceTransaction(input) {
      const functionName = FINANCE_RPC.getTransaction;
      const transactionId = financeInputTransactionId(input.transaction_id, functionName);
      const reason = financeReason(input.reason, functionName);
      let client: FinanceRpcClient;
      try {
        client = await createSessionClient();
      } catch {
        throw new FinanceRpcError("transport", "Signed-in finance database client is unavailable.", functionName);
      }
      return parseTransactionDetail(await callFinanceRpc(client, functionName, {
        p_transaction_id: transactionId,
        p_reason: reason,
      }));
    },
    listFinanceEvents(input = {}) {
      const functionName = FINANCE_RPC.listEvents;
      const beforeReceivedAt = input.before_received_at ?? null;
      const beforeEventId = financeInputUuid(input.before_event_id ?? null, functionName);
      if ((beforeReceivedAt === null) !== (beforeEventId === null)) {
        throw new FinanceRpcError("invalid_request", "Finance event cursor requires both timestamp and event ID.", functionName);
      }
      return read(functionName, {
        p_before_received_at: beforeReceivedAt,
        p_before_event_id: beforeEventId,
        p_limit: validateLimit(input.limit, functionName),
      }, parseEvent);
    },
    listFinanceExceptions(input = {}) {
      const functionName = FINANCE_RPC.listExceptions;
      const beforeCreatedAt = input.before_created_at ?? null;
      const beforeExceptionId = financeInputUuid(input.before_exception_id ?? null, functionName);
      if ((beforeCreatedAt === null) !== (beforeExceptionId === null)) {
        throw new FinanceRpcError("invalid_request", "Finance exception cursor requires both timestamp and exception ID.", functionName);
      }
      return read(functionName, {
        p_before_created_at: beforeCreatedAt,
        p_before_exception_id: beforeExceptionId,
        p_limit: validateLimit(input.limit, functionName),
      }, parseException);
    },
    listFinanceAudit(input = {}) {
      const functionName = FINANCE_RPC.listAudit;
      return read(functionName, {
        p_before_entry_no: validateBigintCursor(input.before_entry_no, functionName),
        p_limit: validateLimit(input.limit, functionName),
      }, parseAudit);
    },
  };
}

const productionQueryApi = createFinanceQueryApi(async () => {
  const client = await createClient();
  return client as unknown as FinanceRpcClient;
});

export const listFinanceTransactions = productionQueryApi.listFinanceTransactions;
export const getFinanceTransaction = productionQueryApi.getFinanceTransaction;
export const listFinanceEvents = productionQueryApi.listFinanceEvents;
export const listFinanceExceptions = productionQueryApi.listFinanceExceptions;
export const listFinanceAudit = productionQueryApi.listFinanceAudit;
