import { NextResponse, type NextRequest } from "next/server";
import type Stripe from "stripe";
import { recordPurchase } from "@/lib/purchases";
import { recordMembershipInvoice, syncSubscription, syncSubscriptionById } from "@/lib/membership-server";
import { recordRefundFromCharge } from "@/lib/refunds";
import { getStripe } from "@/lib/stripe";
import {
  recordFreeInviteConversionForInvoice,
  reconcileCanceledFreeInviteSubscription,
} from "@/lib/free-invite-lifecycle";
import {
  releasePlatformCheckout,
  syncPlatformSubscriptionById,
} from "@/lib/platform-membership-server";
import { updateArmoryCheckoutStatus } from "@/lib/armory-purchases";
import { handlePrintfulApparelRiskEvent, handlePrintfulApparelStripeEvent } from "@/lib/printful/apparel-stripe-events";
import { handleProgramStripeEvent } from "@/lib/program-billing-server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  beginFinanceCaptureWebhook,
  failFinanceCaptureWork,
  finishFinanceCaptureWebhook,
  getFinanceCaptureConfiguration,
  materializeFinanceCaptureJob,
  readFinanceCaptureEvidence,
  renewFinanceCaptureJob,
} from "@/lib/finance/capture-server";
import { handleVerifiedStripeWebhook, toFinanceCaptureEventDescriptor, type StripeWebhookDispatchResult, type VerifiedStripeWebhookEvent } from "@/lib/finance/capture-webhook";

export const runtime = "nodejs";

// Stripe calls this after a payment. The signature check proves the message really came from Stripe.
type DomainDispatchOutcome = StripeWebhookDispatchResult["domain_outcome"];
const explicitDispatchOutcomes = new WeakMap<Response, DomainDispatchOutcome>();
const FINANCE_ONLY_NOOP_EVENT_TYPES = new Set([
  "application_fee.created",
  "application_fee.refunded",
  "application_fee.refund.updated",
  "refund.created",
  "refund.updated",
  "refund.failed",
  "transfer.created",
  "transfer.updated",
  "transfer.reversed",
  "payout.created",
  "payout.updated",
  "payout.paid",
  "payout.failed",
  "payout.canceled",
]);

function tagDispatch(response: NextResponse, outcome: DomainDispatchOutcome): NextResponse {
  explicitDispatchOutcomes.set(response, outcome);
  return response;
}

function inferDispatchOutcome(event: Stripe.Event, result: Response): DomainDispatchOutcome {
  if (!result.ok) return "retryable_failure";
  if (FINANCE_ONLY_NOOP_EVENT_TYPES.has(event.type)) return "no_op";
  const object = event.data.object as unknown as Record<string, unknown>;
  const metadata = object.metadata && typeof object.metadata === "object"
    ? object.metadata as Record<string, unknown>
    : {};

  if (event.type === "checkout.session.completed" && object.mode === "subscription") {
    if (metadata.kind === "platform_membership") {
      const subscription = object.subscription;
      return metadata.member_id && metadata.checkout_request_id && typeof subscription === "string"
        ? "completed"
        : "needs_review";
    }
    if (metadata.kind === "armory_purchase") return "no_op";
    if (typeof object.subscription === "string" && metadata.member_id && metadata.coach_id) return "completed";
    return "needs_review";
  }
  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    return object.payment_status === "paid" ? "completed" : "no_op";
  }
  if (event.type === "charge.refunded") return "completed";
  if (event.type.startsWith("charge.dispute.")) {
    return metadata.kind === "printful_apparel_purchase" ? "completed" : "no_op";
  }
  if (event.type === "customer.subscription.paused" || event.type === "customer.subscription.resumed") {
    return metadata.kind === "platform_membership" ? "completed" : "no_op";
  }
  if (["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"].includes(event.type)) {
    if (metadata.kind === "armory_purchase") return "no_op";
    if (metadata.kind === "platform_membership") return "completed";
    return metadata.member_id && metadata.coach_id ? "completed" : "needs_review";
  }
  if (event.type === "invoice.payment_failed") {
    const parent = object.parent && typeof object.parent === "object" ? object.parent as Record<string, unknown> : {};
    const details = parent.subscription_details && typeof parent.subscription_details === "object"
      ? parent.subscription_details as Record<string, unknown>
      : {};
    return details.metadata && typeof details.metadata === "object" && (details.metadata as Record<string, unknown>).kind === "platform_membership"
      ? "completed"
      : "no_op";
  }
  if (event.type === "invoice.paid") {
    const parent = object.parent && typeof object.parent === "object" ? object.parent as Record<string, unknown> : {};
    const details = parent.subscription_details && typeof parent.subscription_details === "object"
      ? parent.subscription_details as Record<string, unknown>
      : {};
    const invoiceMetadata = details.metadata && typeof details.metadata === "object"
      ? details.metadata as Record<string, unknown>
      : {};
    if (invoiceMetadata.kind === "armory_purchase") return "no_op";
    if (invoiceMetadata.kind === "platform_membership") return "completed";
    if (object.amount_paid === 0) return "no_op";
    if (
      typeof object.id === "string" && typeof object.amount_paid === "number" && object.amount_paid > 0 &&
      typeof invoiceMetadata.member_id === "string" && invoiceMetadata.member_id.length > 0 &&
      typeof invoiceMetadata.coach_id === "string" && invoiceMetadata.coach_id.length > 0
    ) return "completed";
    return "needs_review";
  }
  if (event.type === "checkout.session.expired") {
    if (metadata.kind === "platform_membership") return "completed";
    if (metadata.kind === "armory_purchase") return "completed";
    return "no_op";
  }
  if (event.type === "checkout.session.async_payment_failed") {
    return metadata.kind === "armory_purchase" ? "completed" : "no_op";
  }
  return "unknown";
}

async function dispatchStripeEventResponse(event: Stripe.Event) {
  // Program billing is resolved from its persisted checkout/session/PI/subscription binding
  // before any legacy membership, apparel, refund, or purchase fallback can see the event.
  try {
    const programResult = await handleProgramStripeEvent(event);
    if (programResult !== "not_program") {
      return programResult === "handled"
        ? tagDispatch(NextResponse.json({ received: true }), "completed")
        : new NextResponse("Could not record program billing event", { status: 500 });
    }
  } catch {
    return new NextResponse("Could not record program billing event", { status: 500 });
  }

  // Dedicated apparel settlements are dispatched before the legacy purchase fallback so a
  // paid Printful order can never become an ordinary `purchases/to_ship` row.
  const metadata = "metadata" in event.data.object ? event.data.object.metadata : null;
  const apparelResult = metadata?.kind === "printful_apparel_purchase"
    ? await handlePrintfulApparelStripeEvent(event, {
        stripe: getStripe(),
        admin: createAdminClient(),
        expectedStripeAccountId: process.env.PRINTFUL_APPAREL_STRIPE_ACCOUNT_ID ?? "",
      })
    : "not_apparel";
  if (apparelResult !== "not_apparel") {
    return apparelResult === "handled"
      ? tagDispatch(NextResponse.json({ received: true }), "completed")
      : new NextResponse("Could not record apparel payment", { status: 500 });
  }

  if (event.type === "charge.refunded" || event.type.startsWith("charge.dispute.")) {
    const riskResult = await handlePrintfulApparelRiskEvent(event, {
      stripe: getStripe(), admin: createAdminClient(),
      expectedStripeAccountId: process.env.PRINTFUL_APPAREL_STRIPE_ACCOUNT_ID ?? "",
    });
    if (riskResult !== "not_apparel") {
      return riskResult === "handled"
        ? tagDispatch(NextResponse.json({ received: true }), "completed")
        : new NextResponse("Could not record apparel payment risk", { status: 500 });
    }
    if (event.type.startsWith("charge.dispute.")) return tagDispatch(NextResponse.json({ received: true }), "no_op");
  }

  // Memberships: reconcile subscription and invoice state without crossing billing systems.
  try {
    if (
      event.type === "customer.subscription.paused" ||
      event.type === "customer.subscription.resumed"
    ) {
      const subscription = event.data.object;
      if (subscription.metadata?.kind === "platform_membership") {
        await syncPlatformSubscriptionById(subscription.id, {
          id: event.id,
          created: event.created,
        });
      }
      // These lifecycle events are platform-only. Keep existing coach dispatch unchanged.
      return NextResponse.json({ received: true });
    }
    if (
      event.type === "customer.subscription.created" ||
      event.type === "customer.subscription.updated" ||
      event.type === "customer.subscription.deleted"
    ) {
      const subscription = event.data.object;
      if (subscription.metadata?.kind === "armory_purchase") {
        return NextResponse.json({ received: true });
      } else if (subscription.metadata?.kind === "platform_membership") {
        // Retrieve Stripe's current subscription state instead of trusting a delayed snapshot.
        // The database revision CAS prevents an earlier in-flight read from overwriting it;
        // event.created is retained only as audit data because delivery order is not guaranteed.
        await syncPlatformSubscriptionById(subscription.id, {
          id: event.id,
          created: event.created,
        });
        if (event.type === "customer.subscription.deleted" && subscription.metadata.free_invite_id) {
          await reconcileCanceledFreeInviteSubscription(subscription.id, subscription.metadata.free_invite_id);
        }
      } else {
        await syncSubscription(subscription);
      }
      return NextResponse.json({ received: true });
    }
    // Stripe Automations can publish the next attempt only on invoice.updated.
    // Never route other products' invoice updates into the membership recorder.
    if (event.type === "invoice.updated" || event.type === "invoice.voided" ||
        event.type === "invoice.marked_uncollectible") {
      const invoice = event.data.object;
      const details = invoice.parent?.subscription_details;
      if (details?.metadata?.kind === "platform_membership" &&
          (invoice.attempted || event.type !== "invoice.updated")) {
        const id = typeof details.subscription === "string" ? details.subscription : details.subscription?.id;
        if (!id) throw new Error("Platform invoice has no subscription ID.");
        await syncPlatformSubscriptionById(id, { id: event.id, created: event.created });
        return tagDispatch(NextResponse.json({ received: true }), "completed");
      }
      return tagDispatch(NextResponse.json({ received: true }), "no_op");
    }
    if (event.type === "invoice.paid" || event.type === "invoice.payment_failed") {
      const invoice = event.data.object;
      const subscriptionDetails = invoice.parent?.subscription_details;
      const subscriptionMetadata = subscriptionDetails?.metadata;
      if (subscriptionMetadata?.kind === "platform_membership") {
        const subscription = subscriptionDetails?.subscription;
        const subscriptionId = typeof subscription === "string" ? subscription : subscription?.id;
        if (!subscriptionId) throw new Error("Platform invoice has no subscription ID.");
        await syncPlatformSubscriptionById(subscriptionId, {
          id: event.id,
          created: event.created,
        });
        if (event.type === "invoice.paid" && subscriptionMetadata.free_invite_id) {
          await recordFreeInviteConversionForInvoice(invoice, subscriptionId);
        }
        return NextResponse.json({ received: true });
      }
      if (event.type === "invoice.payment_failed") {
        return NextResponse.json({ received: true });
      }
      if (subscriptionMetadata?.kind === "armory_purchase") {
        // Armory purchase invoices do not belong to the coach membership recorder.
        return NextResponse.json({ received: true });
      }
      const saved = await recordMembershipInvoice(invoice);
      return saved ? NextResponse.json({ received: true }) : new NextResponse("Could not record invoice", { status: 500 });
    }
    if (event.type === "checkout.session.completed" && event.data.object.mode === "subscription") {
      const session = event.data.object;
      const subscription = session.subscription;
      if (
        session.metadata?.kind === "platform_membership" ||
        session.metadata?.kind === "armory_purchase"
      ) {
        if (session.metadata?.kind === "armory_purchase") {
          return NextResponse.json({ received: true });
        }
        if (
          session.metadata.member_id &&
          session.metadata.checkout_request_id &&
          typeof subscription === "string"
        ) {
          await syncPlatformSubscriptionById(
            subscription,
            { id: event.id, created: event.created },
            {
              memberId: session.metadata.member_id,
              checkoutRequestId: session.metadata.checkout_request_id,
            },
          );
        }
        // A malformed platform session must never fall through into coach billing sync.
      } else if (typeof subscription === "string") {
        await syncSubscriptionById(subscription);
      }
      return NextResponse.json({ received: true });
    }
    if (
      event.type === "checkout.session.expired" &&
      event.data.object.metadata?.kind === "platform_membership"
    ) {
      await releasePlatformCheckout(event.data.object.id);
      return NextResponse.json({ received: true });
    }
    if (
      (event.type === "checkout.session.expired" ||
        event.type === "checkout.session.async_payment_failed") &&
      event.data.object.metadata?.kind === "armory_purchase"
    ) {
      const updated = await updateArmoryCheckoutStatus(
        event.data.object.id,
        event.type === "checkout.session.expired" ? "expired" : "failed",
      );
      if (!updated) return new NextResponse("Could not update checkout intent", { status: 500 });
      return NextResponse.json({ received: true });
    }
  } catch (error) {
    console.error(error);
    return new NextResponse("Could not update membership", { status: 500 });
  }

  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    const saved = await recordPurchase(event.data.object);
    // A failed save asks Stripe to try again later.
    if (!saved && event.data.object.payment_status === "paid") {
      return new NextResponse("Could not record purchase", { status: 500 });
    }
  }

  // A full refund made in the Stripe dashboard is recorded here too.
  if (event.type === "charge.refunded") {
    try {
      await recordRefundFromCharge(event.data.object);
    } catch (error) {
      console.error(error);
      return new NextResponse("Could not record refund", { status: 500 });
    }
  }

  return NextResponse.json({ received: true });
}

async function dispatchStripeEvent(event: Stripe.Event): Promise<StripeWebhookDispatchResult> {
  const response = await dispatchStripeEventResponse(event);
  return {
    response,
    domain_outcome: explicitDispatchOutcomes.get(response) ?? inferDispatchOutcome(event, response),
  };
}

export async function POST(request: NextRequest) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const signature = request.headers.get("stripe-signature");
  if (!secret || !signature) return new NextResponse("Not configured", { status: 400 });

  const rawBody = Buffer.from(await request.arrayBuffer());
  let event: Stripe.Event;
  try {
    event = getStripe().webhooks.constructEvent(rawBody, signature, secret);
  } catch {
    return new NextResponse("Invalid signature", { status: 400 });
  }

  const verifiedEvent = {
    id: event.id,
    type: event.type,
    created: event.created,
    account_id: event.account ?? null,
    livemode: event.livemode,
    data: { object: event.data.object },
  } as VerifiedStripeWebhookEvent;

  return handleVerifiedStripeWebhook(verifiedEvent, rawBody, {
    api: {
      getConfiguration: getFinanceCaptureConfiguration,
      beginWebhook: beginFinanceCaptureWebhook,
      renew: renewFinanceCaptureJob,
      materialize: materializeFinanceCaptureJob,
      finishWebhook: finishFinanceCaptureWebhook,
      fail: failFinanceCaptureWork,
    },
    async dispatchLegacy() {
      return dispatchStripeEvent(event);
    },
    async readEvidence(verified, job, configuration) {
      const descriptor = toFinanceCaptureEventDescriptor(verified);
      return readFinanceCaptureEvidence({
        kind: "provider_event",
        event: descriptor,
        object: event.data.object,
        account_id: configuration.account_id,
        livemode: configuration.livemode,
        forward_after: configuration.forward_after,
      });
    },
  });
}
