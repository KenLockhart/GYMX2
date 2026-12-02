import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import Stripe from "stripe";
import { asRecord, programSellerFee } from "./program-billing";
import {
  createProgramBillingService,
  type ProgramBillingDependencies,
  type RuntimeConfig,
} from "./program-billing-server";

const ids = {
  attempt: "11111111-1111-4111-8111-111111111111",
  program: "22222222-2222-4222-8222-222222222222",
  member: "33333333-3333-4333-8333-333333333333",
  seller: "44444444-4444-4444-8444-444444444444",
  request: "55555555-5555-4555-8555-555555555555",
};
const merchantId = "acct_platform123";
const connectedId = "acct_coach123";
const customerId = "cus_synthetic123";
const sessionId = "cs_test_synthetic123";
const paymentIntentId = "pi_test_synthetic123";
const subscriptionId = "sub_synthetic123";
const subscriptionItemId = "si_synthetic123";
const priceId = "price_synthetic123";
const productId = "prod_synthetic123";
const createdAt = "2026-12-01T12:00:00.000Z";
const priceCents = 1275;
const fee = programSellerFee(priceCents, false);

const metadata = {
  kind: "program_purchase",
  attempt_id: ids.attempt,
  program_id: ids.program,
  member_id: ids.member,
  seller_id: ids.seller,
  offer_revision: "3",
  price_cents: String(priceCents),
  currency: "usd",
  merchant_account_id: merchantId,
  connected_account_id: connectedId,
};
const checkoutRequest = {
  mode: "payment",
  client_reference_id: ids.member,
  line_items: [{
    quantity: 1,
    price_data: {
      currency: "usd",
      unit_amount: priceCents,
      product_data: { name: "Strength Foundations", description: "Build confidence under the bar." },
    },
  }],
  success_url: `https://gymx2.com/programs/${ids.program}?checkout=return&session_id={CHECKOUT_SESSION_ID}`,
  cancel_url: `https://gymx2.com/programs/${ids.program}?checkout=cancelled`,
  allow_promotion_codes: false,
  metadata,
  customer_creation: "always",
  payment_intent_data: {
    metadata,
    application_fee_amount: fee.cents,
    transfer_data: { destination: connectedId },
  },
};

function makeAttemptRow(options: {
  status?: string;
  createdAt?: string;
  sessionId?: string | null;
  paymentIntentId?: string | null;
  customerId?: string | null;
} = {}) {
  const row = {
    id: ids.attempt,
    program_id: ids.program,
    member_id: ids.member,
    seller_id: ids.seller,
    program_title_snapshot: "Strength Foundations",
    program_description_snapshot: "Build confidence under the bar.",
    platform_owned: false,
    pricing_mode: "one_time",
    offer_revision: 3,
    price_cents: priceCents,
    currency: "usd",
    merchant_account_id: merchantId,
    connected_account_id: connectedId,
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
      pricing_mode: "one_time",
      checkout_mode: "payment",
      offer_revision: 3,
      price_cents: priceCents,
      currency: "usd",
      merchant_account_id: merchantId,
      connected_account_id: connectedId,
      livemode: false,
      seller_fee_percent: fee.percent,
      seller_fee_cents: fee.cents,
      idempotency_key: `program-checkout-${ids.attempt}`,
      created_before_provider_request: options.createdAt ?? createdAt,
      checkout_request: checkoutRequest,
    },
    creator_request_key: ids.request,
    status: options.status ?? "creating",
    idempotency_key: `program-checkout-${ids.attempt}`,
    stripe_session_id: options.sessionId ?? null,
    stripe_payment_intent_id: options.paymentIntentId ?? null,
    stripe_invoice_id: null,
    stripe_subscription_id: null,
    stripe_customer_id: options.customerId ?? null,
    paid_through: null,
    subscription_state: null,
    cancel_at_period_end: false,
    created_at: options.createdAt ?? createdAt,
  };
  return row;
}

function validSession(overrides: Record<string, unknown> = {}) {
  return {
    id: sessionId,
    mode: "payment",
    status: "open",
    payment_status: "unpaid",
    amount_subtotal: priceCents,
    amount_total: priceCents,
    currency: "usd",
    livemode: false,
    allow_promotion_codes: false,
    automatic_tax: { enabled: false },
    discounts: [],
    client_reference_id: ids.member,
    metadata,
    customer: customerId,
    payment_intent: paymentIntentId,
    subscription: null,
    total_details: { amount_tax: 0, amount_discount: 0, amount_shipping: 0 },
    url: "https://checkout.stripe.com/c/pay/cs_test_synthetic123#opaque-fragment",
    ...overrides,
  };
}

function validIntent(overrides: Record<string, unknown> = {}) {
  return {
    id: paymentIntentId,
    status: "succeeded",
    amount: priceCents,
    amount_received: priceCents,
    currency: "usd",
    livemode: false,
    customer: customerId,
    metadata,
    application_fee_amount: fee.cents,
    transfer_data: { destination: connectedId },
    ...overrides,
  };
}

function makeMonthlyAttemptRow() {
  const oneTime = makeAttemptRow({
    status: "settled",
    sessionId,
    paymentIntentId: "pi_previous_renewal",
    customerId,
  });
  const monthlyMetadata = { ...metadata, kind: "program_subscription" };
  const monthlyRequest = {
    mode: "subscription",
    client_reference_id: ids.member,
    line_items: [{
      quantity: 1,
      price_data: {
        currency: "usd",
        unit_amount: priceCents,
        product_data: { name: "Strength Foundations", description: "Build confidence under the bar." },
        recurring: { interval: "month" },
      },
    }],
    success_url: checkoutRequest.success_url,
    cancel_url: checkoutRequest.cancel_url,
    allow_promotion_codes: false,
    metadata: monthlyMetadata,
    subscription_data: {
      metadata: monthlyMetadata,
      application_fee_percent: 10,
      transfer_data: { destination: connectedId },
    },
  };
  return {
    ...oneTime,
    pricing_mode: "monthly",
    provider_request_snapshot: {
      ...oneTime.provider_request_snapshot,
      pricing_mode: "monthly",
      checkout_mode: "subscription",
      checkout_request: monthlyRequest,
    },
    stripe_invoice_id: "in_previous_renewal",
    stripe_subscription_id: subscriptionId,
    subscription_state: "active",
  };
}

function monthlyMetadata() {
  return { ...metadata, kind: "program_subscription" };
}

function monthlySubscription(status = "active") {
  return {
    id: subscriptionId,
    customer: customerId,
    livemode: false,
    metadata: monthlyMetadata(),
    application_fee_percent: 10,
    transfer_data: { destination: connectedId },
    status,
    cancel_at_period_end: false,
    items: { has_more: false, data: [{
      id: subscriptionItemId,
      quantity: 1,
      price: {
        id: priceId,
        unit_amount: priceCents,
        currency: "usd",
        recurring: { interval: "month", interval_count: 1 },
        product: {
          id: productId,
          name: "Strength Foundations",
          description: "Build confidence under the bar.",
        },
      },
    }] },
  };
}

function monthlyInvoice(
  invoiceIdValue: string,
  paymentIntentIdValue: string,
  status: "paid" | "open" = "paid",
) {
  const paid = status === "paid";
  const end = 1_798_000_000;
  return {
    object: "invoice",
    id: invoiceIdValue,
    status,
    livemode: false,
    amount_paid: paid ? priceCents : 0,
    amount_due: priceCents,
    amount_remaining: paid ? 0 : priceCents,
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
    customer: customerId,
    payments: {
      object: "list",
      has_more: false,
      url: `/v1/invoices/${invoiceIdValue}/payments`,
      data: [{
        id: `inpay_${paymentIntentIdValue}`,
        object: "invoice_payment",
        created: end - 30 * 24 * 60 * 60,
        invoice: invoiceIdValue,
        is_default: true,
        status: paid ? "paid" : "open",
        amount_paid: paid ? priceCents : null,
        amount_requested: priceCents,
        currency: "usd",
        livemode: false,
        status_transitions: { canceled_at: null, paid_at: paid ? end - 1 : null },
        payment: { type: "payment_intent", payment_intent: paymentIntentIdValue },
      }],
    },
    parent: {
      quote_details: null,
      type: "subscription_details",
      subscription_details: { subscription: subscriptionId, metadata: monthlyMetadata() },
    },
    lines: {
      object: "list",
      has_more: false,
      url: `/v1/invoices/${invoiceIdValue}/lines`,
      data: [{
        id: "il_synthetic123",
        object: "line_item",
        quantity: 1,
        amount: priceCents,
        currency: "usd",
        description: "Strength Foundations",
        discountable: true,
        invoice: invoiceIdValue,
        livemode: false,
        metadata: monthlyMetadata(),
        subscription: subscriptionId,
        parent: {
          type: "subscription_item_details",
          invoice_item_details: null,
          subscription_item_details: {
            invoice_item: null,
            subscription: subscriptionId,
            subscription_item: subscriptionItemId,
            proration: false,
            proration_details: null,
          },
        },
        pricing: {
          type: "price_details",
          unit_amount_decimal: String(priceCents),
          price_details: { price: priceId, product: productId },
        },
        discount_amounts: null,
        discounts: [],
        taxes: null,
        pretax_credit_amounts: null,
        period: { start: end - 30 * 24 * 60 * 60, end },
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
}

function makeAdmin(options: {
  attempt?: Record<string, unknown> | null;
  reserve?: boolean;
  recordedPaymentIntents?: string[];
} = {}) {
  const riskReceipts: Record<string, unknown>[] = [];
  const rpc = vi.fn(async (name: string, args: Record<string, unknown> = {}) => {
    if (name === "hold_program_payment" && options.attempt) {
      const receipt = {
        stripe_event_id: args.target_event_id,
        attempt_id: args.target_attempt_id,
        event_type: args.target_event_type,
        stripe_session_id: args.target_session_id,
        stripe_payment_intent_id: args.target_payment_intent_id,
        stripe_subscription_id: args.target_subscription_id,
        stripe_customer_id: args.target_customer_id,
      };
      const existingReceipt = riskReceipts.find(
        (entry) => entry.stripe_event_id === args.target_event_id,
      );
      if (existingReceipt) {
        return {
          data: Object.entries(receipt).every(([key, value]) => existingReceipt[key] === value),
          error: null,
        };
      }
      options.attempt = {
        ...options.attempt,
        stripe_session_id: options.attempt.stripe_session_id ?? args.target_session_id,
        stripe_payment_intent_id: options.attempt.stripe_payment_intent_id ?? args.target_payment_intent_id,
        stripe_subscription_id: options.attempt.stripe_subscription_id ?? args.target_subscription_id,
        stripe_customer_id: options.attempt.stripe_customer_id ?? args.target_customer_id,
        status: "held",
      };
      riskReceipts.push(receipt);
    }
    return {
      data: name === "reserve_program_checkout"
        ? options.reserve === false ? [] : [options.attempt ?? makeAttemptRow()]
        : true,
      error: null,
    };
  });
  const from = vi.fn((table: string) => {
    const filters: Record<string, unknown> = {};
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { filters[key] = value; return query; },
      in: () => query,
      not: () => query,
      order: () => query,
      limit: () => query,
      maybeSingle: async () => {
        if (table === "programs") return {
          data: {
            id: ids.program,
            coach_id: ids.seller,
            title: "Strength Foundations",
            description: "Build confidence under the bar.",
            published: true,
            platform_owned: false,
            pricing_mode: "one_time",
            price_cents: priceCents,
          },
          error: null,
        };
        if (table === "payout_accounts") return {
          data: { stripe_account_id: connectedId, charges_enabled: true }, error: null,
        };
        if (
          table === "program_payment_records" &&
          options.attempt &&
          options.recordedPaymentIntents?.includes(String(filters.stripe_payment_intent_id))
        ) return { data: { attempt_id: options.attempt.id }, error: null };
        if (table === "program_billing_events") {
          return {
            data: riskReceipts.find((entry) => entry.stripe_event_id === filters.stripe_event_id) ?? null,
            error: null,
          };
        }
        if (
          table === "program_checkout_attempts" &&
          options.attempt &&
          Object.entries(filters).every(([key, value]) => options.attempt?.[key] === value)
        ) {
          return { data: options.attempt ?? makeAttemptRow(), error: null };
        }
        if (table === "program_access_grants") return { data: null, error: null };
        return { data: null, error: null };
      },
      then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
        Promise.resolve({
          data: table === "program_checkout_attempts" && options.attempt ? [options.attempt] : [],
          error: null,
        }).then(resolve, reject),
    };
    return query;
  });
  return { rpc, from };
}

function makeStripe(overrides: {
  session?: Record<string, unknown>;
  intent?: Record<string, unknown>;
  subscription?: Record<string, unknown>;
  invoice?: Record<string, unknown>;
  accountId?: string;
  livemode?: boolean;
  charge?: Record<string, unknown>;
} = {}) {
  const stripe = {
    accounts: {
      retrieve: vi.fn(async (id?: string) => id
        ? { id, charges_enabled: true }
        : { id: overrides.accountId ?? merchantId }),
    },
    balance: { retrieve: vi.fn(async () => ({ livemode: overrides.livemode ?? false })) },
    checkout: { sessions: {
      create: vi.fn(async () => validSession(overrides.session)),
      retrieve: vi.fn(async () => validSession(overrides.session)),
      list: vi.fn(async () => ({ data: [validSession(overrides.session)] })),
    } },
    paymentIntents: {
      retrieve: vi.fn(async () => validIntent(overrides.intent)),
    },
    subscriptions: {
      retrieve: vi.fn(async () => overrides.subscription),
      update: vi.fn(async (_id: string, values: Record<string, unknown>) =>
        overrides.subscription ? { ...overrides.subscription, ...values } : undefined),
      cancel: vi.fn(async () => overrides.subscription
        ? {
            ...overrides.subscription,
            status: "canceled",
            cancel_at_period_end: false,
            application_fee_percent: null,
            transfer_data: null,
          }
        : undefined),
    },
    invoices: { retrieve: vi.fn(async () => overrides.invoice) },
    invoicePayments: {
      list: vi.fn(async (params?: { payment?: { payment_intent?: string } }) => {
        const invoice = asRecord(overrides.invoice);
        const paymentList = asRecord(invoice?.payments);
        const rows = Array.isArray(paymentList?.data) ? paymentList.data : [];
        return {
          has_more: false,
          data: rows
            .filter((entry) => {
              const payment = asRecord(asRecord(entry)?.payment);
              return payment?.payment_intent === params?.payment?.payment_intent;
            })
            .map((entry) => ({
              ...(asRecord(entry) ?? {}),
              id: "inpay_synthetic123",
              invoice: invoice?.id,
            })),
        };
      }),
    },
    charges: { retrieve: vi.fn(async () => ({
      id: "ch_synthetic",
      payment_intent: paymentIntentId,
      amount: priceCents,
      amount_refunded: 0,
      currency: "usd",
      livemode: false,
      paid: true,
      captured: true,
      ...overrides.charge,
    })) },
  };
  return stripe;
}

function makeDeps(options: {
  enabled?: boolean;
  attempt?: Record<string, unknown> | null;
  recordedPaymentIntents?: string[];
  reserve?: boolean;
  stripe?: ReturnType<typeof makeStripe>;
  now?: number;
} = {}) {
  const admin = makeAdmin(options);
  const stripe = options.stripe ?? makeStripe();
  const config: RuntimeConfig = {
    enabled: options.enabled ?? true,
    expectedMerchantAccountId: merchantId,
    vercelEnv: "preview",
    siteUrl: "https://gymx2.com",
    stripeConfigured: true,
  };
  const deps = {
    getAdmin: () => admin as unknown as ReturnType<ProgramBillingDependencies["getAdmin"]>,
    getStripe: () => stripe as unknown as Stripe,
    getConfig: () => config,
    now: () => options.now ?? Date.parse(createdAt) + 1000,
    newRequestId: () => ids.request,
  } satisfies ProgramBillingDependencies;
  return { service: createProgramBillingService(deps), admin, stripe };
}

describe("Programs Stripe adapter", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("keeps new checkout disabled without reading provider or database state", async () => {
    const deps: ProgramBillingDependencies = {
      getAdmin: vi.fn(() => { throw new Error("should stay lazy"); }) as unknown as ProgramBillingDependencies["getAdmin"],
      getStripe: vi.fn(() => { throw new Error("should stay lazy"); }) as unknown as ProgramBillingDependencies["getStripe"],
      getConfig: () => ({ enabled: false, expectedMerchantAccountId: "", vercelEnv: "preview", siteUrl: "", stripeConfigured: false }),
    };
    const service = createProgramBillingService(deps);
    await expect(service.startProgramCheckout({ id: ids.member, email: "unused@example.test" }, ids.program))
      .resolves.toHaveProperty("error");
    expect(deps.getAdmin).not.toHaveBeenCalled();
    expect(deps.getStripe).not.toHaveBeenCalled();
  });

  it("submits only the frozen request and idempotency key, then requires a successful bind", async () => {
    const { service, admin, stripe } = makeDeps();
    const result = await service.startProgramCheckout({ id: ids.member, email: "unused@example.test" }, ids.program);
    expect(result.url).toBe("https://checkout.stripe.com/c/pay/cs_test_synthetic123#opaque-fragment");
    expect(stripe.checkout.sessions.create).toHaveBeenCalledWith(
      checkoutRequest,
      { idempotencyKey: `program-checkout-${ids.attempt}` },
    );
    expect(admin.rpc).toHaveBeenCalledWith("bind_program_checkout_session", expect.objectContaining({
      target_attempt_id: ids.attempt,
      target_session_id: sessionId,
      target_amount_cents: priceCents,
      target_merchant_account_id: merchantId,
      target_connected_account_id: connectedId,
      target_livemode: false,
    }));
  });

  it("fails closed before checkout if authoritative Stripe merchant proof mismatches", async () => {
    const stripe = makeStripe({ accountId: "acct_unexpected" });
    const { service, admin } = makeDeps({ stripe });
    await expect(service.startProgramCheckout({ id: ids.member, email: "unused@example.test" }, ids.program))
      .resolves.toHaveProperty("error");
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    expect(admin.rpc).not.toHaveBeenCalledWith("reserve_program_checkout", expect.anything());
  });

  it("does not replay an uncertain attempt after the 23-hour idempotency window", async () => {
    const row = makeAttemptRow({
      status: "unknown",
      createdAt: "2026-11-30T00:00:00.000Z",
    });
    const { service, admin, stripe } = makeDeps({
      attempt: row,
      now: Date.parse("2026-12-01T12:00:01.000Z"),
    });
    await expect(service.startProgramCheckout({ id: ids.member, email: "unused@example.test" }, ids.program))
      .resolves.toHaveProperty("error");
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    expect(admin.rpc).toHaveBeenCalledWith("mark_program_checkout_unknown", { target_attempt_id: ids.attempt });
  });

  it("retries an in-window unknown attempt with the same frozen request and key", async () => {
    const row = makeAttemptRow({ status: "unknown" });
    const { service, stripe } = makeDeps({ attempt: row });
    await service.startProgramCheckout({ id: ids.member, email: "unused@example.test" }, ids.program);
    expect(stripe.checkout.sessions.create).toHaveBeenCalledWith(
      row.provider_request_snapshot.checkout_request,
      { idempotencyKey: row.idempotency_key },
    );
  });

  it("grants only after current paid Checkout and PaymentIntent proof", async () => {
    const row = makeAttemptRow({
      status: "open",
      sessionId,
      paymentIntentId,
      customerId,
    });
    const stripe = makeStripe({
      session: { status: "complete", payment_status: "paid" },
    });
    const { service, admin } = makeDeps({ attempt: row, stripe, enabled: false });
    const event = {
      id: "evt_synthetic_paid",
      type: "checkout.session.completed",
      livemode: false,
      account: null,
      data: { object: { id: sessionId, metadata } },
    } as unknown as Stripe.Event;
    await expect(service.handleProgramStripeEvent(event)).resolves.toBe("handled");
    expect(admin.rpc).toHaveBeenCalledWith("grant_program_payment", expect.objectContaining({
      target_attempt_id: ids.attempt,
      target_payment_intent_id: paymentIntentId,
      target_amount_cents: priceCents,
      target_checkout_mode: "payment",
      target_event_id: event.id,
    }));
  });

  it("grants a monthly renewal through the current paid invoice period", async () => {
    const row = makeMonthlyAttemptRow();
    const programMetadata = monthlyMetadata();
    const renewedPaymentIntentId = "pi_new_renewal";
    const invoiceIdValue = "in_new_renewal";
    const paidThroughSeconds = 1_798_000_000;
    const subscription = monthlySubscription();
    const invoice = monthlyInvoice(invoiceIdValue, renewedPaymentIntentId);
    const session = validSession({
      mode: "subscription",
      status: "complete",
      payment_status: "paid",
      subscription: subscriptionId,
      payment_intent: null,
      metadata: programMetadata,
    });
    const intent = validIntent({
      id: renewedPaymentIntentId,
      metadata: {},
    });
    const stripe = makeStripe({ session, intent, subscription, invoice });
    const { service, admin } = makeDeps({ attempt: row, stripe });
    const event = {
      id: "evt_monthly_invoice_paid",
      type: "invoice.paid",
      livemode: false,
      account: null,
      data: { object: {
        id: invoiceIdValue,
        metadata: {},
        parent: { subscription_details: { subscription: subscriptionId, metadata: programMetadata } },
      } },
    } as unknown as Stripe.Event;
    await expect(service.handleProgramStripeEvent(event)).resolves.toBe("handled");
    expect(admin.rpc).toHaveBeenCalledWith("grant_program_payment", expect.objectContaining({
      target_payment_intent_id: renewedPaymentIntentId,
      target_invoice_id: invoiceIdValue,
      target_subscription_id: subscriptionId,
      target_paid_through: new Date(paidThroughSeconds * 1000).toISOString(),
    }));
  });

  it("resolves a monthly PaymentIntent with empty metadata through the current InvoicePayment mapping", async () => {
    const row = makeMonthlyAttemptRow();
    const renewedPaymentIntentId = "pi_metadata_empty_renewal";
    const invoiceIdValue = "in_metadata_empty_renewal";
    const invoice = monthlyInvoice(invoiceIdValue, renewedPaymentIntentId);
    const intent = validIntent({ id: renewedPaymentIntentId, metadata: {} });
    const stripe = makeStripe({
      invoice,
      intent,
      subscription: monthlySubscription(),
    });
    const { service, admin } = makeDeps({ attempt: row, stripe });
    const event = {
      id: "evt_monthly_pi_empty_metadata",
      type: "payment_intent.succeeded",
      livemode: false,
      account: null,
      data: { object: { id: renewedPaymentIntentId, metadata: {} } },
    } as unknown as Stripe.Event;

    await expect(service.handleProgramStripeEvent(event)).resolves.toBe("handled");
    expect(stripe.invoicePayments.list).toHaveBeenCalledWith({
      payment: { type: "payment_intent", payment_intent: renewedPaymentIntentId },
      limit: 2,
      expand: ["data.invoice"],
    });
    expect(stripe.invoices.retrieve).toHaveBeenCalledWith(invoiceIdValue, {
      expand: ["payments.data.payment.payment_intent"],
    });
    expect(admin.rpc).not.toHaveBeenCalledWith("grant_program_payment", expect.anything());
  });

  it("cancels a registered monthly subscription even before its first paid grant and with checkout off", async () => {
    const row = makeMonthlyAttemptRow();
    const monthlyMetadata = { ...metadata, kind: "program_subscription" };
    const subscription = {
      id: "sub_synthetic123",
      customer: customerId,
      livemode: false,
      metadata: monthlyMetadata,
      application_fee_percent: 10,
      transfer_data: { destination: connectedId },
      status: "active",
      cancel_at_period_end: false,
    };
    const stripe = makeStripe({ subscription });
    const { service, admin } = makeDeps({ attempt: row, stripe, enabled: false });
    await expect(service.cancelProgramSubscription(ids.member, ids.program)).resolves.toHaveProperty("message");
    expect(stripe.subscriptions.update).toHaveBeenCalledWith(subscription.id, { cancel_at_period_end: true });
    expect(admin.rpc).toHaveBeenCalledWith("sync_program_subscription_lifecycle", expect.objectContaining({
      target_attempt_id: ids.attempt,
      target_cancel_at_period_end: true,
    }));
  });

  it.each([
    ["customer.subscription.paused", "paused"],
    ["customer.subscription.resumed", "active"],
  ])("reconciles %s from the current provider object", async (type, status) => {
    const row = makeMonthlyAttemptRow();
    const monthlyMetadata = { ...metadata, kind: "program_subscription" };
    const subscription = {
      id: "sub_synthetic123",
      customer: customerId,
      livemode: false,
      metadata: monthlyMetadata,
      application_fee_percent: 10,
      transfer_data: { destination: connectedId },
      status,
      cancel_at_period_end: false,
    };
    const stripe = makeStripe({ subscription });
    const { service, admin } = makeDeps({ attempt: row, stripe, enabled: false });
    const event = {
      id: `evt_${type}`,
      type,
      livemode: false,
      account: null,
      data: { object: { id: subscription.id, metadata: monthlyMetadata } },
    } as unknown as Stripe.Event;
    await expect(service.handleProgramStripeEvent(event)).resolves.toBe("handled");
    expect(admin.rpc).toHaveBeenCalledWith("sync_program_subscription_lifecycle", expect.objectContaining({
      target_status: status,
    }));
  });

  it("atomically fences an early one-time partial refund with the exact paid Checkout", async () => {
    const row = makeAttemptRow({ status: "creating" });
    const stripe = makeStripe({
      session: { status: "complete", payment_status: "paid" },
      charge: { amount_refunded: 250 },
    });
    const { service, admin } = makeDeps({ attempt: row, stripe });
    const event = {
      id: "evt_early_partial_refund",
      type: "charge.refunded",
      livemode: false,
      account: null,
      data: { object: {
        id: "ch_synthetic",
        payment_intent: paymentIntentId,
        metadata: {},
      } },
    } as unknown as Stripe.Event;
    await expect(service.handleProgramStripeEvent(event)).resolves.toBe("handled");
    expect(admin.rpc).not.toHaveBeenCalledWith("bind_program_checkout_session", expect.anything());
    expect(admin.rpc).toHaveBeenCalledWith("hold_program_payment", expect.objectContaining({
      target_session_id: sessionId,
      target_payment_intent_id: paymentIntentId,
      target_subscription_id: null,
      target_customer_id: customerId,
      target_amount_cents: priceCents,
      target_currency: "usd",
    }));
    expect(stripe.invoicePayments.list).not.toHaveBeenCalled();
    expect(admin.rpc).not.toHaveBeenCalledWith("grant_program_payment", expect.anything());
  });

  it("holds access and stops a monthly subscription after a partial refund, retrying a failed cancellation", async () => {
    const row: Record<string, unknown> = {
      ...makeMonthlyAttemptRow(),
      status: "creating",
      stripe_session_id: null,
      stripe_payment_intent_id: null,
      stripe_invoice_id: null,
      stripe_subscription_id: null,
      stripe_customer_id: null,
      subscription_state: null,
    };
    const subscription = monthlySubscription();
    const unledgeredRenewalPaymentIntentId = "pi_unledgered_refunded_renewal";
    const unledgeredInvoiceId = "in_unledgered_refunded_renewal";
    const stripe = makeStripe({
      session: {
        mode: "subscription",
        status: "complete",
        payment_status: "paid",
        payment_intent: null,
        subscription: subscriptionId,
        metadata: monthlyMetadata(),
      },
      subscription,
      invoice: monthlyInvoice(unledgeredInvoiceId, unledgeredRenewalPaymentIntentId),
      intent: { id: unledgeredRenewalPaymentIntentId, metadata: {} },
      charge: { payment_intent: unledgeredRenewalPaymentIntentId, amount_refunded: 250 },
    });
    stripe.subscriptions.cancel
      .mockRejectedValueOnce(new Error("simulated ambiguous provider failure"))
      .mockResolvedValueOnce({
        ...subscription,
        status: "canceled",
        cancel_at_period_end: false,
        application_fee_percent: null,
        transfer_data: null,
      } as never);
    const { service, admin } = makeDeps({ attempt: row, stripe });
    const event = {
      id: "evt_partial_refund",
      type: "charge.refunded",
      livemode: false,
      account: null,
      data: { object: { id: "ch_synthetic", payment_intent: unledgeredRenewalPaymentIntentId } },
    } as unknown as Stripe.Event;

    await expect(service.handleProgramStripeEvent(event)).resolves.toBe("failed");
    expect(admin.rpc).toHaveBeenCalledWith("hold_program_payment", expect.objectContaining({
      target_attempt_id: ids.attempt,
      target_session_id: sessionId,
      target_payment_intent_id: unledgeredRenewalPaymentIntentId,
      target_subscription_id: subscriptionId,
      target_customer_id: customerId,
      target_amount_cents: priceCents,
      target_currency: "usd",
    }));
    expect(admin.rpc).not.toHaveBeenCalledWith("bind_program_checkout_session", expect.anything());
    expect(admin.rpc).not.toHaveBeenCalledWith("bind_program_subscription", expect.anything());
    expect(stripe.checkout.sessions.list).toHaveBeenCalledWith({ subscription: subscriptionId, limit: 2 });
    expect(admin.rpc).not.toHaveBeenCalledWith("grant_program_payment", expect.anything());

    await expect(service.handleProgramStripeEvent(event)).resolves.toBe("handled");
    expect(stripe.subscriptions.cancel).toHaveBeenCalledTimes(2);
    expect(stripe.subscriptions.cancel).toHaveBeenLastCalledWith(subscription.id, {
      invoice_now: false,
      prorate: false,
    });
    expect(admin.rpc).toHaveBeenCalledWith("sync_program_subscription_lifecycle", expect.objectContaining({
      target_attempt_id: ids.attempt,
      target_status: "canceled",
      target_cancel_at_period_end: false,
    }));
    expect(admin.rpc).not.toHaveBeenCalledWith("grant_program_payment", expect.anything());
  });

  it.each([
    ["historical", "pi_historical_renewal_a", true],
    ["new unledgered", "pi_unledgered_renewal_c", false],
  ] as const)("holds a %s monthly PI without overwriting the latest bound PI", async (_kind, riskPi, recorded) => {
    const row = makeMonthlyAttemptRow();
    row.stripe_payment_intent_id = "pi_latest_renewal_b";
    const invoiceIdValue = `in_${riskPi}`;
    const stripe = makeStripe({
      session: {
        mode: "subscription",
        status: "complete",
        payment_status: "paid",
        payment_intent: null,
        subscription: subscriptionId,
        metadata: monthlyMetadata(),
      },
      subscription: monthlySubscription(),
      invoice: monthlyInvoice(invoiceIdValue, riskPi),
      intent: { id: riskPi, metadata: {} },
      charge: { payment_intent: riskPi, amount_refunded: 100 },
    });
    const { service, admin } = makeDeps({
      attempt: row,
      recordedPaymentIntents: recorded ? [riskPi] : [],
      stripe,
    });
    const event = {
      id: `evt_${riskPi}`,
      type: "charge.refunded",
      livemode: false,
      account: null,
      data: { object: { id: "ch_synthetic", payment_intent: riskPi, metadata: {} } },
    } as unknown as Stripe.Event;

    await expect(service.handleProgramStripeEvent(event)).resolves.toBe("handled");
    expect(admin.rpc).toHaveBeenCalledWith("hold_program_payment", expect.objectContaining({
      target_attempt_id: ids.attempt,
      target_payment_intent_id: riskPi,
      target_subscription_id: subscriptionId,
      target_session_id: sessionId,
    }));
    expect(row.stripe_payment_intent_id).toBe("pi_latest_renewal_b");
    expect(stripe.subscriptions.cancel).toHaveBeenCalledOnce();
    expect(stripe.subscriptions.cancel).toHaveBeenCalledWith(subscriptionId, {
      invoice_now: false,
      prorate: false,
    });
    expect(admin.rpc).not.toHaveBeenCalledWith("grant_program_payment", expect.anything());
  });

  it("fails a malformed recognized program event instead of returning it to legacy dispatch", async () => {
    const { service } = makeDeps({ reserve: false });
    const event = {
      id: "evt_malformed_program",
      type: "checkout.session.completed",
      livemode: false,
      account: null,
      data: { object: { id: sessionId, metadata: { kind: "program_purchase", attempt_id: "bad" } } },
    } as unknown as Stripe.Event;
    await expect(service.handleProgramStripeEvent(event)).resolves.toBe("failed");
  });

  it("returns retryable failure for an empty-metadata known Program PI when InvoicePayment proof is unavailable", async () => {
    const row = makeMonthlyAttemptRow();
    const stripe = makeStripe({
      subscription: monthlySubscription(),
      invoice: monthlyInvoice("in_provider_outage", "pi_previous_renewal"),
      intent: { id: "pi_previous_renewal", metadata: {} },
      charge: { payment_intent: "pi_previous_renewal" },
    });
    stripe.invoicePayments.list.mockRejectedValueOnce(new Error("simulated provider outage"));
    const { service, admin } = makeDeps({ attempt: row, stripe });
    const event = {
      id: "evt_invoice_payment_lookup_outage",
      type: "charge.refunded",
      livemode: false,
      account: null,
      data: { object: {
        id: "ch_synthetic",
        payment_intent: "pi_previous_renewal",
        metadata: {},
      } },
    } as unknown as Stripe.Event;

    await expect(service.handleProgramStripeEvent(event)).resolves.toBe("failed");
    expect(admin.rpc).not.toHaveBeenCalledWith("hold_program_payment", expect.anything());
    expect(admin.rpc).not.toHaveBeenCalledWith("grant_program_payment", expect.anything());
  });

  it("leaves explicitly tagged apparel risk events to their dedicated dispatcher", async () => {
    const stripe = makeStripe();
    stripe.charges.retrieve.mockRejectedValueOnce(new Error("not needed for program routing"));
    const { service } = makeDeps({ stripe });
    const event = {
      id: "evt_apparel_refund",
      type: "charge.refunded",
      livemode: false,
      account: null,
      data: { object: {
        id: "ch_apparel",
        payment_intent: "pi_apparel",
        metadata: { kind: "printful_apparel_purchase" },
      } },
    } as unknown as Stripe.Event;

    await expect(service.handleProgramStripeEvent(event)).resolves.toBe("not_program");
    expect(stripe.charges.retrieve).not.toHaveBeenCalled();
  });
});

describe("program cancellation ownership after role changes", () => {
  it("refuses a different account before retrieving or cancelling the provider subscription", async () => {
    const row = makeMonthlyAttemptRow();
    const stripe = makeStripe({ subscription: monthlySubscription() });
    const { service } = makeDeps({ attempt: row, stripe, enabled: false });
    const otherMember = "66666666-6666-4666-8666-666666666666";

    await expect(service.cancelProgramSubscription(otherMember, ids.program)).resolves.toHaveProperty("error");
    expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
    expect(stripe.subscriptions.update).not.toHaveBeenCalled();
  });
});
