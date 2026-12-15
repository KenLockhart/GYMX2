import "server-only";
import { after } from "next/server";
import type Stripe from "stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { recordAffiliateCommissions } from "@/lib/affiliate-server";
import { notifyNewSale } from "@/lib/notify";
import { getStripe } from "@/lib/stripe";
import { recordLegacyPhysicalPaidResolution } from "@/lib/printful/legacy-paid-resolution";
import {
  confirmArmoryCheckoutSession,
  recordArmoryCheckoutPurchase,
} from "@/lib/armory-purchases";

// Saves a completed Checkout payment. Safe to call more than once for the same session:
// the webhook and the buyer's return to the site may both report it.
export async function recordPurchase(session: Stripe.Checkout.Session) {
  if (
    session.metadata?.kind === "armory_purchase" ||
    session.metadata?.armory_checkout_intent_id
  ) {
    return recordArmoryCheckoutPurchase(session);
  }
  if (session.payment_status !== "paid") return false;
  const { item_id, member_id, seller_id, item_title, fee_cents, kind, size } = session.metadata ?? {};
  if (!item_id || !member_id || !item_title) return false;

  // Gear needs shipping. Stripe collected the address at checkout.
  const isGear = kind === "product";
  if (isGear) {
    const admin = createAdminClient();
    const { data: priorPurchase, error: priorPurchaseError } = await admin
      .from("purchases")
      .select("id")
      .eq("stripe_session_id", session.id)
      .maybeSingle();
    if (priorPurchaseError) return false;
    if (priorPurchase) return true;

    const resolution = await recordLegacyPhysicalPaidResolution(
      admin,
      {
        sessionId: session.id,
        paymentIntentId:
          typeof session.payment_intent === "string"
            ? session.payment_intent
            : session.payment_intent?.id ?? null,
        amountCents: session.amount_total,
        currency: session.currency,
        paymentStatus: session.payment_status,
        checkoutIntentId: null,
      },
    );
    if (resolution === "recorded") return true;
    if (resolution === "failed") return false;
  }
  const shipping = session.collected_information?.shipping_details ?? null;

  const { data: inserted, error } = await createAdminClient()
    .from("purchases")
    .upsert(
      {
        item_id,
        member_id,
        seller_id: seller_id || null,
        item_title,
        amount_cents: session.amount_total ?? 0,
        fee_cents: Number(fee_cents ?? 0),
        currency: session.currency ?? "usd",
        stripe_session_id: session.id,
        size: size || null,
        shipping_cents: isGear ? (session.shipping_cost?.amount_total ?? 0) : 0,
        shipping_name: isGear ? (shipping?.name ?? null) : null,
        shipping_address: isGear ? (shipping?.address ?? null) : null,
        fulfillment_status: isGear ? "to_ship" : "not_needed",
      },
      { onConflict: "stripe_session_id", ignoreDuplicates: true },
    )
    .select("id");
  if (error) {
    console.error(error);
    return false;
  }
  // Only a newly saved order emails the seller, so the webhook and the buyer's return can't both send one.
  const purchaseId = inserted?.[0]?.id as string | undefined;
  if (purchaseId) {
    after(async () => {
      let notificationError: unknown;
      try {
        await notifyNewSale(purchaseId);
      } catch (error) {
        notificationError = error;
      }
      await recordAffiliateCommissions(purchaseId);
      if (notificationError) throw notificationError;
    });
  }
  return true;
}

// When the buyer comes back from Stripe, check the payment straight away rather than wait for the webhook.
export async function confirmCheckoutSession(sessionId: string, memberId: string) {
  try {
    const session = await getStripe().checkout.sessions.retrieve(sessionId);
    if (
      session.metadata?.kind === "armory_purchase" ||
      session.metadata?.armory_checkout_intent_id
    ) {
      return await confirmArmoryCheckoutSession(sessionId, memberId);
    }
    if (session.metadata?.member_id !== memberId) return false;
    return await recordPurchase(session);
  } catch (error) {
    console.error(error);
    return false;
  }
}

// Refreshes whether a coach's Stripe account can take payments and receive payouts.
export async function refreshPayoutAccount(coachId: string, stripeAccountId: string) {
  const account = await getStripe().accounts.retrieve(stripeAccountId);
  const status = {
    charges_enabled: Boolean(account.charges_enabled),
    payouts_enabled: Boolean(account.payouts_enabled),
  };
  await createAdminClient().from("payout_accounts").update(status).eq("coach_id", coachId);
  return status;
}
