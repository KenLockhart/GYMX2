import "server-only";
import { createClient } from "@/lib/supabase/server";
import { serializeFinanceEvent, type FinanceAllocationType, type FinanceFeeBasis, type FinanceEventInput, type SerializedFinanceEvent } from "./events";
import { DEFAULT_CURRENCY_EXPONENTS, moneyFromMinorUnits, parseMinorUnits, type CurrencyExponentConfig, type Money } from "./money";
import { serializeCaptureEventV2, type CaptureEventInputV2, type SerializedCaptureEventV2 } from "./capture-events";
import type {
  FinanceCaptureJson,
  FinanceCaptureSerializedEvent,
} from "./capture-rpc";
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
  readonly fee_basis: FinanceFeeBasis | "componentized";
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
  getFinanceCaptureDetail(input: GetFinanceCaptureDetailInput): Promise<FinanceCaptureDetailResult>;
  listFinanceCaptureAttention(input: ListFinanceCaptureAttentionInput): Promise<FinanceCaptureAttentionSummary[]>;
}

export interface GetFinanceCaptureDetailInput {
  readonly capture_id: string;
  readonly reason: string;
}

export interface ListFinanceCaptureAttentionInput {
  readonly before_cursor?: number | null;
  readonly limit?: number;
  readonly reason: string;
}

export interface FinanceCaptureAttentionSummary {
  readonly attention_cursor: number;
  readonly capture_id: string;
  readonly source_kind: string;
  readonly source_reference: string;
  readonly job_id: string | null;
  readonly receipt_id: string | null;
  readonly operation_id: string | null;
  readonly event_id: string | null;
  readonly event_type: string | null;
  readonly schema_version: number | null;
  readonly status: string;
  readonly safe_code: string | null;
  readonly exception_id: string | null;
  readonly created_at: string;
}

export interface FinanceCaptureSourceDetail {
  readonly source_id: string;
  readonly source_kind: string;
  readonly source_reference: string | null;
  readonly change_kind: string;
  readonly occurred_at: string | null;
  readonly observed_at: string;
  readonly facts_digest: string;
  readonly adapter_version: string;
  readonly facts: Readonly<Record<string, FinanceCaptureJson>>;
}

export interface FinanceCaptureJobDetail {
  readonly job_id: string;
  readonly kind: string;
  readonly status: string;
  readonly attempt_count: number;
  readonly required_stage: string | null;
  readonly stage_outcome: string | null;
  readonly capture_outcome: string | null;
  readonly next_attempt_at: string | null;
  readonly lease_generation: number;
  readonly lease_expires_at: string | null;
  readonly safe_code: string | null;
}

export interface FinanceCaptureReceiptDetail {
  readonly receipt_id: string;
  readonly provider: string;
  readonly book_account_id: string;
  readonly delivery_account_id: string | null;
  readonly event_id: string;
  readonly event_type: string;
  readonly livemode: boolean;
  readonly event_created_at: string;
  readonly body_digest: string;
  readonly first_received_at: string;
  readonly last_received_at: string;
  readonly status: string;
  readonly domain_outcome: string;
  readonly finance_outcome: string;
  readonly safe_code: string | null;
  readonly job_id: string | null;
}

export interface FinanceCaptureOperationDetail {
  readonly operation_id: string;
  readonly provider: string;
  readonly account_id: string;
  readonly livemode: boolean;
  readonly record_kind: string;
  readonly record_id: string;
  readonly event_type: string;
  readonly monetary_fingerprint: string;
  readonly event_id: string | null;
  readonly transaction_id: string | null;
}

export interface FinanceCaptureLinkDetail {
  readonly link_id: string;
  readonly kind: string;
  readonly provider: string | null;
  readonly account_id: string | null;
  readonly livemode: boolean | null;
  readonly left_kind: string;
  readonly left_id: string;
  readonly right_kind: string;
  readonly right_id: string;
  readonly identity_equivalent: boolean;
  readonly created_at: string;
}

export interface FinanceCaptureObservationDetail {
  readonly observation_id: string;
  readonly kind: string;
  readonly provider: string | null;
  readonly account_id: string | null;
  readonly livemode: boolean | null;
  readonly object_kind: string | null;
  readonly object_id: string | null;
  readonly occurred_at: string | null;
  readonly status: string | null;
  readonly amount_minor: string | null;
  readonly currency_code: string | null;
  readonly proof: Readonly<Record<string, FinanceCaptureJson>> | null;
}

export interface FinanceCaptureStageDetail {
  readonly stage_id: string;
  readonly target_kind: string;
  readonly target_id: string;
  readonly stage: string;
  readonly outcome: string;
  readonly safe_code: string | null;
  readonly evidence: Readonly<Record<string, FinanceCaptureJson>>;
  readonly created_at: string;
}

export interface FinanceCaptureExceptionDetail {
  readonly exception_id: string;
  readonly category: string;
  readonly safe_code: string | null;
  readonly created_at: string;
}

export interface FinanceCaptureAttemptDetail {
  readonly attempt_id: string;
  readonly body_digest: string;
  readonly received_at: string;
  readonly status: string;
  readonly safe_code: string | null;
}

export interface FinanceCaptureDetail {
  readonly capture_id: string;
  readonly source: FinanceCaptureSourceDetail | null;
  readonly job: FinanceCaptureJobDetail | null;
  readonly receipt: FinanceCaptureReceiptDetail | null;
  readonly operation: FinanceCaptureOperationDetail | null;
  readonly accepted_events: readonly FinanceCaptureSerializedEvent[];
  readonly accepted_event_count: string;
  readonly accepted_events_truncated: boolean;
  readonly links: readonly FinanceCaptureLinkDetail[];
  readonly link_count: number;
  readonly links_truncated: boolean;
  readonly observations: readonly FinanceCaptureObservationDetail[];
  readonly observation_count: number;
  readonly observations_truncated: boolean;
  readonly stages: readonly FinanceCaptureStageDetail[];
  readonly stage_count: number;
  readonly stages_truncated: boolean;
  readonly exceptions: readonly FinanceCaptureExceptionDetail[];
  readonly exception_count: number;
  readonly exceptions_truncated: boolean;
  readonly attempts: readonly FinanceCaptureAttemptDetail[];
  readonly attempt_count: number;
  readonly attempts_truncated: boolean;
}

export type FinanceCaptureDetailResult = FinanceCaptureDetail | { readonly status: "not_found" };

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
  readonly fee_basis: FinanceFeeBasis | "componentized";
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

export interface FinanceProcessorComponentDetail {
  readonly component_id: string;
  readonly kind: "principal" | "fee" | "net";
  readonly amount_minor: string | null;
  readonly currency_code: string;
  readonly provider_balance_transaction_id: string | null;
  readonly basis: "actual" | "unknown";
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
  /** Present only for a schema-v2 capture. The legacy v1 RPC root stays exact. */
  readonly processor_components?: readonly FinanceProcessorComponentDetail[];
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
  if (feeBasis !== "actual" && feeBasis !== "estimated" && feeBasis !== "unknown" && feeBasis !== "componentized") {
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
  if ((feeBasis === "unknown" || feeBasis === "componentized") ? processingFee !== null : processingFee === null) {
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

function signedMinorUnits(row: Record<string, unknown>, key: string, functionName: FinanceRpcName): string {
  const value = row[key];
  if (typeof value !== "string") return invalid(functionName, `Finance detail must return ${key} as a signed decimal string.`);
  try {
    if (parseMinorUnits(value).toString() !== value) return invalid(functionName, `Finance detail returned invalid ${key}.`);
  } catch {
    return invalid(functionName, `Finance detail returned invalid ${key}.`);
  }
  return value;
}

function parseProcessorComponents(
  value: unknown,
  sourceEvent: FinanceSourceEventDetail,
  transaction: FinanceTransactionDetailRecord,
  allocations: readonly FinanceAllocationDetail[],
  functionName: FinanceRpcName,
): readonly FinanceProcessorComponentDetail[] {
  if (!Array.isArray(value) || value.length > 100) return invalid(functionName, "Finance detail returned invalid processor components.");
  const seenIds = new Set<string>();
  const components = value.map((item): FinanceProcessorComponentDetail => {
    const row = rowObject(item, functionName);
    assertExactKeys(row, ["component_id", "kind", "amount_minor", "currency_code", "provider_balance_transaction_id", "basis"], functionName, "processor component");
    const componentId = requiredString(row, "component_id", functionName);
    if (componentId.length > 200 || !/^[A-Za-z0-9_.:/-]{1,200}$/.test(componentId) || seenIds.has(componentId)) {
      return invalid(functionName, "Finance detail returned an invalid or duplicate processor component ID.");
    }
    seenIds.add(componentId);
    const kind = requiredString(row, "kind", functionName);
    if (kind !== "principal" && kind !== "fee" && kind !== "net") return invalid(functionName, "Finance detail returned an invalid processor component kind.");
    const basis = requiredString(row, "basis", functionName);
    if (basis !== "actual" && basis !== "unknown") return invalid(functionName, "Finance detail returned an invalid processor component basis.");
    const currency = requiredString(row, "currency_code", functionName);
    if (!/^[A-Z]{3}(?![\s\S])/.test(currency)) return invalid(functionName, "Finance detail returned an invalid processor component currency.");
    const amount = row.amount_minor === null ? null : signedMinorUnits(row, "amount_minor", functionName);
    const balanceTransactionId = nullableString(row, "provider_balance_transaction_id", functionName);
    if (balanceTransactionId !== null && !/^[A-Za-z0-9_.:/-]{1,200}$/.test(balanceTransactionId)) {
      return invalid(functionName, "Finance detail returned an invalid provider balance transaction ID.");
    }
    if ((basis === "actual") !== (amount !== null)) return invalid(functionName, "Finance detail component basis and amount disagree.");
    if (balanceTransactionId !== null && (
      sourceEvent.source_record_kind !== "balance_transaction" || balanceTransactionId !== sourceEvent.source_record_id
    )) return invalid(functionName, "Finance detail component references another provider balance transaction.");
    if (basis === "actual" && balanceTransactionId === null) return invalid(functionName, "Actual processor components require their provider balance transaction ID.");
    return { component_id: componentId, kind, amount_minor: amount, currency_code: currency, provider_balance_transaction_id: balanceTransactionId, basis };
  });

  if (sourceEvent.event_type === "processor.zero_payment") {
    if (
      sourceEvent.source_record_kind !== "invoice" || transaction.gross_amount_minor !== "0" ||
      allocations.length !== 0 || components.length !== 0 || transaction.fee_basis !== "unknown" || transaction.processing_fee_minor !== null
    ) return invalid(functionName, "Finance detail zero-payment fact contains cash movement data.");
    return components;
  }

  if (sourceEvent.source_record_kind !== "balance_transaction" || transaction.fee_basis !== "componentized" || transaction.processing_fee_minor !== null) {
    return invalid(functionName, "Finance detail v2 cash movement has invalid source or fee projection.");
  }
  const principal = components.filter((item) => item.kind === "principal");
  const fees = components.filter((item) => item.kind === "fee");
  const net = components.filter((item) => item.kind === "net");
  if (principal.length !== 1 || fees.length < 1 || net.length !== 1 || fees.some((item) => item.basis !== fees[0]?.basis)) {
    return invalid(functionName, "Finance detail processor components are incomplete or ambiguous.");
  }
  const principalComponent = principal[0];
  const netComponent = net[0];
  if (
    !principalComponent || principalComponent.basis !== "actual" || principalComponent.amount_minor === null ||
    !netComponent || netComponent.basis !== "actual" || netComponent.amount_minor === null
  ) {
    return invalid(functionName, "Finance detail cash movements require actual principal and net components.");
  }
  const allFeesActual = fees.every((item) => item.basis === "actual" && item.amount_minor !== null);
  if (allFeesActual) {
    const principalAmount = BigInt(principalComponent.amount_minor);
    const netAmount = BigInt(netComponent.amount_minor);
    if (fees.every((item) => item.currency_code === principalComponent.currency_code)) {
      const feeTotal = fees.reduce((total, item) => total + BigInt(item.amount_minor as string), BigInt(0));
      if (principalAmount - feeTotal !== netAmount) return invalid(functionName, "Finance detail same-currency processor components do not reconcile.");
    }
  }
  const principalAmount = BigInt(principalComponent.amount_minor);
  const netAmount = BigInt(netComponent.amount_minor);
  const expectedGross = principalAmount !== BigInt(0) ? (principalAmount < BigInt(0) ? -principalAmount : principalAmount) : (netAmount < BigInt(0) ? -netAmount : netAmount);
  if (expectedGross.toString() !== transaction.gross_amount_minor) return invalid(functionName, "Finance detail processor components do not match transaction gross.");
  if (principalComponent.currency_code !== transaction.currency_code || netComponent.currency_code !== principalComponent.currency_code) {
    return invalid(functionName, "Finance detail principal, net, and transaction currencies disagree.");
  }
  return components;
}

function parseTransactionDetail(value: unknown): FinanceTransactionDetail {
  const functionName = FINANCE_RPC.getTransaction;
  const result = rowObject(value, functionName);
  const sourceEvent = rowObject(result.source_event, functionName);
  const schemaVersion = financeInteger(sourceEvent.schema_version, functionName);
  if (schemaVersion !== 1 && schemaVersion !== 2) {
    return invalid(functionName, "Finance detail returned an unsupported schema version.");
  }
  assertExactKeys(
    result,
    schemaVersion === 1
      ? ["transaction", "source_event", "allocations", "exceptions"]
      : ["transaction", "source_event", "allocations", "exceptions", "processor_components"],
    functionName,
    "detail",
  );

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
  if (
    feeBasis !== "actual" && feeBasis !== "estimated" && feeBasis !== "unknown" &&
    !(schemaVersion === 2 && feeBasis === "componentized")
  ) {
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
  if ((feeBasis === "unknown" || feeBasis === "componentized") !== (transactionRecord.processing_fee_minor === null)) {
    return invalid(functionName, "Finance detail fee basis and processing fee disagree.");
  }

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
    schema_version: schemaVersion,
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
  if (schemaVersion === 1) {
    if (feeBasis === "componentized") return invalid(functionName, "Schema-v1 finance detail cannot contain componentized fees.");
    return { transaction: transactionRecord, source_event: sourceEventDetail, allocations, exceptions };
  }
  const processorComponents = parseProcessorComponents(result.processor_components, sourceEventDetail, transactionRecord, allocations, functionName);
  return { transaction: transactionRecord, source_event: sourceEventDetail, allocations, exceptions, processor_components: processorComponents };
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

function captureObject(value: unknown, label: string, functionName: FinanceRpcName): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return invalid(functionName, `Finance capture returned invalid ${label}.`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return invalid(functionName, `Finance capture returned invalid ${label}.`);
  }
  return value as Record<string, unknown>;
}

function captureJson(value: unknown, functionName: FinanceRpcName, depth = 0): FinanceCaptureJson {
  if (depth > 12) return invalid(functionName, "Finance capture data exceeded the supported nesting depth.");
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "string") {
    if (value.length > 4096 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) {
      return invalid(functionName, "Finance capture data contained an invalid string.");
    }
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) return invalid(functionName, "Finance capture data contained an unsafe number.");
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length > 500) return invalid(functionName, "Finance capture data exceeded the supported array size.");
    return value.map((item) => captureJson(item, functionName, depth + 1));
  }
  const row = captureObject(value, "JSON object", functionName);
  if (Object.keys(row).length > 100) return invalid(functionName, "Finance capture data contained too many fields.");
  const result: Record<string, FinanceCaptureJson> = {};
  for (const [key, item] of Object.entries(row)) {
    if (key.length > 100 || /[\u0000-\u001f\u007f]/.test(key)) return invalid(functionName, "Finance capture data contained an invalid key.");
    result[key] = captureJson(item, functionName, depth + 1);
  }
  return result;
}

function captureExactKeys(row: Record<string, unknown>, keys: readonly string[], label: string, functionName: FinanceRpcName): void {
  assertExactKeys(row, keys, functionName, label);
}

function captureRequired(row: Record<string, unknown>, key: string, functionName: FinanceRpcName, max = 512): string {
  const value = row[key];
  if (typeof value !== "string" || value.length === 0 || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) {
    return invalid(functionName, `Finance capture returned invalid ${key}.`);
  }
  return value;
}

function captureNullable(row: Record<string, unknown>, key: string, functionName: FinanceRpcName, max = 512): string | null {
  return row[key] === null ? null : captureRequired(row, key, functionName, max);
}

function captureBoolean(row: Record<string, unknown>, key: string, functionName: FinanceRpcName): boolean {
  return typeof row[key] === "boolean" ? row[key] as boolean : invalid(functionName, `Finance capture returned invalid ${key}.`);
}

function captureCount(row: Record<string, unknown>, key: string, functionName: FinanceRpcName): number {
  const value = row[key];
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return invalid(functionName, `Finance capture returned invalid ${key}.`);
  return value;
}

function captureDecimalCount(row: Record<string, unknown>, key: string, functionName: FinanceRpcName): string {
  const value = row[key];
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value) || value.length > 19) {
    return invalid(functionName, `Finance capture returned invalid ${key}.`);
  }
  try {
    if (BigInt(value) > BigInt("9223372036854775807")) return invalid(functionName, `Finance capture returned invalid ${key}.`);
  } catch {
    return invalid(functionName, `Finance capture returned invalid ${key}.`);
  }
  return value;
}

function captureSafeCode(row: Record<string, unknown>, key: string, functionName: FinanceRpcName): string | null {
  const value = row[key];
  if (value === null) return null;
  if (typeof value !== "string" || !/^[a-z][a-z0-9_.:-]{0,99}$/.test(value)) return invalid(functionName, `Finance capture returned invalid ${key}.`);
  return value;
}

function captureArray<T>(value: unknown, label: string, functionName: FinanceRpcName, parse: (item: unknown) => T): T[] {
  if (!Array.isArray(value) || value.length > 25) return invalid(functionName, `Finance capture returned invalid or oversized ${label}.`);
  return value.map(parse);
}

function validateCaptureArrayPage<T>(
  items: readonly T[],
  count: number,
  truncated: boolean,
  label: string,
  functionName: FinanceRpcName,
): void {
  const expectedLength = Math.min(count, 25);
  if (items.length !== expectedLength || truncated !== (count > 25)) {
    invalid(functionName, `Finance capture returned inconsistent ${label} pagination metadata.`);
  }
}

function validateCaptureDecimalArrayPage<T>(
  items: readonly T[],
  count: string,
  truncated: boolean,
  label: string,
  functionName: FinanceRpcName,
): void {
  const total = BigInt(count);
  const isTruncated = total > BigInt(25);
  const expectedLength = isTruncated ? 25 : Number(total);
  if (items.length !== expectedLength || truncated !== isTruncated) {
    invalid(functionName, `Finance capture returned inconsistent ${label} pagination metadata.`);
  }
}

const SAFE_CAPTURE_FACT_KEYS = new Set([
  "account_id", "affiliate_id", "amount_cents", "apparel_order_id", "application_fee_id", "attempt_id", "available_at",
  "base_cents", "book_account_id", "commission_count", "commission_id", "commission_kind", "connected_account_id",
  "created_at", "currency_code", "decision_code", "delivery_account_id", "event_created_at", "event_id", "event_type",
  "exception_code", "exception_count", "exception_digest", "finished_at", "idempotency_key", "livemode",
  "last_safe_error_code", "member_id", "merchant_account_id", "net_amount_cents", "object_id", "object_kind",
  "order_id", "paid_at", "payment_reference", "platform_fee_cents", "payout_id", "program_id", "provider", "purchase_id",
  "rate_digest", "rate_length", "rate_text", "refund_marker_at", "refunded_at", "replayable", "shipping_cents",
  "source_digest", "source_id", "status", "stripe_balance_transaction_id", "stripe_charge_id",
  "stripe_checkout_session_id", "stripe_event_id", "stripe_invoice_id", "stripe_payment_intent_id", "stripe_refund_id",
  "stripe_session_id", "stripe_transfer_id", "transfer_group", "updated_at",
]);

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const row = value as Record<string, unknown>;
    return `{${Object.keys(row).sort().map((key) => `${JSON.stringify(key)}:${stableJson(row[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function serializedMoney(
  value: unknown,
  currency: string,
  label: string,
  functionName: FinanceRpcName,
  currencyExponents: CurrencyExponentConfig,
): Money | null {
  if (value === null) return null;
  if (typeof value !== "string") return invalid(functionName, `Finance capture event has invalid ${label}.`);
  try {
    return moneyFromMinorUnits(currency, value, currencyExponents);
  } catch {
    return invalid(functionName, `Finance capture event has invalid ${label}.`);
  }
}

/** Validate captured payloads through the original strict v1 serializer or the
 * capture-only v2 serializer. V1 fee basis remains limited to actual/estimated/unknown. */
function parseAcceptedCaptureEvent(
  value: unknown,
  functionName: FinanceRpcName,
  currencyExponents: CurrencyExponentConfig,
): FinanceCaptureSerializedEvent {
  const row = captureObject(value, "accepted event", functionName);
  const schemaVersion = row.schema_version;
  if (schemaVersion !== 1 && schemaVersion !== 2) return invalid(functionName, "Finance capture returned an unsupported accepted-event version.");
  const transaction = captureObject(row.transaction, "accepted-event transaction", functionName);
  const currency = captureRequired(transaction, "currency_code", functionName, 3);
  const transactionInput: Record<string, unknown> = { ...transaction };
  for (const key of [
    "gross_amount_minor", "discount_amount_minor", "promotional_adjustment_minor", "tax_amount_minor",
    "shipping_amount_minor", "processing_fee_minor", "refund_amount_minor", "chargeback_amount_minor",
  ]) {
    if (!(key in transactionInput)) continue;
    transactionInput[key] = serializedMoney(transactionInput[key], currency, key, functionName, currencyExponents);
  }
  const rawAllocations = row.allocations;
  if (!Array.isArray(rawAllocations)) return invalid(functionName, "Finance capture returned invalid accepted-event allocations.");
  const allocations = rawAllocations.map((item, index) => {
    const allocation = captureObject(item, `allocation ${index}`, functionName);
    return {
      ...allocation,
      amount_minor: serializedMoney(allocation.amount_minor, currency, `allocation ${index} amount`, functionName, currencyExponents),
    };
  });
  try {
    let canonical: SerializedFinanceEvent | SerializedCaptureEventV2;
    if (schemaVersion === 1) {
      const input = {
        ...row,
        schema_version: 1,
        transaction: transactionInput,
        allocations,
      } as unknown as FinanceEventInput;
      canonical = serializeFinanceEvent(input, currencyExponents);
    } else {
      if (!("processor_components" in row) || !Array.isArray(row.processor_components)) {
        return invalid(functionName, "Finance capture v2 event omitted top-level processor components.");
      }
      const components = row.processor_components.map((item, index) => {
        const component = captureObject(item, `processor component ${index}`, functionName);
        return {
          ...component,
          amount_minor: serializedMoney(component.amount_minor, captureRequired(component, "currency_code", functionName, 3), `processor component ${index} amount`, functionName, currencyExponents),
        };
      });
      canonical = serializeCaptureEventV2({
        ...row,
        schema_version: 2,
        transaction: transactionInput,
        allocations,
        processor_components: components,
      } as unknown as CaptureEventInputV2, currencyExponents);
    }
    if (stableJson(canonical) !== stableJson(value)) return invalid(functionName, "Finance capture accepted event is not its canonical serialized payload.");
    return value as FinanceCaptureSerializedEvent;
  } catch {
    return invalid(functionName, "Finance capture returned an invalid canonical accepted event.");
  }
}

function parseCaptureDetail(value: unknown, currencyExponents: CurrencyExponentConfig): FinanceCaptureDetailResult {
  const functionName = FINANCE_RPC.captureDetail;
  const root = captureObject(value, "capture detail", functionName);
  if (root.status === "not_found") {
    captureExactKeys(root, ["status"], "not-found capture detail", functionName);
    return { status: "not_found" };
  }
  captureExactKeys(root, [
    "capture_id", "source", "job", "receipt", "operation", "accepted_events", "accepted_event_count", "accepted_events_truncated",
    "links", "link_count", "links_truncated",
    "observations", "observation_count", "observations_truncated", "stages", "stage_count", "stages_truncated",
    "exceptions", "exception_count", "exceptions_truncated", "attempts", "attempt_count", "attempts_truncated",
  ], "capture detail", functionName);
  const parseNested = <T>(key: string, parse: (row: Record<string, unknown>) => T): T | null => {
    if (root[key] === null) return null;
    return parse(captureObject(root[key], key, functionName));
  };
  const source = parseNested("source", (row): FinanceCaptureSourceDetail => {
    captureExactKeys(row, ["source_id", "source_kind", "source_reference", "change_kind", "occurred_at", "observed_at", "facts_digest", "adapter_version", "facts"], "capture source", functionName);
    const digest = captureRequired(row, "facts_digest", functionName, 64);
    if (!/^[0-9a-f]{64}$/.test(digest)) return invalid(functionName, "Finance capture returned invalid source digest.");
    const facts = captureObject(row.facts, "source facts", functionName);
    if (Object.keys(facts).some((key) => !SAFE_CAPTURE_FACT_KEYS.has(key)) ||
      (facts.provider !== undefined && facts.provider !== "stripe") ||
      (facts.application_fee_id !== undefined && (typeof facts.application_fee_id !== "string" || !/^fee_[A-Za-z0-9]{1,120}$/.test(facts.application_fee_id)))) {
      return invalid(functionName, "Finance capture source facts contained an unapproved field.");
    }
    const safeFacts = captureJson(facts, functionName);
    return {
      source_id: financeUuid(row.source_id, functionName),
      source_kind: captureRequired(row, "source_kind", functionName, 80),
      source_reference: captureNullable(row, "source_reference", functionName, 256),
      change_kind: captureRequired(row, "change_kind", functionName, 80),
      occurred_at: captureNullable(row, "occurred_at", functionName, 64),
      observed_at: captureRequired(row, "observed_at", functionName, 64),
      facts_digest: digest,
      adapter_version: captureRequired(row, "adapter_version", functionName, 80),
      facts: safeFacts as Readonly<Record<string, FinanceCaptureJson>>,
    };
  });
  const job = parseNested("job", (row): FinanceCaptureJobDetail => {
    captureExactKeys(row, ["job_id", "kind", "status", "attempt_count", "required_stage", "stage_outcome", "capture_outcome", "next_attempt_at", "lease_generation", "lease_expires_at", "safe_code"], "capture job", functionName);
    return {
      job_id: financeUuid(row.job_id, functionName), kind: captureRequired(row, "kind", functionName, 80), status: captureRequired(row, "status", functionName, 80),
      attempt_count: captureCount(row, "attempt_count", functionName), required_stage: captureNullable(row, "required_stage", functionName, 80),
      stage_outcome: captureNullable(row, "stage_outcome", functionName, 80), capture_outcome: captureNullable(row, "capture_outcome", functionName, 80),
      next_attempt_at: captureNullable(row, "next_attempt_at", functionName, 64), lease_generation: captureCount(row, "lease_generation", functionName),
      lease_expires_at: captureNullable(row, "lease_expires_at", functionName, 64), safe_code: captureSafeCode(row, "safe_code", functionName),
    };
  });
  const receipt = parseNested("receipt", (row): FinanceCaptureReceiptDetail => {
    captureExactKeys(row, ["receipt_id", "provider", "book_account_id", "delivery_account_id", "livemode", "event_id", "event_type", "event_created_at", "body_digest", "first_received_at", "last_received_at", "status", "domain_outcome", "finance_outcome", "safe_code", "job_id"], "capture receipt", functionName);
    const digest = captureRequired(row, "body_digest", functionName, 64);
    if (!/^[0-9a-f]{64}$/.test(digest)) return invalid(functionName, "Finance capture returned invalid webhook digest.");
    return {
      receipt_id: financeUuid(row.receipt_id, functionName), provider: captureRequired(row, "provider", functionName, 64),
      book_account_id: captureRequired(row, "book_account_id", functionName, 128), delivery_account_id: captureNullable(row, "delivery_account_id", functionName, 128),
      livemode: captureBoolean(row, "livemode", functionName), event_id: captureRequired(row, "event_id", functionName, 128),
      event_type: captureRequired(row, "event_type", functionName, 128), event_created_at: captureRequired(row, "event_created_at", functionName, 64),
      body_digest: digest, first_received_at: captureRequired(row, "first_received_at", functionName, 64), last_received_at: captureRequired(row, "last_received_at", functionName, 64),
      status: captureRequired(row, "status", functionName, 80), domain_outcome: captureRequired(row, "domain_outcome", functionName, 80),
      finance_outcome: captureRequired(row, "finance_outcome", functionName, 80), safe_code: captureSafeCode(row, "safe_code", functionName),
      job_id: row.job_id === null ? null : financeUuid(row.job_id, functionName),
    };
  });
  const operation = parseNested("operation", (row): FinanceCaptureOperationDetail => {
    captureExactKeys(row, ["operation_id", "provider", "account_id", "livemode", "record_kind", "record_id", "event_type", "monetary_fingerprint", "event_id", "transaction_id"], "capture operation", functionName);
    return {
      operation_id: financeUuid(row.operation_id, functionName), provider: captureRequired(row, "provider", functionName, 64),
      account_id: captureRequired(row, "account_id", functionName, 128), livemode: captureBoolean(row, "livemode", functionName),
      record_kind: captureRequired(row, "record_kind", functionName, 80), record_id: captureRequired(row, "record_id", functionName, 256),
      event_type: captureRequired(row, "event_type", functionName, 128), monetary_fingerprint: captureRequired(row, "monetary_fingerprint", functionName, 128),
      event_id: row.event_id === null ? null : financeUuid(row.event_id, functionName),
      transaction_id: row.transaction_id === null ? null : financeTransactionId(row.transaction_id, functionName),
    };
  });
  const links = captureArray(root.links, "capture links", functionName, (value): FinanceCaptureLinkDetail => {
    const row = captureObject(value, "capture link", functionName);
    captureExactKeys(row, ["link_id", "kind", "provider", "account_id", "livemode", "left_kind", "left_id", "right_kind", "right_id", "identity_equivalent", "created_at"], "capture link", functionName);
    if (row.livemode !== null && typeof row.livemode !== "boolean") return invalid(functionName, "Finance capture returned invalid link livemode.");
    return { link_id: financeUuid(row.link_id, functionName), kind: captureRequired(row, "kind", functionName, 80), provider: captureNullable(row, "provider", functionName, 64),
      account_id: captureNullable(row, "account_id", functionName, 128), livemode: row.livemode as boolean | null, left_kind: captureRequired(row, "left_kind", functionName, 80),
      left_id: captureRequired(row, "left_id", functionName, 256), right_kind: captureRequired(row, "right_kind", functionName, 80), right_id: captureRequired(row, "right_id", functionName, 256),
      identity_equivalent: captureBoolean(row, "identity_equivalent", functionName), created_at: captureRequired(row, "created_at", functionName, 64) };
  });
  const observations = captureArray(root.observations, "capture observations", functionName, (value): FinanceCaptureObservationDetail => {
    const row = captureObject(value, "capture observation", functionName);
    captureExactKeys(row, ["observation_id", "kind", "provider", "account_id", "livemode", "object_kind", "object_id", "occurred_at", "status", "amount_minor", "currency_code", "proof"], "capture observation", functionName);
    const observationId = captureRequired(row, "observation_id", functionName, 200);
    if (!/^[A-Za-z0-9_.:/-]{1,200}$/.test(observationId)) return invalid(functionName, "Finance capture returned invalid observation ID.");
    const amount = captureNullable(row, "amount_minor", functionName, 20);
    if (amount !== null) amountString({ amount }, "amount", functionName, false);
    if (row.livemode !== null && typeof row.livemode !== "boolean") return invalid(functionName, "Finance capture returned invalid observation livemode.");
    const proof = captureJson(row.proof, functionName);
    if (proof !== null && (typeof proof !== "object" || Array.isArray(proof))) return invalid(functionName, "Finance capture returned invalid observation proof.");
    return { observation_id: observationId, kind: captureRequired(row, "kind", functionName, 80),
      provider: captureNullable(row, "provider", functionName, 64), account_id: captureNullable(row, "account_id", functionName, 128), livemode: row.livemode as boolean | null,
      object_kind: captureNullable(row, "object_kind", functionName, 80), object_id: captureNullable(row, "object_id", functionName, 200),
      occurred_at: captureNullable(row, "occurred_at", functionName, 64), status: captureNullable(row, "status", functionName, 80), amount_minor: amount,
      currency_code: captureNullable(row, "currency_code", functionName, 3), proof: proof as Readonly<Record<string, FinanceCaptureJson>> | null };
  });
  const stages = captureArray(root.stages, "capture stages", functionName, (value): FinanceCaptureStageDetail => {
    const row = captureObject(value, "capture stage", functionName);
    captureExactKeys(row, ["stage_id", "target_kind", "target_id", "stage", "outcome", "safe_code", "evidence", "created_at"], "capture stage", functionName);
    const evidence = captureJson(row.evidence, functionName);
    if (!evidence || typeof evidence !== "object" || Array.isArray(evidence)) return invalid(functionName, "Finance capture returned invalid stage evidence.");
    return { stage_id: financeUuid(row.stage_id, functionName), target_kind: captureRequired(row, "target_kind", functionName, 40), target_id: captureRequired(row, "target_id", functionName, 256),
      stage: captureRequired(row, "stage", functionName, 80), outcome: captureRequired(row, "outcome", functionName, 80), safe_code: captureSafeCode(row, "safe_code", functionName),
      evidence: evidence as Readonly<Record<string, FinanceCaptureJson>>, created_at: captureRequired(row, "created_at", functionName, 64) };
  });
  const exceptions = captureArray(root.exceptions, "capture exceptions", functionName, (value): FinanceCaptureExceptionDetail => {
    const row = captureObject(value, "capture exception", functionName);
    captureExactKeys(row, ["exception_id", "category", "safe_code", "created_at"], "capture exception", functionName);
    return { exception_id: financeUuid(row.exception_id, functionName), category: captureRequired(row, "category", functionName, 80), safe_code: captureSafeCode(row, "safe_code", functionName), created_at: captureRequired(row, "created_at", functionName, 64) };
  });
  const attempts = captureArray(root.attempts, "capture attempts", functionName, (value): FinanceCaptureAttemptDetail => {
    const row = captureObject(value, "capture attempt", functionName);
    captureExactKeys(row, ["attempt_id", "body_digest", "received_at", "status", "safe_code"], "capture attempt", functionName);
    const digest = captureRequired(row, "body_digest", functionName, 64);
    if (!/^[0-9a-f]{64}$/.test(digest)) return invalid(functionName, "Finance capture returned invalid attempt digest.");
    return { attempt_id: financeUuid(row.attempt_id, functionName), body_digest: digest, received_at: captureRequired(row, "received_at", functionName, 64), status: captureRequired(row, "status", functionName, 80), safe_code: captureSafeCode(row, "safe_code", functionName) };
  });
  const linkCount = captureCount(root, "link_count", functionName);
  const linksTruncated = captureBoolean(root, "links_truncated", functionName);
  validateCaptureArrayPage(links, linkCount, linksTruncated, "links", functionName);
  const observationCount = captureCount(root, "observation_count", functionName);
  const observationsTruncated = captureBoolean(root, "observations_truncated", functionName);
  validateCaptureArrayPage(observations, observationCount, observationsTruncated, "observations", functionName);
  const stageCount = captureCount(root, "stage_count", functionName);
  const stagesTruncated = captureBoolean(root, "stages_truncated", functionName);
  validateCaptureArrayPage(stages, stageCount, stagesTruncated, "stages", functionName);
  const exceptionCount = captureCount(root, "exception_count", functionName);
  const exceptionsTruncated = captureBoolean(root, "exceptions_truncated", functionName);
  validateCaptureArrayPage(exceptions, exceptionCount, exceptionsTruncated, "exceptions", functionName);
  const attemptCount = captureCount(root, "attempt_count", functionName);
  const attemptsTruncated = captureBoolean(root, "attempts_truncated", functionName);
  validateCaptureArrayPage(attempts, attemptCount, attemptsTruncated, "attempts", functionName);
  const acceptedEvents = captureArray(root.accepted_events, "accepted events", functionName,
    (event) => parseAcceptedCaptureEvent(event, functionName, currencyExponents));
  const acceptedEventCount = captureDecimalCount(root, "accepted_event_count", functionName);
  const acceptedEventsTruncated = captureBoolean(root, "accepted_events_truncated", functionName);
  validateCaptureDecimalArrayPage(acceptedEvents, acceptedEventCount, acceptedEventsTruncated, "accepted events", functionName);
  const captureId = financeUuid(root.capture_id, functionName);
  return {
    capture_id: captureId, source, job, receipt, operation,
    accepted_events: acceptedEvents, accepted_event_count: acceptedEventCount, accepted_events_truncated: acceptedEventsTruncated,
    links, link_count: linkCount, links_truncated: linksTruncated,
    observations, observation_count: observationCount, observations_truncated: observationsTruncated,
    stages, stage_count: stageCount, stages_truncated: stagesTruncated,
    exceptions, exception_count: exceptionCount, exceptions_truncated: exceptionsTruncated,
    attempts, attempt_count: attemptCount, attempts_truncated: attemptsTruncated,
  };
}

function parseCaptureAttention(row: Record<string, unknown>): FinanceCaptureAttentionSummary {
  const functionName = FINANCE_RPC.captureAttention;
  assertExactKeys(row, ["attention_cursor", "capture_id", "source_kind", "source_reference", "job_id", "receipt_id", "operation_id", "event_id", "event_type", "schema_version", "status", "safe_code", "exception_id", "created_at"], functionName, "capture attention row");
  const cursor = row.attention_cursor;
  if (typeof cursor !== "number" || !Number.isSafeInteger(cursor) || cursor < 0) return invalid(functionName, "Finance capture returned invalid attention cursor.");
  const schemaVersion = row.schema_version;
  if (schemaVersion !== null && schemaVersion !== 1 && schemaVersion !== 2) return invalid(functionName, "Finance capture returned invalid attention schema version.");
  return {
    attention_cursor: cursor, capture_id: financeUuid(row.capture_id, functionName), source_kind: captureRequired(row, "source_kind", functionName, 80),
    source_reference: captureRequired(row, "source_reference", functionName, 256), job_id: row.job_id === null ? null : financeUuid(row.job_id, functionName),
    receipt_id: row.receipt_id === null ? null : financeUuid(row.receipt_id, functionName), operation_id: row.operation_id === null ? null : financeUuid(row.operation_id, functionName),
    event_id: row.event_id === null ? null : financeUuid(row.event_id, functionName), event_type: captureNullable(row, "event_type", functionName, 128),
    schema_version: schemaVersion, status: captureRequired(row, "status", functionName, 80), safe_code: captureSafeCode(row, "safe_code", functionName),
    exception_id: row.exception_id === null ? null : financeUuid(row.exception_id, functionName), created_at: captureRequired(row, "created_at", functionName, 64),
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
  currencyExponents: CurrencyExponentConfig = DEFAULT_CURRENCY_EXPONENTS,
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
    async getFinanceCaptureDetail(input) {
      const functionName = FINANCE_RPC.captureDetail;
      const captureId = financeInputUuid(input.capture_id, functionName);
      const reason = financeReason(input.reason, functionName);
      let client: FinanceRpcClient;
      try {
        client = await createSessionClient();
      } catch {
        throw new FinanceRpcError("transport", "Signed-in finance database client is unavailable.", functionName);
      }
      return parseCaptureDetail(await callFinanceRpc(client, functionName, {
        p_capture_id: captureId,
        p_reason: reason,
      }), currencyExponents);
    },
    async listFinanceCaptureAttention(input) {
      const functionName = FINANCE_RPC.captureAttention;
      const before = input.before_cursor ?? null;
      if (before !== null && (!Number.isSafeInteger(before) || before < 0)) {
        throw new FinanceRpcError("invalid_request", "Finance capture cursor must be a non-negative safe integer.", functionName);
      }
      const reason = financeReason(input.reason, functionName);
      return read(functionName, {
        p_before: before,
        p_limit: validateLimit(input.limit, functionName),
        p_reason: reason,
      }, parseCaptureAttention);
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
export const getFinanceCaptureDetail = productionQueryApi.getFinanceCaptureDetail;
export const listFinanceCaptureAttention = productionQueryApi.listFinanceCaptureAttention;
