import "server-only";
import type Stripe from "stripe";
import { PLATFORM_PLANS, type PlatformTier } from "./platform-memberships";

function ref(value: string | { id?: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id;
}

function belongsTo(invoice: Stripe.Invoice, sub: Stripe.Subscription) {
  const parent = invoice.parent?.subscription_details;
  return ref(parent?.subscription) === sub.id && ref(invoice.customer) === ref(sub.customer) &&
    invoice.currency === "usd" && invoice.livemode === sub.livemode &&
    parent?.metadata?.kind === "platform_membership" &&
    parent.metadata.member_id === sub.metadata.member_id;
}

function priceFor(line: Stripe.InvoiceLineItem, sub: Stripe.Subscription, item: Stripe.SubscriptionItem) {
  const detail = line.parent?.subscription_item_details;
  if (!detail || detail.proration || detail.subscription !== sub.id ||
      detail.subscription_item !== item.id || line.quantity !== 1 ||
      !Number.isSafeInteger(line.amount) || line.amount <= 0) return null;
  const discounts = (line.discount_amounts ?? []).reduce((sum, d) => sum + d.amount, 0);
  const credits = (line.pretax_credit_amounts ?? []).reduce((sum, d) => sum + d.amount, 0);
  if (!(line.amount > Math.max(discounts, credits))) return null;
  return ref(line.pricing?.price_details?.price);
}

// A positive invoice alone can outlive a refund. Verify its settled payment.
async function settledPayment(stripe: Stripe, invoice: Stripe.Invoice) {
  const payments = await stripe.invoicePayments.list({
    invoice: invoice.id, status: "paid", limit: 10, expand: ["data.payment.payment_intent"],
  });
  for (const row of payments.data) {
    if (row.status !== "paid" || !row.amount_paid || row.amount_paid <= 0 ||
        ref(row.invoice) !== invoice.id || row.currency !== invoice.currency) continue;
    const pi = row.payment.payment_intent;
    const chargeId = ref(row.payment.charge) ??
      (pi && typeof pi !== "string" && pi.status === "succeeded" ? ref(pi.latest_charge) : null);
    if (!chargeId) continue;
    const charge = await stripe.charges.retrieve(chargeId);
    if (charge.paid && charge.captured && charge.amount_captured > 0 && !charge.disputed &&
        !charge.refunded && charge.amount_refunded === 0 && charge.currency === invoice.currency &&
        ref(charge.customer) === ref(invoice.customer)) return true;
  }
  return false;
}

// Re-read Stripe, never a checkout redirect or an email. Only a scheduled
// automatic renewal contiguous with the previous paid period can qualify.
export async function verifyRenewalRetry(
  stripe: Stripe,
  subscription: Stripe.Subscription,
  item: Stripe.SubscriptionItem,
  tier: PlatformTier,
  prices: Record<PlatformTier, string | null>,
) {
  if (subscription.status !== "past_due" || subscription.pause_collection ||
      subscription.collection_method !== "charge_automatically" ||
      subscription.metadata.kind !== "platform_membership" || !subscription.metadata.member_id ||
      !subscription.latest_invoice) return null;
  const current = typeof subscription.latest_invoice === "string"
    ? await stripe.invoices.retrieve(subscription.latest_invoice) : subscription.latest_invoice;
  const now = Math.floor(Date.now() / 1000);
  const next = current.next_payment_attempt;
  if (!current.id || !belongsTo(current, subscription) || current.status !== "open" ||
      current.billing_reason !== "subscription_cycle" || current.collection_method !== "charge_automatically" ||
      current.auto_advance !== true || !current.attempted || !(current.attempt_count > 0) ||
      !(current.amount_remaining > 0) || !next || !Number.isSafeInteger(next) ||
      next <= now || next > item.current_period_end || item.current_period_start > now ||
      (subscription.cancel_at && subscription.cancel_at < next) ||
      !current.lines.data.some(line => priceFor(line, subscription, item) === item.price.id &&
        line.period.start === item.current_period_start && line.period.end === item.current_period_end)) return null;

  const paid = await stripe.invoices.list({
    customer: ref(subscription.customer), subscription: subscription.id, status: "paid", limit: 12,
  });
  for (const invoice of paid.data) {
    if (!invoice.id || invoice.id === current.id || !belongsTo(invoice, subscription) ||
        invoice.status !== "paid" || !(invoice.amount_paid > 0) || invoice.amount_remaining !== 0 ||
        invoice.post_payment_credit_notes_amount > 0) continue;
    for (const line of invoice.lines.data) {
      if (line.period.end !== item.current_period_start || line.period.start >= line.period.end) continue;
      const price = priceFor(line, subscription, item);
      if (!price) continue;
      // A renewal at a new price must never grant an unpaid upgrade.
      const paidTier = price === item.price.id ? tier : PLATFORM_PLANS.find(p => prices[p.tier] === price)?.tier;
      if (!paidTier || !await settledPayment(stripe, invoice)) continue;
      return {
        paid_tier: paidTier, paid_invoice: invoice.id, open_invoice: current.id,
        paid_through: new Date(line.period.end * 1000).toISOString(),
        next_attempt: new Date(next * 1000).toISOString(),
        amount_paid: invoice.amount_paid, amount_remaining: current.amount_remaining,
        billing_reason: current.billing_reason,
      };
    }
  }
  return null;
}
