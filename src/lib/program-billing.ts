import { MEMBERSHIP_FEE_PERCENT } from "@/lib/memberships";

export type ProgramBillingPricingMode = "one_time" | "monthly";
export type ProgramBillingStatus =
  | "creating"
  | "open"
  | "unknown"
  | "settled"
  | "failed"
  | "expired"
  | "held";

type JsonRecord = Record<string, unknown>;

export type ProgramCheckoutAttempt = {
  id: string;
  programId: string;
  memberId: string;
  sellerId: string;
  title: string;
  description: string;
  platformOwned: boolean;
  pricingMode: ProgramBillingPricingMode;
  checkoutMode: "payment" | "subscription";
  offerRevision: number;
  priceCents: number;
  currency: "usd";
  merchantAccountId: string;
  connectedAccountId: string | null;
  livemode: boolean;
  sellerFeePercent: number;
  sellerFeeCents: number;
  idempotencyKey: string;
  createdAtMs: number;
  status: ProgramBillingStatus;
  checkoutRequest: JsonRecord;
  stripeSessionId: string | null;
  stripePaymentIntentId: string | null;
  stripeInvoiceId: string | null;
  stripeSubscriptionId: string | null;
  stripeCustomerId: string | null;
  paidThrough: string | null;
  subscriptionState: string | null;
  cancelAtPeriodEnd: boolean;
};

export function asRecord(value: unknown): JsonRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

export function expandableId(value: unknown): string | null {
  if (typeof value === "string" && value.length > 0) return value;
  const expanded = asRecord(value);
  return typeof expanded?.id === "string" && expanded.id.length > 0
    ? expanded.id
    : null;
}

export function isProgramId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}

export function isProgramPriceCents(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1_000 &&
    value <= 99_999_999
  );
}

export function programCheckoutMode(
  mode: ProgramBillingPricingMode,
): "payment" | "subscription" {
  return mode === "monthly" ? "subscription" : "payment";
}

export function programSellerFee(priceCents: number, platformOwned: boolean) {
  const percent = platformOwned ? 0 : MEMBERSHIP_FEE_PERCENT;
  return {
    percent,
    cents: platformOwned ? 0 : Math.round((priceCents * percent) / 100),
  };
}

function exactKeys(value: JsonRecord, expected: string[]) {
  const keys = Object.keys(value).sort();
  return keys.length === expected.length &&
    keys.every((key, index) => key === [...expected].sort()[index]);
}

export function programMetadataForAttempt(attempt: ProgramCheckoutAttempt) {
  return {
    kind:
      attempt.pricingMode === "monthly"
        ? "program_subscription"
        : "program_purchase",
    attempt_id: attempt.id,
    program_id: attempt.programId,
    member_id: attempt.memberId,
    seller_id: attempt.sellerId,
    offer_revision: String(attempt.offerRevision),
    price_cents: String(attempt.priceCents),
    currency: "usd",
    merchant_account_id: attempt.merchantAccountId,
    connected_account_id: attempt.connectedAccountId ?? "",
  };
}

function metadataMatches(value: unknown, expected: Record<string, string>) {
  const metadata = asRecord(value);
  if (!metadata || !exactKeys(metadata, Object.keys(expected))) return false;
  return Object.entries(expected).every(([key, expectedValue]) =>
    typeof metadata[key] === "string" && metadata[key] === expectedValue,
  );
}

function isEmptyOrNullList(value: unknown): boolean {
  return value === null || (Array.isArray(value) && value.length === 0);
}

function validProgramReturnUrl(
  value: unknown,
  programId: string,
  kind: "success" | "cancel",
) {
  if (typeof value !== "string") return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  const local =
    host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  const trustedHost =
    host === "gymx2.com" ||
    host === "www.gymx2.com" ||
    host.endsWith(".vercel.app") ||
    local;
  if (
    !trustedHost ||
    url.username ||
    url.password ||
    url.pathname !== "/programs/" + programId ||
    url.hash !== "" ||
    (url.protocol !== "https:" && !(local && url.protocol === "http:"))
  ) {
    return false;
  }
  if (kind === "success") {
    return (
      url.searchParams.get("checkout") === "return" &&
      url.searchParams.get("session_id") === "{CHECKOUT_SESSION_ID}" &&
      [...url.searchParams.keys()].length === 2
    );
  }
  return (
    url.searchParams.get("checkout") === "cancelled" &&
    [...url.searchParams.keys()].length === 1
  );
}

function checkoutRequestMatches(attempt: ProgramCheckoutAttempt) {
  const request = attempt.checkoutRequest;
  const commonKeys = [
    "mode",
    "client_reference_id",
    "line_items",
    "success_url",
    "cancel_url",
    "allow_promotion_codes",
    "metadata",
  ];
  const extraKeys =
    attempt.pricingMode === "monthly"
      ? ["subscription_data"]
      : ["payment_intent_data", "customer_creation"];
  if (!exactKeys(request, [...commonKeys, ...extraKeys])) return false;
  if (
    request.mode !== attempt.checkoutMode ||
    request.client_reference_id !== attempt.memberId ||
    request.allow_promotion_codes !== false ||
    !validProgramReturnUrl(request.success_url, attempt.programId, "success") ||
    !validProgramReturnUrl(request.cancel_url, attempt.programId, "cancel") ||
    !metadataMatches(request.metadata, programMetadataForAttempt(attempt))
  ) {
    return false;
  }

  const lineItems = request.line_items;
  if (!Array.isArray(lineItems) || lineItems.length !== 1) return false;
  const item = asRecord(lineItems[0]);
  const priceData = asRecord(item?.price_data);
  const productData = asRecord(priceData?.product_data);
  if (
    !item ||
    !exactKeys(item, ["quantity", "price_data"]) ||
    item.quantity !== 1 ||
    !priceData ||
    !productData ||
    priceData.currency !== "usd" ||
    priceData.unit_amount !== attempt.priceCents ||
    productData.name !== attempt.title ||
    productData.description !== stripeProductDescription(attempt.description)
  ) {
    return false;
  }

  if (attempt.pricingMode === "monthly") {
    const recurring = asRecord(priceData.recurring);
    const subscription = asRecord(request.subscription_data);
    const expectedSubscriptionKeys = [
      "metadata",
      ...(attempt.connectedAccountId
        ? ["application_fee_percent", "transfer_data"]
        : []),
    ];
    const transfer = asRecord(subscription?.transfer_data);
    if (
      !exactKeys(priceData, ["currency", "unit_amount", "product_data", "recurring"]) ||
      !recurring ||
      !exactKeys(recurring, ["interval"]) ||
      recurring.interval !== "month" ||
      !subscription ||
      !exactKeys(subscription, expectedSubscriptionKeys) ||
      !metadataMatches(subscription.metadata, programMetadataForAttempt(attempt)) ||
      (attempt.connectedAccountId !== null &&
        (subscription.application_fee_percent !== attempt.sellerFeePercent ||
          !transfer ||
          !exactKeys(transfer, ["destination"]) ||
          transfer.destination !== attempt.connectedAccountId))
    ) {
      return false;
    }
  } else {
    const paymentIntent = asRecord(request.payment_intent_data);
    const expectedPaymentIntentKeys = [
      "metadata",
      ...(attempt.connectedAccountId
        ? ["application_fee_amount", "transfer_data"]
        : []),
    ];
    const transfer = asRecord(paymentIntent?.transfer_data);
    if (
      exactKeys(priceData, ["currency", "unit_amount", "product_data", "recurring"]) ||
      !exactKeys(priceData, ["currency", "unit_amount", "product_data"]) ||
      !paymentIntent ||
      !exactKeys(paymentIntent, expectedPaymentIntentKeys) ||
      !metadataMatches(paymentIntent.metadata, programMetadataForAttempt(attempt)) ||
      request.customer_creation !== "always" ||
      (attempt.connectedAccountId !== null &&
        (paymentIntent.application_fee_amount !== attempt.sellerFeeCents ||
          !transfer ||
          !exactKeys(transfer, ["destination"]) ||
          transfer.destination !== attempt.connectedAccountId))
    ) {
      return false;
    }
  }
  return true;
}

export function stripeProductDescription(description: string) {
  return Array.from(description).slice(0, 500).join("");
}

const validStatuses = new Set<ProgramBillingStatus>([
  "creating",
  "open",
  "unknown",
  "settled",
  "failed",
  "expired",
  "held",
]);

export function parseProgramCheckoutAttempt(
  value: unknown,
): ProgramCheckoutAttempt | null {
  const row = asRecord(value);
  if (!row) return null;
  const pricingMode = row.pricing_mode;
  if (pricingMode !== "one_time" && pricingMode !== "monthly") return null;
  const status = row.status;
  if (typeof status !== "string" || !validStatuses.has(status as ProgramBillingStatus)) {
    return null;
  }
  const snapshot = asRecord(row.provider_request_snapshot);
  const request = asRecord(snapshot?.checkout_request);
  const snapshotTime = Date.parse(
    typeof snapshot?.created_before_provider_request === "string"
      ? snapshot.created_before_provider_request
      : "",
  );
  const createdAtMs = Date.parse(
    typeof row.created_at === "string" ? row.created_at : "",
  );
  const fee =
    typeof row.price_cents === "number" && typeof row.platform_owned === "boolean"
      ? programSellerFee(row.price_cents, row.platform_owned)
      : null;
  const connectedAccountId = row.connected_account_id;
  const nullableProviderId = (key: string) => {
    const field = row[key];
    return field === null || field === undefined
      ? null
      : typeof field === "string" && field.length > 0
        ? field
        : undefined;
  };
  const stripeSessionId = nullableProviderId("stripe_session_id");
  const stripePaymentIntentId = nullableProviderId("stripe_payment_intent_id");
  const stripeInvoiceId = nullableProviderId("stripe_invoice_id");
  const stripeSubscriptionId = nullableProviderId("stripe_subscription_id");
  const stripeCustomerId = nullableProviderId("stripe_customer_id");
  const paidThrough = nullableProviderId("paid_through");
  const subscriptionState = nullableProviderId("subscription_state");
  if (
    !isProgramId(row.id) ||
    !isProgramId(row.program_id) ||
    !isProgramId(row.member_id) ||
    !isProgramId(row.seller_id) ||
    typeof row.program_title_snapshot !== "string" ||
    row.program_title_snapshot.length === 0 ||
    typeof row.program_description_snapshot !== "string" ||
    typeof row.platform_owned !== "boolean" ||
    !Number.isInteger(row.offer_revision) ||
    (row.offer_revision as number) < 1 ||
    !isProgramPriceCents(row.price_cents) ||
    row.currency !== "usd" ||
    typeof row.merchant_account_id !== "string" ||
    !/^acct_[A-Za-z0-9]+$/.test(row.merchant_account_id) ||
    (connectedAccountId !== null &&
      (typeof connectedAccountId !== "string" ||
        !/^acct_[A-Za-z0-9]+$/.test(connectedAccountId))) ||
    typeof row.livemode !== "boolean" ||
    typeof row.seller_fee_percent !== "number" ||
    typeof row.seller_fee_cents !== "number" ||
    !fee ||
    row.seller_fee_percent !== fee.percent ||
    row.seller_fee_cents !== fee.cents ||
    typeof row.idempotency_key !== "string" ||
    row.idempotency_key !== "program-checkout-" + row.id ||
    !Number.isFinite(createdAtMs) ||
    snapshotTime !== createdAtMs ||
    typeof snapshot?.attempt_id !== "string" ||
    snapshot.attempt_id !== row.id ||
    snapshot.program_id !== row.program_id ||
    snapshot.member_id !== row.member_id ||
    snapshot.seller_id !== row.seller_id ||
    snapshot.title !== row.program_title_snapshot ||
    snapshot.description !== row.program_description_snapshot ||
    snapshot.pricing_mode !== pricingMode ||
    snapshot.checkout_mode !== programCheckoutMode(pricingMode) ||
    snapshot.offer_revision !== row.offer_revision ||
    snapshot.price_cents !== row.price_cents ||
    snapshot.currency !== row.currency ||
    snapshot.merchant_account_id !== row.merchant_account_id ||
    snapshot.connected_account_id !== connectedAccountId ||
    snapshot.livemode !== row.livemode ||
    snapshot.seller_fee_percent !== row.seller_fee_percent ||
    snapshot.seller_fee_cents !== row.seller_fee_cents ||
    snapshot.idempotency_key !== row.idempotency_key ||
    !request ||
    stripeSessionId === undefined ||
    stripePaymentIntentId === undefined ||
    stripeInvoiceId === undefined ||
    stripeSubscriptionId === undefined ||
    stripeCustomerId === undefined ||
    paidThrough === undefined ||
    subscriptionState === undefined ||
    typeof row.cancel_at_period_end !== "boolean"
  ) {
    return null;
  }

  const attempt: ProgramCheckoutAttempt = {
    id: row.id,
    programId: row.program_id,
    memberId: row.member_id,
    sellerId: row.seller_id,
    title: row.program_title_snapshot,
    description: row.program_description_snapshot,
    platformOwned: row.platform_owned,
    pricingMode,
    checkoutMode: programCheckoutMode(pricingMode),
    offerRevision: row.offer_revision as number,
    priceCents: row.price_cents,
    currency: "usd",
    merchantAccountId: row.merchant_account_id,
    connectedAccountId,
    livemode: row.livemode,
    sellerFeePercent: fee.percent,
    sellerFeeCents: fee.cents,
    idempotencyKey: row.idempotency_key,
    createdAtMs,
    status: status as ProgramBillingStatus,
    checkoutRequest: request,
    stripeSessionId,
    stripePaymentIntentId,
    stripeInvoiceId,
    stripeSubscriptionId,
    stripeCustomerId,
    paidThrough,
    subscriptionState,
    cancelAtPeriodEnd: row.cancel_at_period_end,
  };
  return checkoutRequestMatches(attempt) ? attempt : null;
}

export function safeStripeCheckoutUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (
    url.protocol !== "https:" ||
    url.hostname.toLowerCase() !== "checkout.stripe.com" ||
    url.username !== "" ||
    url.password !== ""
  ) {
    return null;
  }
  return value;
}

export function validateProgramCheckoutSession(
  value: unknown,
  attempt: ProgramCheckoutAttempt,
): boolean {
  const session = asRecord(value);
  if (!session) return false;
  const customerId = expandableId(session.customer);
  const paymentIntentId = expandableId(session.payment_intent);
  const subscriptionId = expandableId(session.subscription);
  const totalDetails = asRecord(session.total_details);
  const automaticTax = asRecord(session.automatic_tax);
  const discounts = session.discounts;
  const sessionMetadata = programMetadataForAttempt(attempt);
  if (
    typeof session.id !== "string" ||
    session.id.length === 0 ||
    session.mode !== attempt.checkoutMode ||
    (session.status !== "open" &&
      session.status !== "complete" &&
      session.status !== "expired") ||
    session.client_reference_id !== attempt.memberId ||
    session.amount_subtotal !== attempt.priceCents ||
    session.amount_total !== attempt.priceCents ||
    session.currency !== "usd" ||
    session.livemode !== attempt.livemode ||
    session.allow_promotion_codes !== false ||
    automaticTax?.enabled !== false ||
    !Array.isArray(discounts) || discounts.length !== 0 ||
    !metadataMatches(session.metadata, sessionMetadata) ||
    (attempt.stripeSessionId !== null && session.id !== attempt.stripeSessionId) ||
    (attempt.pricingMode === "one_time" && attempt.stripePaymentIntentId !== null &&
      paymentIntentId !== attempt.stripePaymentIntentId) ||
    (attempt.pricingMode === "monthly" && attempt.stripeSubscriptionId !== null &&
      subscriptionId !== attempt.stripeSubscriptionId) ||
    (attempt.stripeCustomerId !== null &&
      customerId !== attempt.stripeCustomerId) ||
    !totalDetails ||
    totalDetails.amount_tax !== 0 ||
    totalDetails.amount_discount !== 0 ||
    totalDetails.amount_shipping !== 0 ||
    (attempt.checkoutMode === "payment" && subscriptionId !== null) ||
    (attempt.checkoutMode === "subscription" && paymentIntentId !== null)
  ) {
    return false;
  }
  return true;
}

function transferDestination(value: unknown): string | null {
  const transfer = asRecord(value);
  return transfer ? expandableId(transfer.destination) : null;
}

export function validateProgramPaymentIntent(
  value: unknown,
  attempt: ProgramCheckoutAttempt,
  expectedCustomerId: string,
  requireSucceeded = true,
  allowUnlabeledMonthlyIntent = false,
): boolean {
  const intent = asRecord(value);
  if (!intent) return false;
  const fee = intent.application_fee_amount;
  const transfer = transferDestination(intent.transfer_data);
  const intentMetadata = asRecord(intent.metadata);
  const metadataValid =
    attempt.pricingMode === "monthly" && allowUnlabeledMonthlyIntent
      ? Boolean(intentMetadata && Object.keys(intentMetadata).length === 0) ||
        metadataMatches(intent.metadata, programMetadataForAttempt(attempt))
      : metadataMatches(intent.metadata, programMetadataForAttempt(attempt));
  return (
    typeof intent.id === "string" &&
    intent.id.length > 0 &&
    (attempt.pricingMode === "monthly" || attempt.stripePaymentIntentId === null ||
      intent.id === attempt.stripePaymentIntentId) &&
    (requireSucceeded ? intent.status === "succeeded" : typeof intent.status === "string") &&
    intent.amount === attempt.priceCents &&
    (requireSucceeded
      ? intent.amount_received === attempt.priceCents
      : typeof intent.amount_received === "number" &&
        intent.amount_received >= 0 &&
        intent.amount_received <= attempt.priceCents) &&
    intent.currency === "usd" &&
    intent.livemode === attempt.livemode &&
    expandableId(intent.customer) === expectedCustomerId &&
    (attempt.stripeCustomerId === null ||
      expectedCustomerId === attempt.stripeCustomerId) &&
    metadataValid &&
    (attempt.connectedAccountId === null
      ? (fee === null || fee === 0) && transfer === null
      : fee === attempt.sellerFeeCents &&
        transfer === attempt.connectedAccountId)
  );
}

export function validateProgramSubscription(
  value: unknown,
  attempt: ProgramCheckoutAttempt,
  expectedCustomerId: string,
): boolean {
  const subscription = asRecord(value);
  if (!subscription) return false;
  const fee = subscription.application_fee_percent;
  const transfer = transferDestination(subscription.transfer_data);
  const ended = subscription.status === "canceled" || subscription.status === "incomplete_expired";
  const expectedSplit = attempt.connectedAccountId === null
    ? ((fee === null || fee === 0) && transfer === null)
    : fee === attempt.sellerFeePercent && transfer === attempt.connectedAccountId;
  const canceledSplit =
    ((fee === null || fee === 0) && transfer === null) ||
    (attempt.connectedAccountId === null
      ? ((fee === null || fee === 0) && transfer === null)
      : fee === attempt.sellerFeePercent && transfer === attempt.connectedAccountId);
  return (
    attempt.pricingMode === "monthly" &&
    typeof subscription.id === "string" &&
    (attempt.stripeSubscriptionId === null ||
      subscription.id === attempt.stripeSubscriptionId) &&
    expandableId(subscription.customer) === expectedCustomerId &&
    (attempt.stripeCustomerId === null ||
      expectedCustomerId === attempt.stripeCustomerId) &&
    subscription.livemode === attempt.livemode &&
    metadataMatches(subscription.metadata, programMetadataForAttempt(attempt)) &&
    (ended ? canceledSplit : expectedSplit)
  );
}

export function invoiceSubscriptionId(value: unknown): string | null {
  const invoice = asRecord(value);
  const parent = asRecord(invoice?.parent);
  const subscriptionDetails = asRecord(parent?.subscription_details);
  return (
    expandableId(subscriptionDetails?.subscription) ??
    expandableId(invoice?.subscription)
  );
}

export type ProgramInvoiceItemProof = {
  subscriptionItemId: string;
  priceId: string;
  productId: string;
};

export function validateProgramPaidInvoice(
  value: unknown,
  attempt: ProgramCheckoutAttempt,
  expectedCustomerId: string,
  expectedSubscriptionId: string,
  expectedItem: ProgramInvoiceItemProof,
): { paymentIntentId: string; paidThrough: string } | null {
  const invoice = asRecord(value);
  const lines = asRecord(invoice?.lines);
  const lineItems = lines?.data;
  const automaticTax = asRecord(invoice?.automatic_tax);
  const payments = asRecord(invoice?.payments);
  const paymentRows = payments?.data;
  if (
    attempt.pricingMode !== "monthly" ||
    !invoice ||
    invoice.status !== "paid" ||
    typeof invoice.id !== "string" || invoice.id.length === 0 ||
    invoice.livemode !== attempt.livemode ||
    invoice.amount_paid !== attempt.priceCents ||
    invoice.amount_due !== attempt.priceCents ||
    invoice.amount_remaining !== 0 ||
    invoice.amount_shipping !== 0 ||
    invoice.total !== attempt.priceCents ||
    invoice.subtotal !== attempt.priceCents ||
    invoice.currency !== "usd" ||
    (invoice.billing_reason !== "subscription_create" &&
      invoice.billing_reason !== "subscription_cycle") ||
    automaticTax?.enabled !== false ||
    !Array.isArray(invoice.discounts) ||
    invoice.discounts.length !== 0 ||
    !isEmptyOrNullList(invoice.total_discount_amounts) ||
    !isEmptyOrNullList(invoice.total_taxes) ||
    !isEmptyOrNullList(invoice.total_pretax_credit_amounts) ||
    !payments ||
    payments.has_more !== false ||
    !Array.isArray(paymentRows) ||
    paymentRows.length !== 1 ||
    expandableId(invoice.customer) !== expectedCustomerId ||
    invoiceSubscriptionId(invoice) !== expectedSubscriptionId ||
    asRecord(invoice.parent)?.type !== "subscription_details" ||
    lines?.has_more !== false ||
    !Array.isArray(lineItems) ||
    lineItems.length !== 1
  ) {
    return null;
  }
  const line = asRecord(lineItems[0]);
  const payment = asRecord(paymentRows[0]);
  const paymentDetails = asRecord(payment?.payment);
  const period = asRecord(line?.period);
  const parent = asRecord(line?.parent);
  const subscriptionDetails = asRecord(parent?.subscription_item_details);
  const pricing = asRecord(line?.pricing);
  const priceDetails = asRecord(pricing?.price_details);
  const periodEnd = period?.end;
  const paymentIntentId = expandableId(paymentDetails?.payment_intent);
  if (
    !line ||
    line.amount !== attempt.priceCents ||
    line.quantity !== 1 ||
    line.currency !== "usd" ||
    expandableId(line.subscription) !== expectedSubscriptionId ||
    parent?.type !== "subscription_item_details" ||
    subscriptionDetails?.subscription !== expectedSubscriptionId ||
    subscriptionDetails.subscription_item !== expectedItem.subscriptionItemId ||
    subscriptionDetails.proration !== false ||
    pricing?.type !== "price_details" ||
    priceDetails?.price !== expectedItem.priceId ||
    priceDetails.product !== expectedItem.productId ||
    Number(pricing.unit_amount_decimal) !== attempt.priceCents ||
    !isEmptyOrNullList(line.discount_amounts) ||
    !Array.isArray(line.discounts) ||
    line.discounts.length !== 0 ||
    !isEmptyOrNullList(line.taxes) ||
    !isEmptyOrNullList(line.pretax_credit_amounts) ||
    payment?.status !== "paid" ||
    payment.amount_paid !== attempt.priceCents ||
    payment.amount_requested !== attempt.priceCents ||
    payment.currency !== "usd" ||
    payment.livemode !== attempt.livemode ||
    paymentDetails?.type !== "payment_intent" ||
    paymentIntentId === null ||
    typeof periodEnd !== "number" ||
    !Number.isInteger(periodEnd) ||
    periodEnd <= 0 ||
    !expectedItem.subscriptionItemId ||
    !expectedItem.priceId ||
    !expectedItem.productId
  ) {
    return null;
  }
  return {
    paymentIntentId,
    paidThrough: new Date(periodEnd * 1000).toISOString(),
  };
}
