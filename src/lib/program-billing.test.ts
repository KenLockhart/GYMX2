import { describe, expect, it } from "vitest";
import type Stripe from "stripe";
import {
  parseProgramCheckoutAttempt,
  programCheckoutMode,
  programSellerFee,
  safeStripeCheckoutUrl,
  stripeProductDescription,
  validateProgramCheckoutSession,
  validateProgramPaidInvoice,
  validateProgramPaymentIntent,
  validateProgramSubscription,
  type ProgramCheckoutAttempt,
} from "./program-billing";

const ids = {
  attempt: "11111111-1111-4111-8111-111111111111",
  program: "22222222-2222-4222-8222-222222222222",
  member: "33333333-3333-4333-8333-333333333333",
  seller: "44444444-4444-4444-8444-444444444444",
};
const connected = "acct_coach123";
const merchant = "acct_platform123";
const createdAt = "2026-12-01T12:00:00.000Z";
const priceCents = 1275;

function makeRow(options: {
  pricingMode?: "one_time" | "monthly";
  platformOwned?: boolean;
  status?: string;
} = {}) {
  const pricingMode = options.pricingMode ?? "one_time";
  const platformOwned = options.platformOwned ?? false;
  const connectedAccountId = platformOwned ? null : connected;
  const fee = programSellerFee(priceCents, platformOwned);
  const checkoutMode = programCheckoutMode(pricingMode);
  const metadata = {
    kind: pricingMode === "monthly" ? "program_subscription" : "program_purchase",
    attempt_id: ids.attempt,
    program_id: ids.program,
    member_id: ids.member,
    seller_id: ids.seller,
    offer_revision: "3",
    price_cents: String(priceCents),
    currency: "usd",
    merchant_account_id: merchant,
    connected_account_id: connectedAccountId ?? "",
  };
  const priceData = {
    currency: "usd",
    unit_amount: priceCents,
    product_data: {
      name: "Strength Foundations",
      description: "Build confidence under the bar.",
    },
    ...(pricingMode === "monthly" ? { recurring: { interval: "month" } } : {}),
  };
  const checkoutRequest = {
    mode: checkoutMode,
    client_reference_id: ids.member,
    line_items: [{ quantity: 1, price_data: priceData }],
    success_url: `https://gymx2.com/programs/${ids.program}?checkout=return&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `https://gymx2.com/programs/${ids.program}?checkout=cancelled`,
    allow_promotion_codes: false,
    metadata,
    ...(pricingMode === "monthly"
      ? {
          subscription_data: {
            metadata,
            ...(connectedAccountId
              ? {
                  application_fee_percent: fee.percent,
                  transfer_data: { destination: connectedAccountId },
                }
              : {}),
          },
        }
      : {
          customer_creation: "always",
          payment_intent_data: {
            metadata,
            ...(connectedAccountId
              ? {
                  application_fee_amount: fee.cents,
                  transfer_data: { destination: connectedAccountId },
                }
              : {}),
          },
        }),
  };
  const row = {
    id: ids.attempt,
    program_id: ids.program,
    member_id: ids.member,
    seller_id: ids.seller,
    program_title_snapshot: "Strength Foundations",
    program_description_snapshot: "Build confidence under the bar.",
    platform_owned: platformOwned,
    pricing_mode: pricingMode,
    offer_revision: 3,
    price_cents: priceCents,
    currency: "usd",
    merchant_account_id: merchant,
    connected_account_id: connectedAccountId,
    livemode: false,
    seller_fee_percent: fee.percent,
    seller_fee_cents: fee.cents,
    provider_request_snapshot: {
      attempt_id: ids.attempt,
      program_id: ids.program,
      member_id: ids.member,
      seller_id: ids.seller,
      title: "Strength Foundations",
      description: "Build confidence under the bar.",
      pricing_mode: pricingMode,
      checkout_mode: checkoutMode,
      offer_revision: 3,
      price_cents: priceCents,
      currency: "usd",
      merchant_account_id: merchant,
      connected_account_id: connectedAccountId,
      livemode: false,
      seller_fee_percent: fee.percent,
      seller_fee_cents: fee.cents,
      idempotency_key: `program-checkout-${ids.attempt}`,
      created_before_provider_request: createdAt,
      checkout_request: checkoutRequest,
    },
    creator_request_key: "55555555-5555-4555-8555-555555555555",
    status: options.status ?? "creating",
    idempotency_key: `program-checkout-${ids.attempt}`,
    stripe_session_id: null,
    stripe_payment_intent_id: null,
    stripe_invoice_id: null,
    stripe_subscription_id: null,
    stripe_customer_id: null,
    paid_through: null,
    subscription_state: null,
    cancel_at_period_end: false,
    created_at: createdAt,
  };
  return { row, metadata, connectedAccountId, fee };
}

function parse(options: Parameters<typeof makeRow>[0] = {}) {
  const fixture = makeRow(options);
  const attempt = parseProgramCheckoutAttempt(fixture.row);
  if (!attempt) throw new Error("Test fixture did not parse");
  return { ...fixture, attempt };
}

function validSession(attempt: ProgramCheckoutAttempt, metadata: Record<string, string>) {
  return {
    id: "cs_test_session",
    mode: attempt.checkoutMode,
    status: "open",
    payment_status: "unpaid",
    amount_subtotal: attempt.priceCents,
    amount_total: attempt.priceCents,
    currency: "usd",
    livemode: false,
    allow_promotion_codes: false,
    automatic_tax: { enabled: false },
    discounts: [],
    client_reference_id: attempt.memberId,
    metadata,
    customer: null,
    payment_intent: null,
    subscription: null,
    total_details: { amount_tax: 0, amount_discount: 0, amount_shipping: 0 },
    url: "https://checkout.stripe.com/c/pay/cs_test_session#opaque-fragment",
  };
}

describe("program billing snapshots and provider proof", () => {
  it("enforces paid amount bounds, checkout mode and Connect fee rounding", () => {
    expect(programCheckoutMode("one_time")).toBe("payment");
    expect(programCheckoutMode("monthly")).toBe("subscription");
    expect(programSellerFee(1001, false)).toEqual({ percent: 10, cents: 100 });
    expect(programSellerFee(1000, true)).toEqual({ percent: 0, cents: 0 });
  });

  it("accepts an exact frozen one-time coach request and platform-owned monthly request", () => {
    expect(parseProgramCheckoutAttempt(makeRow().row)).not.toBeNull();
    expect(
      parseProgramCheckoutAttempt(
        makeRow({ pricingMode: "monthly", platformOwned: true }).row,
      ),
    ).not.toBeNull();
  });

  it("rejects altered identity, amount, account, mode, fee, or extra checkout options", () => {
    const { row } = makeRow();
    const wrongAmount = structuredClone(row);
    wrongAmount.provider_request_snapshot.checkout_request.line_items[0].price_data.unit_amount = 500;
    const wrongFee = structuredClone(row);
    const wrongFeeRequest = wrongFee.provider_request_snapshot.checkout_request as Record<string, unknown>;
    const paymentIntentData = wrongFeeRequest.payment_intent_data as Record<string, unknown>;
    paymentIntentData.application_fee_amount = Number(paymentIntentData.application_fee_amount) + 1;
    const wrongAccount = structuredClone(row);
    wrongAccount.provider_request_snapshot.merchant_account_id = "acct_other";
    const wrongMode = structuredClone(row);
    wrongMode.provider_request_snapshot.checkout_request.mode = "subscription";
    const extraDiscount = structuredClone(row);
    (extraDiscount.provider_request_snapshot.checkout_request as Record<string, unknown>).discounts = [];

    for (const invalid of [wrongAmount, wrongFee, wrongAccount, wrongMode, extraDiscount]) {
      expect(parseProgramCheckoutAttempt(invalid)).toBeNull();
    }
  });

  it("truncates product descriptions by Unicode characters and restricts checkout hosts", () => {
    expect(stripeProductDescription("💪".repeat(501))).toBe("💪".repeat(500));
    const opaque = "https://checkout.stripe.com/c/pay/session#keep-this-fragment";
    expect(safeStripeCheckoutUrl(opaque)).toBe(opaque);
    expect(safeStripeCheckoutUrl("https://evil-checkout.stripe.com/c/pay/x")).toBeNull();
    expect(safeStripeCheckoutUrl("http://checkout.stripe.com/c/pay/x")).toBeNull();
    expect(safeStripeCheckoutUrl("https://user@checkout.stripe.com/c/pay/x")).toBeNull();
  });

  it("checks the Checkout Session buyer, price, merchant metadata, mode and livemode", () => {
    const { attempt, metadata } = parse();
    const session = validSession(attempt, metadata);
    expect(validateProgramCheckoutSession(session, attempt)).toBe(true);
    expect(validateProgramCheckoutSession({ ...session, client_reference_id: ids.seller }, attempt)).toBe(false);
    expect(validateProgramCheckoutSession({ ...session, mode: "subscription" }, attempt)).toBe(false);
    expect(validateProgramCheckoutSession({ ...session, amount_total: 1276 }, attempt)).toBe(false);
    expect(validateProgramCheckoutSession({ ...session, livemode: true }, attempt)).toBe(false);
    expect(validateProgramCheckoutSession({ ...session, metadata: { ...metadata, merchant_account_id: "acct_other" } }, attempt)).toBe(false);
  });

  it("requires settled one-time payments to match customer and exact Connect split", () => {
    const { attempt, metadata, fee } = parse();
    const intent = {
      id: "pi_test_one_time",
      status: "succeeded",
      amount: priceCents,
      amount_received: priceCents,
      currency: "usd",
      livemode: false,
      customer: "cus_test_member",
      metadata,
      application_fee_amount: fee.cents,
      transfer_data: { destination: connected },
    };
    expect(validateProgramPaymentIntent(intent, attempt, "cus_test_member")).toBe(true);
    expect(validateProgramPaymentIntent({ ...intent, application_fee_amount: 1 }, attempt, "cus_test_member")).toBe(false);
    expect(validateProgramPaymentIntent({ ...intent, transfer_data: { destination: "acct_other" } }, attempt, "cus_test_member")).toBe(false);
    expect(validateProgramPaymentIntent({ ...intent, customer: "cus_other" }, attempt, "cus_test_member")).toBe(false);
  });

  it("matches monthly subscription scope and only grants the paid invoice period", () => {
    const { attempt, metadata, fee } = parse({ pricingMode: "monthly" });
    const itemProof = { subscriptionItemId: "si_test_monthly", priceId: "price_test_monthly", productId: "prod_test_monthly" };
    const recurringSession = {
      ...validSession(attempt, metadata),
      mode: "subscription",
      status: "complete",
      payment_status: "paid",
      payment_intent: null,
      subscription: "sub_test_monthly",
    };
    const renewedAttempt = {
      ...attempt,
      stripePaymentIntentId: "pi_previous_renewal",
      stripeInvoiceId: "in_previous_renewal",
      stripeSubscriptionId: "sub_test_monthly",
    };
    expect(validateProgramCheckoutSession(recurringSession, renewedAttempt)).toBe(true);
    const subscription = {
      id: "sub_test_monthly",
      customer: "cus_test_member",
      livemode: false,
      metadata,
      application_fee_percent: fee.percent,
      transfer_data: { destination: connected },
      status: "active",
      cancel_at_period_end: true,
      items: { has_more: false, data: [{
        id: itemProof.subscriptionItemId,
        quantity: 1,
        price: {
          id: itemProof.priceId,
          unit_amount: priceCents,
          currency: "usd",
          recurring: { interval: "month", interval_count: 1 },
          product: {
            id: itemProof.productId,
            name: "Strength Foundations",
            description: "Build confidence under the bar.",
          },
        },
      }] },
    };
    expect(validateProgramSubscription(subscription, attempt, "cus_test_member")).toBe(true);
    expect(validateProgramSubscription({ ...subscription, application_fee_percent: 0 }, attempt, "cus_test_member")).toBe(false);
    expect(validateProgramSubscription({
      ...subscription,
      status: "canceled",
      application_fee_percent: null,
      transfer_data: null,
    }, attempt, "cus_test_member")).toBe(true);
    const invoiceIntent = {
      id: "pi_test_monthly",
      status: "succeeded",
      amount: priceCents,
      amount_received: priceCents,
      currency: "usd",
      livemode: false,
      customer: "cus_test_member",
      metadata: {},
      application_fee_amount: fee.cents,
      transfer_data: { destination: connected },
    };
    expect(validateProgramPaymentIntent(invoiceIntent, attempt, "cus_test_member", true, true)).toBe(true);
    expect(validateProgramPaymentIntent(invoiceIntent, attempt, "cus_test_member")).toBe(false);

    const periodEnd = 1_798_000_000;
    const invoice = {
      object: "invoice",
      id: "in_test_paid",
      status: "paid",
      livemode: false,
      amount_paid: priceCents,
      amount_due: priceCents,
      amount_remaining: 0,
      amount_shipping: 0,
      total: priceCents,
      subtotal: priceCents,
      currency: "usd",
      billing_reason: "subscription_cycle",
      automatic_tax: {
        enabled: false,
        disabled_reason: null,
        liability: null,
        provider: null,
        status: null,
      },
      discounts: [],
      total_discount_amounts: null,
      total_pretax_credit_amounts: null,
      total_taxes: null,
      customer: "cus_test_member",
      payments: {
        object: "list",
        has_more: false,
        url: "/v1/invoices/in_test_paid/payments",
        data: [{
          id: "inpay_test_monthly",
          object: "invoice_payment",
          created: periodEnd - 30 * 24 * 60 * 60,
          invoice: "in_test_paid",
          is_default: true,
          status: "paid",
          amount_paid: priceCents,
          amount_requested: priceCents,
          currency: "usd",
          livemode: false,
          status_transitions: { canceled_at: null, paid_at: periodEnd - 1 },
          payment: { type: "payment_intent", payment_intent: "pi_test_monthly" },
        }],
      },
      parent: {
        type: "subscription_details",
        quote_details: null,
        subscription_details: { subscription: "sub_test_monthly", metadata: null },
      },
      lines: {
        object: "list",
        has_more: false,
        url: "/v1/invoices/in_test_paid/lines",
        data: [{
          id: "il_test_monthly",
          object: "line_item",
          quantity: 1,
          amount: priceCents,
          currency: "usd",
          description: "Strength Foundations",
          discountable: true,
          invoice: "in_test_paid",
          livemode: false,
          metadata: {},
          subscription: "sub_test_monthly",
          parent: {
            type: "subscription_item_details",
            invoice_item_details: null,
            subscription_item_details: {
              invoice_item: null,
              subscription: "sub_test_monthly",
              subscription_item: itemProof.subscriptionItemId,
              proration: false,
              proration_details: null,
            },
          },
          pricing: {
            type: "price_details",
            unit_amount_decimal: String(priceCents),
            price_details: { price: itemProof.priceId, product: itemProof.productId },
          },
          discount_amounts: null,
          discounts: [],
          taxes: null,
          pretax_credit_amounts: null,
          period: { start: periodEnd - 30 * 24 * 60 * 60, end: periodEnd },
        }],
      },
    } satisfies Pick<Stripe.Invoice,
      | "id"
      | "object"
      | "status"
      | "livemode"
      | "amount_paid"
      | "amount_due"
      | "amount_remaining"
      | "amount_shipping"
      | "total"
      | "subtotal"
      | "currency"
      | "billing_reason"
      | "automatic_tax"
      | "discounts"
      | "total_discount_amounts"
      | "total_pretax_credit_amounts"
      | "total_taxes"
      | "customer"
      | "payments"
      | "parent"
      | "lines"
    >;
    expect(
      validateProgramPaidInvoice(invoice, attempt, "cus_test_member", "sub_test_monthly", itemProof),
    ).toEqual({
      paymentIntentId: "pi_test_monthly",
      paidThrough: new Date(periodEnd * 1000).toISOString(),
    });
    expect(
      validateProgramPaidInvoice(invoice, renewedAttempt, "cus_test_member", "sub_test_monthly", itemProof),
    ).not.toBeNull();
    expect(
      validateProgramPaidInvoice({ ...invoice, amount_paid: priceCents + 1 }, attempt, "cus_test_member", "sub_test_monthly", itemProof),
    ).toBeNull();
    expect(
      validateProgramPaidInvoice({ ...invoice, customer: "cus_other" }, attempt, "cus_test_member", "sub_test_monthly", itemProof),
    ).toBeNull();
    expect(validateProgramPaidInvoice({ ...invoice, total_taxes: [{
      amount: 1,
      tax_behavior: "exclusive",
      tax_rate_details: null,
      taxability_reason: "standard_rated",
      taxable_amount: priceCents,
      type: "tax_rate_details",
    }] }, attempt, "cus_test_member", "sub_test_monthly", itemProof)).toBeNull();
    expect(validateProgramPaidInvoice({ ...invoice, total_discount_amounts: [{
      amount: 1,
      discount: "di_synthetic123",
    }] }, attempt, "cus_test_member", "sub_test_monthly", itemProof)).toBeNull();
    expect(validateProgramPaidInvoice({ ...invoice, total_pretax_credit_amounts: [{
      amount: 1,
      type: "credit_balance_transaction",
    }] }, attempt, "cus_test_member", "sub_test_monthly", itemProof)).toBeNull();
  });
});
