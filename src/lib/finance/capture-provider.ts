import type Stripe from "stripe";

/**
 * The read surface used by finance capture. Pick deliberately excludes every
 * Stripe write method; recovery workers can only inspect provider evidence.
 */
export interface CaptureStripeReadClient {
  readonly invoices: Pick<Stripe["invoices"], "retrieve">;
  readonly checkout: {
    readonly sessions: Pick<Stripe["checkout"]["sessions"], "retrieve">;
  };
  readonly invoicePayments: Pick<Stripe["invoicePayments"], "list">;
  readonly paymentIntents: Pick<Stripe["paymentIntents"], "retrieve">;
  readonly subscriptions: Pick<Stripe["subscriptions"], "retrieve">;
  readonly charges: Pick<Stripe["charges"], "retrieve" | "list">;
  readonly refunds: Pick<Stripe["refunds"], "retrieve" | "list">;
  readonly disputes: Pick<Stripe["disputes"], "retrieve" | "list">;
  readonly balanceTransactions: Pick<Stripe["balanceTransactions"], "retrieve" | "list">;
  readonly payouts: Pick<Stripe["payouts"], "retrieve" | "list">;
  readonly transfers: Pick<Stripe["transfers"], "retrieve" | "list" | "listReversals">;
  readonly applicationFees: Pick<Stripe["applicationFees"], "retrieve" | "listRefunds">;
}

export interface CaptureProviderCollection<T> {
  readonly items: readonly T[];
  readonly complete: boolean;
  readonly safe_code: "provider_collection_incomplete" | null;
}

export interface CaptureProviderReaderOptions {
  /** At the cap, the reader probes one more item and marks the result incomplete. */
  readonly maxCollectionItems?: number;
}

const DEFAULT_MAX_COLLECTION_ITEMS = 10_000;
const MAX_COLLECTION_ITEMS = 100_000;

/**
 * Consumes the Stripe SDK's async pagination iterator to exhaustion. A safety
 * cap, rejected page, or iterator error is explicit incomplete evidence; it is
 * never silently treated as an empty or complete list.
 */
export async function readAllStripePages<T>(
  pages: AsyncIterable<T>,
  maxItems = DEFAULT_MAX_COLLECTION_ITEMS,
): Promise<CaptureProviderCollection<T>> {
  if (!Number.isSafeInteger(maxItems) || maxItems < 1 || maxItems > MAX_COLLECTION_ITEMS) {
    throw new RangeError("maxItems must be a positive bounded integer.");
  }

  const items: T[] = [];
  let iterator: AsyncIterator<T> | undefined;
  try {
    iterator = pages[Symbol.asyncIterator]();
    while (items.length < maxItems) {
      const next = await iterator.next();
      if (next.done) return { items, complete: true, safe_code: null };
      items.push(next.value);
    }

    const overflow = await iterator.next();
    if (iterator.return) await iterator.return();
    return overflow.done
      ? { items, complete: true, safe_code: null }
      : { items, complete: false, safe_code: "provider_collection_incomplete" };
  } catch {
    if (iterator?.return) {
      try {
        await iterator.return();
      } catch {
        // Preserve the single bounded failure result; do not expose provider errors.
      }
    }
    return { items, complete: false, safe_code: "provider_collection_incomplete" };
  }
}

/**
 * Typed, read-only helpers around the installed Stripe SDK resources. List
 * methods intentionally omit a `limit`, allowing the SDK's iterator to fetch
 * every page. Callers must check `complete` before making a negative claim.
 */
export function createCaptureProviderReader(
  stripe: CaptureStripeReadClient,
  options: CaptureProviderReaderOptions = {},
) {
  const maxItems = options.maxCollectionItems ?? DEFAULT_MAX_COLLECTION_ITEMS;
  return {
    client: stripe,

    retrieveInvoice(id: string) {
      return stripe.invoices.retrieve(id);
    },

    retrieveCheckoutSession(id: string) {
      return stripe.checkout.sessions.retrieve(id);
    },

    listInvoicePayments(invoiceId: string) {
      return readAllStripePages(stripe.invoicePayments.list({ invoice: invoiceId }), maxItems);
    },

    listInvoicePaymentsForPaymentIntent(paymentIntentId: string) {
      return readAllStripePages(stripe.invoicePayments.list({
        payment: { type: "payment_intent", payment_intent: paymentIntentId },
      }), maxItems);
    },

    retrievePaymentIntent(id: string) {
      return stripe.paymentIntents.retrieve(id);
    },

    retrieveSubscription(id: string) {
      return stripe.subscriptions.retrieve(id);
    },

    retrieveCharge(id: string) {
      return stripe.charges.retrieve(id);
    },

    listChargesForPaymentIntent(paymentIntentId: string) {
      return readAllStripePages(stripe.charges.list({ payment_intent: paymentIntentId }), maxItems);
    },

    retrieveRefund(id: string) {
      return stripe.refunds.retrieve(id);
    },

    listRefundsForCharge(chargeId: string) {
      return readAllStripePages(stripe.refunds.list({ charge: chargeId }), maxItems);
    },

    retrieveDispute(id: string) {
      return stripe.disputes.retrieve(id);
    },

    listDisputesForCharge(chargeId: string) {
      return readAllStripePages(stripe.disputes.list({ charge: chargeId }), maxItems);
    },

    retrieveBalanceTransaction(id: string) {
      return stripe.balanceTransactions.retrieve(id);
    },

    listBalanceTransactionsForSource(sourceId: string) {
      return readAllStripePages(stripe.balanceTransactions.list({ source: sourceId }), maxItems);
    },

    listBalanceTransactionsForPayout(payoutId: string) {
      return readAllStripePages(stripe.balanceTransactions.list({ payout: payoutId }), maxItems);
    },

    retrievePayout(id: string) {
      return stripe.payouts.retrieve(id);
    },

    listPayouts(params: Stripe.PayoutListParams = {}) {
      return readAllStripePages(stripe.payouts.list(params), maxItems);
    },

    retrieveTransfer(id: string) {
      return stripe.transfers.retrieve(id);
    },

    listTransfersForGroup(transferGroup: string) {
      return readAllStripePages(stripe.transfers.list({ transfer_group: transferGroup }), maxItems);
    },

    listTransferReversals(transferId: string) {
      return readAllStripePages(stripe.transfers.listReversals(transferId), maxItems);
    },

    /** Always fetch every fee refund; ApplicationFee.refunds only contains a bounded prefix. */
    retrieveApplicationFee(id: string) {
      return stripe.applicationFees.retrieve(id);
    },

    listApplicationFeeRefunds(applicationFeeId: string) {
      return readAllStripePages(stripe.applicationFees.listRefunds(applicationFeeId), maxItems);
    },
  };
}

export type CaptureProviderReader = ReturnType<typeof createCaptureProviderReader>;
