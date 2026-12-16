import "server-only";
import { after } from "next/server";
import type Stripe from "stripe";
import { voidCommissionsForPurchase } from "@/lib/affiliate-server";
import { translate } from "@/i18n/phrases";
import { loadRecipient, sendEmail } from "@/lib/email";
import { refundEmail } from "@/lib/email-templates";
import {
  invoiceForPaymentIntent,
  invoicePaymentIntent,
} from "@/lib/membership-server";
import { recordFinanceDomainOutcome } from "@/lib/finance/capture-server";
import { getStripe } from "@/lib/stripe";
import {
  isArmoryChargeRefunded,
  isLegacyPurchaseFullyRefunded,
} from "@/lib/armory-commerce-core";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSiteUrl } from "@/lib/supabase/env";

type PurchaseForRefund = {
  id: string;
  member_id: string | null;
  seller_id: string | null;
  item_title: string;
  amount_cents: number;
  stripe_session_id: string;
  checkout_intent_id: string | null;
  fulfillment_status: string;
  refunded_at: string | null;
};

const COLUMNS =
  "id, member_id, seller_id, item_title, amount_cents, stripe_session_id, checkout_intent_id, fulfillment_status, refunded_at";

type RefundDomainOutcome = "recorded" | "no_op" | "retryable_failure";

type RefundDomainResult = {
  outcome: RefundDomainOutcome;
  safeCode: "refund_recorded" | "refund_already_recorded" | "refund_update_retryable";
  replayable: boolean;
};

async function reportRefundResult(purchaseId: string, result: RefundDomainResult) {
  const report = await recordFinanceDomainOutcome({
    source_kind: "purchase",
    source_id: purchaseId,
    stage: "refund.record",
    outcome: result.outcome,
    safe_code: result.safeCode,
    safe_evidence: {
      decision_code: "not_applicable",
      replayable: result.replayable,
    },
  });
  if (
    report.status !== "inactive" &&
    (report.status !== "recorded" || report.outcome !== result.outcome)
  ) {
    throw new Error("Refund finance outcome was not durably recorded");
  }
}

class RefundStageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RefundStageError";
  }
}

// Refunds an order in full through Stripe, then records it. For a coach's sale, the coach's share
// is taken back and GYMX2 returns its fee, so the buyer gets everything back.
// The caller must already have checked that this person may refund the order.
export async function refundPurchase(purchaseId: string, refundedBy: string) {
  const admin = createAdminClient();
  const { data: purchase } = await admin
    .from("purchases")
    .select(COLUMNS)
    .eq("id", purchaseId)
    .maybeSingle<PurchaseForRefund>();
  if (!purchase) return { error: "We couldn't find that order." };
  if (purchase.refunded_at)
    return { error: "This order was already refunded." };
  const stripe = getStripe();
  try {
    // Armory orders are Checkout sessions; membership payments are invoices.
    let intent: Stripe.PaymentIntent | null;
    if (purchase.stripe_session_id.startsWith("in_")) {
      const intentId = await invoicePaymentIntent(purchase.stripe_session_id);
      intent = intentId ? await stripe.paymentIntents.retrieve(intentId) : null;
    } else {
      const session = await stripe.checkout.sessions.retrieve(
        purchase.stripe_session_id,
        {
          expand: ["payment_intent"],
        },
      );
      intent = session.payment_intent as Stripe.PaymentIntent | null;
    }
    if (!intent) return { error: "Stripe has no payment for this order." };
    const toCoach = Boolean(intent.transfer_data?.destination);
    await stripe.refunds.create(
      {
        payment_intent: intent.id,
        ...(toCoach
          ? { reverse_transfer: true, refund_application_fee: true }
          : {}),
        metadata: { purchase_id: purchase.id, refunded_by: refundedBy },
      },
      // The same order can't be refunded twice, even if the button is pressed twice.
      { idempotencyKey: `gymx2-refund-${purchase.id}` },
    );
  } catch (error) {
    // Already refunded in Stripe (say, from its dashboard): just record it here.
    if ((error as { code?: string }).code !== "charge_already_refunded") {
      console.error(error);
      return {
        error:
          "Stripe couldn't refund this order. Please try again, or refund it from the Stripe dashboard.",
      };
    }
  }

  try {
    await recordRefund(purchase, refundedBy);
  } catch {
    return {
      error:
        "Stripe processed the refund, but recording the refund and commission updates is still pending.",
    };
  }
  return { ok: true as const };
}

// Marks an order refunded (from the button, or when Stripe reports a refund made in its dashboard)
// and emails the buyer and seller. Safe to call twice: only the first call changes anything.
export async function recordRefund(
  purchase: PurchaseForRefund,
  refundedBy: string | null,
) {
  const cancelled = purchase.fulfillment_status === "to_ship";
  const { data, error } = await createAdminClient()
    .from("purchases")
    .update({
      refunded_at: new Date().toISOString(),
      ...(cancelled ? { fulfillment_status: "cancelled" } : {}),
    })
    .eq("id", purchase.id)
    .is("refunded_at", null)
    .select("id");
  if (error) {
    const result: RefundDomainResult = {
      outcome: "retryable_failure",
      safeCode: "refund_update_retryable",
      replayable: true,
    };
    await reportRefundResult(purchase.id, result);
    throw new RefundStageError("Refund purchase update failed");
  }

  let alreadyRefunded = false;
  if (!data?.length) {
    const { data: persisted, error: verificationError } = await createAdminClient()
      .from("purchases")
      .select("id, refunded_at")
      .eq("id", purchase.id)
      .maybeSingle<{ id: string; refunded_at: string | null }>();

    if (verificationError || !persisted?.refunded_at) {
      const result: RefundDomainResult = {
        outcome: "retryable_failure",
        safeCode: "refund_update_retryable",
        replayable: true,
      };
      await reportRefundResult(purchase.id, result);
      throw new RefundStageError("Refund purchase update could not be verified");
    }
    alreadyRefunded = true;
  }

  const newlyRefunded = !alreadyRefunded;
  const refundResult: RefundDomainResult = newlyRefunded
    ? { outcome: "recorded", safeCode: "refund_recorded", replayable: false }
    : { outcome: "no_op", safeCode: "refund_already_recorded", replayable: false };

  if (newlyRefunded) {
    after(async () => {
      try {
        const buyer = purchase.member_id
          ? await loadRecipient(purchase.member_id)
          : null;
        const common = {
          siteUrl: getSiteUrl(),
          itemTitle: purchase.item_title,
          amountCents: purchase.amount_cents,
          buyerName: buyer?.name ?? "",
          orderCancelled: cancelled,
        };
        if (buyer)
          await sendEmail(
            buyer.email,
            refundEmail({ ...common, locale: buyer.locale, audience: "buyer" }),
          );
        else if (purchase.checkout_intent_id) {
          const { data: buyerIntent } = await createAdminClient()
            .from("armory_checkout_intents")
            .select("buyer_was_guest, guest_email, locale")
            .eq("id", purchase.checkout_intent_id)
            .maybeSingle<{
              buyer_was_guest: boolean;
              guest_email: string | null;
              locale: "en" | "es";
            }>();
          if (buyerIntent?.buyer_was_guest && buyerIntent.guest_email) {
            await sendEmail(
              buyerIntent.guest_email,
              refundEmail({
                ...common,
                locale: buyerIntent.locale,
                audience: "buyer",
              }),
            );
          }
        }
        if (purchase.seller_id && purchase.seller_id !== refundedBy) {
          const seller = await loadRecipient(purchase.seller_id);
          if (seller)
            await sendEmail(
              seller.email,
              refundEmail({
                ...common,
                buyerName:
                  common.buyerName || translate("A member", seller.locale),
                locale: seller.locale,
                audience: "seller",
              }),
            );
        }
      } catch (error) {
        console.error("Refund emails failed", error);
      }
    });
  }

  await reportRefundResult(purchase.id, refundResult);

  // Also run this on duplicate refund deliveries. A committed refunded_at marker proves only the
  // refund stage; the commission.void stage has its own durable result and retry path.
  const voidResult = await voidCommissionsForPurchase(purchase.id);
  if (voidResult.outcome === "retryable_failure" || voidResult.outcome === "needs_review") {
    throw new RefundStageError("Refund commission update is pending");
  }
}

// A full refund made in the Stripe dashboard: find the order it belongs to and record it.
export async function recordRefundFromCharge(charge: Stripe.Charge) {
  const paymentIntentId =
    typeof charge.payment_intent === "string"
      ? charge.payment_intent
      : charge.payment_intent?.id;
  if (!paymentIntentId) return;

  const paymentIntent = await getStripe().paymentIntents.retrieve(paymentIntentId);
  if (paymentIntent.metadata.kind === "armory_purchase") {
    if (!isArmoryChargeRefunded({ refunded: charge.refunded, amountRefunded: charge.amount_refunded })) return;
    const { data: purchaseId, error } = await createAdminClient().rpc(
      "mark_armory_payment_refunded",
      {
        target_payment_intent_id: paymentIntentId,
        target_charge_id: charge.id,
      },
    );
    if (error) throw error;
    if (typeof purchaseId === "string") {
      const { data: purchase } = await createAdminClient()
        .from("purchases")
        .select(COLUMNS)
        .eq("id", purchaseId)
        .maybeSingle<PurchaseForRefund>();
      if (purchase) await recordRefund(purchase, null);
    }
    return;
  }

  // Keep the historical coach/legacy path full-refund-only. Partial refunds for that namespace
  // must not revoke the whole purchase or void its full commission.
  if (!isLegacyPurchaseFullyRefunded(charge.refunded)) return;

  const sessions = await getStripe().checkout.sessions.list({
    payment_intent: paymentIntentId,
    limit: 1,
  });
  const sessionId =
    sessions.data[0]?.id ??
    (await invoiceForPaymentIntent(paymentIntentId));
  if (!sessionId) return;
  const { data: purchase } = await createAdminClient()
    .from("purchases")
    .select(COLUMNS)
    .eq("stripe_session_id", sessionId)
    .maybeSingle<PurchaseForRefund>();
  if (purchase) await recordRefund(purchase, null);
}
