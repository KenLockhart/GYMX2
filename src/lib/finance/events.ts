import {
  DEFAULT_CURRENCY_EXPONENTS,
  MoneyError,
  assertAllocationsTotal,
  moneyFromMinorUnits,
  serializeMoney,
  type CurrencyExponentConfig,
  type Money,
} from "./money";

export type FinanceAllocationType =
  | "platform_revenue"
  | "professional_compensation"
  | "affiliate_compensation"
  | "vendor_compensation"
  | "tax"
  | "processing_fee"
  | "shipping"
  | "rounding"
  | "other";

export type FinanceFeeBasis = "actual" | "estimated" | "unknown";

export type FinanceSourceReferenceKey =
  | "charge_id"
  | "payment_intent_id"
  | "invoice_id"
  | "refund_id"
  | "dispute_id"
  | "settlement_id"
  | "balance_transaction_id";

export type FinanceTransactionReferenceKey =
  | "settlement_reference"
  | "bank_deposit_reference"
  | "payout_references"
  | "general_ledger_references"
  | "supporting_document_references"
  | "financial_exception_references"
  | "refund_reference"
  | "chargeback_reference";

export type FinanceReferenceValue = string | readonly string[];
export type FinanceSourceReferences = Partial<Record<FinanceSourceReferenceKey, FinanceReferenceValue>>;
export type FinanceTransactionReferences = Partial<Record<FinanceTransactionReferenceKey, FinanceReferenceValue>>;

export interface FinanceEventSource {
  readonly provider: string;
  readonly account_id: string;
  readonly livemode: boolean;
  readonly record_kind: string;
  readonly record_id: string;
  readonly references?: FinanceSourceReferences | null;
}

export interface FinanceEventTransaction {
  readonly original_order_id?: string | null;
  readonly invoice_id?: string | null;
  readonly payment_processor_transaction_id?: string | null;
  readonly customer_account_id?: string | null;
  readonly seller_account_id?: string | null;
  readonly professional_account_id?: string | null;
  readonly affiliate_account_id?: string | null;
  readonly vendor_account_id?: string | null;
  readonly product_or_service_id?: string | null;
  readonly membership_subscription_id?: string | null;
  readonly currency_code: string;
  readonly gross_amount_minor: Money;
  readonly discount_amount_minor?: Money | null;
  readonly promotional_adjustment_minor?: Money | null;
  readonly tax_amount_minor?: Money | null;
  readonly shipping_amount_minor?: Money | null;
  readonly processing_fee_minor: Money | null;
  readonly fee_basis: FinanceFeeBasis;
  readonly compensation_rule_version?: string | null;
  readonly policy_version?: string | null;
  readonly refund_amount_minor?: Money | null;
  readonly chargeback_amount_minor?: Money | null;
  readonly payment_confirmed_at?: string | null;
  readonly references?: FinanceTransactionReferences | null;
}

export interface FinanceEventAllocation {
  readonly allocation_type: FinanceAllocationType;
  readonly amount_minor: Money;
  readonly source_reference?: string | null;
}

export interface FinanceEventInput {
  readonly schema_version: 1;
  readonly event_key: string;
  readonly event_type: string;
  readonly occurred_at: string;
  readonly source: FinanceEventSource;
  readonly transaction: FinanceEventTransaction;
  readonly allocations: readonly FinanceEventAllocation[];
}

export type FinanceJsonValue =
  | string
  | number
  | boolean
  | null
  | readonly FinanceJsonValue[]
  | { readonly [key: string]: FinanceJsonValue };

export interface SerializedFinanceEvent {
  readonly schema_version: 1;
  readonly event_key: string;
  readonly event_type: string;
  readonly occurred_at: string;
  readonly source: {
    readonly provider: string;
    readonly account_id: string;
    readonly livemode: boolean;
    readonly record_kind: string;
    readonly record_id: string;
    readonly references: Readonly<Record<string, FinanceReferenceValue>>;
  };
  readonly transaction: Readonly<Record<string, FinanceJsonValue>>;
  readonly allocations: readonly {
    readonly allocation_type: FinanceAllocationType;
    readonly amount_minor: string;
    readonly source_reference: string | null;
  }[];
}

export class FinanceEventError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FinanceEventError";
  }
}

const TOP_LEVEL_KEYS = [
  "schema_version", "event_key", "event_type", "occurred_at", "source", "transaction", "allocations",
];
const SOURCE_KEYS = ["provider", "account_id", "livemode", "record_kind", "record_id", "references"];
const TRANSACTION_KEYS = [
  "original_order_id", "invoice_id", "payment_processor_transaction_id", "customer_account_id",
  "seller_account_id", "professional_account_id", "affiliate_account_id", "vendor_account_id",
  "product_or_service_id", "membership_subscription_id", "currency_code", "gross_amount_minor",
  "discount_amount_minor", "promotional_adjustment_minor", "tax_amount_minor", "shipping_amount_minor",
  "processing_fee_minor", "fee_basis", "compensation_rule_version", "policy_version",
  "refund_amount_minor", "chargeback_amount_minor", "payment_confirmed_at", "references",
];
const ALLOCATION_KEYS = ["allocation_type", "amount_minor", "source_reference"];
const ALLOCATION_TYPES = new Set<FinanceAllocationType>([
  "platform_revenue", "professional_compensation", "affiliate_compensation", "vendor_compensation",
  "tax", "processing_fee", "shipping", "rounding", "other",
]);
const SOURCE_REFERENCE_KEYS = new Set<FinanceSourceReferenceKey>([
  "charge_id", "payment_intent_id", "invoice_id", "refund_id", "dispute_id", "settlement_id",
  "balance_transaction_id",
]);
const TRANSACTION_REFERENCE_KEYS = new Set<FinanceTransactionReferenceKey>([
  "settlement_reference", "bank_deposit_reference", "payout_references", "general_ledger_references",
  "supporting_document_references", "financial_exception_references", "refund_reference",
  "chargeback_reference",
]);
const IDENTIFIER_PATTERN = /^[A-Za-z0-9_.:/-]{1,200}(?![\s\S])/;
const PROVIDER_PATTERN = /^[a-z][a-z0-9_.-]{0,49}(?![\s\S])/;
const RECORD_KIND_PATTERN = /^[a-z][a-z0-9_.-]{0,79}(?![\s\S])/;
const EVENT_KEY_PATTERN = /^[A-Za-z0-9_.:/-]{1,200}(?![\s\S])/;
const EVENT_TYPE_PATTERN = /^[a-z][a-z0-9_.:-]{0,99}(?![\s\S])/;
const TIMESTAMP_PATTERN = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(\.[0-9]{1,6})?(Z|([+-])([0-9]{2}):([0-9]{2}))(?![\s\S])/;

function objectRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new FinanceEventError(`${label} must be an object.`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new FinanceEventError(`${label} must be a plain object.`);
  }
  return value as Record<string, unknown>;
}

function assertOnlyKeys(value: Record<string, unknown>, allowed: readonly string[], label: string): void {
  const allowlist = new Set(allowed);
  if (Object.keys(value).some((key) => !allowlist.has(key))) {
    throw new FinanceEventError(`${label} contains an unsupported field.`);
  }
}

function assertText(value: unknown, pattern: RegExp, label: string): asserts value is string {
  if (typeof value !== "string" || !pattern.test(value)) {
    throw new FinanceEventError(`${label} is invalid.`);
  }
}

function validateTimestamp(value: unknown, label: string): asserts value is string {
  assertText(value, TIMESTAMP_PATTERN, label);
  const match = TIMESTAMP_PATTERN.exec(value);
  if (!match) throw new FinanceEventError(`${label} is invalid.`);
  const year = match[1];
  const month = match[2];
  const day = match[3];
  const hour = match[4];
  const minute = match[5];
  const second = match[6];
  const offsetHour = match[10];
  const offsetMinute = match[11];
  const date = new Date(0);
  date.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
  date.setUTCHours(Number(hour), Number(minute), Number(second), 0);
  if (
    date.getUTCFullYear() !== Number(year) || date.getUTCMonth() !== Number(month) - 1 ||
    date.getUTCDate() !== Number(day) || Number(hour) > 23 || Number(minute) > 59 ||
    Number(second) > 59 || (offsetHour !== undefined && Number(offsetHour) > 23) ||
    (offsetMinute !== undefined && Number(offsetMinute) > 59) || !Number.isFinite(Date.parse(value))
  ) {
    throw new FinanceEventError(`${label} is invalid.`);
  }
}

function normalizedReferences(
  input: unknown,
  allowedKeys: ReadonlySet<string>,
  label: string,
): Record<string, FinanceReferenceValue> {
  if (input === undefined || input === null) return {};
  const references = objectRecord(input, label);
  const keys = Object.keys(references);
  if (keys.length > 16) throw new FinanceEventError(`${label} has too many entries.`);

  const result: Record<string, FinanceReferenceValue> = {};
  for (const key of keys) {
    if (!allowedKeys.has(key)) throw new FinanceEventError(`${label} contains an unsupported reference.`);
    const value = references[key];
    if (typeof value === "string") {
      assertText(value, IDENTIFIER_PATTERN, `${label}.${key}`);
      result[key] = value;
    } else if (Array.isArray(value)) {
      if (value.length > 20) throw new FinanceEventError(`${label}.${key} has too many references.`);
      for (const item of value) assertText(item, IDENTIFIER_PATTERN, `${label}.${key}`);
      result[key] = [...new Set(value)].sort();
    } else {
      throw new FinanceEventError(`${label}.${key} must be a string or string array.`);
    }
  }
  return result;
}

function serializeOptionalAmount(
  amount: Money | null | undefined,
  currency: string,
  config: CurrencyExponentConfig,
  label: string,
): string | null | undefined {
  if (amount === undefined || amount === null) return amount;
  const serialized = serializeMoney(amount, config);
  if (serialized.currency !== currency) {
    throw new MoneyError("currency_mismatch", `${label} must use the transaction currency.`);
  }
  if (amount.minorUnits < BigInt(0)) {
    throw new FinanceEventError(`${label} cannot be negative.`);
  }
  return serialized.minorUnits;
}

/** Validate against finance.canonical_event's allowlist and serialize every
 * monetary minor-unit value as a canonical decimal string for the JSON boundary.
 */
export function serializeFinanceEvent(
  input: FinanceEventInput,
  config: CurrencyExponentConfig = DEFAULT_CURRENCY_EXPONENTS,
): SerializedFinanceEvent {
  const event = objectRecord(input, "Event");
  assertOnlyKeys(event, TOP_LEVEL_KEYS, "Event");
  if (event.schema_version !== 1) throw new FinanceEventError("schema_version must be 1.");
  assertText(event.event_key, EVENT_KEY_PATTERN, "event_key");
  assertText(event.event_type, EVENT_TYPE_PATTERN, "event_type");
  validateTimestamp(event.occurred_at, "occurred_at");

  const source = objectRecord(event.source, "source");
  assertOnlyKeys(source, SOURCE_KEYS, "source");
  assertText(source.provider, PROVIDER_PATTERN, "source.provider");
  assertText(source.account_id, IDENTIFIER_PATTERN, "source.account_id");
  if (typeof source.livemode !== "boolean") throw new FinanceEventError("source.livemode must be boolean.");
  assertText(source.record_kind, RECORD_KIND_PATTERN, "source.record_kind");
  assertText(source.record_id, IDENTIFIER_PATTERN, "source.record_id");
  const sourceReferences = normalizedReferences(source.references, SOURCE_REFERENCE_KEYS, "source.references");

  const transaction = objectRecord(event.transaction, "transaction");
  assertOnlyKeys(transaction, TRANSACTION_KEYS, "transaction");
  assertText(transaction.currency_code, /^[A-Za-z]{3}(?![\s\S])/, "transaction.currency_code");
  const gross = transaction.gross_amount_minor as Money;
  const grossSerialized = serializeMoney(gross, config);
  const currency = moneyFromMinorUnits(transaction.currency_code, gross.minorUnits, config).currency;
  if (grossSerialized.currency !== currency) {
    throw new MoneyError("currency_mismatch", "Gross must use the transaction currency.");
  }

  const optionalIdentifiers = [
    "original_order_id", "invoice_id", "payment_processor_transaction_id", "customer_account_id",
    "seller_account_id", "professional_account_id", "affiliate_account_id", "vendor_account_id",
    "product_or_service_id", "membership_subscription_id", "compensation_rule_version", "policy_version",
  ];
  const serializedTransaction: Record<string, FinanceJsonValue> = { currency_code: currency };
  for (const key of optionalIdentifiers) {
    const value = transaction[key];
    if (value === undefined) continue;
    if (value !== null) assertText(value, IDENTIFIER_PATTERN, `transaction.${key}`);
    serializedTransaction[key] = value as string | null;
  }

  const amountFields = [
    "discount_amount_minor", "promotional_adjustment_minor", "tax_amount_minor", "shipping_amount_minor",
    "processing_fee_minor", "refund_amount_minor", "chargeback_amount_minor",
  ] as const;
  serializedTransaction.gross_amount_minor = grossSerialized.minorUnits;
  for (const key of amountFields) {
    const value = transaction[key] as Money | null | undefined;
    const serialized = serializeOptionalAmount(value, currency, config, `transaction.${key}`);
    if (key === "processing_fee_minor" || serialized !== undefined) {
      serializedTransaction[key] = serialized ?? null;
    }
  }

  const feeBasis = transaction.fee_basis;
  if (feeBasis !== "actual" && feeBasis !== "estimated" && feeBasis !== "unknown") {
    throw new FinanceEventError("transaction.fee_basis is invalid.");
  }
  const fee = transaction.processing_fee_minor as Money | null | undefined;
  if ((feeBasis === "unknown" && fee !== null) || (feeBasis !== "unknown" && fee == null)) {
    throw new FinanceEventError("transaction.fee_basis and processing_fee_minor disagree.");
  }
  serializedTransaction.fee_basis = feeBasis;

  if (transaction.payment_confirmed_at !== undefined) {
    if (transaction.payment_confirmed_at !== null) {
      validateTimestamp(transaction.payment_confirmed_at, "transaction.payment_confirmed_at");
    }
    serializedTransaction.payment_confirmed_at = transaction.payment_confirmed_at;
  }
  serializedTransaction.references = normalizedReferences(
    transaction.references,
    TRANSACTION_REFERENCE_KEYS,
    "transaction.references",
  );

  if (!Array.isArray(event.allocations) || event.allocations.length > 100) {
    throw new FinanceEventError("allocations must be an array with at most 100 items.");
  }
  const allocations: SerializedFinanceEvent["allocations"][number][] = [];
  const allocationMoney: Money[] = [];
  let processingFeeAllocated = BigInt(0);
  for (const [index, rawAllocation] of (event.allocations as unknown[]).entries()) {
    const allocation = objectRecord(rawAllocation, `allocations[${index}]`);
    assertOnlyKeys(allocation, ALLOCATION_KEYS, `allocations[${index}]`);
    if (typeof allocation.allocation_type !== "string" || !ALLOCATION_TYPES.has(allocation.allocation_type as FinanceAllocationType)) {
      throw new FinanceEventError(`allocations[${index}].allocation_type is invalid.`);
    }
    const amount = allocation.amount_minor as Money;
    const serializedAmount = serializeMoney(amount, config);
    if (serializedAmount.currency !== currency) {
      throw new MoneyError("currency_mismatch", `allocations[${index}] must use the transaction currency.`);
    }
    if (amount.minorUnits <= BigInt(0)) {
      throw new FinanceEventError(`allocations[${index}].amount_minor must be positive.`);
    }
    const sourceReference = allocation.source_reference;
    if (sourceReference !== undefined && sourceReference !== null) {
      assertText(sourceReference, IDENTIFIER_PATTERN, `allocations[${index}].source_reference`);
    }
    allocations.push({
      allocation_type: allocation.allocation_type as FinanceAllocationType,
      amount_minor: serializedAmount.minorUnits,
      source_reference: (sourceReference as string | null | undefined) ?? null,
    });
    allocationMoney.push(amount);
    if (allocation.allocation_type === "processing_fee") processingFeeAllocated += amount.minorUnits;
  }
  assertAllocationsTotal(gross, allocationMoney, config);
  if (processingFeeAllocated > BigInt(0)) {
    if (fee == null || feeBasis === "unknown" || processingFeeAllocated !== fee.minorUnits) {
      throw new FinanceEventError("Processing-fee allocations must equal the known processing fee.");
    }
  }

  return {
    schema_version: 1,
    event_key: event.event_key as string,
    event_type: event.event_type as string,
    occurred_at: event.occurred_at as string,
    source: {
      provider: source.provider as string,
      account_id: source.account_id as string,
      livemode: source.livemode,
      record_kind: source.record_kind as string,
      record_id: source.record_id as string,
      references: sourceReferences,
    },
    transaction: serializedTransaction,
    allocations,
  };
}
