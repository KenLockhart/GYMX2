import "server-only";

import type Stripe from "stripe";
import {
  asRecord,
  expandableId,
  invoiceSubscriptionId,
  isProgramId,
  parseProgramCheckoutAttempt,
  safeStripeCheckoutUrl,
  stripeProductDescription,
  validateProgramCheckoutSession,
  validateProgramPaidInvoice,
  validateProgramPaymentIntent,
  validateProgramSubscription,
  type ProgramCheckoutAttempt,
  type ProgramInvoiceItemProof,
} from "@/lib/program-billing";
import { getSiteUrl } from "@/lib/supabase/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { getStripe, isStripeConfigured } from "@/lib/stripe";

type AdminClient = ReturnType<typeof createAdminClient>;
type ProgramResult = "not_program" | "handled" | "failed";
export type RuntimeConfig = {
  enabled: boolean;
  expectedMerchantAccountId: string;
  vercelEnv: string;
  siteUrl: string;
  stripeConfigured: boolean;
};

export type ProgramBillingDependencies = {
  getStripe: () => Stripe;
  getAdmin: () => AdminClient;
  getConfig: () => RuntimeConfig;
  now?: () => number;
  newRequestId?: () => string;
};

const neutralCheckoutError = "We couldn't start checkout right now. Please try again later.";
const neutralCancelError = "We couldn't update this subscription right now. Please try again later.";
const IDEMPOTENCY_REPLAY_WINDOW_MS = 23 * 60 * 60 * 1000;

function runtimeConfig(): RuntimeConfig {
  return {
    enabled: process.env.PROGRAM_STUDIO_CHECKOUT_ENABLED === "true",
    expectedMerchantAccountId: process.env.PROGRAM_STUDIO_STRIPE_ACCOUNT_ID ?? "",
    vercelEnv: process.env.VERCEL_ENV ?? "",
    siteUrl: getSiteUrl(),
    stripeConfigured: isStripeConfigured(),
  };
}

function runtimeDependencies(): ProgramBillingDependencies {
  return {
    getStripe,
    getAdmin: createAdminClient,
    getConfig: runtimeConfig,
    now: () => Date.now(),
    newRequestId: () => crypto.randomUUID(),
  };
}

type ProviderScope = { merchantAccountId: string; livemode: boolean };

async function readProviderScope(
  stripe: Stripe,
  config: RuntimeConfig,
): Promise<ProviderScope | null> {
  if (!config.stripeConfigured || !/^acct_[A-Za-z0-9]+$/.test(config.expectedMerchantAccountId)) return null;
  try {
    const [account, balance] = await Promise.all([
      stripe.accounts.retrieve(),
      stripe.balance.retrieve(),
    ]);
    if (
      !account ||
      account.id !== config.expectedMerchantAccountId ||
      !balance ||
      typeof balance.livemode !== "boolean" ||
      (config.vercelEnv === "production" && balance.livemode !== true) ||
      (config.vercelEnv !== "production" && balance.livemode !== false)
    ) {
      return null;
    }
    return { merchantAccountId: account.id, livemode: balance.livemode };
  } catch {
    return null;
  }
}

async function connectedAccountReady(
  stripe: Stripe,
  connectedAccountId: string,
): Promise<boolean> {
  try {
    const account = await stripe.accounts.retrieve(connectedAccountId);
    return account.id === connectedAccountId && account.charges_enabled === true;
  } catch {
    return false;
  }
}

function asAttempt(value: unknown): ProgramCheckoutAttempt | null {
  return parseProgramCheckoutAttempt(value);
}

async function loadAttemptById(admin: AdminClient, id: string) {
  if (!isProgramId(id)) return null;
  const { data, error } = await admin
    .from("program_checkout_attempts")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  return error ? null : asAttempt(data);
}

async function loadAttemptByProviderId(
  admin: AdminClient,
  column: "stripe_session_id" | "stripe_payment_intent_id" | "stripe_invoice_id" | "stripe_subscription_id",
  value: string,
) {
  const { data, error } = await admin
    .from("program_checkout_attempts")
    .select("*")
    .eq(column, value)
    .maybeSingle();
  return error ? null : asAttempt(data);
}

type ProgramRiskReceipt = {
  attempt_id: string;
  event_type: string;
  stripe_session_id: string;
  stripe_payment_intent_id: string;
  stripe_subscription_id: string | null;
  stripe_customer_id: string;
};

async function loadProgramRiskReceipt(admin: AdminClient, eventId: string) {
  const { data, error } = await admin
    .from("program_billing_events")
    .select("attempt_id, event_type, stripe_session_id, stripe_payment_intent_id, stripe_subscription_id, stripe_customer_id")
    .eq("stripe_event_id", eventId)
    .maybeSingle();
  if (error || !data) return null;
  return data as ProgramRiskReceipt;
}

async function findAttemptByPaymentIntent(admin: AdminClient, paymentIntentId: string) {
  const { data: payment, error: paymentError } = await admin
    .from("program_payment_records")
    .select("attempt_id")
    .eq("stripe_payment_intent_id", paymentIntentId)
    .maybeSingle();
  if (!paymentError && isProgramId(payment?.attempt_id)) {
    const attempt = await loadAttemptById(admin, payment.attempt_id);
    if (attempt) return attempt;
  }
  return loadAttemptByProviderId(admin, "stripe_payment_intent_id", paymentIntentId);
}

async function findAttemptByInvoice(admin: AdminClient, invoiceId: string) {
  const { data: payment, error: paymentError } = await admin
    .from("program_payment_records")
    .select("attempt_id")
    .eq("stripe_invoice_id", invoiceId)
    .maybeSingle();
  if (!paymentError && isProgramId(payment?.attempt_id)) {
    const attempt = await loadAttemptById(admin, payment.attempt_id);
    if (attempt) return attempt;
  }
  return loadAttemptByProviderId(admin, "stripe_invoice_id", invoiceId);
}

function isProgramKind(value: unknown) {
  const metadata = asRecord(value);
  return typeof metadata?.kind === "string" && metadata.kind.startsWith("program_");
}

function hasExplicitNonProgramKind(value: unknown) {
  const metadata = asRecord(value);
  return typeof metadata?.kind === "string" &&
    metadata.kind.length > 0 &&
    !metadata.kind.startsWith("program_");
}

function metadataAttemptId(value: unknown) {
  const metadata = asRecord(value);
  return isProgramKind(metadata) && isProgramId(metadata?.attempt_id)
    ? metadata.attempt_id
    : null;
}

function metadataPresentButInvalid(value: unknown) {
  const metadata = asRecord(value);
  if (!metadata || !isProgramKind(metadata)) return false;
  return (metadata.kind !== "program_purchase" && metadata.kind !== "program_subscription" ||
    !isProgramId(metadata.attempt_id) ||
    !isProgramId(metadata.program_id) ||
    !isProgramId(metadata.member_id));
}

async function callBooleanRpc(
  admin: AdminClient,
  name: string,
  args: Record<string, unknown>,
) {
  try {
    const { data, error } = await admin.rpc(name, args);
    return !error && data === true;
  } catch {
    return false;
  }
}

async function markUnknown(admin: AdminClient, attempt: ProgramCheckoutAttempt) {
  return callBooleanRpc(admin, "mark_program_checkout_unknown", {
    target_attempt_id: attempt.id,
  });
}

async function markExpired(admin: AdminClient, attempt: ProgramCheckoutAttempt) {
  return callBooleanRpc(admin, "mark_program_checkout_expired", {
    target_attempt_id: attempt.id,
  });
}

function withinReplayWindow(attempt: ProgramCheckoutAttempt, now: number) {
  const age = now - attempt.createdAtMs;
  return age >= 0 && age < IDEMPOTENCY_REPLAY_WINDOW_MS;
}

async function bindSession(
  admin: AdminClient,
  attempt: ProgramCheckoutAttempt,
  session: Stripe.Checkout.Session,
  isPaid: boolean,
) {
  return callBooleanRpc(admin, "bind_program_checkout_session", {
    target_attempt_id: attempt.id,
    target_session_id: session.id,
    target_checkout_mode: attempt.checkoutMode,
    target_payment_intent_id: expandableId(session.payment_intent),
    target_subscription_id: expandableId(session.subscription),
    target_customer_id: expandableId(session.customer),
    target_is_paid: isPaid,
    target_amount_cents: session.amount_total,
    target_currency: session.currency,
    target_merchant_account_id: attempt.merchantAccountId,
    target_connected_account_id: attempt.connectedAccountId,
    target_livemode: attempt.livemode,
  });
}

async function bindSubscription(
  admin: AdminClient,
  attempt: ProgramCheckoutAttempt,
  subscription: Stripe.Subscription,
) {
  return callBooleanRpc(admin, "bind_program_subscription", {
    target_attempt_id: attempt.id,
    target_subscription_id: subscription.id,
    target_customer_id: expandableId(subscription.customer),
    target_merchant_account_id: attempt.merchantAccountId,
    target_connected_account_id: attempt.connectedAccountId,
    target_livemode: attempt.livemode,
  });
}

async function syncSubscriptionLifecycle(
  admin: AdminClient,
  attempt: ProgramCheckoutAttempt,
  subscription: Stripe.Subscription,
) {
  return callBooleanRpc(admin, "sync_program_subscription_lifecycle", {
    target_attempt_id: attempt.id,
    target_subscription_id: subscription.id,
    target_customer_id: expandableId(subscription.customer),
    target_merchant_account_id: attempt.merchantAccountId,
    target_connected_account_id: attempt.connectedAccountId,
    target_livemode: attempt.livemode,
    target_status: subscription.status,
    target_cancel_at_period_end: subscription.cancel_at_period_end,
  });
}

async function grantPayment(
  admin: AdminClient,
  attempt: ProgramCheckoutAttempt,
  values: {
    paymentIntentId: string;
    invoiceId: string | null;
    customerId: string;
    subscriptionId: string | null;
    paidThrough: string | null;
    event: Stripe.Event;
  },
) {
  return callBooleanRpc(admin, "grant_program_payment", {
    target_attempt_id: attempt.id,
    target_payment_intent_id: values.paymentIntentId,
    target_invoice_id: values.invoiceId,
    target_customer_id: values.customerId,
    target_subscription_id: values.subscriptionId,
    target_amount_cents: attempt.priceCents,
    target_currency: attempt.currency,
    target_merchant_account_id: attempt.merchantAccountId,
    target_connected_account_id: attempt.connectedAccountId,
    target_livemode: attempt.livemode,
    target_checkout_mode: attempt.checkoutMode,
    target_paid_through: values.paidThrough,
    target_event_id: values.event.id,
    target_event_type: values.event.type,
  });
}

async function retrieveSession(
  stripe: Stripe,
  attempt: ProgramCheckoutAttempt,
  givenSessionId?: string,
  paymentIntentId?: string,
  subscriptionId?: string,
) {
  let sessionId = givenSessionId ?? attempt.stripeSessionId;
  if (!sessionId && paymentIntentId) {
    const list = await stripe.checkout.sessions.list({ payment_intent: paymentIntentId, limit: 2 });
    if (list.data.length !== 1) return null;
    sessionId = list.data[0].id;
  }
  if (!sessionId && subscriptionId) {
    const list = await stripe.checkout.sessions.list({ subscription: subscriptionId, limit: 2 });
    if (list.data.length !== 1) return null;
    sessionId = list.data[0].id;
  }
  if (!sessionId) return null;
  const session = await stripe.checkout.sessions.retrieve(sessionId, {
    expand: ["payment_intent", "subscription", "customer"],
  });
  if (
    !validateProgramCheckoutSession(session, attempt) ||
    session.id !== sessionId ||
    (paymentIntentId && expandableId(session.payment_intent) !== paymentIntentId) ||
    (subscriptionId && expandableId(session.subscription) !== subscriptionId)
  ) return null;
  return session;
}

async function providerScopeMatchesAttempt(
  stripe: Stripe,
  config: RuntimeConfig,
  attempt: ProgramCheckoutAttempt,
  event?: Stripe.Event,
) {
  const scope = await readProviderScope(stripe, config);
  if (
    !scope ||
    scope.merchantAccountId !== attempt.merchantAccountId ||
    scope.livemode !== attempt.livemode ||
    (event && (event.livemode !== attempt.livemode || event.account != null))
  ) return false;
  return true;
}

async function reserveAttempt(
  deps: ProgramBillingDependencies,
  memberId: string,
  programId: string,
  config: RuntimeConfig,
): Promise<ProgramCheckoutAttempt | null> {
  const admin = deps.getAdmin();
  const stripe = deps.getStripe();
  const { data: program, error: programError } = await admin
    .from("programs")
    .select("id, coach_id, title, description, published, platform_owned, pricing_mode, price_cents")
    .eq("id", programId)
    .maybeSingle();
  if (
    programError ||
    !program ||
    program.published !== true ||
    (program.pricing_mode !== "one_time" && program.pricing_mode !== "monthly") ||
    !Number.isInteger(program.price_cents) ||
    program.price_cents < 1_000 ||
    program.price_cents > 99_999_999 ||
    !isProgramId(program.coach_id) ||
    typeof program.title !== "string" ||
    typeof program.description !== "string"
  ) return null;

  let connectedAccountId: string | null = null;
  if (!program.platform_owned) {
    const { data: payout, error: payoutError } = await admin
      .from("payout_accounts")
      .select("stripe_account_id, charges_enabled")
      .eq("coach_id", program.coach_id)
      .maybeSingle();
    if (
      payoutError ||
      payout?.charges_enabled !== true ||
      typeof payout.stripe_account_id !== "string" ||
      !/^acct_[A-Za-z0-9]+$/.test(payout.stripe_account_id) ||
      !(await connectedAccountReady(stripe, payout.stripe_account_id))
    ) return null;
    connectedAccountId = payout.stripe_account_id;
  }

  const scope = await readProviderScope(stripe, config);
  if (!scope) return null;
  const requestId = (deps.newRequestId ?? (() => crypto.randomUUID()))();
  if (!isProgramId(requestId)) return null;
  const { data, error } = await admin.rpc("reserve_program_checkout", {
    target_program_id: programId,
    target_member_id: memberId,
    target_merchant_account_id: scope.merchantAccountId,
    target_connected_account_id: connectedAccountId,
    target_livemode: scope.livemode,
    target_site_url: config.siteUrl,
    target_request_key: requestId,
  });
  if (error || !Array.isArray(data) || data.length !== 1) return null;
  const attempt = asAttempt(data[0]);
  if (
    !attempt ||
    attempt.programId !== programId ||
    attempt.memberId !== memberId ||
    attempt.merchantAccountId !== scope.merchantAccountId ||
    attempt.connectedAccountId !== connectedAccountId ||
    attempt.livemode !== scope.livemode
  ) return null;
  return attempt;
}

async function startProgramCheckoutWithDependencies(
  deps: ProgramBillingDependencies,
  member: { id: string; email: string },
  programId: string,
) {
  const config = deps.getConfig();
  if (!config.enabled || !isProgramId(member.id) || !isProgramId(programId)) {
    return { error: neutralCheckoutError };
  }
  try {
    const attempt = await reserveAttempt(deps, member.id, programId, config);
    if (!attempt || attempt.status === "settled" || attempt.status === "failed" ||
      attempt.status === "expired" || attempt.status === "held") {
      return { error: neutralCheckoutError };
    }
    const admin = deps.getAdmin();
    const stripe = deps.getStripe();
    if (!(await providerScopeMatchesAttempt(stripe, config, attempt))) {
      await markUnknown(admin, attempt);
      return { error: neutralCheckoutError };
    }

    if (attempt.stripeSessionId) {
      const existing = await stripe.checkout.sessions.retrieve(attempt.stripeSessionId, {
        expand: ["payment_intent", "subscription", "customer"],
      });
      if (!validateProgramCheckoutSession(existing, attempt)) return { error: neutralCheckoutError };
      if (existing.status === "open") {
        const url = safeStripeCheckoutUrl(existing.url);
        return url ? { url } : { error: neutralCheckoutError };
      }
      if (existing.status === "expired") await markExpired(admin, attempt);
      return { error: neutralCheckoutError };
    }

    if ((attempt.status !== "creating" && attempt.status !== "unknown") ||
      !withinReplayWindow(attempt, (deps.now ?? Date.now)())) {
      await markUnknown(admin, attempt);
      return { error: neutralCheckoutError };
    }

    // The request and key come only from the pre-provider database snapshot. Never rebuild them.
    const request = attempt.checkoutRequest as Stripe.Checkout.SessionCreateParams;
    let session: Stripe.Checkout.Session;
    try {
      session = await stripe.checkout.sessions.create(request, {
        idempotencyKey: attempt.idempotencyKey,
      });
    } catch {
      await markUnknown(admin, attempt);
      return { error: neutralCheckoutError };
    }
    if (
      !validateProgramCheckoutSession(session, attempt) ||
      !safeStripeCheckoutUrl(session.url) ||
      session.status !== "open" ||
      !await bindSession(admin, attempt, session, false)
    ) {
      await markUnknown(admin, attempt);
      return { error: neutralCheckoutError };
    }
    return { url: safeStripeCheckoutUrl(session.url)! };
  } catch {
    return { error: neutralCheckoutError };
  }
}

export async function startProgramCheckout(
  member: { id: string; email: string },
  programId: string,
) {
  return startProgramCheckoutWithDependencies(runtimeDependencies(), member, programId);
}

export function createProgramBillingService(deps: ProgramBillingDependencies) {
  return {
    startProgramCheckout: (member: { id: string; email: string }, programId: string) =>
      startProgramCheckoutWithDependencies(deps, member, programId),
    handleProgramStripeEvent: (event: Stripe.Event) =>
      handleProgramStripeEventWithDependencies(deps, event),
    cancelProgramSubscription: (memberId: string, programId: string) =>
      cancelProgramSubscriptionWithDependencies(deps, memberId, programId),
  };
}

function eventObject(event: Stripe.Event) {
  return asRecord(event.data.object);
}

async function resolveAttemptForObject(
  admin: AdminClient,
  object: Record<string, unknown>,
  type: string,
): Promise<ProgramCheckoutAttempt | null> {
  const metadataId = metadataAttemptId(object.metadata);
  if (metadataId) {
    const attempt = await loadAttemptById(admin, metadataId);
    if (attempt) return attempt;
  }
  if (type.startsWith("checkout.session.")) {
    return typeof object.id === "string"
      ? loadAttemptByProviderId(admin, "stripe_session_id", object.id)
      : null;
  }
  if (type.startsWith("payment_intent.")) {
    return typeof object.id === "string" ? findAttemptByPaymentIntent(admin, object.id) : null;
  }
  if (type.startsWith("invoice.")) {
    const byInvoice = typeof object.id === "string" ? await findAttemptByInvoice(admin, object.id) : null;
    if (byInvoice) return byInvoice;
    const invoiceParent = asRecord(asRecord(object.parent)?.subscription_details);
    const parentAttemptId = metadataAttemptId(invoiceParent?.metadata);
    if (parentAttemptId) {
      const byMetadata = await loadAttemptById(admin, parentAttemptId);
      if (byMetadata) return byMetadata;
    }
    const subscriptionId = invoiceSubscriptionId(object);
    return subscriptionId
      ? loadAttemptByProviderId(admin, "stripe_subscription_id", subscriptionId)
      : null;
  }
  if (type.startsWith("customer.subscription.")) {
    return typeof object.id === "string"
      ? loadAttemptByProviderId(admin, "stripe_subscription_id", object.id)
      : null;
  }
  return null;
}

function invoicePaymentIntentId(value: unknown) {
  const invoice = asRecord(value);
  const payments = asRecord(invoice?.payments);
  const data = Array.isArray(payments?.data) ? payments.data : [];
  for (const entry of data) {
    const payment = asRecord(entry);
    const details = asRecord(payment?.payment);
    const id = expandableId(details?.payment_intent);
    if (id) return id;
  }
  return null;
}

async function currentSubscription(
  stripe: Stripe,
  subscriptionId: string,
): Promise<Stripe.Subscription | null> {
  try {
    return await stripe.subscriptions.retrieve(subscriptionId, {
      expand: ["items.data.price.product"],
    });
  } catch {
    return null;
  }
}

function programInvoiceItemProof(
  subscription: Stripe.Subscription,
  attempt: ProgramCheckoutAttempt,
): ProgramInvoiceItemProof | null {
  const itemList = asRecord(subscription.items);
  const items = itemList?.data;
  if (itemList?.has_more !== false || !Array.isArray(items) || items.length !== 1) return null;
  const item = asRecord(items[0]);
  const price = asRecord(item?.price);
  const recurring = asRecord(price?.recurring);
  const product = asRecord(price?.product);
  const itemId = typeof item?.id === "string" ? item.id : null;
  const priceId = typeof price?.id === "string" ? price.id : null;
  const productId = typeof product?.id === "string" ? product.id : null;
  if (
    !item ||
    !price ||
    !recurring ||
    !product ||
    item.quantity !== 1 ||
    !itemId ||
    !priceId ||
    !productId ||
    price.unit_amount !== attempt.priceCents ||
    price.currency !== "usd" ||
    recurring.interval !== "month" ||
    recurring.interval_count !== 1 ||
    product.name !== attempt.title ||
    (product.description ?? "") !== stripeProductDescription(attempt.description)
  ) return null;
  return { subscriptionItemId: itemId, priceId, productId };
}

async function currentPaymentIntent(stripe: Stripe, id: string) {
  try {
    return await stripe.paymentIntents.retrieve(id, { expand: ["latest_charge"] });
  } catch {
    return null;
  }
}

async function currentInvoice(stripe: Stripe, id: string) {
  try {
    return await stripe.invoices.retrieve(id, {
      expand: ["payments.data.payment.payment_intent"],
    });
  } catch {
    return null;
  }
}

type MonthlyPaymentResolution = {
  kind: "program" | "other" | "unresolved" | "unavailable";
  attempt?: ProgramCheckoutAttempt;
  invoice?: Stripe.Invoice;
  subscription?: Stripe.Subscription;
  customerId?: string;
  itemProof?: ProgramInvoiceItemProof;
  paidInvoice?: { paymentIntentId: string; paidThrough: string } | null;
  paymentStatus?: string;
};

async function resolveMonthlyPaymentIntent(
  admin: AdminClient,
  stripe: Stripe,
  paymentIntentId: string,
): Promise<MonthlyPaymentResolution> {
  let payments: Stripe.ApiList<Stripe.InvoicePayment>;
  try {
    payments = await stripe.invoicePayments.list({
      payment: { type: "payment_intent", payment_intent: paymentIntentId },
      limit: 2,
      expand: ["data.invoice"],
    });
  } catch {
    return { kind: "unavailable" };
  }
  if (payments.data.length === 0) return { kind: "other" };
  if (payments.has_more || payments.data.length !== 1) return { kind: "unresolved" };
  const payment = payments.data[0];
  const paymentDetails = asRecord(payment.payment);
  const invoiceId = expandableId(payment.invoice);
  if (
    !invoiceId ||
    payment.id.length === 0 ||
    paymentDetails?.type !== "payment_intent" ||
    expandableId(paymentDetails.payment_intent) !== paymentIntentId ||
    payment.status !== "paid" && payment.status !== "open" && payment.status !== "canceled"
  ) return { kind: "unresolved" };

  const invoice = await currentInvoice(stripe, invoiceId);
  if (!invoice) return { kind: "unavailable" };
  if (invoice.id !== invoiceId) return { kind: "unresolved" };
  const subscriptionId = invoiceSubscriptionId(invoice);
  if (!subscriptionId) {
    const invoiceParent = asRecord(asRecord(invoice.parent)?.subscription_details);
    return isProgramKind(invoiceParent?.metadata) ? { kind: "unresolved" } : { kind: "other" };
  }
  const subscription = await currentSubscription(stripe, subscriptionId);
  if (!subscription) return { kind: "unavailable" };
  const invoiceParent = asRecord(asRecord(invoice.parent)?.subscription_details);
  const parentMetadata = invoiceParent?.metadata;
  const recognized = isProgramKind(parentMetadata) || isProgramKind(subscription.metadata);
  if (!recognized) return { kind: "other" };
  if (
    metadataPresentButInvalid(parentMetadata) ||
    metadataPresentButInvalid(subscription.metadata)
  ) return { kind: "unresolved" };

  const attemptId = metadataAttemptId(subscription.metadata) ?? metadataAttemptId(parentMetadata);
  const attempt = attemptId
    ? await loadAttemptById(admin, attemptId)
    : await loadAttemptByProviderId(admin, "stripe_subscription_id", subscriptionId);
  if (
    !attempt ||
    attempt.pricingMode !== "monthly" ||
    (attempt.stripeSubscriptionId !== null && attempt.stripeSubscriptionId !== subscriptionId) ||
    (metadataAttemptId(parentMetadata) !== null && metadataAttemptId(parentMetadata) !== attempt.id) ||
    (metadataAttemptId(subscription.metadata) !== null && metadataAttemptId(subscription.metadata) !== attempt.id)
  ) return { kind: "unresolved" };

  const customerId = expandableId(subscription.customer);
  if (
    !customerId ||
    !validateProgramSubscription(subscription, attempt, customerId) ||
    invoiceSubscriptionId(invoice) !== subscriptionId ||
    expandableId(invoice.customer) !== customerId ||
    invoicePaymentIntentId(invoice) !== paymentIntentId ||
    expandableId(payment.invoice) !== invoice.id ||
    payment.currency !== "usd" ||
    payment.livemode !== attempt.livemode ||
    payment.amount_requested !== attempt.priceCents ||
    (payment.status === "paid" && payment.amount_paid !== attempt.priceCents)
  ) return { kind: "unresolved" };

  const itemProof = programInvoiceItemProof(subscription, attempt);
  if (!itemProof) return { kind: "unresolved" };
  const paidInvoice = invoice.status === "paid"
    ? validateProgramPaidInvoice(invoice, attempt, customerId, subscriptionId, itemProof)
    : null;
  if (
    invoice.status !== "paid" && invoice.status !== "open" ||
    (invoice.status === "paid" && (!paidInvoice || payment.status !== "paid")) ||
    (invoice.status === "open" && payment.status === "paid")
  ) return { kind: "unresolved" };
  return {
    kind: "program",
    attempt,
    invoice,
    subscription,
    customerId,
    itemProof,
    paidInvoice,
    paymentStatus: payment.status,
  };
}

async function grantOneTimeFromSession(
  admin: AdminClient,
  stripe: Stripe,
  attempt: ProgramCheckoutAttempt,
  event: Stripe.Event,
  sessionId: string | undefined,
  paymentIntentHint?: string,
) {
  if (attempt.pricingMode !== "one_time") return false;
  const session = await retrieveSession(stripe, attempt, sessionId, paymentIntentHint);
  if (!session || session.status !== "complete" || session.payment_status !== "paid") return false;
  const paymentIntentId = expandableId(session.payment_intent);
  const customerId = expandableId(session.customer);
  if (!paymentIntentId || !customerId || !await bindSession(admin, attempt, session, true)) return false;
  const intent = await currentPaymentIntent(stripe, paymentIntentId);
  if (!intent || !validateProgramPaymentIntent(intent, attempt, customerId)) return false;
  return grantPayment(admin, attempt, {
    paymentIntentId,
    invoiceId: null,
    customerId,
    subscriptionId: null,
    paidThrough: null,
    event,
  });
}

async function processCheckoutSession(
  admin: AdminClient,
  stripe: Stripe,
  attempt: ProgramCheckoutAttempt,
  event: Stripe.Event,
  object: Record<string, unknown>,
) {
  if (typeof object.id !== "string") return false;
  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.retrieve(object.id, {
      expand: ["payment_intent", "subscription", "customer"],
    });
  } catch {
    return false;
  }
  if (!validateProgramCheckoutSession(session, attempt)) return false;
  if (session.status === "expired") {
    if (attempt.stripeSessionId === null && !await bindSession(admin, attempt, session, false)) return false;
    await markExpired(admin, attempt);
    return true;
  }
  const isPaid = attempt.pricingMode === "one_time" && session.payment_status === "paid";
  if (!await bindSession(admin, attempt, session, isPaid)) return false;
  if (attempt.pricingMode === "one_time" &&
    (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded")) {
    return grantOneTimeFromSession(admin, stripe, attempt, event, session.id);
  }
  if (attempt.pricingMode === "monthly") {
    const subscriptionId = expandableId(session.subscription);
    if (!subscriptionId) return event.type === "checkout.session.completed" && session.status === "complete";
    const subscription = await currentSubscription(stripe, subscriptionId);
    if (!subscription || !validateProgramSubscription(subscription, attempt, expandableId(session.customer) ?? "")) return false;
    return bindSubscription(admin, attempt, subscription);
  }
  return true;
}

async function processPaymentIntent(
  admin: AdminClient,
  stripe: Stripe,
  attempt: ProgramCheckoutAttempt,
  event: Stripe.Event,
  object: Record<string, unknown>,
  monthlyProof?: MonthlyPaymentResolution,
) {
  if (typeof object.id !== "string") return false;
  if (attempt.pricingMode === "monthly") {
    if (
      monthlyProof?.kind !== "program" ||
      monthlyProof.attempt?.id !== attempt.id ||
      monthlyProof.subscription === undefined ||
      monthlyProof.customerId === undefined
    ) return false;
    const intent = await currentPaymentIntent(stripe, object.id);
    if (!intent || !validateProgramPaymentIntent(
      intent,
      attempt,
      monthlyProof.customerId,
      event.type === "payment_intent.succeeded",
      true,
    )) return false;
    if (event.type === "payment_intent.payment_failed") {
      return syncSubscriptionLifecycle(admin, attempt, monthlyProof.subscription);
    }
    return monthlyProof.paidInvoice?.paymentIntentId === intent.id;
  }
  const intent = await currentPaymentIntent(stripe, object.id);
  if (!intent || !validateProgramPaymentIntent(
    intent,
    attempt,
    attempt.stripeCustomerId ?? expandableId(intent.customer) ?? "",
    event.type === "payment_intent.succeeded",
  )) return false;
  if (event.type === "payment_intent.payment_failed" || intent.status !== "succeeded") return true;
  return grantOneTimeFromSession(admin, stripe, attempt, event, undefined, intent.id);
}

async function processSubscriptionEvent(
  admin: AdminClient,
  stripe: Stripe,
  attempt: ProgramCheckoutAttempt,
  object: Record<string, unknown>,
) {
  if (attempt.pricingMode !== "monthly" || typeof object.id !== "string") return true;
  const subscription = await currentSubscription(stripe, object.id);
  if (!subscription) return false;
  const customerId = expandableId(subscription.customer);
  if (!customerId || !validateProgramSubscription(subscription, attempt, customerId)) return false;
  if (!await bindSubscription(admin, attempt, subscription)) return false;
  return syncSubscriptionLifecycle(admin, attempt, subscription);
}

async function processInvoice(
  admin: AdminClient,
  stripe: Stripe,
  attempt: ProgramCheckoutAttempt,
  event: Stripe.Event,
  object: Record<string, unknown>,
) {
  if (attempt.pricingMode !== "monthly" || typeof object.id !== "string") return true;
  const invoice = await currentInvoice(stripe, object.id);
  if (!invoice) return false;
  const subscriptionId = invoiceSubscriptionId(invoice);
  if (!subscriptionId) return false;
  const subscription = await currentSubscription(stripe, subscriptionId);
  if (!subscription) return false;
  const customerId = expandableId(subscription.customer);
  if (!customerId || !validateProgramSubscription(subscription, attempt, customerId)) return false;
  if (!await bindSubscription(admin, attempt, subscription)) return false;
  if (event.type === "invoice.payment_failed") return syncSubscriptionLifecycle(admin, attempt, subscription);
  if (event.type !== "invoice.paid") return false;

  const session = await retrieveSession(stripe, attempt, undefined, undefined, subscriptionId);
  if (!session || !await bindSession(admin, attempt, session, false)) return false;
  const itemProof = programInvoiceItemProof(subscription, attempt);
  if (!itemProof) return false;
  const invoiceInfo = validateProgramPaidInvoice(invoice, attempt, customerId, subscriptionId, itemProof);
  const paymentIntentId = invoicePaymentIntentId(invoice);
  if (!invoiceInfo || !paymentIntentId || paymentIntentId !== invoiceInfo.paymentIntentId) return false;
  const intent = await currentPaymentIntent(stripe, paymentIntentId);
  if (!intent || !validateProgramPaymentIntent(intent, attempt, customerId, true, true)) return false;
  return grantPayment(admin, attempt, {
    paymentIntentId,
    invoiceId: invoice.id,
    customerId,
    subscriptionId,
    paidThrough: invoiceInfo.paidThrough,
    event,
  });
}

async function stopMonthlySubscriptionAfterRisk(
  admin: AdminClient,
  stripe: Stripe,
  attempt: ProgramCheckoutAttempt,
) {
  if (attempt.pricingMode !== "monthly") return true;
  if (!attempt.stripeSubscriptionId) return false;
  const current = await currentSubscription(stripe, attempt.stripeSubscriptionId);
  const customerId = expandableId(current?.customer);
  if (!current || !customerId || !validateProgramSubscription(current, attempt, customerId)) return false;

  let stopped = current;
  if (current.status !== "canceled" && current.status !== "incomplete_expired") {
    try {
      stopped = await stripe.subscriptions.cancel(current.id, {
        invoice_now: false,
        prorate: false,
      });
    } catch {
      return false;
    }
  }
  if (
    !validateProgramSubscription(stopped, attempt, customerId) ||
    (stopped.status !== "canceled" && stopped.status !== "incomplete_expired") ||
    !await syncSubscriptionLifecycle(admin, attempt, stopped)
  ) return false;
  return true;
}

async function processRiskEvent(
  event: Stripe.Event,
  object: Record<string, unknown>,
  stripe: Stripe,
  admin: AdminClient,
  config: RuntimeConfig,
) : Promise<ProgramResult> {
  const chargeId = event.type === "charge.refunded"
    ? (typeof object.id === "string" ? object.id : null)
    : expandableId(object.charge);
  if (!chargeId) return isProgramKind(object.metadata) ? "failed" : "not_program";
  const paymentIntentHint = expandableId(object.payment_intent);
  let attempt = paymentIntentHint
    ? await findAttemptByPaymentIntent(admin, paymentIntentHint)
    : null;
  if (!attempt && hasExplicitNonProgramKind(object.metadata)) return "not_program";
  let charge: Stripe.Charge;
  try {
    charge = await stripe.charges.retrieve(chargeId, { expand: ["payment_intent"] });
  } catch {
    return "failed";
  }
  if (!attempt && hasExplicitNonProgramKind(charge.metadata)) return "not_program";
  const paymentIntentId = expandableId(charge.payment_intent) ?? paymentIntentHint;
  if (!paymentIntentId) return isProgramKind(charge.metadata) ? "failed" : "not_program";
  const intent = await currentPaymentIntent(stripe, paymentIntentId);
  if (!intent) return "failed";
  if (!attempt) {
    attempt = await resolveAttemptForObject(
      admin,
      intent as unknown as Record<string, unknown>,
      "payment_intent.succeeded",
    );
  }
  if (!attempt && hasExplicitNonProgramKind(intent.metadata)) return "not_program";
  let monthlyProof: MonthlyPaymentResolution = { kind: "other" };
  if (attempt?.pricingMode === "monthly" || !attempt) {
    monthlyProof = await resolveMonthlyPaymentIntent(admin, stripe, paymentIntentId);
    if (monthlyProof.kind === "program") {
      if (attempt && attempt.id !== monthlyProof.attempt?.id) return "failed";
      attempt = monthlyProof.attempt ?? null;
    } else if (
      attempt?.pricingMode === "monthly" ||
      monthlyProof.kind === "unresolved" ||
      monthlyProof.kind === "unavailable"
    ) {
      return "failed";
    }
  }
  if (!attempt) return isProgramKind(object.metadata) || isProgramKind(intent.metadata) ? "failed" : "not_program";
  if (
    metadataPresentButInvalid(object.metadata) ||
    !await providerScopeMatchesAttempt(stripe, config, attempt, event) ||
    charge.id !== chargeId ||
    charge.amount !== attempt.priceCents ||
    charge.currency !== "usd" ||
    charge.livemode !== attempt.livemode ||
    charge.paid !== true ||
    charge.captured !== true ||
    (event.type === "charge.refunded" && charge.amount_refunded <= 0)
  ) return "failed";
  const customerId = attempt.stripeCustomerId ?? expandableId(intent.customer) ?? "";
  const monthly = attempt.pricingMode === "monthly";
  if (
    !validateProgramPaymentIntent(intent, attempt, customerId, true, monthly) ||
    (monthly && (
      monthlyProof.kind !== "program" ||
      monthlyProof.attempt?.id !== attempt.id ||
      monthlyProof.paidInvoice?.paymentIntentId !== paymentIntentId ||
      (attempt.stripeSubscriptionId !== null &&
        monthlyProof.subscription?.id !== attempt.stripeSubscriptionId)
    ))
  ) return "failed";

  const subscriptionId = monthly ? monthlyProof.subscription?.id : undefined;
  if (monthly && !subscriptionId) return "failed";
  const session = await retrieveSession(
    stripe,
    attempt,
    undefined,
    monthly ? undefined : paymentIntentId,
    subscriptionId,
  );
  const sessionCustomerId = expandableId(session?.customer);
  if (
    !session ||
    session.status !== "complete" ||
    sessionCustomerId !== customerId ||
    (!monthly && (
      session.payment_status !== "paid" ||
      expandableId(session.payment_intent) !== paymentIntentId
    )) ||
    (monthly && expandableId(session.subscription) !== subscriptionId)
  ) return "failed";

  const ok = await callBooleanRpc(admin, "hold_program_payment", {
    target_attempt_id: attempt.id,
    target_session_id: session.id,
    target_payment_intent_id: paymentIntentId,
    target_subscription_id: monthly ? subscriptionId : null,
    target_customer_id: customerId,
    target_amount_cents: attempt.priceCents,
    target_currency: attempt.currency,
    target_merchant_account_id: attempt.merchantAccountId,
    target_connected_account_id: attempt.connectedAccountId,
    target_livemode: attempt.livemode,
    target_event_id: event.id,
    target_event_type: event.type,
  });
  if (!ok) return "failed";
  const heldAttempt = await loadAttemptById(admin, attempt.id);
  const riskReceipt = await loadProgramRiskReceipt(admin, event.id);
  const expectedStoredPaymentIntentId = attempt.stripePaymentIntentId ?? paymentIntentId;
  const expectedStoredSubscriptionId = attempt.stripeSubscriptionId ?? (monthly ? subscriptionId ?? null : null);
  if (
    !heldAttempt ||
    heldAttempt.status !== "held" ||
    heldAttempt.stripeSessionId !== session.id ||
    heldAttempt.stripePaymentIntentId !== expectedStoredPaymentIntentId ||
    heldAttempt.stripeCustomerId !== customerId ||
    heldAttempt.stripeSubscriptionId !== expectedStoredSubscriptionId ||
    heldAttempt.priceCents !== attempt.priceCents ||
    heldAttempt.merchantAccountId !== attempt.merchantAccountId ||
    heldAttempt.connectedAccountId !== attempt.connectedAccountId ||
    heldAttempt.livemode !== attempt.livemode ||
    !riskReceipt ||
    riskReceipt.attempt_id !== attempt.id ||
    riskReceipt.event_type !== event.type ||
    riskReceipt.stripe_session_id !== session.id ||
    riskReceipt.stripe_payment_intent_id !== paymentIntentId ||
    riskReceipt.stripe_subscription_id !== (monthly ? subscriptionId ?? null : null) ||
    riskReceipt.stripe_customer_id !== customerId
  ) return "failed";
  if (!await stopMonthlySubscriptionAfterRisk(admin, stripe, heldAttempt)) return "failed";
  return "handled";
}

async function handleProgramStripeEventWithDependencies(
  deps: ProgramBillingDependencies,
  event: Stripe.Event,
): Promise<ProgramResult> {
  const object = eventObject(event);
  if (!object) return "not_program";
  const admin = deps.getAdmin();
  const type = event.type;
  if (type === "charge.refunded" || type.startsWith("charge.dispute.")) {
    return processRiskEvent(event, object, deps.getStripe(), admin, deps.getConfig());
  }
  const stripe = deps.getStripe();
  let attempt = await resolveAttemptForObject(admin, object, type);
  let monthlyProof: MonthlyPaymentResolution | undefined;
  if (type.startsWith("payment_intent.") && typeof object.id === "string") {
    if (!attempt && hasExplicitNonProgramKind(object.metadata)) return "not_program";
    if (attempt?.pricingMode !== "one_time") {
      const resolution = await resolveMonthlyPaymentIntent(admin, stripe, object.id);
      if (resolution.kind === "program") {
        if (attempt && attempt.id !== resolution.attempt?.id) return "failed";
        attempt = resolution.attempt ?? null;
        monthlyProof = resolution;
      } else if (
        attempt?.pricingMode === "monthly" ||
        (!attempt && (resolution.kind === "unresolved" || resolution.kind === "unavailable"))
      ) {
        return "failed";
      }
    }
  }
  if (!attempt) return isProgramKind(object.metadata) ? "failed" : "not_program";
  if (
    metadataPresentButInvalid(object.metadata) ||
    !await providerScopeMatchesAttempt(stripe, deps.getConfig(), attempt, event)
  ) return "failed";

  try {
    if (type.startsWith("checkout.session.")) {
      if (["checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed", "checkout.session.expired"].includes(type)) {
        return await processCheckoutSession(admin, deps.getStripe(), attempt, event, object) ? "handled" : "failed";
      }
      return "failed";
    }
    if (type.startsWith("payment_intent.")) {
      if (["payment_intent.succeeded", "payment_intent.payment_failed"].includes(type)) {
        return await processPaymentIntent(admin, stripe, attempt, event, object, monthlyProof) ? "handled" : "failed";
      }
      return "failed";
    }
    if (type.startsWith("customer.subscription.")) {
      if ([
        "customer.subscription.created",
        "customer.subscription.updated",
        "customer.subscription.deleted",
        "customer.subscription.paused",
        "customer.subscription.resumed",
      ].includes(type)) {
        return await processSubscriptionEvent(admin, deps.getStripe(), attempt, object) ? "handled" : "failed";
      }
      return "failed";
    }
    if (type === "invoice.paid" || type === "invoice.payment_failed") {
      return await processInvoice(admin, deps.getStripe(), attempt, event, object) ? "handled" : "failed";
    }
    return isProgramKind(object.metadata) ? "failed" : "not_program";
  } catch {
    return "failed";
  }
}

export async function handleProgramStripeEvent(
  event: Stripe.Event,
  deps: ProgramBillingDependencies = runtimeDependencies(),
): Promise<ProgramResult> {
  try {
    return await handleProgramStripeEventWithDependencies(deps, event);
  } catch {
    return "failed";
  }
}

async function cancelProgramSubscriptionWithDependencies(
  deps: ProgramBillingDependencies,
  memberId: string,
  programId: string,
) {
  if (!isProgramId(memberId) || !isProgramId(programId)) return { error: neutralCancelError };
  try {
    const admin = deps.getAdmin();
    const { data: rawAttempts, error } = await admin
      .from("program_checkout_attempts")
      .select("*")
      .eq("program_id", programId)
      .eq("member_id", memberId)
      .eq("pricing_mode", "monthly")
      .not("stripe_subscription_id", "is", null)
      .not("status", "in", "(failed,expired)")
      .order("created_at", { ascending: false })
      .limit(10);
    if (error || !Array.isArray(rawAttempts)) return { error: neutralCancelError };
    const stripe = deps.getStripe();
    const config = deps.getConfig();
    for (const rawAttempt of rawAttempts) {
      const attempt = asAttempt(rawAttempt);
      if (!attempt || attempt.memberId !== memberId || attempt.programId !== programId ||
        attempt.pricingMode !== "monthly" || !attempt.stripeSubscriptionId ||
        attempt.status === "failed" || attempt.status === "expired") continue;
      if (!await providerScopeMatchesAttempt(stripe, config, attempt)) return { error: neutralCancelError };
      const current = await currentSubscription(stripe, attempt.stripeSubscriptionId);
      const customerId = expandableId(current?.customer);
      if (!current || !customerId || !validateProgramSubscription(current, attempt, customerId)) {
        return { error: neutralCancelError };
      }
      if (["canceled", "incomplete_expired"].includes(current.status)) continue;
      if (!["incomplete", "trialing", "active", "past_due", "unpaid", "paused"].includes(current.status)) {
        return { error: neutralCancelError };
      }

      const { data: grant, error: grantError } = await admin
        .from("program_access_grants")
        .select("source_attempt_id, program_id, member_id, source_type, status, stripe_subscription_id, stripe_customer_id, merchant_account_id, connected_account_id, livemode")
        .eq("source_attempt_id", attempt.id)
        .maybeSingle();
      if (grantError || (grant && (
        grant.program_id !== attempt.programId ||
        grant.member_id !== attempt.memberId ||
        grant.source_type !== "monthly" ||
        grant.stripe_subscription_id !== attempt.stripeSubscriptionId ||
        grant.stripe_customer_id !== customerId ||
        grant.merchant_account_id !== attempt.merchantAccountId ||
        grant.connected_account_id !== attempt.connectedAccountId ||
        grant.livemode !== attempt.livemode
      ))) return { error: neutralCancelError };

      const subscription = current.cancel_at_period_end
        ? current
        : await stripe.subscriptions.update(current.id, { cancel_at_period_end: true });
      if (!validateProgramSubscription(subscription, attempt, customerId) || !subscription.cancel_at_period_end ||
        !await syncSubscriptionLifecycle(admin, attempt, subscription)) return { error: neutralCancelError };
      return { message: "Your subscription will end after the current paid period." };
    }
    return { error: neutralCancelError };
  } catch {
    return { error: neutralCancelError };
  }
}

// Only the admin account closure flow calls this. The provider and ownership checks
// are identical to the immediate cancellation used by program billing reconciliation.
export async function closeMemberProgramBilling(memberId: string) {
  const deps = runtimeDependencies();
  const admin = deps.getAdmin();
  const { data, count, error } = await admin.from("program_checkout_attempts")
    .select("*", { count: "exact" }).eq("member_id", memberId);
  if (error || !data || count !== data.length) throw new Error("Program history unavailable.");
  for (const row of data) {
    if (["creating", "open", "unknown", "held"].includes(row.status)) {
      throw new Error("Resolve open program payments before deleting the account.");
    }
    if (row.pricing_mode !== "monthly" || !row.stripe_subscription_id) continue;
    const attempt = asAttempt(row);
    const stripe = deps.getStripe();
    if (!attempt || attempt.memberId !== memberId || !attempt.stripeSubscriptionId ||
        !await providerScopeMatchesAttempt(stripe, deps.getConfig(), attempt) ||
        !await stopMonthlySubscriptionAfterRisk(admin, stripe, attempt)) {
      throw new Error("Program subscription cancellation was not confirmed.");
    }
  }
}

export async function cancelProgramSubscription(memberId: string, programId: string) {
  return cancelProgramSubscriptionWithDependencies(runtimeDependencies(), memberId, programId);
}
