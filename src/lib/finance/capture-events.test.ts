import { describe, expect, it } from "vitest";
import { moneyFromMinorUnits } from "./money";
import { FinanceEventError, serializeFinanceEvent } from "./events";
import {
  serializeCaptureEventV2,
  type CaptureEventInputV2,
  type CaptureProcessorComponentInput,
  type CaptureMovementEventType,
} from "./capture-events";

const accountId = "acct_synthetic123";
const balanceTransactionId = "txn_synthetic123";
const eventKey = `stripe:${accountId}:test:balance_transaction:${balanceTransactionId}`;
const ZERO_MINOR_UNITS = BigInt(0);

function component(
  kind: CaptureProcessorComponentInput["kind"],
  amount: string | null,
  options: Readonly<{
    componentId?: string;
    currency?: string;
    basis?: CaptureProcessorComponentInput["basis"];
    balanceTransactionId?: string | null;
  }> = {},
): CaptureProcessorComponentInput {
  const currency = options.currency ?? "USD";
  return {
    component_id: options.componentId ?? kind,
    kind,
    amount_minor: amount === null ? null : moneyFromMinorUnits(currency, amount, { USD: 2, CAD: 2, EUR: 2, KWD: 3 }),
    currency_code: currency,
    provider_balance_transaction_id: options.balanceTransactionId === undefined
      ? balanceTransactionId
      : options.balanceTransactionId,
    basis: options.basis ?? "actual",
  };
}

function movement(
  options: Readonly<{
    type?: CaptureMovementEventType;
    principal?: string;
    fee?: string | null;
    net?: string;
    gross?: string;
    currency?: string;
    feeCurrency?: string;
    feeBasis?: CaptureEventInputV2["transaction"]["fee_basis"];
    components?: readonly CaptureProcessorComponentInput[];
  }> = {},
): CaptureEventInputV2 {
  const currency = options.currency ?? "USD";
  const principal = options.principal ?? "10000";
  const fee = options.fee === undefined ? "175" : options.fee;
  const net = options.net ?? (BigInt(principal) - BigInt(fee ?? "0")).toString();
  const gross = options.gross ?? (BigInt(principal) === ZERO_MINOR_UNITS ? (BigInt(net) < ZERO_MINOR_UNITS ? -BigInt(net) : BigInt(net)).toString() : (BigInt(principal) < ZERO_MINOR_UNITS ? -BigInt(principal) : BigInt(principal)).toString());
  const feeBasis = options.feeBasis ?? "componentized";
  const components = options.components ?? [
    component("principal", principal, { currency }),
    component("fee", fee, {
      currency: options.feeCurrency ?? currency,
      basis: fee === null ? "unknown" : "actual",
    }),
    component("net", net, { currency }),
  ];

  return {
    schema_version: 2,
    event_key: eventKey,
    event_type: options.type ?? "processor.payment_received",
    occurred_at: "2026-12-14T16:00:00.000Z",
    source: {
      provider: "stripe",
      account_id: accountId,
      livemode: false,
      record_kind: "balance_transaction",
      record_id: balanceTransactionId,
      references: { balance_transaction_id: balanceTransactionId },
    },
    transaction: {
      currency_code: currency,
      gross_amount_minor: moneyFromMinorUnits(currency, gross, { USD: 2, CAD: 2, EUR: 2, KWD: 3 }),
      processing_fee_minor: feeBasis === "actual" || feeBasis === "estimated"
        ? moneyFromMinorUnits(currency, fee ?? "0", { USD: 2, CAD: 2, EUR: 2, KWD: 3 })
        : null,
      fee_basis: feeBasis,
    },
    allocations: [{
      allocation_type: "other",
      amount_minor: moneyFromMinorUnits(currency, gross, { USD: 2, CAD: 2, EUR: 2, KWD: 3 }),
    }],
    processor_components: components,
  };
}

describe("schema-v2 capture event serialization", () => {
  it("writes top-level signed processor components as exact decimal strings", () => {
    const result = serializeCaptureEventV2(movement());

    expect(result.schema_version).toBe(2);
    expect(result.transaction).toMatchObject({ fee_basis: "componentized", processing_fee_minor: null });
    expect(result.processor_components).toEqual([
      {
        component_id: "principal",
        kind: "principal",
        amount_minor: "10000",
        currency_code: "USD",
        provider_balance_transaction_id: balanceTransactionId,
        basis: "actual",
      },
      {
        component_id: "fee",
        kind: "fee",
        amount_minor: "175",
        currency_code: "USD",
        provider_balance_transaction_id: balanceTransactionId,
        basis: "actual",
      },
      {
        component_id: "net",
        kind: "net",
        amount_minor: "9825",
        currency_code: "USD",
        provider_balance_transaction_id: balanceTransactionId,
        basis: "actual",
      },
    ]);
    expect(result.transaction).not.toHaveProperty("processor_components");
    expect(JSON.parse(JSON.stringify(result)).processor_components[1].amount_minor).toBe("175");
  });

  it("canonicalizes component order so equivalent provider evidence has stable serialization", () => {
    const input = movement();
    const shuffled = { ...input, processor_components: [...input.processor_components].reverse() };

    expect(serializeCaptureEventV2(shuffled)).toEqual(serializeCaptureEventV2(input));
  });

  it.each([
    ["processor.refund_disbursed", "-1000", "0", "-1000", "1000"],
    ["processor.dispute_withdrawal", "-2000", "0", "-2000", "2000"],
    ["processor.dispute_reinstatement", "2000", "0", "2000", "2000"],
    ["processor.transfer_sent", "-3000", "0", "-3000", "3000"],
    ["processor.transfer_reversed", "3000", "0", "3000", "3000"],
    ["processor.bank_payout", "-4000", "0", "-4000", "4000"],
    ["processor.bank_payout_return", "4000", "0", "4000", "4000"],
  ] as const)("keeps %s movement type fixed to signed principal and gross absolute principal", (type, principal, fee, net, gross) => {
    const input = movement({ type, principal, fee, net, gross });

    expect(serializeCaptureEventV2(input).transaction.gross_amount_minor).toBe(gross);
  });

  it("uses absolute net as gross for a fee-only debit and preserves a negative fee credit", () => {
    const input = movement({
      type: "processor.fee_disbursed",
      principal: "0",
      fee: "125",
      net: "-125",
      gross: "125",
    });
    const credit = movement({
      type: "processor.fee_refunded",
      principal: "0",
      fee: "-125",
      net: "125",
      gross: "125",
      feeBasis: "componentized",
    });

    expect(serializeCaptureEventV2(input).transaction.gross_amount_minor).toBe("125");
    const serializedCredit = serializeCaptureEventV2(credit);
    expect(serializedCredit.transaction.fee_basis).toBe("componentized");
    expect(serializedCredit.transaction.processing_fee_minor).toBeNull();
    expect(serializedCredit.processor_components.find((item) => item.kind === "fee")?.amount_minor).toBe("-125");
  });

  it("treats received and refunded application fees as signed principal, never as processor fees", () => {
    const received = serializeCaptureEventV2(movement({
      type: "processor.application_fee_received",
      principal: "1200",
      fee: "0",
      net: "1200",
      gross: "1200",
    }));
    const refunded = serializeCaptureEventV2(movement({
      type: "processor.application_fee_refunded",
      principal: "-450",
      fee: "0",
      net: "-450",
      gross: "450",
    }));

    expect(received.transaction.gross_amount_minor).toBe("1200");
    expect(received.processor_components.find((item) => item.kind === "principal")?.amount_minor).toBe("1200");
    expect(received.processor_components.find((item) => item.kind === "fee")?.amount_minor).toBe("0");
    expect(refunded.transaction.gross_amount_minor).toBe("450");
    expect(refunded.processor_components.find((item) => item.kind === "principal")?.amount_minor).toBe("-450");
    expect(refunded.processor_components.find((item) => item.kind === "fee")?.amount_minor).toBe("0");
    expect(() => serializeCaptureEventV2(movement({ type: "processor.application_fee_received", principal: "-450", fee: "0", net: "-450", gross: "450" }))).toThrow(/event_type does not match/);
  });

  it("keeps each component currency independent and holds arithmetic across FX currencies", () => {
    const config = { USD: 2, CAD: 2, EUR: 2 } as const;
    const input = movement({
      type: "processor.payment_received",
      principal: "10000",
      fee: "700",
      net: "9950",
      gross: "10000",
      currency: "CAD",
      feeCurrency: "EUR",
      feeBasis: "componentized",
      components: [
        component("principal", "10000", { currency: "CAD" }),
        component("fee", "700", { currency: "EUR" }),
        component("net", "9950", { currency: "CAD" }),
      ],
    });
    const result = serializeCaptureEventV2(input, config);
    expect(result.transaction.currency_code).toBe("CAD");
    expect(result.processor_components.find((item) => item.kind === "fee")).toMatchObject({
      amount_minor: "700",
      currency_code: "EUR",
    });
    expect(result.transaction.processing_fee_minor).toBeNull();
  });

  it("preserves an unknown fee component without serializing a fake zero", () => {
    const input = movement({ fee: null, net: "9000", feeBasis: "componentized" });
    const result = serializeCaptureEventV2(input);

    expect(result.transaction.fee_basis).toBe("componentized");
    expect(result.transaction.processing_fee_minor).toBeNull();
    expect(result.processor_components.find((item) => item.kind === "fee")).toMatchObject({
      amount_minor: null,
      basis: "unknown",
    });
  });

  it("preserves independently evidenced and unknown fee components without coercion", () => {
    const input = movement({
      fee: null,
      net: "9000",
      feeBasis: "componentized",
      components: [
        component("principal", "10000"),
        component("fee", "250", { componentId: "fee:known" }),
        component("fee", null, { componentId: "fee:unknown", basis: "unknown" }),
        component("net", "9000"),
      ],
    });

    const result = serializeCaptureEventV2(input);
    expect(result.processor_components.filter((item) => item.kind === "fee")).toMatchObject([
      { component_id: "fee:known", amount_minor: "250", basis: "actual" },
      { component_id: "fee:unknown", amount_minor: null, basis: "unknown" },
    ]);
  });

  it("does not use the legacy scalar for a known nonzero v2 movement fee", () => {
    expect(() => serializeCaptureEventV2(movement({ feeBasis: "actual" }))).toThrow(/scalar fee null/);
  });

  it("serializes zero-paid invoice facts with known discount/tax and no invented movement", () => {
    const input: CaptureEventInputV2 = {
      schema_version: 2,
      event_key: "stripe:acct_synthetic123:test:zero_payment:in_synthetic123",
      event_type: "processor.zero_payment",
      occurred_at: "2026-12-14T16:00:00.000Z",
      source: {
        provider: "stripe",
        account_id: accountId,
        livemode: false,
        record_kind: "invoice",
        record_id: "in_synthetic123",
        references: { invoice_id: "in_synthetic123" },
      },
      transaction: {
        invoice_id: "in_synthetic123",
        currency_code: "USD",
        gross_amount_minor: moneyFromMinorUnits("USD", "0"),
        discount_amount_minor: moneyFromMinorUnits("USD", "1000"),
        tax_amount_minor: moneyFromMinorUnits("USD", "0"),
        processing_fee_minor: null,
        fee_basis: "unknown",
      },
      allocations: [],
      processor_components: [],
    };

    const result = serializeCaptureEventV2(input);
    expect(result.transaction.gross_amount_minor).toBe("0");
    expect(result.transaction.invoice_id).toBe("in_synthetic123");
    expect(result.transaction.discount_amount_minor).toBe("1000");
    expect(result.transaction.tax_amount_minor).toBe("0");
    expect(result.processor_components).toEqual([]);
    expect(result.allocations).toEqual([]);
  });

  it("rejects a zero fact unless flat, source, and source-reference invoice IDs agree", () => {
    const base: CaptureEventInputV2 = {
      schema_version: 2,
      event_key: "stripe:acct_synthetic123:test:zero_payment:in_synthetic123",
      event_type: "processor.zero_payment",
      occurred_at: "2026-12-14T16:00:00.000Z",
      source: {
        provider: "stripe",
        account_id: accountId,
        livemode: false,
        record_kind: "invoice",
        record_id: "in_synthetic123",
        references: { invoice_id: "in_synthetic123" },
      },
      transaction: {
        invoice_id: "in_synthetic123",
        currency_code: "USD",
        gross_amount_minor: moneyFromMinorUnits("USD", "0"),
        processing_fee_minor: null,
        fee_basis: "unknown",
      },
      allocations: [],
      processor_components: [],
    };

    expect(() => serializeCaptureEventV2({
      ...base,
      transaction: { ...base.transaction, invoice_id: "in_other123" },
    })).toThrow(/matching flat and source invoice identities/);
  });

  it("rejects missing provider references, unknown amounts, duplicate IDs, and unsupported v2 fields", () => {
    const base = movement();
    const noReference = { ...base, processor_components: base.processor_components.map((item) => ({
      ...item,
      provider_balance_transaction_id: null,
    })) };
    const unknownWithAmount = { ...base, processor_components: base.processor_components.map((item) =>
      item.kind === "fee" ? { ...item, basis: "unknown" as const } : item,
    ) };
    const duplicate = { ...base, processor_components: [...base.processor_components, base.processor_components[0]] };

    expect(() => serializeCaptureEventV2(noReference)).toThrow(/actual evidence requires an amount and matching balance transaction/);
    expect(() => serializeCaptureEventV2(unknownWithAmount)).toThrow(/unknown evidence must not include an amount/);
    expect(() => serializeCaptureEventV2(duplicate)).toThrow(/component IDs must be unique/);
    expect(() => serializeCaptureEventV2({ ...base, processor_components: undefined } as unknown as CaptureEventInputV2)).toThrow(/must be an array/);
    expect(() => serializeCaptureEventV2({ ...base, private_payload: "x" } as unknown as CaptureEventInputV2)).toThrow(/unsupported field/);
  });

  it("rejects wrong movement aliases, wrong principal gross, and inconsistent component arithmetic", () => {
    const base = movement();
    expect(() => serializeCaptureEventV2({ ...base, event_type: "processor.refund_disbursed" })).toThrow(/event_type does not match/);
    expect(() => serializeCaptureEventV2(movement({ gross: "9999" }))).toThrow(/gross and currency/);
    expect(() => serializeCaptureEventV2(movement({ net: "9000" }))).toThrow(/principal minus fee equals net/);
  });

  it("keeps v1 schema validation strict and rejects a v1 payload passed to the v2 serializer", () => {
    const v1Input = {
      schema_version: 1 as const,
      event_key: "stripe:acct_synthetic123:charge:ch_synthetic123",
      event_type: "payment.succeeded",
      occurred_at: "2026-12-14T16:00:00.000Z",
      source: {
        provider: "stripe",
        account_id: accountId,
        livemode: false,
        record_kind: "charge",
        record_id: "ch_synthetic123",
      },
      transaction: {
        currency_code: "USD",
        gross_amount_minor: moneyFromMinorUnits("USD", "1"),
        processing_fee_minor: null,
        fee_basis: "unknown" as const,
      },
      allocations: [{ allocation_type: "other" as const, amount_minor: moneyFromMinorUnits("USD", "1") }],
    };

    expect(serializeFinanceEvent(v1Input).schema_version).toBe(1);
    expect(() => serializeCaptureEventV2(v1Input as unknown as CaptureEventInputV2)).toThrow(FinanceEventError);
  });
});
