import {
  FinanceEventError,
  serializeFinanceEvent,
  type FinanceEventInput,
  type FinanceFeeBasis,
  type FinanceJsonValue,
  type SerializedFinanceEvent,
} from "./events";
import {
  DEFAULT_CURRENCY_EXPONENTS,
  MoneyError,
  serializeMoney,
  type CurrencyExponentConfig,
  type Money,
} from "./money";

export type CaptureMovementEventType =
  | "processor.payment_received"
  | "processor.refund_disbursed"
  | "processor.dispute_withdrawal"
  | "processor.dispute_reinstatement"
  | "processor.transfer_sent"
  | "processor.transfer_reversed"
  | "processor.bank_payout"
  | "processor.bank_payout_return"
  | "processor.fee_disbursed"
  | "processor.fee_refunded"
  | "processor.application_fee_received"
  | "processor.application_fee_refunded"
  | "processor.zero_payment";

export type CaptureProcessorComponentKind = "principal" | "fee" | "net";
export type CaptureProcessorComponentBasis = "actual" | "unknown";
export type CaptureFeeBasisV2 = FinanceFeeBasis | "componentized";

export interface CaptureProcessorComponentInput {
  readonly component_id: string;
  readonly kind: CaptureProcessorComponentKind;
  readonly amount_minor: Money | null;
  readonly currency_code: string;
  readonly provider_balance_transaction_id: string | null;
  readonly basis: CaptureProcessorComponentBasis;
}

export interface CaptureEventTransactionV2 extends Omit<FinanceEventInput["transaction"], "fee_basis"> {
  readonly fee_basis: CaptureFeeBasisV2;
}

export interface CaptureEventInputV2 extends Omit<FinanceEventInput, "schema_version" | "event_type" | "transaction"> {
  readonly schema_version: 2;
  readonly event_type: CaptureMovementEventType;
  readonly transaction: CaptureEventTransactionV2;
  readonly processor_components: readonly CaptureProcessorComponentInput[];
}

export interface SerializedCaptureProcessorComponent {
  readonly component_id: string;
  readonly kind: CaptureProcessorComponentKind;
  readonly amount_minor: string | null;
  readonly currency_code: string;
  readonly provider_balance_transaction_id: string | null;
  readonly basis: CaptureProcessorComponentBasis;
}

export type SerializedCaptureEventV2 = Omit<SerializedFinanceEvent, "schema_version" | "event_type" | "transaction"> & {
  readonly schema_version: 2;
  readonly event_type: CaptureMovementEventType;
  readonly transaction: Omit<SerializedFinanceEvent["transaction"], "fee_basis"> & {
    readonly fee_basis: CaptureFeeBasisV2;
  };
  readonly processor_components: readonly SerializedCaptureProcessorComponent[];
};

const COMPONENT_ID_PATTERN = /^[A-Za-z0-9_.:/-]{1,200}(?![\s\S])/;
const PROVIDER_ID_PATTERN = /^[A-Za-z0-9_.:/-]{1,200}(?![\s\S])/;
const COMPONENT_KEYS = [
  "component_id", "kind", "amount_minor", "currency_code", "provider_balance_transaction_id", "basis",
];
const COMPONENT_KIND_ORDER: Readonly<Record<CaptureProcessorComponentKind, number>> = {
  principal: 0,
  fee: 1,
  net: 2,
};
const ZERO_MINOR_UNITS = BigInt(0);

function plainRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new FinanceEventError(`${label} must be an object.`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new FinanceEventError(`${label} must be a plain object.`);
  }
  return value as Record<string, unknown>;
}

function assertOnlyComponentKeys(value: Record<string, unknown>, label: string): void {
  const allowed = new Set(COMPONENT_KEYS);
  if (Object.keys(value).some((key) => !allowed.has(key))) {
    throw new FinanceEventError(`${label} contains an unsupported field.`);
  }
}

function abs(value: bigint): bigint {
  return value < ZERO_MINOR_UNITS ? -value : value;
}

function serializeComponents(
  input: unknown,
  source: FinanceEventInput["source"],
  config: CurrencyExponentConfig,
): SerializedCaptureProcessorComponent[] {
  if (!Array.isArray(input) || input.length > 100) {
    throw new FinanceEventError("processor_components must be an array with at most 100 items.");
  }

  const seen = new Set<string>();
  const components: SerializedCaptureProcessorComponent[] = [];
  for (const [index, raw] of input.entries()) {
    const label = `processor_components[${index}]`;
    const item = plainRecord(raw, label);
    assertOnlyComponentKeys(item, label);
    if (typeof item.component_id !== "string" || !COMPONENT_ID_PATTERN.test(item.component_id)) {
      throw new FinanceEventError(`${label}.component_id is invalid.`);
    }
    if (seen.has(item.component_id)) throw new FinanceEventError("processor component IDs must be unique.");
    seen.add(item.component_id);

    if (item.kind !== "principal" && item.kind !== "fee" && item.kind !== "net") {
      throw new FinanceEventError(`${label}.kind is invalid.`);
    }
    if (item.basis !== "actual" && item.basis !== "unknown") {
      throw new FinanceEventError(`${label}.basis is invalid.`);
    }
    if (typeof item.currency_code !== "string" || !/^[A-Z]{3}(?![\s\S])/.test(item.currency_code)) {
      throw new FinanceEventError(`${label}.currency_code must be uppercase ISO-4217 format.`);
    }

    const providerId = item.provider_balance_transaction_id;
    if (providerId !== null && (typeof providerId !== "string" || !PROVIDER_ID_PATTERN.test(providerId))) {
      throw new FinanceEventError(`${label}.provider_balance_transaction_id is invalid.`);
    }
    if (providerId !== null && (source.record_kind !== "balance_transaction" || providerId !== source.record_id)) {
      throw new FinanceEventError(`${label}.provider_balance_transaction_id must match the canonical balance transaction.`);
    }

    if (item.basis === "actual") {
      if (item.amount_minor === null || providerId === null || source.record_kind !== "balance_transaction" || providerId !== source.record_id) {
        throw new FinanceEventError(`${label} actual evidence requires an amount and matching balance transaction.`);
      }
    } else if (item.amount_minor !== null) {
      throw new FinanceEventError(`${label} unknown evidence must not include an amount.`);
    }

    let amountMinor: string | null = null;
    if (item.amount_minor !== null) {
      const money = plainRecord(item.amount_minor, `${label}.amount_minor`);
      if (typeof money.currency !== "string" || typeof money.minorUnits !== "bigint") {
        throw new MoneyError("invalid_amount", `${label}.amount_minor is invalid.`);
      }
      const serialized = serializeMoney(item.amount_minor as Money, config);
      if (serialized.currency !== item.currency_code) {
        throw new MoneyError("currency_mismatch", `${label}.currency_code must match amount_minor.currency.`);
      }
      amountMinor = serialized.minorUnits;
    } else {
      // Validate the component currency against the same explicit exponent map as all other money.
      serializeMoney({ currency: item.currency_code, minorUnits: ZERO_MINOR_UNITS }, config);
    }

    components.push({
      component_id: item.component_id,
      kind: item.kind,
      amount_minor: amountMinor,
      currency_code: item.currency_code,
      provider_balance_transaction_id: providerId as string | null,
      basis: item.basis,
    });
  }

  return components.sort((left, right) =>
    COMPONENT_KIND_ORDER[left.kind] - COMPONENT_KIND_ORDER[right.kind] ||
    (left.component_id < right.component_id ? -1 : left.component_id > right.component_id ? 1 : 0),
  );
}

function assertCanonicalMovement(
  input: CaptureEventInputV2,
  components: readonly SerializedCaptureProcessorComponent[],
  serializedTransaction: SerializedCaptureEventV2["transaction"],
): void {
  const { source, event_key: eventKey, event_type: eventType, allocations } = input;
  const { transaction } = input;

  if (eventType === "processor.zero_payment") {
    const zeroFactKey = `stripe:${source.account_id}:${source.livemode ? "live" : "test"}:zero_payment:${source.record_id}`;
    const sourceReferences = source.references ?? {};
    const transactionReferences = transaction.references ?? {};
    if (
      source.provider !== "stripe" || source.record_kind !== "invoice" ||
      source.references?.invoice_id !== source.record_id ||
      transaction.invoice_id !== source.record_id || serializedTransaction.invoice_id !== source.record_id ||
      eventKey !== zeroFactKey ||
      Object.keys(sourceReferences).some((key) => key !== "invoice_id") ||
      Object.keys(transactionReferences).length !== 0 || transaction.payment_processor_transaction_id != null ||
      serializedTransaction.gross_amount_minor !== "0" || allocations.length !== 0 ||
      components.length !== 0 || transaction.fee_basis !== "unknown" || transaction.processing_fee_minor !== null
    ) {
      throw new FinanceEventError("A zero fact requires matching flat and source invoice identities, zero gross, empty allocations, and no provider movement references or components.");
    }
    return;
  }

  if (
    source.provider !== "stripe" || source.record_kind !== "balance_transaction" ||
    source.references?.balance_transaction_id !== source.record_id
  ) {
    throw new FinanceEventError("Cash movement identity must use the canonical Stripe balance transaction.");
  }
  const canonicalKey = `stripe:${source.account_id}:${source.livemode ? "live" : "test"}:balance_transaction:${source.record_id}`;
  if (eventKey !== canonicalKey) throw new FinanceEventError("Cash movement event_key must use its scoped balance transaction identity.");

  const principal = components.filter((item) => item.kind === "principal");
  const fees = components.filter((item) => item.kind === "fee");
  const net = components.filter((item) => item.kind === "net");
  if (
    principal.length !== 1 || principal[0].basis !== "actual" || principal[0].amount_minor === null ||
    net.length !== 1 || net[0].basis !== "actual" || net[0].amount_minor === null || fees.length === 0
  ) {
    throw new FinanceEventError("A cash movement requires one actual principal, one actual net, and explicit fee evidence.");
  }

  const principalMinor = BigInt(principal[0].amount_minor);
  const netMinor = BigInt(net[0].amount_minor);
  const grossMinor = BigInt(serializedTransaction.gross_amount_minor as string);
  const expectedGross = abs(principalMinor !== ZERO_MINOR_UNITS ? principalMinor : netMinor);
  if (
    principal[0].currency_code !== transaction.currency_code.toUpperCase() ||
    net[0].currency_code !== principal[0].currency_code || grossMinor !== expectedGross
  ) {
    throw new FinanceEventError("Cash movement gross and currency must match its signed provider principal.");
  }

  const allFeesActual = fees.every((item) => item.basis === "actual" && item.amount_minor !== null);
  if (allFeesActual) {
    const sameCurrency = fees.every((item) => item.currency_code === principal[0].currency_code);
    if (sameCurrency) {
      const feeTotal = fees.reduce((total, item) => total + BigInt(item.amount_minor as string), ZERO_MINOR_UNITS);
      if (principalMinor - feeTotal !== netMinor) {
        throw new FinanceEventError("Same-currency provider components must satisfy principal minus fee equals net.");
      }
    }
  }

  if (transaction.processing_fee_minor !== null) {
    throw new FinanceEventError("Schema-v2 cash movements keep the scalar fee null.");
  }
  if (transaction.fee_basis !== "componentized") {
    throw new FinanceEventError("Schema-v2 cash movements use componentized fee evidence.");
  }

  const expectedSign: Readonly<Record<Exclude<CaptureMovementEventType, "processor.zero_payment">, (principal: bigint, net: bigint) => boolean>> = {
    "processor.payment_received": (amount) => amount > ZERO_MINOR_UNITS,
    "processor.refund_disbursed": (amount) => amount < ZERO_MINOR_UNITS,
    "processor.dispute_withdrawal": (amount) => amount < ZERO_MINOR_UNITS,
    "processor.dispute_reinstatement": (amount) => amount > ZERO_MINOR_UNITS,
    "processor.transfer_sent": (amount) => amount < ZERO_MINOR_UNITS,
    "processor.transfer_reversed": (amount) => amount > ZERO_MINOR_UNITS,
    "processor.bank_payout": (amount) => amount < ZERO_MINOR_UNITS,
    "processor.bank_payout_return": (amount) => amount > ZERO_MINOR_UNITS,
    "processor.fee_disbursed": (amount, netAmount) => amount === ZERO_MINOR_UNITS && netAmount < ZERO_MINOR_UNITS,
    "processor.fee_refunded": (amount, netAmount) => amount === ZERO_MINOR_UNITS && netAmount > ZERO_MINOR_UNITS,
    "processor.application_fee_received": (amount) => amount > ZERO_MINOR_UNITS,
    "processor.application_fee_refunded": (amount) => amount < ZERO_MINOR_UNITS,
  };
  if (!expectedSign[eventType](principalMinor, netMinor)) {
    throw new FinanceEventError("event_type does not match the signed provider movement.");
  }
}

/** Serialize the capture-only schema-v2 event. The v1 serializer remains the
 * authority for shared fields and is not widened to accept version 2.
 */
export function serializeCaptureEventV2(
  input: CaptureEventInputV2,
  config: CurrencyExponentConfig = DEFAULT_CURRENCY_EXPONENTS,
): SerializedCaptureEventV2 {
  const event = plainRecord(input, "Event");
  if (event.schema_version !== 2) throw new FinanceEventError("schema_version must be 2.");
  const allowedEventKeys = new Set([
    "schema_version", "event_key", "event_type", "occurred_at", "source", "transaction", "allocations",
    "processor_components",
  ]);
  if (Object.keys(event).some((key) => !allowedEventKeys.has(key))) {
    throw new FinanceEventError("Event contains an unsupported field.");
  }
  const eventType = event.event_type;
  if (typeof eventType !== "string" || ![
    "processor.payment_received", "processor.refund_disbursed", "processor.dispute_withdrawal",
    "processor.dispute_reinstatement", "processor.transfer_sent", "processor.transfer_reversed",
    "processor.bank_payout", "processor.bank_payout_return", "processor.fee_disbursed",
    "processor.fee_refunded", "processor.application_fee_received", "processor.application_fee_refunded",
    "processor.zero_payment",
  ].includes(eventType)) {
    throw new FinanceEventError("event_type is not in the fixed processor movement catalog.");
  }

  const source = plainRecord(event.source, "source") as unknown as FinanceEventInput["source"];
  const components = serializeComponents(input.processor_components, source, config);
  const feeBasis = input.transaction?.fee_basis;
  const legacyFeeBasis = feeBasis === "componentized" ? "unknown" : feeBasis;
  const legacyInput = {
    schema_version: 1,
    event_key: input.event_key,
    event_type: input.event_type,
    occurred_at: input.occurred_at,
    source: input.source,
    transaction: { ...input.transaction, fee_basis: legacyFeeBasis },
    allocations: input.allocations,
  } as unknown as FinanceEventInput;
  const serializedV1 = serializeFinanceEvent(legacyInput, config);
  const transaction = {
    ...serializedV1.transaction,
    fee_basis: feeBasis,
  } as SerializedCaptureEventV2["transaction"];
  const output: SerializedCaptureEventV2 = {
    ...serializedV1,
    schema_version: 2,
    event_key: serializedV1.event_key,
    event_type: eventType as CaptureMovementEventType,
    occurred_at: serializedV1.occurred_at,
    source: serializedV1.source,
    transaction,
    allocations: serializedV1.allocations,
    processor_components: components,
  };
  assertCanonicalMovement(input, components, transaction);

  // Keep the v2 boundary JSON-safe, including component values and arrays.
  JSON.stringify(output, (_key, value: unknown) => {
    if (typeof value === "bigint") throw new FinanceEventError("Serialized capture events cannot contain bigint values.");
    return value;
  });
  return output;
}

export type CaptureEventJson = FinanceJsonValue;
