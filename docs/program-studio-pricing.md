# Paid Program Studio

New Programs use a required paid offer: a one-time purchase or a monthly subscription, priced in USD at $10.00 or more. The accepted maximum is the Stripe eight-digit amount limit ($999,999.99). There are no free starts, free trials, or zero-dollar discount paths for new Programs. This is separate from GYMX2 platform membership.

The creator chooses the audience: all signed-in GYMX2 members, their currently linked members, or selected currently linked members. The database validates selected member IDs against the coach's active links in the same transaction. A paid grant is independent of audience changes, coach unlinking, unpublishing, or platform membership state.

Existing free enrollments are grandfathered by their original enrollment IDs. Their curriculum and progress remain available, but the old free Program cannot accept a new enrollment or be republished after being unpublished. Create a priced successor for future students. Paid access and progress records are separate from the Stripe payment attempt; program and lesson deletion is blocked when enrollments or paid grants exist.

Each checkout stores the exact offer revision, title and description snapshot, amount, payment mode, merchant Stripe account, optional connected coach destination, livemode, seller fee, provider request body, and idempotency key before creating the Stripe session. One-time checkout and monthly subscriptions use the existing Connect policy: 10% application fee for coaches with a ready payout account and no coach fee for GYMX2-owned programs. Later price edits create a future offer revision and do not change existing subscriptions or purchases.

Only a settled one-time payment or a paid monthly invoice grants access. A successful redirect, checkout metadata, subscription-created event, or unpaid/past-due invoice does not. Renewal failures do not extend access. A member cancellation keeps access through the period already paid. Any refund, including a partial refund, or any card dispute immediately pauses access and stops future Program subscription charges; later invoice or lifecycle events cannot restore a held grant. These events are tied to the saved checkout/subscription/payment bindings and are idempotent.

Paid lessons may use only a server-created private upload whose Cloudflare Stream record is read back with `requireSignedURLs=true`. The exclusive marker is server-only and immutable to ordinary clients. Direct Library, Daily Fuel, and thumbnail token routes reject exclusive media; the exact program/day playback route verifies the buyer's current paid-through entitlement. Legacy/shared Library assets are not automatically made exclusive.

Account self-deletion is blocked before any cleanup when the account has Program billing records or owns paid Program content. Support must close or hand over these records without deleting payment history; this also protects retained lesson media from provider cleanup.

## Checkout readiness

New checkouts are default-off. Before enabling checkout in a separately reviewed deployment, configure `PROGRAM_STUDIO_STRIPE_ACCOUNT_ID` to the exact platform account ID returned by the configured Stripe key, then enable `PROGRAM_STUDIO_CHECKOUT_ENABLED=true`. The checkout path verifies the configured account against Stripe's read-only account response and verifies livemode before using the account snapshot. Coach sales also require a ready connected payout account. No Stripe products or prices are created by this feature; Checkout uses inline price data.

The account ID above is configuration, not a secret. Stripe secret keys and webhook secrets remain server-only. Turning checkout off blocks new sessions but does not disable webhook settlement, subscription cancellation, or viewing existing paid purchases.

Before enabling checkout, configure the webhook endpoint for `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `payment_intent.succeeded`, `payment_intent.payment_failed`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.updated`, and `charge.dispute.closed` events. This repository uses Stripe Node SDK 19.3.0. Monthly PaymentIntents are resolved through `invoicePayments.list` and the InvoicePayment-to-Invoice relationship, then the invoice's `parent.subscription_details` and the current Subscription; the handler does not depend on a legacy top-level `invoice.payment_intent` field. Keep that SDK/API shape in sync if the Stripe SDK or webhook API version changes. The live webhook endpoint and its event subscriptions were not verified in this local-only pass.

Checkout request snapshots can only be replayed with the same Stripe idempotency key and exact request within 23 hours of creation. An older uncertain request stays fenced for provider reconciliation; the application must not create a new attempt or key automatically.

This local implementation does not itself enable Stripe checkout, change hosted database schema, verify Cloudflare or Stripe credentials, or claim live provider verification.
