import { describe, expect, it } from "vitest";
import { moneyFromMinorUnits } from "./money";
import {
  FinanceEventError,
  serializeFinanceEvent,
  type FinanceEventInput,
} from "./events";

function paymentEvent(): FinanceEventInput {
  const gross = moneyFromMinorUnits("USD", "9500");
  return {
    schema_version: 1,
    event_key: "stripe:acct_123:charge:ch_123",
    event_type: "payment.succeeded",
    occurred_at: "2026-12-10T00:00:00.000001Z",
    source: {
      provider: "stripe",
      account_id: "acct_123",
      livemode: false,
      record_kind: "charge",
      record_id: "ch_123",
      references: { payment_intent_id: "pi_123" },
    },
    transaction: {
      currency_code: "usd",
      gross_amount_minor: gross,
      discount_amount_minor: moneyFromMinorUnits("USD", "500"),
      promotional_adjustment_minor: null,
      tax_amount_minor: moneyFromMinorUnits("USD", "700"),
      shipping_amount_minor: moneyFromMinorUnits("USD", "300"),
      processing_fee_minor: null,
      fee_basis: "unknown",
      references: { settlement_reference: ["set_b", "set_a", "set_a"] },
    },
    allocations: [{ allocation_type: "platform_revenue", amount_minor: gross }],
  };
}

describe("finance event serialization", () => {
  it("serializes money as decimal strings and keeps descriptive amounts independent of gross allocations", () => {
    const serialized = serializeFinanceEvent(paymentEvent());

    expect(serialized).toMatchObject({
      schema_version: 1,
      source: { provider: "stripe", references: { payment_intent_id: "pi_123" } },
      transaction: {
        currency_code: "USD",
        gross_amount_minor: "9500",
        discount_amount_minor: "500",
        promotional_adjustment_minor: null,
        tax_amount_minor: "700",
        shipping_amount_minor: "300",
        processing_fee_minor: null,
        fee_basis: "unknown",
        references: { settlement_reference: ["set_a", "set_b"] },
      },
      allocations: [{ allocation_type: "platform_revenue", amount_minor: "9500", source_reference: null }],
    });
    expect(typeof serialized.transaction.gross_amount_minor).toBe("string");
    expect(JSON.parse(JSON.stringify(serialized)).allocations[0].amount_minor).toBe("9500");
  });

  it("enforces the complete event, source, transaction, reference, and allocation allowlists", () => {
    const input = paymentEvent();
    expect(() => serializeFinanceEvent({ ...input, unapproved: true } as FinanceEventInput)).toThrow(/unsupported field/);
    expect(() => serializeFinanceEvent({
      ...input,
      transaction: { ...input.transaction, invented_field: "x" },
    } as FinanceEventInput)).toThrow(/unsupported field/);
    expect(() => serializeFinanceEvent({
      ...input,
      source: { ...input.source, references: { payment_intent_id: "pi_123", private_payload: "x" } },
    } as FinanceEventInput)).toThrow(/unsupported reference/);
    expect(() => serializeFinanceEvent({
      ...input,
      allocations: [{ ...input.allocations[0], amount_minor: input.allocations[0].amount_minor, hidden: "x" }],
    } as unknown as FinanceEventInput)).toThrow(/unsupported field/);
  });

  it("requires unknown fees to be null and actual or estimated fees to be known", () => {
    const input = paymentEvent();
    expect(() => serializeFinanceEvent({
      ...input,
      transaction: {
        ...input.transaction,
        processing_fee_minor: moneyFromMinorUnits("USD", "0"),
      },
    })).toThrow(/fee_basis and processing_fee_minor disagree/);
    expect(() => serializeFinanceEvent({
      ...input,
      transaction: { ...input.transaction, fee_basis: "actual", processing_fee_minor: null },
    })).toThrow(/fee_basis and processing_fee_minor disagree/);
  });

  it("rejects nonpositive allocations, mismatched totals, and a fee allocation not backed by the fee metadata", () => {
    const input = paymentEvent();
    expect(() => serializeFinanceEvent({
      ...input,
      allocations: [{ allocation_type: "platform_revenue", amount_minor: moneyFromMinorUnits("USD", "9499") }],
    })).toThrow(/sum exactly/);
    expect(() => serializeFinanceEvent({
      ...input,
      allocations: [{ allocation_type: "platform_revenue", amount_minor: moneyFromMinorUnits("USD", "0") }],
    })).toThrow(/must be positive/);
    expect(() => serializeFinanceEvent({
      ...input,
      transaction: {
        ...input.transaction,
        processing_fee_minor: moneyFromMinorUnits("USD", "100"),
        fee_basis: "actual",
      },
      allocations: [
        { allocation_type: "platform_revenue", amount_minor: moneyFromMinorUnits("USD", "9400") },
        { allocation_type: "processing_fee", amount_minor: moneyFromMinorUnits("USD", "100") },
      ],
    })).not.toThrow();
    expect(() => serializeFinanceEvent({
      ...input,
      transaction: {
        ...input.transaction,
        processing_fee_minor: moneyFromMinorUnits("USD", "101"),
        fee_basis: "estimated",
      },
      allocations: [
        { allocation_type: "platform_revenue", amount_minor: moneyFromMinorUnits("USD", "9400") },
        { allocation_type: "processing_fee", amount_minor: moneyFromMinorUnits("USD", "100") },
      ],
    })).toThrow(/must equal the known processing fee/);
  });

  it("rejects invalid timestamps and transaction currencies that disagree with Money", () => {
    const input = paymentEvent();
    const currencyConfig = { USD: 2, CAD: 2 } as const;
    expect(() => serializeFinanceEvent({ ...input, occurred_at: `${input.occurred_at}\u2028` })).toThrow(FinanceEventError);
    expect(() => serializeFinanceEvent({
      ...input,
      transaction: { ...input.transaction, currency_code: "CAD" },
    }, currencyConfig)).toThrow(/Gross must use the transaction currency/);
  });

  it("uses only explicitly configured currency exponents and preserves string minor units", () => {
    const config = { USD: 2, KWD: 3 } as const;
    const input = paymentEvent();
    const gross = moneyFromMinorUnits("KWD", "9007199254740993", config);
    const kwdEvent: FinanceEventInput = {
      ...input,
      transaction: {
        currency_code: "kwd",
        gross_amount_minor: gross,
        processing_fee_minor: null,
        fee_basis: "unknown",
      },
      allocations: [{ allocation_type: "other", amount_minor: gross }],
    };

    expect(serializeFinanceEvent(kwdEvent, config).transaction).toMatchObject({
      currency_code: "KWD",
      gross_amount_minor: "9007199254740993",
    });
    expect(() => serializeFinanceEvent(kwdEvent)).toThrow(/no approved minor-unit exponent/);
  });
});
