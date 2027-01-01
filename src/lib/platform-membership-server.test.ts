import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";
import {
  cancelAllPlatformMemberships,
  closeDeferredCoachCheckout,
  confirmPaidRegularMemberCheckout,
  confirmPlatformCheckout,
  createCoachNutritionUpgradePortalSession,
  createPlatformBillingPortalSession,
  createPlatformCheckoutSession,
  platformCheckoutReturnPaths,
  getPlatformEntitlement,
  reconcilePlatformMembership,
  syncPlatformSubscriptionById,
} from "./platform-membership-server";
import type { PlatformTier } from "./platform-memberships";

const mocks = vi.hoisted(() => ({
  tableResults: {} as Record<string, Array<{ data: unknown; error: unknown }>>,
  rpcResults: {} as Record<string, Array<{ data: unknown; error: unknown }>>,
  subscriptionResults: [] as unknown[],
  checkoutSessionResults: [] as unknown[],
  operations: [] as Array<Record<string, unknown>>,
  stripe: {
    prices: { retrieve: vi.fn() },
    invoices: { retrieve: vi.fn(), list: vi.fn() },
    invoicePayments: { list: vi.fn() },
    charges: { retrieve: vi.fn() },
    subscriptions: { retrieve: vi.fn(), cancel: vi.fn() },
    checkout: {
      sessions: { create: vi.fn(), retrieve: vi.fn(), expire: vi.fn(), list: vi.fn() },
    },
    billingPortal: { sessions: { create: vi.fn() } },
  },
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const result = mocks.tableResults[table]?.shift() ?? {
        data: null,
        error: null,
      };
      const promise = Promise.resolve(result);
      const query = Object.assign(promise, {
        select: (columns?: string) => {
          mocks.operations.push({ kind: "select", table, columns });
          return query;
        },
        eq: (column: string, value: unknown) => {
          mocks.operations.push({ kind: "filter", table, column, value });
          return query;
        },
        is: (column: string, value: unknown) => {
          mocks.operations.push({ kind: "filter", table, column, value });
          return query;
        },
        gt: (column: string, value: unknown) => {
          mocks.operations.push({ kind: "filter", table, column, value });
          return query;
        },
        order: (column: string, options: unknown) => {
          mocks.operations.push({ kind: "order", table, column, options });
          return query;
        },
        limit: (count: number) => {
          mocks.operations.push({ kind: "limit", table, count });
          return query;
        },
        in: (column: string, values: unknown[]) => {
          mocks.operations.push({ kind: "filter-in", table, column, values });
          return query;
        },
        delete: () => {
          mocks.operations.push({ kind: "delete", table });
          return query;
        },
        maybeSingle: () => Promise.resolve(result),
      });
      mocks.operations.push({ kind: "from", table });
      return query;
    },
    rpc: (name: string, args: unknown) => {
      mocks.operations.push({ kind: "rpc", name, args });
      return Promise.resolve(
        mocks.rpcResults[name]?.shift() ?? {
          data: name === "service_has_pending_free_invite_billing" ? false : null,
          error: null,
        },
      );
    },
  }),
}));
vi.mock("@/lib/supabase/env", () => ({
  getSiteUrl: () => "https://gymx2.example",
}));
vi.mock("@/lib/stripe", () => ({
  getStripe: () => mocks.stripe,
  isStripeConfigured: () => true,
}));

const MEMBER_ID = "00000000-0000-4000-8000-000000000001";
const OTHER_MEMBER_ID = "00000000-0000-4000-8000-000000000003";
const REQUEST_ID = "00000000-0000-4000-8000-000000000002";
const NEXT_REQUEST_ID = "00000000-0000-4000-8000-000000000004";
const REGULAR_PRICE_ID = "price_Regular";
const PREMIUM_PRICE_ID = "price_Premium";
const COACH_PRICE_ID = "price_Coach";
const NUTRITIONIST_PRICE_ID = "price_Nutritionist";
const COACH_NUTRITIONIST_PRICE_ID = "price_CoachNutritionist";

const PRICE_CONFIG: Record<PlatformTier, { id: string; amount: number }> = {
  regular: { id: REGULAR_PRICE_ID, amount: 800 },
  premium: { id: PREMIUM_PRICE_ID, amount: 2495 },
  coach: { id: COACH_PRICE_ID, amount: 4000 },
  nutritionist: { id: NUTRITIONIST_PRICE_ID, amount: 5000 },
  coach_nutritionist: { id: COACH_NUTRITIONIST_PRICE_ID, amount: 7500 },
};

const PROFESSIONAL_PRICE_CASES = [
  { tier: "coach", env: "STRIPE_PLATFORM_COACH_PRICE_ID", ...PRICE_CONFIG.coach },
  {
    tier: "nutritionist",
    env: "STRIPE_PLATFORM_NUTRITIONIST_PRICE_ID",
    ...PRICE_CONFIG.nutritionist,
  },
  {
    tier: "coach_nutritionist",
    env: "STRIPE_PLATFORM_COACH_NUTRITIONIST_PRICE_ID",
    ...PRICE_CONFIG.coach_nutritionist,
  },
] as const;

function ok(data: unknown) {
  return { data, error: null };
}

function queueTable(table: string, ...results: Array<{ data: unknown; error: unknown }>) {
  mocks.tableResults[table] = results;
}

function appendTable(
  table: string,
  ...results: Array<{ data: unknown; error: unknown }>
) {
  mocks.tableResults[table] = [...(mocks.tableResults[table] ?? []), ...results];
}

function checkoutAttempt(
  expiresAt: string,
  sessionId: string | null = null,
  requestId = REQUEST_ID,
  tier: PlatformTier = "regular",
) {
  return {
    member_id: MEMBER_ID,
    tier,
    request_id: requestId,
    stripe_session_id: sessionId,
    stripe_customer_id: null,
    customer_email: "synthetic@example.test",
    expires_at: expiresAt,
    created_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
  };
}

function createdCheckoutSession(
  expiresAt: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    id: "cs_created_synthetic",
    mode: "subscription",
    status: "open",
    payment_status: "unpaid",
    subscription: null,
    client_reference_id: MEMBER_ID,
    metadata: {
      kind: "platform_membership",
      member_id: MEMBER_ID,
      tier: "regular",
      checkout_request_id: REQUEST_ID,
    },
    url: "https://checkout.example/synthetic",
    expires_at: Math.floor(Date.parse(expiresAt) / 1000),
    ...overrides,
  };
}

function queueRpc(name: string, ...results: Array<{ data: unknown; error: unknown }>) {
  mocks.rpcResults[name] = results;
}

function queueStripeSubscriptions(...results: unknown[]) {
  mocks.subscriptionResults.push(...results);
}

function queueCheckoutSessions(...results: unknown[]) {
  mocks.checkoutSessionResults.push(...results);
}

function price(tier: PlatformTier) {
  return {
    id: PRICE_CONFIG[tier].id,
    active: true,
    currency: "usd",
    unit_amount: PRICE_CONFIG[tier].amount,
    recurring: { interval: "month", interval_count: 1 },
  };
}

function subscription(
  tier: PlatformTier = "premium",
  status: string = "active",
  overrides: Record<string, unknown> = {},
) {
  const currentPrice = price(tier);
  const currentPeriodEnd = 4_102_444_800;
  return {
    id: "sub_synthetic_platform",
    customer: "cus_synthetic_platform",
    status,
    cancel_at_period_end: false,
    metadata: {
      kind: "platform_membership",
      member_id: MEMBER_ID,
      tier,
      checkout_request_id: REQUEST_ID,
    },
    latest_invoice: {
      id: "in_synthetic_paid",
      amount_paid: currentPrice.unit_amount,
      status: "paid",
      customer: "cus_synthetic_platform",
      parent: {
        type: "subscription_details",
        quote_details: null,
        subscription_details: {
          subscription: "sub_synthetic_platform",
          metadata: {
            kind: "platform_membership",
            member_id: MEMBER_ID,
            checkout_request_id: REQUEST_ID,
          },
        },
      },
      lines: {
        has_more: false,
        data: [{
          amount: currentPrice.unit_amount,
          quantity: 1,
          period: { start: 1_700_000_000, end: currentPeriodEnd },
          parent: {
            type: "subscription_item_details",
            subscription_item_details: {
              invoice_item: null,
              proration: false,
              proration_details: null,
              subscription: "sub_synthetic_platform",
              subscription_item: "si_synthetic_platform",
            },
          },
          pricing: {
            type: "price_details",
            price_details: {
              price: currentPrice.id,
              product: "prod_synthetic_platform",
            },
            unit_amount_decimal: String(currentPrice.unit_amount),
          },
        }],
      },
    },
    items: {
      data: [
        {
          id: "si_synthetic_platform",
          quantity: 1,
          current_period_end: currentPeriodEnd,
          price: currentPrice,
        },
      ],
    },
    ...overrides,
  } as unknown as Stripe.Subscription;
}

function testRecord(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected a synthetic Stripe object.");
  }
  return value as Record<string, unknown>;
}

function paidInvoiceRecord(tier: PlatformTier) {
  const invoice = subscription(tier).latest_invoice;
  if (!invoice || typeof invoice === "string") {
    throw new Error("Expected a synthetic expanded invoice.");
  }
  return structuredClone(invoice) as unknown as Record<string, unknown>;
}

function billingRow(
  tier: PlatformTier = "premium",
  status: string = "active",
  overrides: Record<string, unknown> = {},
) {
  return {
    id: "row_synthetic_platform",
    member_id: MEMBER_ID,
    tier,
    stripe_subscription_id: "sub_synthetic_platform",
    stripe_customer_id: "cus_synthetic_platform",
    stripe_price_id: PRICE_CONFIG[tier].id,
    status,
    current_period_end: "2099-12-31T00:00:00.000Z",
    cancel_at_period_end: false,
    last_event_created: null,
    last_event_id: null,
    state_revision: 7,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function queueRevision(revision: number, ...more: number[]) {
  queueTable(
    "platform_memberships",
    ...[revision, ...more].map((state_revision) =>
      ok({ state_revision, last_event_created: 9_999_999_999 }),
    ),
  );
}

function queueNotDeleting(count = 1) {
  queueTable(
    "platform_membership_deletion_locks",
    ...Array.from({ length: count }, () => ok(null)),
  );
  queueTable(
    "profiles",
    ...Array.from({ length: count }, () => ok({ id: MEMBER_ID })),
  );
}

function queueEmptyBillingState() {
  queueTable("platform_memberships", ok([]));
  queueTable("platform_test_entitlements", ok([]));
  queueTable("platform_checkout_attempts", ok(null));
  queueTable("platform_membership_deletion_locks", ok(null));
}

describe("superseded no-card Coach checkout", () => {
  const ref = { member_id: MEMBER_ID, request_id: REQUEST_ID, stripe_session_id: "cs_created_synthetic" };
  const initial = createdCheckoutSession("2099-01-01T00:00:00Z");
  const session = { ...initial, metadata: { ...initial.metadata, tier: "coach" } };
  const lookup = () => queueRpc("service_deferred_coach_checkout", ok(ref));

  it("expires only an unpaid matching session before releasing its exact reservation", async () => {
    lookup();
    queueCheckoutSessions(session);
    mocks.stripe.checkout.sessions.expire.mockResolvedValueOnce({ ...session, status: "expired" });
    await closeDeferredCoachCheckout();
    expect(mocks.stripe.checkout.sessions.expire).toHaveBeenCalledWith(session.id);
    expect(mocks.operations).toContainEqual({ kind: "rpc", name: "release_platform_checkout_attempt", args: {
      target_member_id: MEMBER_ID, target_request_id: REQUEST_ID,
      target_session_id: session.id, target_require_session_match: true,
    } });
    expect(mocks.stripe.subscriptions.cancel).not.toHaveBeenCalled();
  });

  it("does nothing without an active grant and a conflicting checkout", async () => {
    await closeDeferredCoachCheckout();
    expect(mocks.stripe.checkout.sessions.retrieve).not.toHaveBeenCalled();
  });

  it.each([
    { client_reference_id: OTHER_MEMBER_ID },
    { metadata: { ...session.metadata, tier: "regular" } },
    { metadata: { ...session.metadata, checkout_request_id: NEXT_REQUEST_ID } },
    { payment_status: "paid" },
    { status: "complete", subscription: "sub_test" },
  ])("leaves mismatches and completed sessions alone", async (overrides) => {
    lookup();
    queueCheckoutSessions({ ...session, ...overrides });
    await expect(closeDeferredCoachCheckout()).rejects.toThrow();
    expect(mocks.stripe.checkout.sessions.expire).not.toHaveBeenCalled();
    expect(mocks.operations.some((op) => op.name === "release_platform_checkout_attempt")).toBe(false);
  });

  it("retains the reservation until Stripe confirms expiration", async () => {
    lookup();
    queueCheckoutSessions(session, session);
    mocks.stripe.checkout.sessions.expire.mockRejectedValueOnce(new Error("timeout"));
    await expect(closeDeferredCoachCheckout()).rejects.toThrow();
    expect(mocks.operations.some((op) => op.name === "release_platform_checkout_attempt")).toBe(false);
  });
});

describe("non-renewing Coach invitation", () => {
  it("returns only unexpired service-confirmed access to the coach tier", async () => {
    const end = new Date(Date.now() + 86400000).toISOString();
    queueRpc("service_deferred_coach_end", ok(end), ok(new Date(Date.now() - 86400000).toISOString()));
    await expect(getPlatformEntitlement(MEMBER_ID)).resolves.toEqual({
      ok: true, entitlement: { tier: "coach", source: "invite", currentPeriodEnd: end },
    });
    await expect(getPlatformEntitlement(MEMBER_ID)).resolves.toEqual({ ok: true, entitlement: null });
  });
});

describe("permanent GYMX2 house access", () => {
  const house = { member_id: MEMBER_ID, tier: "coach", revoked_at: null };

  it("recognizes a house account without any recurring invoice", async () => {
    queueEmptyBillingState();
    queueTable("gymx2_house_accounts", ok(house));
    await expect(getPlatformEntitlement(MEMBER_ID)).resolves.toEqual({
      ok: true, entitlement: { tier: "coach", source: "house", currentPeriodEnd: null },
    });
  });

  it("blocks an attempt to start billing even on a different plan", async () => {
    queueEmptyBillingState();
    queueTable("gymx2_house_accounts", ok(house));
    await expect(createPlatformCheckoutSession({ id: MEMBER_ID, email: "house@example.test" }, "regular"))
      .rejects.toMatchObject({ code: "active_membership" });
    expect(mocks.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it.each([{ ...house, member_id: "different" }, { ...house, revoked_at: "2026-01-01" }])(
    "rejects a mismatched or revoked house grant", async (invalid) => {
      queueEmptyBillingState();
      queueTable("gymx2_house_accounts", ok(invalid));
      expect((await getPlatformEntitlement(MEMBER_ID)).ok).toBe(false);
    },
  );

  it("does not recognize a manual QA entry or a deletion lock as a grant", async () => {
    queueEmptyBillingState();
    queueTable("platform_test_entitlements", ok([{ tier: "coach" }]));
    await expect(getPlatformEntitlement(MEMBER_ID)).resolves.toEqual({ ok: true, entitlement: null });
    queueEmptyBillingState();
    queueTable("gymx2_house_accounts", ok(house));
    queueTable("platform_membership_deletion_locks", ok({ member_id: MEMBER_ID }));
    await expect(getPlatformEntitlement(MEMBER_ID)).resolves.toEqual({ ok: true, entitlement: null });
  });
});

function reservationExpiry() {
  return new Date(Date.now() + 23 * 60 * 60 * 1000).toISOString();
}

function syncCalls() {
  return mocks.operations
    .filter((operation) => operation.kind === "rpc" && operation.name === "sync_platform_membership")
    .map((operation) => operation.args as Record<string, unknown>);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("STRIPE_PLATFORM_REGULAR_PRICE_ID", REGULAR_PRICE_ID);
  vi.stubEnv("STRIPE_PLATFORM_PREMIUM_PRICE_ID", PREMIUM_PRICE_ID);
  vi.stubEnv("STRIPE_PLATFORM_COACH_PRICE_ID", "");
  vi.stubEnv("STRIPE_PLATFORM_NUTRITIONIST_PRICE_ID", "");
  vi.stubEnv("STRIPE_PLATFORM_COACH_NUTRITIONIST_PRICE_ID", "");
  vi.stubEnv("STRIPE_PLATFORM_MEMBER_PORTAL_CONFIGURATION_ID", "bpc_memberSynthetic");
  vi.stubEnv("STRIPE_PLATFORM_PREMIUM_PORTAL_CONFIGURATION_ID", "bpc_premiumSynthetic");
  vi.stubEnv("STRIPE_PLATFORM_PROFESSIONAL_UPGRADE_PORTAL_CONFIGURATION_ID", "");
  mocks.tableResults = {};
  mocks.rpcResults = {};
  mocks.subscriptionResults = [];
  mocks.checkoutSessionResults = [];
  mocks.operations = [];
  mocks.stripe.prices.retrieve.mockImplementation(async () => {
    mocks.operations.push({ kind: "stripe", name: "prices.retrieve" });
    return price("regular");
  });
  mocks.stripe.invoices.retrieve.mockImplementation(async (invoiceId: string) => {
    mocks.operations.push({ kind: "stripe", name: "invoices.retrieve", invoiceId });
    return { id: invoiceId, status: "paid" };
  });
  mocks.stripe.subscriptions.retrieve.mockImplementation(async (subscriptionId: string, params?: unknown) => {
    mocks.operations.push({ kind: "stripe", name: "subscriptions.retrieve", subscriptionId, params });
    const result = mocks.subscriptionResults.shift();
    if (result instanceof Error) throw result;
    if (!result) throw new Error("No synthetic subscription was queued.");
    return result;
  });
  mocks.stripe.subscriptions.cancel.mockImplementation(async (id: string) => ({ id, status: "canceled" }));
  mocks.stripe.checkout.sessions.create.mockReset();
  mocks.stripe.checkout.sessions.create.mockImplementation(async () =>
    createdCheckoutSession(reservationExpiry()),
  );
  mocks.stripe.checkout.sessions.retrieve.mockImplementation(async () => {
    mocks.operations.push({ kind: "stripe", name: "checkout.sessions.retrieve" });
    const result = mocks.checkoutSessionResults.shift();
    if (result instanceof Error) throw result;
    if (!result) throw new Error("No synthetic checkout session was queued.");
    return result;
  });
  mocks.stripe.checkout.sessions.expire.mockImplementation(async (sessionId: string) => ({
    id: sessionId,
    status: "expired",
    url: null,
  }));
  mocks.stripe.checkout.sessions.list.mockResolvedValue({ data: [], has_more: false });
  mocks.stripe.billingPortal.sessions.create.mockResolvedValue({ url: "https://billing.example/synthetic" });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("platform subscription compare-and-swap orchestration", () => {
  it("derives the synced tier from the verified current price, not subscription metadata", async () => {
    vi.stubEnv("STRIPE_PLATFORM_COACH_PRICE_ID", COACH_PRICE_ID);
    vi.stubEnv("STRIPE_PLATFORM_COACH_NUTRITIONIST_PRICE_ID", COACH_NUTRITIONIST_PRICE_ID);
    queueRevision(7);
    queueNotDeleting();
    queueStripeSubscriptions(subscription("coach_nutritionist", "active", {
      metadata: {
        kind: "platform_membership",
        member_id: MEMBER_ID,
        tier: "coach",
        checkout_request_id: REQUEST_ID,
      },
    }));
    queueRpc("sync_platform_membership", ok("applied"));

    await expect(syncPlatformSubscriptionById("sub_synthetic_platform", null)).resolves.toBe(true);

    expect(syncCalls()).toHaveLength(1);
    expect(syncCalls()[0]).toMatchObject({
      target_member_id: MEMBER_ID,
      target_tier: "coach_nutritionist",
      target_price_id: COACH_NUTRITIONIST_PRICE_ID,
      target_status: "active",
    });
    expect(mocks.operations.some((operation) => operation.table === "coach_activations")).toBe(false);
  });

  it("reads each revision before retrieving fresh Stripe state and retries a CAS conflict", async () => {
    queueRevision(7, 8);
    queueNotDeleting(2);
    queueStripeSubscriptions(
      subscription("premium", "active"),
      subscription("regular", "canceled"),
    );
    queueRpc(
      "sync_platform_membership",
      ok("conflict"),
      ok("applied"),
    );

    const result = await syncPlatformSubscriptionById(
      "sub_synthetic_platform",
      { id: "evt_signed_synthetic", created: 1_800_000_000 },
    );

    expect(result).toBe(true);
    expect(mocks.stripe.subscriptions.retrieve).toHaveBeenCalledTimes(2);
    expect(mocks.stripe.subscriptions.retrieve).toHaveBeenNthCalledWith(
      1,
      "sub_synthetic_platform",
      { expand: ["latest_invoice"] },
    );
    expect(syncCalls().map((args) => args.target_expected_revision)).toEqual([7, 8]);
    expect(syncCalls().map((args) => [args.target_tier, args.target_status])).toEqual([
      ["premium", "active"],
      ["regular", "canceled"],
    ]);
    expect(syncCalls().every((args) => args.target_event_created === 1_800_000_000)).toBe(true);
    const operations = mocks.operations;
    const revisionReads = operations
      .map((operation, index) => ({ operation, index }))
      .filter(({ operation }) => operation.kind === "from" && operation.table === "platform_memberships");
    const stripeReads = operations
      .map((operation, index) => ({ operation, index }))
      .filter(({ operation }) => operation.kind === "stripe" && operation.name === "subscriptions.retrieve");
    expect(revisionReads.map(({ index }) => index)).toEqual(
      expect.arrayContaining([expect.any(Number), expect.any(Number)]),
    );
    expect(revisionReads[0]?.index).toBeLessThan(stripeReads[0]?.index ?? -1);
    expect(revisionReads[1]?.index).toBeLessThan(stripeReads[1]?.index ?? -1);
  });

  it("applies the current canceled snapshot even when the signed event timestamp is older", async () => {
    queueTable(
      "platform_memberships",
      ok({ state_revision: 12, last_event_created: 1_900_000_000 }),
    );
    queueNotDeleting();
    queueStripeSubscriptions(subscription("regular", "canceled"));
    queueRpc("sync_platform_membership", ok("applied"));

    const result = await syncPlatformSubscriptionById(
      "sub_synthetic_platform",
      { id: "evt_late_signed_synthetic", created: 1_700_000_000 },
    );

    expect(result).toBe(true);
    expect(syncCalls()).toHaveLength(1);
    expect(syncCalls()[0]).toMatchObject({
      target_tier: "regular",
      target_status: "canceled",
      target_event_created: 1_700_000_000,
      target_expected_revision: 12,
    });
  });

  it("handles duplicate webhook deliveries by syncing the current Stripe state again", async () => {
    queueRevision(4, 5);
    queueNotDeleting(2);
    queueStripeSubscriptions(
      subscription("regular", "active"),
      subscription("regular", "active"),
    );
    queueRpc("sync_platform_membership", ok("applied"), ok("applied"));

    const event = { id: "evt_duplicate_synthetic", created: 1_800_000_000 };
    await expect(syncPlatformSubscriptionById("sub_synthetic_platform", event)).resolves.toBe(true);
    await expect(syncPlatformSubscriptionById("sub_synthetic_platform", event)).resolves.toBe(true);

    expect(mocks.stripe.subscriptions.retrieve).toHaveBeenCalledTimes(2);
    expect(syncCalls().map((args) => args.target_expected_revision)).toEqual([4, 5]);
    expect(syncCalls().every((args) => args.target_event_id === event.id)).toBe(true);
  });

  it("fails closed when Stripe returns a subscription owned by another member", async () => {
    queueRevision(5);
    queueStripeSubscriptions(
      subscription("premium", "active", {
        metadata: {
          kind: "platform_membership",
          member_id: OTHER_MEMBER_ID,
          checkout_request_id: REQUEST_ID,
        },
      }),
    );

    await expect(
      syncPlatformSubscriptionById("sub_synthetic_platform", null, {
        memberId: MEMBER_ID,
      }),
    ).rejects.toMatchObject({ code: "invalid_subscription" });
    expect(syncCalls()).toHaveLength(0);
  });

  it("fails closed when a subscription uses an unconfigured Stripe price", async () => {
    queueRevision(5);
    queueNotDeleting();
    queueStripeSubscriptions(
      subscription("premium", "active", {
        items: {
          data: [
            {
              id: "si_synthetic_platform",
              quantity: 1,
              current_period_end: 4_102_444_800,
              price: {
                ...price("premium"),
                id: "price_Unconfigured",
              },
            },
          ],
        },
      }),
    );
    queueTable("platform_memberships", ok(null));

    await expect(
      syncPlatformSubscriptionById("sub_synthetic_platform", null),
    ).rejects.toMatchObject({ code: "invalid_price" });
    expect(syncCalls()).toHaveLength(0);
  });

  it("cancels a late platform subscription when account deletion is locked", async () => {
    queueRevision(6);
    queueStripeSubscriptions(subscription("regular", "active"));
    queueTable("platform_membership_deletion_locks", ok({ member_id: MEMBER_ID }));
    queueTable("profiles", ok(null));
    queueTable("platform_checkout_attempts", ok(null));
    queueRpc("sync_platform_membership", ok("deleting"));
    queueRpc("release_platform_checkout_attempt", ok(null));

    await expect(
      syncPlatformSubscriptionById("sub_synthetic_platform", {
        id: "evt_after_deletion_synthetic",
        created: 1_800_000_000,
      }),
    ).resolves.toBe(false);

    expect(mocks.stripe.subscriptions.cancel).toHaveBeenCalledWith(
      "sub_synthetic_platform",
    );
    expect(syncCalls()).toHaveLength(0);
    expect(
      mocks.operations.filter(
        (operation) => operation.kind === "rpc" && operation.name === "release_platform_checkout_attempt",
      ),
    ).toEqual([
      {
        kind: "rpc",
        name: "release_platform_checkout_attempt",
        args: {
          target_member_id: MEMBER_ID,
          target_request_id: REQUEST_ID,
          target_session_id: null,
          target_require_session_match: false,
        },
      },
    ]);
  });
});

describe("confirmation and portal reconciliation", () => {
  it("verifies checkout ownership before synchronizing the returned subscription", async () => {
    const session = {
      id: "cs_platform_synthetic",
      mode: "subscription",
      status: "complete",
      payment_status: "paid",
      subscription: "sub_synthetic_platform",
      client_reference_id: MEMBER_ID,
      metadata: {
        kind: "platform_membership",
        member_id: MEMBER_ID,
        checkout_request_id: REQUEST_ID,
      },
    };
    queueCheckoutSessions(session);
    queueRevision(3);
    queueNotDeleting();
    queueStripeSubscriptions(subscription("premium", "active"));
    queueRpc("sync_platform_membership", ok("applied"));

    await expect(confirmPlatformCheckout(session.id, MEMBER_ID)).resolves.toBe(true);
    expect(mocks.stripe.checkout.sessions.retrieve).toHaveBeenCalledWith(session.id);
    expect(syncCalls()[0]).toMatchObject({
      target_member_id: MEMBER_ID,
      target_checkout_request_id: REQUEST_ID,
      target_event_created: null,
      target_event_id: null,
    });
    const operations = mocks.operations;
    const baselineIndex = operations.findIndex(
      (operation) => operation.kind === "from" && operation.table === "platform_memberships",
    );
    const subscriptionReadIndex = operations.findIndex(
      (operation) => operation.kind === "stripe" && operation.name === "subscriptions.retrieve",
    );
    expect(baselineIndex).toBeGreaterThanOrEqual(0);
    expect(baselineIndex).toBeLessThan(subscriptionReadIndex);
  });

  it.each(PROFESSIONAL_PRICE_CASES)(
    "confirms a paid $tier checkout against the bound member, request, and Stripe price",
    async ({ tier, env, id }) => {
      vi.stubEnv(env, id);
      const session = {
        id: "cs_platform_professional_synthetic",
        mode: "subscription",
        status: "complete",
        payment_status: "paid",
        subscription: "sub_synthetic_platform",
        client_reference_id: MEMBER_ID,
        metadata: {
          kind: "platform_membership",
          member_id: MEMBER_ID,
          tier,
          checkout_request_id: REQUEST_ID,
        },
      };
      queueCheckoutSessions(session);
      queueRevision(3);
      queueNotDeleting();
      queueStripeSubscriptions(subscription(tier, "active"));
      queueRpc("sync_platform_membership", ok("applied"));

      await expect(confirmPlatformCheckout(session.id, MEMBER_ID)).resolves.toBe(true);

      expect(syncCalls()[0]).toMatchObject({
        target_member_id: MEMBER_ID,
        target_tier: tier,
        target_price_id: id,
        target_checkout_request_id: REQUEST_ID,
      });
    },
  );

  it("rejects a checkout that a promotion code made free", async () => {
    const session = {
      id: "cs_platform_free_synthetic",
      mode: "subscription",
      status: "complete",
      payment_status: "no_payment_required",
      subscription: "sub_synthetic_platform",
      client_reference_id: MEMBER_ID,
      metadata: {
        kind: "platform_membership",
        member_id: MEMBER_ID,
        checkout_request_id: REQUEST_ID,
      },
    };
    queueCheckoutSessions(session);
    await expect(confirmPlatformCheckout(session.id, MEMBER_ID)).resolves.toBe(false);
    expect(syncCalls()).toHaveLength(0);
  });

  it("does not confirm a complete checkout that is still unpaid", async () => {
    queueCheckoutSessions({
      id: "cs_platform_unpaid_synthetic",
      mode: "subscription",
      status: "complete",
      payment_status: "unpaid",
      subscription: "sub_synthetic_platform",
      client_reference_id: MEMBER_ID,
      metadata: {
        kind: "platform_membership",
        member_id: MEMBER_ID,
        checkout_request_id: REQUEST_ID,
      },
    });

    await expect(confirmPlatformCheckout("cs_platform_unpaid_synthetic", MEMBER_ID)).resolves.toBe(false);
    expect(mocks.stripe.subscriptions.retrieve).not.toHaveBeenCalled();
    expect(syncCalls()).toHaveLength(0);
  });

  it("does not confirm a session whose client reference belongs to someone else", async () => {
    queueCheckoutSessions({
      id: "cs_platform_synthetic",
      mode: "subscription",
      status: "complete",
      payment_status: "paid",
      subscription: "sub_synthetic_platform",
      client_reference_id: OTHER_MEMBER_ID,
      metadata: {
        kind: "platform_membership",
        member_id: MEMBER_ID,
        checkout_request_id: REQUEST_ID,
      },
    });

    await expect(confirmPlatformCheckout("cs_platform_synthetic", MEMBER_ID)).resolves.toBe(false);
    expect(mocks.stripe.subscriptions.retrieve).not.toHaveBeenCalled();
    expect(syncCalls()).toHaveLength(0);
  });

  it.each([false, true])("requires an admin-issued invite for zero-dollar invoices (verified %s)", async (authorized) => {
    queueRevision(3);
    queueNotDeleting();
    const sub = subscription("regular", "active");
    (sub.latest_invoice as { amount_paid: number }).amount_paid = 0;
    queueStripeSubscriptions(sub);
    queueRpc("service_gymx2_comp_invoice", ok(authorized));
    if (authorized) queueRpc("sync_platform_membership", ok("applied"));
    const outcome = await syncPlatformSubscriptionById("sub_synthetic_platform", null);
    expect(outcome).toBe(authorized);
    expect(syncCalls()).toHaveLength(authorized ? 1 : 0);
  });

  it("does not create an active entitlement when the initial latest invoice is unpaid", async () => {
    queueTable("platform_memberships", ok(null));
    queueNotDeleting();
    queueStripeSubscriptions(subscription("premium", "active", {
      latest_invoice: { id: "in_initial_unpaid", status: "open" },
    }));

    await expect(syncPlatformSubscriptionById("sub_synthetic_platform", null)).resolves.toBe(false);

    expect(syncCalls()).toHaveLength(0);
    expect(mocks.stripe.subscriptions.retrieve).toHaveBeenCalledWith(
      "sub_synthetic_platform",
      { expand: ["latest_invoice"] },
    );
  });

  it("keeps the paid Coach entitlement when a combined upgrade invoice is still unpaid", async () => {
    vi.stubEnv("STRIPE_PLATFORM_COACH_PRICE_ID", COACH_PRICE_ID);
    vi.stubEnv("STRIPE_PLATFORM_COACH_NUTRITIONIST_PRICE_ID", COACH_NUTRITIONIST_PRICE_ID);
    const coachRow = billingRow("coach", "active", {
      current_period_end: "2099-12-31T00:00:00.000Z",
    });
    queueTable("platform_memberships", ok({ state_revision: 7 }), ok([coachRow]), ok([coachRow]));
    queueNotDeleting();
    appendTable("platform_membership_deletion_locks", ok(null));
    queueTable("platform_test_entitlements", ok([]));
    queueTable("platform_checkout_attempts", ok(null));
    queueStripeSubscriptions(subscription("coach_nutritionist", "active", {
      metadata: {
        kind: "platform_membership",
        member_id: MEMBER_ID,
        tier: "coach",
        checkout_request_id: REQUEST_ID,
      },
      latest_invoice: { id: "in_combined_upgrade_unpaid", status: "open" },
    }));

    await expect(syncPlatformSubscriptionById("sub_synthetic_platform", null)).resolves.toBe(false);
    const entitlement = await getPlatformEntitlement(MEMBER_ID);

    expect(syncCalls()).toHaveLength(0);
    expect(entitlement).toEqual({
      ok: true,
      entitlement: {
        tier: "coach",
        source: "stripe",
        currentPeriodEnd: coachRow.current_period_end,
      },
    });
    expect(mocks.operations.some((operation) => operation.table === "coach_activations")).toBe(false);
  });

  it.each([
    { label: "an unpaid renewal", freshTier: "regular" as const },
    { label: "an unpaid Premium upgrade", freshTier: "premium" as const },
  ])("preserves the prior paid-through Regular row during $label", async ({ freshTier }) => {
    const savedPeriodEnd = "2099-12-31T00:00:00.000Z";
    queueTable(
      "platform_memberships",
      ok({ state_revision: 7 }),
      ok([billingRow("regular", "active", { current_period_end: savedPeriodEnd })]),
    );
    queueNotDeleting();
    appendTable("platform_membership_deletion_locks", ok(null));
    queueTable("platform_test_entitlements", ok([]));
    queueTable("platform_checkout_attempts", ok(null));
    queueStripeSubscriptions(subscription(freshTier, "active", {
      latest_invoice: { id: "in_renewal_unpaid", status: "open" },
    }));

    await expect(syncPlatformSubscriptionById("sub_synthetic_platform", null)).resolves.toBe(false);
    const entitlement = await getPlatformEntitlement(MEMBER_ID);

    expect(syncCalls()).toHaveLength(0);
    expect(entitlement).toEqual({
      ok: true,
      entitlement: {
        tier: "regular",
        source: "stripe",
        currentPeriodEnd: savedPeriodEnd,
      },
    });
  });

  it("opens an upgrade confirmation for the owned Coach subscription and verified combined price", async () => {
    vi.stubEnv("STRIPE_PLATFORM_COACH_PRICE_ID", COACH_PRICE_ID);
    vi.stubEnv("STRIPE_PLATFORM_COACH_NUTRITIONIST_PRICE_ID", COACH_NUTRITIONIST_PRICE_ID);
    vi.stubEnv("STRIPE_PLATFORM_PROFESSIONAL_UPGRADE_PORTAL_CONFIGURATION_ID", "bpc_upgradeSynthetic");
    queueTable("platform_memberships", ok([billingRow("coach", "active")]));
    queueTable("platform_test_entitlements", ok([]));
    queueTable("platform_checkout_attempts", ok(null));
    queueTable("platform_membership_deletion_locks", ok(null));
    queueStripeSubscriptions(subscription("coach", "active", {
      metadata: {
        kind: "platform_membership",
        member_id: MEMBER_ID,
        tier: "coach_nutritionist",
        checkout_request_id: REQUEST_ID,
      },
    }));
    mocks.stripe.prices.retrieve.mockResolvedValueOnce(price("coach_nutritionist"));

    await expect(createCoachNutritionUpgradePortalSession(MEMBER_ID)).resolves.toBe(
      "https://billing.example/synthetic",
    );

    expect(mocks.stripe.prices.retrieve).toHaveBeenCalledWith(COACH_NUTRITIONIST_PRICE_ID);
    const [payload] = mocks.stripe.billingPortal.sessions.create.mock.calls[0] ?? [];
    expect(payload).toEqual({
      customer: "cus_synthetic_platform",
      configuration: "bpc_upgradeSynthetic",
      return_url: "https://gymx2.example/nutrition",
      flow_data: {
        type: "subscription_update_confirm",
        after_completion: {
          type: "redirect",
          redirect: { return_url: "https://gymx2.example/nutrition?upgrade=returned" },
        },
        subscription_update_confirm: {
          subscription: "sub_synthetic_platform",
          items: [{ id: "si_synthetic_platform", price: COACH_NUTRITIONIST_PRICE_ID, quantity: 1 }],
        },
      },
    });
    expect(testRecord(testRecord(testRecord(payload).flow_data).subscription_update_confirm))
      .not.toHaveProperty("discounts");
    expect(mocks.stripe.checkout.sessions.create).not.toHaveBeenCalled();
    expect(mocks.operations
      .filter((operation) => operation.kind === "rpc")
      .map((operation) => operation.name))
      .toEqual(["service_has_pending_free_invite_billing"]);
    expect(mocks.operations.some((operation) => operation.table === "coach_activations")).toBe(false);
  });

  it("fails closed before any reads when the dedicated upgrade portal is missing", async () => {
    await expect(createCoachNutritionUpgradePortalSession(MEMBER_ID)).rejects.toMatchObject({
      code: "not_configured",
    });

    expect(mocks.operations).toHaveLength(0);
    expect(mocks.stripe.subscriptions.retrieve).not.toHaveBeenCalled();
    expect(mocks.stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
  });

  it("rejects an upgrade if Stripe ownership metadata belongs to another account", async () => {
    vi.stubEnv("STRIPE_PLATFORM_COACH_PRICE_ID", COACH_PRICE_ID);
    vi.stubEnv("STRIPE_PLATFORM_COACH_NUTRITIONIST_PRICE_ID", COACH_NUTRITIONIST_PRICE_ID);
    vi.stubEnv("STRIPE_PLATFORM_PROFESSIONAL_UPGRADE_PORTAL_CONFIGURATION_ID", "bpc_upgradeSynthetic");
    queueTable("platform_memberships", ok([billingRow("coach", "active")]));
    queueTable("platform_test_entitlements", ok([]));
    queueTable("platform_checkout_attempts", ok(null));
    queueTable("platform_membership_deletion_locks", ok(null));
    queueStripeSubscriptions(subscription("coach", "active", {
      metadata: { kind: "platform_membership", member_id: OTHER_MEMBER_ID },
    }));

    await expect(createCoachNutritionUpgradePortalSession(MEMBER_ID)).rejects.toMatchObject({
      code: "invalid_subscription",
    });
    expect(mocks.stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
    expect(mocks.stripe.prices.retrieve).not.toHaveBeenCalled();
  });

  it.each([
    ["amount", { unit_amount: 7_499 }],
    ["currency", { currency: "eur" }],
    ["billing interval", { recurring: { interval: "year", interval_count: 1 } }],
    ["price status", { active: false }],
  ])("refuses the combined %s when verifying the target price", async (_case, overrides) => {
    vi.stubEnv("STRIPE_PLATFORM_COACH_PRICE_ID", COACH_PRICE_ID);
    vi.stubEnv("STRIPE_PLATFORM_COACH_NUTRITIONIST_PRICE_ID", COACH_NUTRITIONIST_PRICE_ID);
    vi.stubEnv("STRIPE_PLATFORM_PROFESSIONAL_UPGRADE_PORTAL_CONFIGURATION_ID", "bpc_upgradeSynthetic");
    queueTable("platform_memberships", ok([billingRow("coach", "active")]));
    queueTable("platform_test_entitlements", ok([]));
    queueTable("platform_checkout_attempts", ok(null));
    queueTable("platform_membership_deletion_locks", ok(null));
    queueStripeSubscriptions(subscription("coach", "active"));
    mocks.stripe.prices.retrieve.mockResolvedValueOnce({
      ...price("coach_nutritionist"),
      ...overrides,
    });

    await expect(createCoachNutritionUpgradePortalSession(MEMBER_ID)).rejects.toMatchObject({
      code: "invalid_price",
    });
    expect(mocks.stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
  });

  it("does not open an upgrade for a subscription with an unpaid current invoice", async () => {
    vi.stubEnv("STRIPE_PLATFORM_COACH_PRICE_ID", COACH_PRICE_ID);
    vi.stubEnv("STRIPE_PLATFORM_COACH_NUTRITIONIST_PRICE_ID", COACH_NUTRITIONIST_PRICE_ID);
    vi.stubEnv("STRIPE_PLATFORM_PROFESSIONAL_UPGRADE_PORTAL_CONFIGURATION_ID", "bpc_upgradeSynthetic");
    queueTable("platform_memberships", ok([billingRow("coach", "active")]));
    queueTable("platform_test_entitlements", ok([]));
    queueTable("platform_checkout_attempts", ok(null));
    queueTable("platform_membership_deletion_locks", ok(null));
    queueStripeSubscriptions(subscription("coach", "active", {
      latest_invoice: { id: "in_upgrade_unpaid", status: "open" },
    }));

    await expect(createCoachNutritionUpgradePortalSession(MEMBER_ID)).rejects.toMatchObject({
      code: "subscription_unavailable",
    });
    expect(mocks.stripe.prices.retrieve).not.toHaveBeenCalled();
    expect(mocks.stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
  });

  it("does not create another confirmation for an already combined membership", async () => {
    vi.stubEnv("STRIPE_PLATFORM_COACH_PRICE_ID", COACH_PRICE_ID);
    vi.stubEnv("STRIPE_PLATFORM_COACH_NUTRITIONIST_PRICE_ID", COACH_NUTRITIONIST_PRICE_ID);
    vi.stubEnv("STRIPE_PLATFORM_PROFESSIONAL_UPGRADE_PORTAL_CONFIGURATION_ID", "bpc_upgradeSynthetic");
    queueTable("platform_memberships", ok([billingRow("coach_nutritionist", "active")]));
    queueTable("platform_test_entitlements", ok([]));
    queueTable("platform_checkout_attempts", ok(null));
    queueTable("platform_membership_deletion_locks", ok(null));
    queueStripeSubscriptions(subscription("coach_nutritionist", "active"));

    await expect(createCoachNutritionUpgradePortalSession(MEMBER_ID)).rejects.toMatchObject({
      code: "already_entitled",
    });
    expect(mocks.stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
    expect(mocks.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("retrieves and verifies an unexpanded latest invoice before syncing", async () => {
    queueRevision(7);
    queueNotDeleting();
    queueStripeSubscriptions(subscription("regular", "active", {
      latest_invoice: "in_string_unpaid",
    }));
    mocks.stripe.invoices.retrieve.mockResolvedValueOnce({ id: "in_string_unpaid", status: "open" });

    await expect(syncPlatformSubscriptionById("sub_synthetic_platform", null)).resolves.toBe(false);

    expect(mocks.stripe.invoices.retrieve).toHaveBeenCalledWith("in_string_unpaid");
    expect(syncCalls()).toHaveLength(0);
  });

  it("does not grant a Premium upgrade from an older paid Regular invoice", async () => {
    queueRevision(7);
    queueNotDeleting();
    const oldRegularInvoice = subscription("regular", "active").latest_invoice;
    queueStripeSubscriptions(subscription("premium", "active", {
      latest_invoice: oldRegularInvoice,
    }));

    await expect(syncPlatformSubscriptionById("sub_synthetic_platform", null)).resolves.toBe(false);

    expect(syncCalls()).toHaveLength(0);
  });

  it("accepts a paid upgrade invoice with a current-price debit and old-price credit", async () => {
    const invoice = paidInvoiceRecord("premium");
    const lines = testRecord(invoice.lines);
    const positiveLine = testRecord((lines.data as unknown[])[0]);
    const negativeLine = structuredClone(positiveLine);
    positiveLine.amount = 1_000;
    testRecord(testRecord(positiveLine.parent).subscription_item_details).proration = true;
    negativeLine.amount = -800;
    testRecord(testRecord(negativeLine.parent).subscription_item_details).proration = true;
    testRecord(testRecord(negativeLine.pricing).price_details).price = REGULAR_PRICE_ID;
    lines.data = [negativeLine, positiveLine];
    queueRevision(7);
    queueNotDeleting();
    queueStripeSubscriptions(subscription("premium", "active", { latest_invoice: invoice }));
    queueRpc("sync_platform_membership", ok("applied"));

    await expect(syncPlatformSubscriptionById("sub_synthetic_platform", null)).resolves.toBe(true);

    expect(syncCalls()).toHaveLength(1);
    expect(syncCalls()[0]).toMatchObject({ target_tier: "premium", target_status: "active" });
  });

  it.each([
    "wrong invoice customer",
    "wrong invoice subscription",
    "wrong subscription item",
    "same-price old-period line",
    "truncated invoice lines",
    "negative current-price line",
  ])("does not grant an active plan from a paid invoice with %s", async (reason) => {
    const invoice = paidInvoiceRecord("premium");
    const lines = testRecord(invoice.lines);
    const line = testRecord((lines.data as unknown[])[0]);
    if (reason === "wrong invoice customer") {
      invoice.customer = "cus_other_synthetic";
    } else if (reason === "wrong invoice subscription") {
      testRecord(testRecord(invoice.parent).subscription_details).subscription = "sub_other_synthetic";
    } else if (reason === "wrong subscription item") {
      testRecord(testRecord(line.parent).subscription_item_details).subscription_item = "si_other_synthetic";
    } else if (reason === "same-price old-period line") {
      testRecord(line.period).end = 4_102_444_799;
    } else if (reason === "truncated invoice lines") {
      lines.has_more = true;
    } else {
      line.amount = -1;
    }
    queueRevision(7);
    queueNotDeleting();
    queueStripeSubscriptions(subscription("premium", "active", { latest_invoice: invoice }));

    await expect(syncPlatformSubscriptionById("sub_synthetic_platform", null)).resolves.toBe(false);

    expect(syncCalls()).toHaveLength(0);
  });

  it("persists a nonactive subscription state even when its latest invoice is unpaid", async () => {
    queueRevision(7);
    queueNotDeleting();
    queueStripeSubscriptions(subscription("premium", "canceled", {
      latest_invoice: { id: "in_cancelled_unpaid", status: "open" },
    }));
    queueRpc("sync_platform_membership", ok("applied"));

    await expect(syncPlatformSubscriptionById("sub_synthetic_platform", null)).resolves.toBe(true);

    expect(syncCalls()).toHaveLength(1);
    expect(syncCalls()[0]).toMatchObject({ target_status: "canceled", target_tier: "premium" });
  });

  it("reconciles portal state from a fresh subscription after a CAS conflict", async () => {
    queueTable(
      "platform_memberships",
      ok([billingRow("premium", "active")]),
      ok({ state_revision: 9 }),
      ok({ state_revision: 10 }),
    );
    queueTable("platform_test_entitlements", ok([]));
    queueTable("platform_checkout_attempts", ok(null));
    queueTable("platform_membership_deletion_locks", ok(null), ok(null), ok(null));
    queueTable("profiles", ok({ id: MEMBER_ID }), ok({ id: MEMBER_ID }));
    queueStripeSubscriptions(
      subscription("premium", "active"),
      subscription("regular", "canceled"),
    );
    queueRpc("sync_platform_membership", ok("conflict"), ok("applied"));

    await expect(reconcilePlatformMembership(MEMBER_ID)).resolves.toBe(true);
    expect(syncCalls().map((args) => args.target_expected_revision)).toEqual([9, 10]);
    expect(syncCalls().map((args) => args.target_status)).toEqual(["active", "canceled"]);
    expect(syncCalls().every((args) => args.target_event_created === null)).toBe(true);
    const operations = mocks.operations;
    const baselineIndex = operations.findIndex(
      (operation, index) =>
        index > 3 && operation.kind === "from" && operation.table === "platform_memberships",
    );
    const retrieveIndex = operations.findIndex(
      (operation) => operation.kind === "stripe" && operation.name === "subscriptions.retrieve",
    );
    expect(baselineIndex).toBeGreaterThanOrEqual(0);
    expect(baselineIndex).toBeLessThan(retrieveIndex);
  });

  it.each([
    { allowRegularPlan: true, tier: "regular" as const, configuration: "bpc_memberSynthetic" },
    { allowRegularPlan: false, tier: "premium" as const, configuration: "bpc_premiumSynthetic" },
  ])("pins the platform portal to the role-scoped configuration", async ({ allowRegularPlan, tier, configuration }) => {
    queueTable("platform_memberships", ok([billingRow(tier, "active")]));
    queueTable("platform_test_entitlements", ok([]));
    queueTable("platform_checkout_attempts", ok(null));
    queueTable("platform_membership_deletion_locks", ok(null));
    queueStripeSubscriptions(subscription(tier, "active"));

    await expect(createPlatformBillingPortalSession(
      MEMBER_ID,
      { type: "manage" },
      { allowRegularPlan },
    )).resolves.toBe("https://billing.example/synthetic");

    expect(mocks.stripe.billingPortal.sessions.create).toHaveBeenCalledWith({
      customer: "cus_synthetic_platform",
      configuration,
      return_url: "https://gymx2.example/membership",
    });
  });

  it.each([
    { allowRegularPlan: true, variable: "STRIPE_PLATFORM_MEMBER_PORTAL_CONFIGURATION_ID" },
    { allowRegularPlan: false, variable: "STRIPE_PLATFORM_PREMIUM_PORTAL_CONFIGURATION_ID" },
  ])("fails closed before Stripe when $variable is missing", async ({ allowRegularPlan, variable }) => {
    vi.stubEnv(variable, "");

    await expect(createPlatformBillingPortalSession(
      MEMBER_ID,
      { type: "manage" },
      { allowRegularPlan },
    )).rejects.toMatchObject({ code: "not_configured" });

    expect(mocks.stripe.subscriptions.retrieve).not.toHaveBeenCalled();
    expect(mocks.stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
  });
});

describe("platform checkout lifecycle", () => {
  it("uses the signup-only return route for pre-verification Member checkout", async () => {
    expect(platformCheckoutReturnPaths("regular", true)).toEqual({
      success: "/signup/member-checkout?checkout=complete&session_id={CHECKOUT_SESSION_ID}",
      cancel: "/signup/member-checkout?checkout=cancelled",
    });
    expect(platformCheckoutReturnPaths("coach", true).success).toContain("/join?");
  });

  it("puts Member registration Checkout on its unauthenticated return page", async () => {
    const expiresAt = reservationExpiry();
    queueEmptyBillingState();
    appendTable("platform_checkout_attempts", ok(checkoutAttempt(expiresAt)));
    queueRpc("reserve_platform_checkout", ok({
      outcome: "reserved",
      request_id: REQUEST_ID,
      stripe_session_id: null,
      expires_at: expiresAt,
    }));
    queueRpc("attach_platform_checkout_session", ok(true));
    mocks.stripe.checkout.sessions.create.mockResolvedValueOnce(
      createdCheckoutSession(expiresAt),
    );

    await expect(createPlatformCheckoutSession(
      { id: MEMBER_ID, email: "synthetic@example.test" },
      "regular",
      { memberConsent: true, mediaPlusConsent: false, memberRegistrationReturn: true },
    )).resolves.toBe("https://checkout.example/synthetic");

    expect(mocks.stripe.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        success_url: "https://gymx2.example/signup/member-checkout?checkout=complete&session_id={CHECKOUT_SESSION_ID}",
        cancel_url: "https://gymx2.example/signup/member-checkout?checkout=cancelled",
      }),
      expect.anything(),
    );
  });

  it("blocks ordinary checkout while an accepted Free Invite billing operation is pending", async () => {
    queueRpc("service_has_pending_free_invite_billing", ok(true));

    await expect(createPlatformCheckoutSession(
      { id: MEMBER_ID, email: "synthetic@example.test" },
      "regular",
    )).rejects.toMatchObject({ code: "subscription_unavailable" });

    expect(mocks.operations.some((operation) => operation.kind === "rpc" && operation.name === "reserve_platform_checkout"))
      .toBe(false);
    expect(mocks.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("rejects no-payment-required Member sessions in the pre-verification proof helper", async () => {
    mocks.stripe.checkout.sessions.retrieve.mockResolvedValueOnce({
      mode: "subscription",
      status: "complete",
      payment_status: "no_payment_required",
      metadata: {
        kind: "platform_membership",
        member_id: MEMBER_ID,
        tier: "regular",
        checkout_request_id: REQUEST_ID,
      },
      client_reference_id: MEMBER_ID,
    });

    await expect(confirmPaidRegularMemberCheckout("cs_member_checkout", MEMBER_ID)).resolves.toBe(false);
    expect(mocks.stripe.subscriptions.retrieve).not.toHaveBeenCalled();
  });

  it("returns a valid existing pending checkout instead of creating a duplicate", async () => {
    const expiresAt = reservationExpiry();
    queueEmptyBillingState();
    appendTable(
      "platform_checkout_attempts",
      ok(checkoutAttempt(expiresAt, "cs_existing_synthetic")),
    );
    queueRpc(
      "reserve_platform_checkout",
      ok({
        outcome: "pending",
        request_id: REQUEST_ID,
        stripe_session_id: "cs_existing_synthetic",
        expires_at: expiresAt,
        existing_tier: "regular",
      }),
    );
    queueCheckoutSessions({
      id: "cs_existing_synthetic",
      mode: "subscription",
      status: "open",
      url: "https://checkout.example/existing",
      client_reference_id: MEMBER_ID,
      metadata: {
        kind: "platform_membership",
        member_id: MEMBER_ID,
        tier: "regular",
        checkout_request_id: REQUEST_ID,
      },
    });

    await expect(
      createPlatformCheckoutSession({ id: MEMBER_ID, email: "synthetic@example.test" }, "regular"),
    ).resolves.toBe("https://checkout.example/existing");
    expect(mocks.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it.each(PROFESSIONAL_PRICE_CASES)(
    "creates a $tier checkout with the trusted monthly price and member metadata",
    async ({ tier, env, id }) => {
      vi.stubEnv(env, id);
      const expiresAt = reservationExpiry();
      const metadata = {
        kind: "platform_membership",
        member_id: MEMBER_ID,
        tier,
        checkout_request_id: REQUEST_ID,
      };
      queueEmptyBillingState();
      appendTable(
        "platform_checkout_attempts",
        ok(checkoutAttempt(expiresAt, null, REQUEST_ID, tier)),
      );
      queueRpc(
        "reserve_platform_checkout",
        ok({
          outcome: "reserved",
          request_id: REQUEST_ID,
          stripe_session_id: null,
          expires_at: expiresAt,
        }),
      );
      queueRpc("attach_platform_checkout_session", ok(true));
      mocks.stripe.prices.retrieve.mockResolvedValueOnce(price(tier));
      mocks.stripe.checkout.sessions.create.mockResolvedValueOnce(
        createdCheckoutSession(expiresAt, { metadata }),
      );

      await expect(
        createPlatformCheckoutSession(
          { id: MEMBER_ID, email: "synthetic@example.test" },
          tier,
        ),
      ).resolves.toBe("https://checkout.example/synthetic");

      expect(mocks.stripe.prices.retrieve).toHaveBeenCalledWith(id);
      expect(mocks.stripe.checkout.sessions.create).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: "subscription",
          line_items: [{ price: id, quantity: 1 }],
          customer_email: "synthetic@example.test",
          client_reference_id: MEMBER_ID,
          metadata,
          subscription_data: { metadata },
        }),
        { idempotencyKey: `platform-membership-${MEMBER_ID}-${REQUEST_ID}` },
      );
    },
  );

  const entitlementCoverageCases = [
    ...PROFESSIONAL_PRICE_CASES.map(({ tier, env, id }) => ({
      entitlementTier: "premium" as const,
      tier,
      env,
      id,
      shouldAllow: true,
      description: `a Premium grant does not block ${tier}`,
    })),
    ...PROFESSIONAL_PRICE_CASES.map(({ tier, env, id }) => ({
      entitlementTier: tier,
      tier,
      env,
      id,
      shouldAllow: false,
      description: `a matching ${tier} grant blocks a duplicate checkout`,
    })),
    ...PROFESSIONAL_PRICE_CASES.filter(({ tier }) => tier !== "coach_nutritionist").map(
      ({ tier, env, id }) => ({
        entitlementTier: "coach_nutritionist" as const,
        tier,
        env,
        id,
        shouldAllow: false,
        description: `a Combined grant covers ${tier}`,
      }),
    ),
    {
      entitlementTier: "coach" as const,
      tier: "nutritionist" as const,
      env: "STRIPE_PLATFORM_NUTRITIONIST_PRICE_ID",
      id: NUTRITIONIST_PRICE_ID,
      shouldAllow: true,
      description: "a Coach grant does not cover Nutritionist",
    },
    {
      entitlementTier: "nutritionist" as const,
      tier: "coach" as const,
      env: "STRIPE_PLATFORM_COACH_PRICE_ID",
      id: COACH_PRICE_ID,
      shouldAllow: true,
      description: "a Nutritionist grant does not cover Coach",
    },
  ] as const;

  it.each(entitlementCoverageCases)(
    "$description",
    async ({ entitlementTier, tier, env, id, shouldAllow }) => {
      vi.stubEnv(env, id);
      queueEmptyBillingState();
      queueTable("platform_test_entitlements", ok([{ tier: entitlementTier }]));
      mocks.stripe.prices.retrieve.mockResolvedValueOnce(price(tier));

      if (!shouldAllow) {
        queueRpc("reserve_platform_checkout", ok({ outcome: "already_entitled" }));

        await expect(
          createPlatformCheckoutSession(
            { id: MEMBER_ID, email: "synthetic@example.test" },
            tier,
          ),
        ).rejects.toMatchObject({ code: "already_entitled" });

        expect(mocks.stripe.checkout.sessions.create).not.toHaveBeenCalled();
        return;
      }

      const expiresAt = reservationExpiry();
      appendTable(
        "platform_checkout_attempts",
        ok(checkoutAttempt(expiresAt, null, REQUEST_ID, tier)),
      );
      queueRpc(
        "reserve_platform_checkout",
        ok({
          outcome: "reserved",
          request_id: REQUEST_ID,
          stripe_session_id: null,
          expires_at: expiresAt,
        }),
      );
      queueRpc("attach_platform_checkout_session", ok(true));
      const metadata = {
        kind: "platform_membership",
        member_id: MEMBER_ID,
        tier,
        checkout_request_id: REQUEST_ID,
      };
      mocks.stripe.checkout.sessions.create.mockResolvedValueOnce(
        createdCheckoutSession(expiresAt, { metadata }),
      );

      await expect(
        createPlatformCheckoutSession(
          { id: MEMBER_ID, email: "synthetic@example.test" },
          tier,
        ),
      ).resolves.toBe("https://checkout.example/synthetic");
      expect(mocks.stripe.prices.retrieve).toHaveBeenCalledWith(id);
      expect(mocks.stripe.checkout.sessions.create).toHaveBeenCalledWith(
        expect.objectContaining({
          line_items: [{ price: id, quantity: 1 }],
          metadata,
          subscription_data: { metadata },
        }),
        { idempotencyKey: `platform-membership-${MEMBER_ID}-${REQUEST_ID}` },
      );
    },
  );

  async function expectRejectedProfessionalPrice(
    tier: PlatformTier,
    env: string,
    id: string,
    overrides: Record<string, unknown>,
  ) {
    vi.stubEnv(env, id);
    mocks.stripe.prices.retrieve.mockResolvedValueOnce({ ...price(tier), ...overrides });

    await expect(
      createPlatformCheckoutSession(
        { id: MEMBER_ID, email: "synthetic@example.test" },
        tier,
      ),
    ).rejects.toMatchObject({ code: "invalid_price" });

    expect(mocks.stripe.checkout.sessions.create).not.toHaveBeenCalled();
    expect(
      mocks.operations.some((operation) => operation.kind === "rpc"),
    ).toBe(false);
  }

  it.each(PROFESSIONAL_PRICE_CASES)(
    "refuses a $tier price with the wrong amount before reserving checkout",
    async ({ tier, env, id, amount }) => {
      await expectRejectedProfessionalPrice(tier, env, id, { unit_amount: amount + 1 });
    },
  );

  it.each(PROFESSIONAL_PRICE_CASES)(
    "refuses a $tier price in a currency other than USD before reserving checkout",
    async ({ tier, env, id }) => {
      await expectRejectedProfessionalPrice(tier, env, id, { currency: "eur" });
    },
  );

  it.each(PROFESSIONAL_PRICE_CASES)(
    "refuses a non-monthly $tier price before reserving checkout",
    async ({ tier, env, id }) => {
      await expectRejectedProfessionalPrice(tier, env, id, {
        recurring: { interval: "year", interval_count: 1 },
      });
    },
  );

  it.each(PROFESSIONAL_PRICE_CASES)(
    "reuses an open $tier checkout instead of creating a duplicate",
    async ({ tier, env, id }) => {
      vi.stubEnv(env, id);
      const expiresAt = reservationExpiry();
      const sessionId = "cs_existing_professional_synthetic";
      queueEmptyBillingState();
      appendTable(
        "platform_checkout_attempts",
        ok(checkoutAttempt(expiresAt, sessionId, REQUEST_ID, tier)),
      );
      queueRpc(
        "reserve_platform_checkout",
        ok({
          outcome: "pending",
          request_id: REQUEST_ID,
          stripe_session_id: sessionId,
          expires_at: expiresAt,
          existing_tier: tier,
        }),
      );
      mocks.stripe.prices.retrieve.mockResolvedValueOnce(price(tier));
      queueCheckoutSessions({
        id: sessionId,
        mode: "subscription",
        status: "open",
        url: "https://checkout.example/existing-professional",
        client_reference_id: MEMBER_ID,
        metadata: {
          kind: "platform_membership",
          member_id: MEMBER_ID,
          tier,
          checkout_request_id: REQUEST_ID,
        },
      });

      await expect(
        createPlatformCheckoutSession(
          { id: MEMBER_ID, email: "synthetic@example.test" },
          tier,
        ),
      ).resolves.toBe("https://checkout.example/existing-professional");

      expect(mocks.stripe.prices.retrieve).toHaveBeenCalledWith(id);
      expect(mocks.stripe.checkout.sessions.retrieve).toHaveBeenCalledWith(sessionId);
      expect(mocks.stripe.checkout.sessions.create).not.toHaveBeenCalled();
    },
  );

  it.each(PROFESSIONAL_PRICE_CASES)(
    "refuses a second $tier checkout when the professional membership is already active",
    async ({ tier, env, id }) => {
      vi.stubEnv(env, id);
      queueEmptyBillingState();
      queueTable("platform_memberships", ok([billingRow(tier)]));
      mocks.stripe.prices.retrieve.mockResolvedValueOnce(price(tier));

      await expect(
        createPlatformCheckoutSession(
          { id: MEMBER_ID, email: "synthetic@example.test" },
          tier,
        ),
      ).rejects.toMatchObject({ code: "active_membership" });

      expect(mocks.stripe.checkout.sessions.create).not.toHaveBeenCalled();
      expect(
        mocks.operations.some(
          (operation) => operation.kind === "rpc" && operation.name === "reserve_platform_checkout",
        ),
      ).toBe(false);
    },
  );

  it("expires a verified owned Stripe URL when the database rejects attachment", async () => {
    const expiresAt = reservationExpiry();
    queueEmptyBillingState();
    appendTable("platform_checkout_attempts", ok(checkoutAttempt(expiresAt)));
    appendTable("platform_checkout_attempts", ok(null));
    appendTable("platform_membership_deletion_locks", ok(null));
    queueTable("profiles", ok({ id: MEMBER_ID }));
    queueRpc(
      "reserve_platform_checkout",
      ok({
        outcome: "reserved",
        request_id: REQUEST_ID,
        stripe_session_id: null,
        expires_at: expiresAt,
      }),
    );
    queueRpc("attach_platform_checkout_session", ok(false));
    queueRpc("release_platform_checkout_attempt", ok(null));
    queueCheckoutSessions({
      id: "cs_created_synthetic",
      mode: "subscription",
      status: "open",
      url: "https://checkout.example/owned",
      client_reference_id: MEMBER_ID,
      metadata: {
        kind: "platform_membership",
        member_id: MEMBER_ID,
        checkout_request_id: REQUEST_ID,
      },
      expires_at: Math.floor(Date.parse(expiresAt) / 1000),
    });
    mocks.stripe.checkout.sessions.create.mockResolvedValueOnce(
      createdCheckoutSession(expiresAt),
    );

    await expect(createPlatformCheckoutSession(
      { id: MEMBER_ID, email: "synthetic@example.test" },
      "regular",
    )).rejects.toMatchObject({ code: "checkout_pending" });

    expect(mocks.stripe.checkout.sessions.expire).toHaveBeenCalledWith(
      "cs_created_synthetic",
    );
    expect(
      mocks.operations.filter(
        (operation) => operation.kind === "rpc" && operation.name === "release_platform_checkout_attempt",
      ),
    ).toEqual([
      {
        kind: "rpc",
        name: "release_platform_checkout_attempt",
        args: {
          target_member_id: MEMBER_ID,
          target_request_id: REQUEST_ID,
          target_session_id: "cs_created_synthetic",
          target_require_session_match: true,
        },
      },
    ]);
    expect(mocks.stripe.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        payment_method_types: ["card"],
        allow_promotion_codes: false,
        payment_method_collection: "if_required",
        expires_at: Math.floor(Date.parse(expiresAt) / 1000),
        metadata: expect.objectContaining({
          kind: "platform_membership",
          member_id: MEMBER_ID,
          checkout_request_id: REQUEST_ID,
        }),
      }),
      { idempotencyKey: `platform-membership-${MEMBER_ID}-${REQUEST_ID}` },
    );
  });

  it("expires a verified session when Stripe returns an expiry beyond the reservation", async () => {
    const expiresAt = reservationExpiry();
    queueEmptyBillingState();
    appendTable("platform_checkout_attempts", ok(checkoutAttempt(expiresAt)));
    queueRpc(
      "reserve_platform_checkout",
      ok({
        outcome: "reserved",
        request_id: REQUEST_ID,
        stripe_session_id: null,
        expires_at: expiresAt,
      }),
    );
    queueRpc("release_platform_checkout_session", ok(null));
    queueCheckoutSessions({
      id: "cs_created_synthetic",
      mode: "subscription",
      status: "open",
      url: "https://checkout.example/overlong",
      client_reference_id: MEMBER_ID,
      metadata: {
        kind: "platform_membership",
        member_id: MEMBER_ID,
        checkout_request_id: REQUEST_ID,
      },
    });
    mocks.stripe.checkout.sessions.create.mockResolvedValueOnce(
      createdCheckoutSession(expiresAt, {
        url: "https://checkout.example/overlong",
        expires_at: Math.floor(Date.parse(expiresAt) / 1000) + 60 * 60,
      }),
    );

    await expect(
      createPlatformCheckoutSession({ id: MEMBER_ID, email: "synthetic@example.test" }, "regular"),
    ).rejects.toMatchObject({ code: "checkout_failed" });
    expect(mocks.stripe.checkout.sessions.expire).toHaveBeenCalledWith(
      "cs_created_synthetic",
    );
    expect(mocks.operations.some((operation) => operation.kind === "rpc" && operation.name === "attach_platform_checkout_session")).toBe(false);
  });

  it("does not return a payable URL when deletion wins during Stripe session creation", async () => {
    const expiresAt = reservationExpiry();
    queueEmptyBillingState();
    appendTable("platform_checkout_attempts", ok(checkoutAttempt(expiresAt)));
    appendTable("platform_checkout_attempts", ok([checkoutAttempt(expiresAt)]));
    appendTable("platform_checkout_attempts", ok(null));
    appendTable("platform_memberships", ok([]));
    queueRpc(
      "reserve_platform_checkout",
      ok({
        outcome: "reserved",
        request_id: REQUEST_ID,
        stripe_session_id: null,
        expires_at: expiresAt,
      }),
    );
    queueRpc("lock_platform_membership_account_for_deletion", ok(null));
    queueRpc("attach_platform_checkout_session", ok(false));
    queueRpc("release_platform_checkout_session", ok(null));

    let startStripeCreate: (() => void) | undefined;
    let resolveStripeCreate: ((session: unknown) => void) | undefined;
    const stripeCreateStarted = new Promise<void>((resolve) => {
      startStripeCreate = resolve;
    });
    mocks.stripe.checkout.sessions.create.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStripeCreate = resolve;
          startStripeCreate?.();
        }),
    );

    const createPromise = createPlatformCheckoutSession(
      { id: MEMBER_ID, email: "synthetic@example.test" },
      "regular",
    );
    await stripeCreateStarted;
    await expect(cancelAllPlatformMemberships(MEMBER_ID)).rejects.toMatchObject({
      code: "checkout_pending",
    });
    queueCheckoutSessions({
      id: "cs_created_synthetic",
      mode: "subscription",
      status: "open",
      url: "https://checkout.example/must-expire",
      client_reference_id: MEMBER_ID,
      metadata: {
        kind: "platform_membership",
        member_id: MEMBER_ID,
        checkout_request_id: REQUEST_ID,
      },
    });
    resolveStripeCreate?.(
      createdCheckoutSession(expiresAt, { url: "https://checkout.example/must-expire" }),
    );

    await expect(createPromise).rejects.toMatchObject({ code: "account_deleting" });
    expect(mocks.stripe.checkout.sessions.expire).toHaveBeenCalledWith(
      "cs_created_synthetic",
    );
    expect(mocks.stripe.subscriptions.cancel).not.toHaveBeenCalled();
    expect(
      mocks.operations.some(
        (operation) => operation.kind === "rpc" && operation.name === "unlock_platform_membership_account_for_deletion",
      ),
    ).toBe(false);
    const operations = mocks.operations;
    const deletionLock = operations.findIndex(
      (operation) => operation.kind === "rpc" && operation.name === "lock_platform_membership_account_for_deletion",
    );
    const attach = operations.findIndex(
      (operation) => operation.kind === "rpc" && operation.name === "attach_platform_checkout_session",
    );
    expect(deletionLock).toBeGreaterThanOrEqual(0);
    expect(deletionLock).toBeLessThan(attach);
  });

  it("cancels live subscriptions and releases only the attached session during account deletion", async () => {
    queueRpc("lock_platform_membership_account_for_deletion", ok(null));
    queueTable("platform_checkout_attempts", ok([
      checkoutAttempt(
        new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        "cs_old_synthetic",
      ),
      checkoutAttempt(
        new Date(Date.now() - 60 * 1000).toISOString(),
        null,
        NEXT_REQUEST_ID,
      ),
    ]));
    queueTable("platform_memberships", ok([
      {
        stripe_subscription_id: "sub_synthetic_platform",
        stripe_customer_id: "cus_synthetic_platform",
        status: "active",
      },
    ]));
    queueCheckoutSessions({
      id: "cs_old_synthetic",
      mode: "subscription",
      status: "open",
      client_reference_id: MEMBER_ID,
      metadata: {
        kind: "platform_membership",
        member_id: MEMBER_ID,
        checkout_request_id: REQUEST_ID,
        tier: "regular",
      },
    });
    queueStripeSubscriptions(subscription("premium", "active"));
    queueRpc(
      "release_platform_checkout_attempt",
      ok(true),
      ok(true),
    );

    await expect(cancelAllPlatformMemberships(MEMBER_ID)).resolves.toBeUndefined();

    expect(mocks.stripe.checkout.sessions.expire).toHaveBeenCalledWith("cs_old_synthetic");
    expect(mocks.stripe.subscriptions.cancel).toHaveBeenCalledWith(
      "sub_synthetic_platform",
    );
    expect(
      mocks.operations.filter(
        (operation) => operation.kind === "rpc" && operation.name === "release_platform_checkout_attempt",
      ),
    ).toEqual([
      {
        kind: "rpc",
        name: "release_platform_checkout_attempt",
        args: {
          target_member_id: MEMBER_ID,
          target_request_id: REQUEST_ID,
          target_session_id: "cs_old_synthetic",
          target_require_session_match: true,
        },
      },
      {
        kind: "rpc",
        name: "release_platform_checkout_attempt",
        args: {
          target_member_id: MEMBER_ID,
          target_request_id: NEXT_REQUEST_ID,
          target_session_id: null,
          target_require_session_match: true,
        },
      },
    ]);
  });

  it("fails closed when Stripe returns a price that does not match the configured tier", async () => {
    mocks.stripe.prices.retrieve.mockResolvedValueOnce({
      ...price("regular"),
      unit_amount: 100,
    });

    await expect(
      createPlatformCheckoutSession({ id: MEMBER_ID, email: "synthetic@example.test" }, "regular"),
    ).rejects.toMatchObject({ code: "invalid_price" });
    expect(mocks.operations.some((operation) => operation.kind === "rpc")).toBe(false);
    expect(mocks.stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });
});

describe("Free Invite billing portal limits", () => {
  function activeCompMarker(overrides: Record<string, unknown> = {}) {
    return {
      id: REQUEST_ID,
      redeemed_by: MEMBER_ID,
      stripe_subscription_id: "sub_synthetic_platform",
      status: "active_comp",
      is_lifetime: false,
      comp_ends_at: "2099-12-31T00:00:00.000Z",
      early_end_at: null,
      ...overrides,
    };
  }

  function queuePortalState(
    isComp: boolean,
    markerOverrides: Record<string, unknown> = {},
    usesCurrentSubscription = false,
  ) {
    const inviteFields = isComp ? { free_invite_id: REQUEST_ID } : {};
    const reads = usesCurrentSubscription ? 2 : 1;
    queueTable("platform_memberships", ...(usesCurrentSubscription
      ? [ok([]), ok([billingRow("regular", "active", inviteFields)])]
      : [ok([billingRow("regular", "active", inviteFields)])]));
    queueTable("platform_test_entitlements", ...Array.from({ length: reads }, () => ok([])));
    queueTable("platform_checkout_attempts", ...Array.from({ length: reads }, () => ok(null)));
    queueTable("platform_membership_deletion_locks", ...Array.from({ length: reads }, () => ok(null)));
    const current = subscription("regular", "active", isComp ? {
      metadata: {
        kind: "platform_membership",
        member_id: MEMBER_ID,
        tier: "regular",
        checkout_request_id: REQUEST_ID,
        free_invite_id: REQUEST_ID,
      },
    } : {});
    if (isComp) {
      queueRpc("service_get_free_invite_comp_marker", ok(activeCompMarker({
        stripe_subscription_id: current.id,
        ...markerOverrides,
      })));
    }
    queueStripeSubscriptions(current);
  }

  it("restricts active-comp Manage to the payment-method-only deep link", async () => {
    queueTable("platform_memberships", ok([billingRow("regular", "active", { free_invite_id: REQUEST_ID })]));
    queueTable("platform_test_entitlements", ok([]));
    queueTable("platform_checkout_attempts", ok(null));
    queueTable("platform_membership_deletion_locks", ok(null));
    const current = subscription("regular", "active", {
      metadata: {
        kind: "platform_membership",
        member_id: MEMBER_ID,
        tier: "regular",
        checkout_request_id: REQUEST_ID,
        free_invite_id: REQUEST_ID,
      },
    });
    queueStripeSubscriptions(current);
    queueRpc("service_get_free_invite_comp_marker", ok(activeCompMarker({
      stripe_subscription_id: current.id,
    })));

    await expect(createPlatformBillingPortalSession(
      MEMBER_ID,
      { type: "manage" },
      { allowRegularPlan: true },
    )).resolves.toBe("https://billing.example/synthetic");
    expect(mocks.stripe.billingPortal.sessions.create).toHaveBeenCalledWith(expect.objectContaining({
      flow_data: expect.objectContaining({ type: "payment_method_update" }),
    }));
  });

  it("blocks the legacy plan-change flow for active comps before creating a portal session", async () => {
    queuePortalState(true, {}, true);

    await expect(createPlatformBillingPortalSession(
      MEMBER_ID,
      { type: "change", tier: "premium" },
      { allowRegularPlan: true },
    )).rejects.toMatchObject({ code: "portal_unavailable" });

    expect(mocks.stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
    expect(mocks.stripe.prices.retrieve).not.toHaveBeenCalled();
  });

  it("returns an expired active-comp row to the normal billing portal", async () => {
    queuePortalState(true, { comp_ends_at: "2020-01-01T00:00:00.000Z" });

    await expect(createPlatformBillingPortalSession(
      MEMBER_ID,
      { type: "manage" },
      { allowRegularPlan: true },
    )).resolves.toBe("https://billing.example/synthetic");

    const [payload] = mocks.stripe.billingPortal.sessions.create.mock.calls[0] ?? [];
    expect(payload).not.toHaveProperty("flow_data");
  });

  it.each(["converted", "ended"] as const)(
    "does not keep the payment-only portal restriction after invite status is %s",
    async (status) => {
      queuePortalState(true, { status });

      await expect(createPlatformBillingPortalSession(
        MEMBER_ID,
        { type: "manage" },
        { allowRegularPlan: true },
      )).resolves.toBe("https://billing.example/synthetic");

      const [payload] = mocks.stripe.billingPortal.sessions.create.mock.calls[0] ?? [];
      expect(payload).not.toHaveProperty("flow_data");
    },
  );

  it("keeps a perpetual Lifetime comp restricted when there is no end date", async () => {
    queuePortalState(true, {
      is_lifetime: true,
      comp_ends_at: null,
      early_end_at: null,
    });

    await expect(createPlatformBillingPortalSession(
      MEMBER_ID,
      { type: "manage" },
      { allowRegularPlan: true },
    )).resolves.toBe("https://billing.example/synthetic");

    expect(mocks.stripe.billingPortal.sessions.create).toHaveBeenCalledWith(expect.objectContaining({
      flow_data: expect.objectContaining({ type: "payment_method_update" }),
    }));
  });

  it("blocks Stripe cancellation for active comps so the app can preserve the promised end", async () => {
    queuePortalState(true, {}, true);

    await expect(createPlatformBillingPortalSession(
      MEMBER_ID,
      { type: "cancel" },
      { allowRegularPlan: true },
    )).rejects.toMatchObject({ code: "portal_unavailable" });

    expect(mocks.stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
  });

  it("blocks the dedicated Combined upgrade portal for active comps", async () => {
    vi.stubEnv("STRIPE_PLATFORM_COACH_PRICE_ID", COACH_PRICE_ID);
    vi.stubEnv("STRIPE_PLATFORM_COACH_NUTRITIONIST_PRICE_ID", COACH_NUTRITIONIST_PRICE_ID);
    vi.stubEnv("STRIPE_PLATFORM_PROFESSIONAL_UPGRADE_PORTAL_CONFIGURATION_ID", "bpc_upgradeSynthetic");
    queueTable("platform_memberships", ok([billingRow("coach", "active", { free_invite_id: REQUEST_ID })]));
    queueTable("platform_test_entitlements", ok([]));
    queueTable("platform_checkout_attempts", ok(null));
    queueTable("platform_membership_deletion_locks", ok(null));
    const current = subscription("coach", "active", {
      metadata: {
        kind: "platform_membership",
        member_id: MEMBER_ID,
        tier: "coach",
        checkout_request_id: REQUEST_ID,
        free_invite_id: REQUEST_ID,
      },
    });
    queueStripeSubscriptions(current);
    queueRpc("service_get_free_invite_comp_marker", ok(activeCompMarker({
      stripe_subscription_id: current.id,
    })));

    await expect(createCoachNutritionUpgradePortalSession(MEMBER_ID)).rejects.toMatchObject({
      code: "portal_unavailable",
    });
    expect(mocks.stripe.prices.retrieve).not.toHaveBeenCalled();
    expect(mocks.stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
  });

  it("preserves the legacy non-comp plan-change flow", async () => {
    queuePortalState(false, {}, true);
    mocks.stripe.prices.retrieve.mockResolvedValueOnce(price("premium"));

    await expect(createPlatformBillingPortalSession(
      MEMBER_ID,
      { type: "change", tier: "premium" },
      { allowRegularPlan: true },
    )).resolves.toBe("https://billing.example/synthetic");

    expect(mocks.stripe.billingPortal.sessions.create).toHaveBeenCalledWith(expect.objectContaining({
      flow_data: expect.objectContaining({ type: "subscription_update_confirm" }),
    }));
  });
});

describe("completed checkout race recovery", () => {
  it("reconciles an expired bound Checkout that completed before expiration instead of opening another", async () => {
    const expiredAt = new Date(Date.now() - 60 * 1000).toISOString();
    queueEmptyBillingState();
    appendTable(
      "platform_checkout_attempts",
      ok(checkoutAttempt(expiredAt, "cs_expired_bound_synthetic")),
    );
    appendTable("platform_checkout_attempts", ok(null));
    appendTable("platform_memberships", ok({ state_revision: 11 }));
    appendTable("platform_memberships", ok([billingRow("regular", "active")]));
    appendTable("platform_test_entitlements", ok([]));
    appendTable("platform_checkout_attempts", ok(null));
    appendTable("platform_membership_deletion_locks", ok(null), ok(null));
    queueTable("profiles", ok({ id: MEMBER_ID }));
    queueRpc(
      "reserve_platform_checkout",
      ok({
        outcome: "pending",
        request_id: REQUEST_ID,
        stripe_session_id: "cs_expired_bound_synthetic",
        expires_at: expiredAt,
        existing_tier: "regular",
      }),
    );
    queueRpc("sync_platform_membership", ok("applied"));
    const paidSession = {
      id: "cs_expired_bound_synthetic",
      created: Math.floor(Date.parse(expiredAt) / 1000) - 60 * 60,
      mode: "subscription",
      status: "complete",
      payment_status: "paid",
      subscription: "sub_synthetic_platform",
      client_reference_id: MEMBER_ID,
      metadata: {
        kind: "platform_membership",
        member_id: MEMBER_ID,
        tier: "regular",
        checkout_request_id: REQUEST_ID,
      },
      expires_at: Math.floor(Date.parse(expiredAt) / 1000),
      url: null,
    };
    queueCheckoutSessions(paidSession, paidSession);
    queueStripeSubscriptions(subscription("regular", "active"));

    await expect(
      createPlatformCheckoutSession(
        { id: MEMBER_ID, email: "synthetic@example.test" },
        "regular",
      ),
    ).rejects.toMatchObject({ code: "active_membership" });

    expect(mocks.stripe.checkout.sessions.create).not.toHaveBeenCalled();
    expect(mocks.stripe.checkout.sessions.expire).not.toHaveBeenCalled();
    expect(mocks.stripe.subscriptions.cancel).not.toHaveBeenCalled();
    expect(syncCalls()).toHaveLength(1);
    expect(syncCalls()[0]).toMatchObject({
      target_member_id: MEMBER_ID,
      target_checkout_request_id: REQUEST_ID,
      target_tier: "regular",
      target_status: "active",
    });
  });

  it("preserves a paid shared session when a delayed idempotent create loses attachment to the webhook", async () => {
    const expiresAt = reservationExpiry();
    queueEmptyBillingState();
    appendTable("platform_memberships", ok([]));
    appendTable("platform_memberships", ok({ state_revision: 7 }));
    appendTable("platform_memberships", ok({ state_revision: 8 }));
    appendTable("platform_memberships", ok({ state_revision: 9 }));
    appendTable("platform_memberships", ok([billingRow("regular", "active")]));
    appendTable("platform_test_entitlements", ok([]), ok([]), ok([]));
    appendTable(
      "platform_checkout_attempts",
      ok(checkoutAttempt(expiresAt)),
      ok(null),
      ok(checkoutAttempt(expiresAt)),
      ok(null),
      ok(null),
      ok(null),
    );
    appendTable(
      "platform_membership_deletion_locks",
      ok(null),
      ok(null),
      ok(null),
      ok(null),
      ok(null),
      ok(null),
    );
    queueTable(
      "profiles",
      ok({ id: MEMBER_ID }),
      ok({ id: MEMBER_ID }),
      ok({ id: MEMBER_ID }),
      ok({ id: MEMBER_ID }),
    );
    queueRpc(
      "reserve_platform_checkout",
      ok({
        outcome: "reserved",
        request_id: REQUEST_ID,
        stripe_session_id: null,
        expires_at: expiresAt,
      }),
      ok({
        outcome: "pending",
        request_id: REQUEST_ID,
        stripe_session_id: null,
        expires_at: expiresAt,
        existing_tier: "regular",
      }),
    );
    queueRpc(
      "attach_platform_checkout_session",
      ok(true),
      ok(false),
    );
    queueRpc(
      "sync_platform_membership",
      ok("applied"),
      ok("applied"),
      ok("applied"),
    );
    const openSession = {
      id: "cs_shared_idempotent_synthetic",
      mode: "subscription",
      status: "open",
      payment_status: "unpaid",
      subscription: null,
      client_reference_id: MEMBER_ID,
      metadata: {
        kind: "platform_membership",
        member_id: MEMBER_ID,
        tier: "regular",
        checkout_request_id: REQUEST_ID,
      },
      expires_at: Math.floor(Date.parse(expiresAt) / 1000),
      url: "https://checkout.example/shared-session",
    };
    const paidSession = {
      ...openSession,
      status: "complete",
      payment_status: "paid",
      subscription: "sub_synthetic_platform",
    };
    queueStripeSubscriptions(
      subscription("regular", "active"),
      subscription("regular", "active"),
      subscription("regular", "active"),
    );
    queueCheckoutSessions(paidSession, paidSession);

    let startFirstCreate: (() => void) | undefined;
    let startDelayedCreate: (() => void) | undefined;
    let resolveFirstCreate: ((session: unknown) => void) | undefined;
    let resolveDelayedCreate: ((session: unknown) => void) | undefined;
    const firstStarted = new Promise<void>((resolve) => {
      startFirstCreate = resolve;
    });
    const delayedStarted = new Promise<void>((resolve) => {
      startDelayedCreate = resolve;
    });
    mocks.stripe.checkout.sessions.create
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirstCreate = resolve;
            startFirstCreate?.();
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveDelayedCreate = resolve;
            startDelayedCreate?.();
          }),
      );

    const firstRequest = createPlatformCheckoutSession(
      { id: MEMBER_ID, email: "synthetic@example.test" },
      "regular",
    );
    await Promise.race([
      firstStarted,
      firstRequest.then(
        () => Promise.reject(new Error("First create finished before its Stripe call started.")),
        (error: unknown) => Promise.reject(error),
      ),
    ]);
    const delayedRequest = createPlatformCheckoutSession(
      { id: MEMBER_ID, email: "synthetic@example.test" },
      "regular",
    );
    await Promise.race([
      delayedStarted,
      delayedRequest.then(
        () => Promise.reject(new Error("Delayed create finished before its Stripe call started.")),
        (error: unknown) => Promise.reject(error),
      ),
    ]);

    resolveFirstCreate?.(openSession);
    await expect(firstRequest).resolves.toBe(openSession.url);

    // This sync models the signed paid subscription event. Applying it removes the exact pending
    // checkout attempt before the second idempotent create response reaches its attach step.
    await expect(
      syncPlatformSubscriptionById("sub_synthetic_platform", {
        id: "evt_paid_shared_synthetic",
        created: 1_800_000_000,
      }),
    ).resolves.toBe(true);

    // Stripe returns the original open idempotency response to B even though the paid webhook has
    // completed this same session. Its subsequent fresh retrieve must observe the completed state.
    resolveDelayedCreate?.(openSession);
    await expect(delayedRequest).rejects.toMatchObject({
      code: "active_membership",
    });

    expect(mocks.stripe.checkout.sessions.create).toHaveBeenCalledTimes(2);
    const idempotencyKeys = mocks.stripe.checkout.sessions.create.mock.calls.map(
      ([, options]) => options.idempotencyKey,
    );
    expect(idempotencyKeys).toEqual([
      `platform-membership-${MEMBER_ID}-${REQUEST_ID}`,
      `platform-membership-${MEMBER_ID}-${REQUEST_ID}`,
    ]);
    expect(
      mocks.operations.filter(
        (operation) => operation.kind === "rpc" && operation.name === "attach_platform_checkout_session",
      ),
    ).toHaveLength(2);
    expect(syncCalls().length).toBeGreaterThanOrEqual(2);
    expect(syncCalls().every((args) => args.target_status === "active")).toBe(true);
    expect(mocks.stripe.checkout.sessions.expire).not.toHaveBeenCalled();
    expect(mocks.stripe.subscriptions.cancel).not.toHaveBeenCalled();
  });
});

describe("previously paid platform renewals", () => {
  const now = Math.floor(Date.now() / 1000);
  const start = now - 3600;
  const next = now + 86400;
  function retryFixture(tier: PlatformTier = "regular", paidTier: PlatformTier = tier) {
    const sub = subscription(tier, "past_due", { collection_method: "charge_automatically", livemode: true });
    const current = sub.latest_invoice as Stripe.Invoice;
    const paid = subscription(paidTier).latest_invoice as Stripe.Invoice;
    const end = now + 25 * 86400;
    Object.assign(sub.items.data[0], { current_period_start: start, current_period_end: end });
    Object.assign(current, {
      id: "in_Open", livemode: true, attempted: true, attempt_count: 1, amount_paid: 0,
      amount_remaining: 800, status: "open", auto_advance: true, next_payment_attempt: next,
      billing_reason: "subscription_cycle", collection_method: "charge_automatically", currency: "usd",
    });
    Object.assign(paid, { id: "in_Previous", livemode: true, amount_remaining: 0, currency: "usd" });
    Object.assign(current.lines.data[0].period, { start, end });
    Object.assign(paid.lines.data[0].period, { start: start - 28 * 86400, end: start });
    mocks.stripe.invoices.list.mockResolvedValue({ data: [paid] });
    mocks.stripe.invoicePayments.list.mockResolvedValue({ data: [{
      status: "paid", invoice: paid.id, amount_paid: paid.amount_paid, currency: "usd",
      payment: { payment_intent: { status: "succeeded", latest_charge: "ch_Prior" } },
    }] });
    const charge = {
      paid: true, captured: true, amount_captured: paid.amount_paid, refunded: false,
      amount_refunded: 0, disputed: false, customer: sub.customer, currency: "usd",
    };
    mocks.stripe.charges.retrieve.mockResolvedValue(charge);
    queueRevision(7);
    queueNotDeleting();
    queueStripeSubscriptions(sub);
    queueRpc("sync_platform_renewal_retry", ok("applied"));
    queueRpc("sync_platform_membership", ok("applied"));
    return { sub, paid, current, charge };
  }

  it.each(["regular", "premium", "coach", "nutritionist", "coach_nutritionist"] as const)(
    "binds a scheduled retry to the last paid %s tier", async tier => {
      for (const plan of PROFESSIONAL_PRICE_CASES) vi.stubEnv(plan.env, plan.id);
      const { sub } = retryFixture(tier);
      await expect(syncPlatformSubscriptionById(sub.id, null)).resolves.toBe(true);
      expect(mocks.operations).toContainEqual(expect.objectContaining({
        name: "sync_platform_renewal_retry", args: expect.objectContaining({
          target_status: "past_due", target_expected_revision: 7,
          target_retry: expect.objectContaining({
            paid_tier: tier, paid_invoice: "in_Previous", open_invoice: "in_Open",
            next_attempt: new Date(next * 1000).toISOString(),
          }),
        }),
      }));
      expect(syncCalls()).toHaveLength(0);
      expect(mocks.stripe.subscriptions.cancel).not.toHaveBeenCalled();
      expect(mocks.stripe.checkout.sessions.create).not.toHaveBeenCalled();
    },
  );

  it("does not grant a higher tier from a failed upgrade", async () => {
    const { sub } = retryFixture("premium", "regular");
    await syncPlatformSubscriptionById(sub.id, null);
    const call = mocks.operations.find(op => op.name === "sync_platform_renewal_retry");
    expect(call?.args).toMatchObject({ target_retry: { paid_tier: "regular" } });
  });

  it.each(["first", "no history", "exhausted", "expired", "free", "wrong customer", "mismatched period",
    "dispute", "refund", "manual", "paused", "void", "not attempted", "unpaid history", "unrelated item"])(
    "preserves the debt without granting retry access for %s", async reason => {
      const { sub, current, paid, charge } = retryFixture();
      if (reason === "first") current.billing_reason = "subscription_create";
      if (reason === "no history") mocks.stripe.invoices.list.mockResolvedValue({ data: [] });
      if (reason === "exhausted") current.next_payment_attempt = null;
      if (reason === "expired") current.next_payment_attempt = now - 1;
      if (reason === "free") paid.amount_paid = 0;
      if (reason === "wrong customer") paid.customer = "cus_Other";
      if (reason === "mismatched period") paid.lines.data[0].period.end--;
      if (reason === "dispute") charge.disputed = true;
      if (reason === "refund") charge.amount_refunded = 10;
      if (reason === "manual") current.collection_method = "send_invoice";
      if (reason === "paused") current.auto_advance = false;
      if (reason === "void") current.status = "void";
      if (reason === "not attempted") current.attempted = false;
      if (reason === "unpaid history") paid.status = "open";
      if (reason === "unrelated item") sub.items.data[0].id = "si_Other";
      await syncPlatformSubscriptionById(sub.id, null);
      expect(syncCalls()[0]).toMatchObject({ target_status: "past_due" });
      expect(mocks.operations.some(op => op.name === "sync_platform_renewal_retry")).toBe(false);
    },
  );

  it("uses the database retry window for dashboard access and rejects it at expiry", async () => {
    for (const delta of [60, -60]) {
      queueEmptyBillingState();
      queueTable("platform_memberships", ok([billingRow("premium", "past_due")]));
      const until = new Date((now + delta) * 1000).toISOString();
      queueRpc("service_gymx2_renewal_access", ok({ tier: "regular", retry_until: until }));
      expect(await getPlatformEntitlement(MEMBER_ID)).toEqual({
        ok: true, entitlement: delta > 0 ? { tier: "regular", source: "retry", currentPeriodEnd: until } : null,
      });
    }
  });
});
