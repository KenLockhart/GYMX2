import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  subscriptionsRetrieve: vi.fn(),
  subscriptionsUpdate: vi.fn(),
  subscriptionsCancel: vi.fn(),
  subscriptionsCreate: vi.fn(),
  subscriptionsList: vi.fn(),
  authGetUserById: vi.fn(),
  authUpdateUserById: vi.fn(),
  subscriptionItemsUpdate: vi.fn(),
  customersCreate: vi.fn(),
  customersRetrieve: vi.fn(),
  customersUpdate: vi.fn(),
  customersSearch: vi.fn(),
  subscriptionSchedulesCreate: vi.fn(),
  subscriptionSchedulesUpdate: vi.fn(),
  couponsRetrieve: vi.fn(),
  pricesRetrieve: vi.fn(),
  from: vi.fn(),
  syncPlatformMembership: vi.fn(),
  invoicesListLineItems: vi.fn(),
  invoicesCreatePreview: vi.fn(),
  scheduleRetrieve: vi.fn(),
  setupCheckoutCreate: vi.fn(),
  setupCheckoutRetrieve: vi.fn(),
  setupCheckoutUpdate: vi.fn(),
  setupIntentRetrieve: vi.fn(),
  setupIntentUpdate: vi.fn(),
  paymentMethodRetrieve: vi.fn(),
  sendEmail: vi.fn(),
  reminderEmail: vi.fn(),
  endingEmail: vi.fn(),
  endedEmail: vi.fn(),
  firstChargeRows: [] as Array<Record<string, unknown>>,
  dueEndRows: [] as Array<Record<string, unknown>>,
  userCancellationRows: [] as Array<Record<string, unknown>>,
  outboxRows: [] as Array<Record<string, unknown>>,
  billingInvite: null as Record<string, unknown> | null,
  pendingExistingSetup: null as Record<string, unknown> | null,
  preparedExistingSetup: null as Record<string, unknown> | null,
  pendingNutritionistClosures: [] as Array<Record<string, unknown>>,
  nutritionClosure: null as Record<string, unknown> | null,
  nutritionClosureRevalidation: null as Record<string, unknown> | null,
  preparedDelivery: null as Record<string, string> | null,
  lifetimeEarlyEndOperationStartedAt: null as string | null,
  lifetimeEarlyEndOperationScheduleId: null as string | null,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/free-invite-emails", () => ({
  freeInviteBillingReminderEmail: mocks.reminderEmail,
  freeInviteEndedEmail: mocks.endedEmail,
  freeInviteEndingEarlyEmail: mocks.endingEmail,
}));
vi.mock("@/lib/email", () => ({ sendEmail: mocks.sendEmail }));
vi.mock("@/lib/auth", () => ({ requireAdmin: vi.fn() }));
vi.mock("@/lib/platform-membership-server", () => ({ syncPlatformSubscriptionById: mocks.syncPlatformMembership }));
vi.mock("@/lib/stripe", () => ({
  isStripeTestMode: () => /^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY ?? ""),
  getStripe: () => ({
    subscriptions: {
      retrieve: mocks.subscriptionsRetrieve,
      update: mocks.subscriptionsUpdate,
      cancel: mocks.subscriptionsCancel,
      create: mocks.subscriptionsCreate,
      list: mocks.subscriptionsList,
    },
    subscriptionItems: { update: mocks.subscriptionItemsUpdate },
    customers: {
      create: mocks.customersCreate,
      retrieve: mocks.customersRetrieve,
      update: mocks.customersUpdate,
      search: mocks.customersSearch,
    },
    setupIntents: { retrieve: mocks.setupIntentRetrieve, update: mocks.setupIntentUpdate },
    paymentMethods: { retrieve: mocks.paymentMethodRetrieve },
    coupons: { retrieve: mocks.couponsRetrieve },
    prices: { retrieve: mocks.pricesRetrieve },
    invoices: { listLineItems: mocks.invoicesListLineItems, createPreview: mocks.invoicesCreatePreview },
    checkout: { sessions: { create: mocks.setupCheckoutCreate, retrieve: mocks.setupCheckoutRetrieve, update: mocks.setupCheckoutUpdate } },
    subscriptionSchedules: {
      retrieve: mocks.scheduleRetrieve,
      create: mocks.subscriptionSchedulesCreate,
      update: mocks.subscriptionSchedulesUpdate,
    },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: mocks.rpc,
    from: mocks.from,
    auth: { admin: { getUserById: mocks.authGetUserById, updateUserById: mocks.authUpdateUserById } },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/env", () => ({ getSiteUrl: () => "https://configured-gymx2.example.test" }));

import {
  assertFreeInviteCompSubscription,
  applyFreeInviteCompToExisting,
  createFreeInviteSetupCheckout,
  confirmLifetimeFreeInviteEndAfterNotice,
  freeInvitePriorCompCanBeRebound,
  hasConfirmedFreeInviteTimedSchedule,
  paidFreeInviteBaseLineCents,
  freeInviteSubscriptionMayBeReplaced,
  proveFreeInviteScheduleOwnership,
  reconcileCanceledFreeInviteSubscription,
  recordFreeInviteConversion,
  preflightFreeInviteExistingSubscription,
  closeRejectedFreeInviteNutritionistAccount,
  createFreeInviteExistingSetupCheckout,
  completeFreeInviteExistingSetup,
  monitorLifetimeFreeInviteEnd,
  getFreeInviteCompCancellationState,
  cancelFreeInviteCompAtEnd,
  runFreeInviteLifecycleTick,
  updateFreeInviteLifetimeBaseItem,
  verifiedFreeInviteUpcomingCharge,
} from "./free-invite-lifecycle";

const INVITE_ID = "e3000000-0000-4000-8000-000000000003";
const USER_ID = "e2000000-0000-4000-8000-000000000002";
const SUBSCRIPTION_ID = "sub_free_invite_synthetic";
const CUSTOMER_ID = "cus_free_invite_synthetic";
const BASE_PRICE_ID = "price_regular_free_invite";
const BASE_ITEM_ID = "si_base_free_invite";
const ADDON_ITEM_ID = "si_media_plus";
const COMP_END = "2027-01-01T00:00:00.000Z";
const COMP_END_UNIX = Math.floor(Date.parse(COMP_END) / 1000);

function invoiceLine(input: {
  id: string;
  itemId: string;
  priceId: string;
  amount: number;
  start: number;
  end: number;
  discount?: number;
}) {
  return {
    id: input.id,
    quantity: 1,
    amount: input.amount,
    discount_amounts: input.discount == null
      ? []
      : [{ amount: input.discount, discount: "di_coupon_real_id" }],
    pretax_credit_amounts: [],
    period: { start: input.start, end: input.end },
    pricing: { type: "price_details", price_details: { price: input.priceId } },
    parent: {
      type: "subscription_item_details",
      subscription_item_details: {
        subscription: SUBSCRIPTION_ID,
        subscription_item: input.itemId,
        proration: false,
      },
    },
  } as unknown as Stripe.InvoiceLineItem;
}

function baseItem(overrides: Record<string, unknown> = {}) {
  return {
    id: BASE_ITEM_ID,
    quantity: 1,
    current_period_start: COMP_END_UNIX + 31 * 24 * 60 * 60,
    current_period_end: COMP_END_UNIX + 62 * 24 * 60 * 60,
    price: { id: BASE_PRICE_ID },
    ...overrides,
  } as unknown as Stripe.SubscriptionItem;
}

function subscription(overrides: Record<string, unknown> = {}) {
  return {
    id: SUBSCRIPTION_ID,
    customer: CUSTOMER_ID,
    status: "active",
    metadata: {
      kind: "platform_membership",
      member_id: USER_ID,
      free_invite_id: INVITE_ID,
      free_invite_role: "member",
      free_invite_duration: "3",
    },
    items: { data: [baseItem()] },
    ...overrides,
  } as unknown as Stripe.Subscription;
}

function paidInvoice(lines: Stripe.InvoiceLineItem[], overrides: Record<string, unknown> = {}) {
  return {
    id: "in_first_paid_synthetic",
    status: "paid",
    amount_paid: 6_900,
    currency: "usd",
    customer: CUSTOMER_ID,
    parent: {
      type: "subscription_details",
      subscription_details: {
        subscription: SUBSCRIPTION_ID,
        metadata: {
          kind: "platform_membership",
          member_id: USER_ID,
          free_invite_id: INVITE_ID,
          free_invite_role: "member",
          free_invite_duration: "3",
        },
      },
    },
    lines: { has_more: false, data: lines },
    ...overrides,
  } as unknown as Stripe.Invoice;
}

function compMarker(overrides: Record<string, unknown> = {}) {
  return {
    id: INVITE_ID,
    redeemed_by: USER_ID,
    role: "member",
    duration_months: 3,
    is_lifetime: false,
    status: "active_comp",
    stripe_subscription_id: SUBSCRIPTION_ID,
    stripe_customer_id: CUSTOMER_ID,
    comp_started_at: "2026-10-01T00:00:00.000Z",
    comp_ends_at: COMP_END,
    early_end_at: null,
    monthly_price_cents: 800,
    ...overrides,
  };
}

function cancellationSchedule(cancelAt = COMP_END, endBehavior: "release" | "cancel" = "release") {
  const cancelUnix = Math.floor(Date.parse(cancelAt) / 1000);
  const currentStart = cancelUnix - 3 * 31 * 24 * 60 * 60;
  const currentEnd = COMP_END_UNIX;
  const compPhase = {
    start_date: currentStart,
    end_date: currentEnd,
    items: [{
      price: { id: BASE_PRICE_ID },
      quantity: 1,
      discounts: [{ coupon: "coupon_free_invite", discount: null, promotion_code: null }],
    }],
    discounts: [],
  };
  return {
    id: "sub_sched_user_cancel_synthetic",
    status: "active",
    end_behavior: endBehavior,
    metadata: { free_invite_id: INVITE_ID },
    subscription: SUBSCRIPTION_ID,
    current_phase: { start_date: currentStart, end_date: currentEnd },
    phases: endBehavior === "cancel"
      ? [{ ...compPhase, end_date: cancelUnix }]
      : [compPhase, {
        start_date: currentEnd,
        end_date: currentEnd + 31 * 24 * 60 * 60,
        items: [{ price: { id: BASE_PRICE_ID }, quantity: 1, discounts: [] }],
        discounts: [],
      }],
  } as unknown as Stripe.SubscriptionSchedule;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("STRIPE_PLATFORM_REGULAR_PRICE_ID", BASE_PRICE_ID);
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_synthetic");
  mocks.rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
    if (name === "service_get_free_invite_comp_marker") {
      return { data: compMarker(), error: null };
    }
    if (name === "service_get_free_invite_for_billing") {
      return { data: mocks.billingInvite, error: null };
    }
    if (name === "service_get_pending_free_invite_existing") {
      return { data: mocks.pendingExistingSetup, error: null };
    }
    if (name === "service_prepare_free_invite_existing_setup") {
      return { data: mocks.preparedExistingSetup ?? mocks.pendingExistingSetup, error: null };
    }
    if (name === "service_confirm_free_invite_existing_setup_consent") return { data: true, error: null };
    if (name === "service_attach_free_invite_existing_setup_session") return { data: true, error: null };
    if (name === "service_mark_free_invite_existing_payment_ready") return { data: true, error: null };
    if (name === "service_close_free_invite_nutritionist_account") {
      return { data: mocks.nutritionClosure, error: null };
    }
    if (name === "service_revalidate_free_invite_nutritionist_closure") {
      return { data: mocks.nutritionClosureRevalidation, error: null };
    }
    if (name === "service_complete_free_invite_nutritionist_closure") return { data: true, error: null };
    if (name === "service_record_free_invite_conversion") {
      return { data: true, error: null };
    }
    if (name === "service_record_free_invite_subscription" ||
      name === "service_attach_free_invite_existing_subscription") return { data: true, error: null };
    if (name === "service_list_free_invites_needing_first_charge") {
      return { data: mocks.firstChargeRows, error: null };
    }
    if (name === "service_set_free_invite_first_charge") return { data: true, error: null };
    if (name === "service_schedule_free_invite_comp_cancellation") {
      mocks.billingInvite = {
        ...(mocks.billingInvite ?? {}),
        user_cancel_requested_at: new Date().toISOString(),
      };
      return { data: true, error: null };
    }
    if (name === "service_confirm_free_invite_comp_cancellation") {
      mocks.billingInvite = {
        ...(mocks.billingInvite ?? {}),
        user_cancel_confirmed_at: new Date().toISOString(),
      };
      return { data: true, error: null };
    }
    if (name === "service_end_free_invite_comp") return { data: true, error: null };
    if (name === "service_mark_converted_free_invite_subscription_canceled") return { data: true, error: null };
    if (name === "service_reserve_free_invite_lifetime_early_end_schedule") {
      mocks.lifetimeEarlyEndOperationStartedAt ??= new Date(Date.now() - 60_000).toISOString();
      return { data: {
        invite_id: args?.target_invite_id,
        user_id: args?.target_user_id,
        operation_key: `gymx2-free-invite-lifetime-early-end:${String(args?.target_invite_id)}`,
        operation_started_at: mocks.lifetimeEarlyEndOperationStartedAt,
        schedule_id: mocks.lifetimeEarlyEndOperationScheduleId,
        operation_schedule_id: mocks.lifetimeEarlyEndOperationScheduleId,
        manual_attention: false,
      }, error: null };
    }
    if (name === "service_attach_free_invite_lifetime_early_end_schedule") {
      mocks.lifetimeEarlyEndOperationScheduleId = String(args?.target_schedule_id);
      return { data: true, error: null };
    }
    if (name === "service_confirm_free_invite_early_end") return { data: true, error: null };
    if (name === "service_claim_free_invite_outbox") return { data: mocks.outboxRows, error: null };
    if (name === "service_prepare_free_invite_outbox_delivery") {
      mocks.preparedDelivery ??= args?.target_delivery_payload as Record<string, string>;
      return { data: mocks.preparedDelivery, error: null };
    }
    if (name === "service_finish_free_invite_outbox" || name === "service_fail_free_invite_outbox") {
      return { data: true, error: null };
    }
    if (
      name === "service_list_pending_free_invite_early_ends" ||
      name === "service_list_pending_free_invite_redemptions") return { data: [], error: null };
    if (name === "service_list_pending_free_invite_account_closures") {
      return { data: mocks.pendingNutritionistClosures, error: null };
    }
    if (name === "service_list_pending_free_invite_user_cancellations") {
      return { data: mocks.userCancellationRows, error: null };
    }
    if (name === "service_list_free_invites_due_to_end") return { data: mocks.dueEndRows, error: null };
    throw new Error(`Unexpected RPC: ${name}`);
  });
  mocks.invoicesListLineItems.mockResolvedValue({ data: [], has_more: false });
  mocks.authGetUserById.mockResolvedValue({ data: { user: { id: USER_ID, app_metadata: {} } }, error: null });
  mocks.authUpdateUserById.mockResolvedValue({ data: { user: { id: USER_ID } }, error: null });
  mocks.setupCheckoutCreate.mockResolvedValue({
    id: "cs_setup_synthetic",
    url: "https://checkout.stripe.example/session",
    expires_at: 1_800_000_000,
    setup_intent: "seti_setup_synthetic",
  });
  mocks.setupCheckoutRetrieve.mockResolvedValue(null);
  mocks.setupCheckoutUpdate.mockImplementation(async (id: string, input: { metadata: Record<string, string> }) => ({
    id,
    setup_intent: "seti_setup_synthetic",
    metadata: input.metadata,
  }));
  mocks.setupIntentRetrieve.mockResolvedValue(null);
  mocks.setupIntentUpdate.mockImplementation(async (_id: string, input: { metadata: Record<string, string> }) => ({
    id: "seti_setup_synthetic",
    metadata: input.metadata,
  }));
  mocks.paymentMethodRetrieve.mockResolvedValue(null);
  mocks.customersSearch.mockResolvedValue({ data: [] });
  mocks.customersCreate.mockResolvedValue({ id: CUSTOMER_ID, email: "member@example.test" });
  mocks.customersRetrieve.mockResolvedValue({ id: CUSTOMER_ID, email: "member@example.test", invoice_settings: { default_payment_method: null } });
  mocks.firstChargeRows = [];
  mocks.dueEndRows = [];
  mocks.userCancellationRows = [];
  mocks.outboxRows = [];
  mocks.billingInvite = {
    id: INVITE_ID,
    email: "member@example.test",
    role: "member",
    duration_months: 3,
    is_lifetime: false,
    status: "active_comp",
    redeemed_by: USER_ID,
    stripe_customer_id: CUSTOMER_ID,
    stripe_subscription_id: SUBSCRIPTION_ID,
    stripe_coupon_id: "coupon_free_invite",
    stripe_price_id: BASE_PRICE_ID,
    monthly_price_cents: 800,
    comp_started_at: "2026-10-01T00:00:00.000Z",
    comp_ends_at: COMP_END,
    early_end_at: null,
  };
  mocks.pendingExistingSetup = null;
  mocks.preparedExistingSetup = null;
  mocks.pendingNutritionistClosures = [];
  mocks.nutritionClosure = null;
  mocks.nutritionClosureRevalidation = null;
  mocks.preparedDelivery = null;
  mocks.lifetimeEarlyEndOperationStartedAt = null;
  mocks.lifetimeEarlyEndOperationScheduleId = null;
  mocks.reminderEmail.mockReturnValue({ subject: "reminder subject", html: "<p>reminder</p>", text: "reminder" });
  mocks.endingEmail.mockReturnValue({ subject: "ending subject", html: "<p>ending</p>", text: "ending" });
  mocks.endedEmail.mockReturnValue({ subject: "ended subject", html: "<p>ended</p>", text: "ended" });
  mocks.sendEmail.mockResolvedValue(true);
  mocks.syncPlatformMembership.mockResolvedValue(true);
  mocks.from.mockImplementation(() => {
    const query: Record<string, unknown> = {};
    for (const method of ["select", "eq", "order", "limit"]) {
      query[method] = () => query;
    }
    query.maybeSingle = async () => ({ data: null, error: null });
    return query;
  });
});

afterEach(() => {
  vi.useRealTimers();
});

function configureCompCancellationState(
  markerOverrides: Record<string, unknown> = {},
  membershipOverrides: Record<string, unknown> = {},
) {
  const membership = {
    member_id: USER_ID,
    stripe_subscription_id: SUBSCRIPTION_ID,
    stripe_customer_id: CUSTOMER_ID,
    status: "active",
    free_invite_id: INVITE_ID,
    comp_ends_at: COMP_END,
    cancel_at: null,
    comp_is_lifetime: false,
    ...membershipOverrides,
  };
  mocks.from.mockImplementation(() => {
    const query: Record<string, unknown> = {};
    for (const method of ["select", "eq", "order", "limit"]) query[method] = () => query;
    query.maybeSingle = async () => ({ data: membership, error: null });
    return query;
  });
  mocks.rpc.mockResolvedValueOnce({ data: compMarker(markerOverrides), error: null });
}

describe("Free Invite comp cancellation state", () => {
  // Exercise these fixed December notice periods before their scheduled end.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T12:00:00.000Z"));
  });

  it("returns finite cancellation state only for the matching active comp marker", async () => {
    configureCompCancellationState();

    await expect(getFreeInviteCompCancellationState(USER_ID)).resolves.toEqual({
      compEndsAt: COMP_END,
      cancelAt: null,
      lifetime: false,
      userCancelRequestedAt: null,
      userCancelConfirmedAt: null,
    });
    expect(mocks.rpc).toHaveBeenCalledWith("service_get_free_invite_comp_marker", {
      target_invite_id: INVITE_ID,
      target_subscription_id: SUBSCRIPTION_ID,
    });
  });

  it("keeps an active Lifetime comp cancellation date when it has one", async () => {
    const cancelAt = "2027-02-01T00:00:00.000Z";
    configureCompCancellationState(
      { is_lifetime: true, early_end_at: cancelAt },
      { comp_is_lifetime: true, comp_ends_at: cancelAt, cancel_at: cancelAt },
    );

    await expect(getFreeInviteCompCancellationState(USER_ID)).resolves.toEqual({
      compEndsAt: cancelAt,
      cancelAt,
      lifetime: true,
      userCancelRequestedAt: null,
      userCancelConfirmedAt: null,
    });
  });

  it("exposes the Owner notice boundary for a Lifetime before schedule confirmation", async () => {
    const noticeSentAt = "2026-12-20T12:00:00.000Z";
    const noticeEndAt = "2026-12-27T12:00:01.000Z";
    configureCompCancellationState({
      is_lifetime: true,
      comp_ends_at: null,
      early_end_notice_sent_at: noticeSentAt,
      early_end_notice_end_at: noticeEndAt,
      effective_comp_ends_at: noticeEndAt,
    }, { comp_is_lifetime: true, comp_ends_at: null });

    await expect(getFreeInviteCompCancellationState(USER_ID)).resolves.toEqual({
      compEndsAt: noticeEndAt,
      cancelAt: null,
      lifetime: true,
      userCancelRequestedAt: null,
      userCancelConfirmedAt: null,
    });
  });

  it.each(["converted", "ended"]) ("hides stale membership dates when the invite is %s", async (status) => {
    configureCompCancellationState({ status });

    await expect(getFreeInviteCompCancellationState(USER_ID)).resolves.toBeNull();
  });

  it("hides cancellation state after an active marker's finite free window expires", async () => {
    const expiredAt = new Date(Date.now() - 60_000).toISOString();
    configureCompCancellationState({ comp_ends_at: expiredAt });

    await expect(getFreeInviteCompCancellationState(USER_ID)).resolves.toBeNull();
  });

  it("leaves a perpetual Lifetime without an end date to page-level marker handling", async () => {
    configureCompCancellationState(
      { is_lifetime: true, comp_ends_at: null },
      { comp_is_lifetime: true, comp_ends_at: null },
    );

    await expect(getFreeInviteCompCancellationState(USER_ID)).resolves.toBeNull();
  });

  it("rejects an active marker owned by another account", async () => {
    configureCompCancellationState({ redeemed_by: "e9000000-0000-4000-8000-000000000009" });

    await expect(getFreeInviteCompCancellationState(USER_ID)).resolves.toBeNull();
  });

  it("rejects an active marker bound to another subscription", async () => {
    configureCompCancellationState({ stripe_subscription_id: "sub_other_owner_synthetic" });

    await expect(getFreeInviteCompCancellationState(USER_ID)).resolves.toBeNull();
  });

  it("exposes the sticky user opt-out alongside the canonical end date", async () => {
    const requestedAt = "2026-12-20T12:00:00.000Z";
    const cancelAt = "2026-12-27T12:00:01.000Z";
    configureCompCancellationState({
      user_cancel_requested_at: requestedAt,
      effective_comp_ends_at: cancelAt,
      early_end_notice_end_at: cancelAt,
      early_end_notice_sent_at: requestedAt,
    }, { cancel_at: cancelAt });

    await expect(getFreeInviteCompCancellationState(USER_ID)).resolves.toEqual({
      compEndsAt: cancelAt,
      cancelAt,
      lifetime: false,
      userCancelRequestedAt: requestedAt,
      userCancelConfirmedAt: null,
    });
  });
});

describe("Free Invite user cancellation priority", () => {
  // Exercise these fixed December notice periods before their scheduled end.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T12:00:00.000Z"));
  });

  function configureMembership(overrides: Record<string, unknown> = {}) {
    const membership = {
      member_id: USER_ID,
      stripe_subscription_id: SUBSCRIPTION_ID,
      stripe_customer_id: CUSTOMER_ID,
      status: "active",
      free_invite_id: INVITE_ID,
      comp_ends_at: COMP_END,
      cancel_at: null,
      comp_is_lifetime: false,
      ...overrides,
    };
    mocks.from.mockImplementation(() => {
      const query: Record<string, unknown> = {};
      for (const method of ["select", "eq", "order", "limit"]) query[method] = () => query;
      query.maybeSingle = async () => ({ data: membership, error: null });
      return query;
    });
  }

  it("keeps a user cancellation ahead of a delayed finite Admin end notice", async () => {
    const noticeEnd = "2026-12-28T00:00:01.000Z";
    const originalSchedule = cancellationSchedule(noticeEnd);
    const canceledSchedule = cancellationSchedule(noticeEnd, "cancel");
    configureMembership();
    mocks.billingInvite = {
      ...mocks.billingInvite,
      early_end_requested_at: "2026-12-19T12:00:00.000Z",
      early_end_notice_end_at: noticeEnd,
      early_end_notice_sent_at: "2026-12-20T12:00:00.000Z",
      effective_comp_ends_at: noticeEnd,
    };
    mocks.subscriptionsRetrieve.mockResolvedValue(subscription({ schedule: originalSchedule.id, default_payment_method: "pm_saved" }));
    mocks.scheduleRetrieve.mockResolvedValueOnce(originalSchedule).mockResolvedValue(canceledSchedule);
    mocks.subscriptionSchedulesUpdate.mockResolvedValue(canceledSchedule);

    await expect(cancelFreeInviteCompAtEnd(USER_ID)).resolves.toEqual({ ok: true });
    expect(mocks.rpc).toHaveBeenCalledWith("service_schedule_free_invite_comp_cancellation", {
      target_invite_id: INVITE_ID,
      target_subscription_id: SUBSCRIPTION_ID,
      target_schedule_id: originalSchedule.id,
      target_cancel_at: noticeEnd,
    });
    expect(mocks.subscriptionSchedulesUpdate).toHaveBeenCalledWith(originalSchedule.id,
      expect.objectContaining({ end_behavior: "cancel", phases: [expect.objectContaining({ end_date: Math.floor(Date.parse(noticeEnd) / 1000) })] }),
      expect.objectContaining({ idempotencyKey: expect.stringContaining(`gymx2-free-invite-user-cancel-${INVITE_ID}-`) }));

    mocks.outboxRows = [{
      outbox_id: "outbox_cancel_during_notice",
      lease_token: "lease_cancel_during_notice",
      invite_id: INVITE_ID,
      user_id: USER_ID,
      kind: "early_ending",
      email: "member@example.test",
      locale: "en",
      role: "member",
      duration_months: 3,
      is_lifetime: false,
      comp_ends_at: COMP_END,
      early_end_at: null,
      notice_end_at: noticeEnd,
      first_charge_at: null,
      first_charge_amount_cents: null,
      first_charge_currency: null,
      monthly_price_cents: 800,
    }];
    mocks.subscriptionsRetrieve.mockResolvedValue(subscription({ schedule: canceledSchedule.id, default_payment_method: "pm_saved" }));
    mocks.scheduleRetrieve.mockResolvedValue(canceledSchedule);

    const report = await runFreeInviteLifecycleTick();
    expect(report.sent).toBe(1);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.subscriptionSchedulesUpdate).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).not.toHaveBeenCalledWith("service_confirm_free_invite_early_end", expect.anything());
    expect(canceledSchedule.phases).toHaveLength(1);
  });

  it("retries a persisted cancellation after Stripe failed before applying the schedule", async () => {
    const originalSchedule = cancellationSchedule();
    const canceledSchedule = cancellationSchedule(COMP_END, "cancel");
    configureMembership();
    mocks.subscriptionsRetrieve.mockResolvedValue(subscription({ schedule: originalSchedule.id }));
    mocks.scheduleRetrieve
      .mockResolvedValueOnce(originalSchedule)
      .mockResolvedValueOnce(originalSchedule)
      .mockResolvedValue(canceledSchedule);
    mocks.subscriptionSchedulesUpdate
      .mockRejectedValueOnce(new Error("synthetic Stripe interruption"))
      .mockResolvedValue(canceledSchedule);

    await expect(cancelFreeInviteCompAtEnd(USER_ID)).resolves.toEqual({
      ok: false,
      error: "invite_comp_cancellation_pending",
    });
    expect(mocks.billingInvite?.user_cancel_requested_at).toBeTruthy();
    mocks.userCancellationRows = [{ invite_id: INVITE_ID, user_id: USER_ID }];

    const report = await runFreeInviteLifecycleTick();

    expect(report).toMatchObject({ status: "ok", cancellationsCompleted: 1, retry: 0 });
    expect(mocks.subscriptionSchedulesUpdate).toHaveBeenCalledTimes(2);
    expect(mocks.subscriptionSchedulesUpdate).toHaveBeenLastCalledWith(originalSchedule.id,
      expect.objectContaining({ end_behavior: "cancel" }), expect.objectContaining({ idempotencyKey: expect.any(String) }));
    expect(canceledSchedule.phases).toHaveLength(1);
  });

  it("does not restore a paid phase for a Lifetime account that adds a card after opting out", async () => {
    const cancelAt = "2026-12-28T00:00:01.000Z";
    mocks.billingInvite = {
      ...mocks.billingInvite,
      status: "active_comp",
      is_lifetime: true,
      duration_months: null,
      early_end_at: cancelAt,
      effective_comp_ends_at: cancelAt,
      user_cancel_requested_at: "2026-12-21T12:00:00.000Z",
      stripe_coupon_id: "coupon_free_invite",
      livemode: false,
    };
    const lifetime = subscription({
      livemode: false,
      schedule: null,
      cancel_at: null,
      default_payment_method: "pm_added_after_notice",
      metadata: {
        kind: "platform_membership",
        member_id: USER_ID,
        free_invite_id: INVITE_ID,
        free_invite_role: "member",
        free_invite_duration: "lifetime",
      },
    });
    mocks.subscriptionsRetrieve
      .mockResolvedValueOnce(lifetime)
      .mockResolvedValueOnce({ ...lifetime, cancel_at: Math.floor(Date.parse(cancelAt) / 1000) });
    mocks.subscriptionsUpdate.mockResolvedValue({ ...lifetime, cancel_at: Math.floor(Date.parse(cancelAt) / 1000) });

    await expect(monitorLifetimeFreeInviteEnd(mocks.billingInvite as never, USER_ID, cancelAt)).resolves.toBe(true);

    expect(mocks.subscriptionsUpdate).toHaveBeenCalledWith(SUBSCRIPTION_ID, {
      cancel_at: Math.floor(Date.parse(cancelAt) / 1000),
      proration_behavior: "none",
    }, expect.objectContaining({ idempotencyKey: expect.stringContaining(`gymx2-free-invite-user-cancel-${INVITE_ID}-`) }));
    expect(mocks.subscriptionSchedulesCreate).not.toHaveBeenCalled();
    expect(mocks.subscriptionSchedulesUpdate).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalledWith("service_confirm_free_invite_early_end", expect.anything());
  });

  it("repairs a Lifetime opt-out that races an attached paid-phase operation", async () => {
    const cancelAt = "2026-12-28T00:00:01.000Z";
    const originalSchedule = {
      ...cancellationSchedule(cancelAt),
      metadata: { kind: "gymx2_free_invite", free_invite_id: INVITE_ID },
    } as Stripe.SubscriptionSchedule;
    const canceledSchedule = cancellationSchedule(cancelAt, "cancel");
    let providerSchedule: Stripe.SubscriptionSchedule = originalSchedule;
    configureMembership({ comp_is_lifetime: true, comp_ends_at: null });
    mocks.billingInvite = {
      ...mocks.billingInvite,
      status: "active_comp",
      is_lifetime: true,
      duration_months: null,
      comp_ends_at: null,
      early_end_at: cancelAt,
      early_end_notice_end_at: cancelAt,
      early_end_notice_sent_at: "2026-12-20T12:00:00.000Z",
      effective_comp_ends_at: cancelAt,
      early_end_schedule_id: null,
      early_end_schedule_operation_schedule_id: originalSchedule.id,
      stripe_schedule_id: null,
      livemode: false,
    };
    const lifetime = subscription({
      livemode: false,
      schedule: originalSchedule.id,
      default_payment_method: "pm_saved",
      metadata: {
        kind: "platform_membership",
        member_id: USER_ID,
        free_invite_id: INVITE_ID,
        free_invite_role: "member",
        free_invite_duration: "lifetime",
      },
      items: { data: [baseItem({ discounts: [{ id: "di_lifetime", source: { type: "coupon", coupon: { id: "coupon_free_invite" } } }] })] },
    });
    mocks.subscriptionsRetrieve.mockResolvedValue(lifetime);
    mocks.scheduleRetrieve.mockImplementation(async () => providerSchedule);
    mocks.subscriptionSchedulesUpdate.mockImplementation(async (_id, params) => {
      if (params.end_behavior === "cancel") providerSchedule = canceledSchedule;
      return providerSchedule;
    });
    let releaseBeforeAttach: () => void = () => undefined;
    let signalBeforeAttach: () => void = () => undefined;
    const resume = new Promise<void>((resolve) => { releaseBeforeAttach = resolve; });
    const paused = new Promise<void>((resolve) => { signalBeforeAttach = resolve; });
    let billingReads = 0;
    const defaultRpc = mocks.rpc.getMockImplementation();
    if (!defaultRpc) throw new Error("Default RPC mock is missing.");
    mocks.rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
      if (name === "service_get_free_invite_for_billing") {
        billingReads += 1;
        if (billingReads === 2) {
          signalBeforeAttach();
          await resume;
          return { data: mocks.billingInvite, error: null };
        }
      }
      return defaultRpc(name, args);
    });

    const earlyEndAttempt = monitorLifetimeFreeInviteEnd(mocks.billingInvite as never, USER_ID, cancelAt);
    await paused;
    await expect(cancelFreeInviteCompAtEnd(USER_ID)).resolves.toEqual({ ok: true });
    releaseBeforeAttach();

    await expect(earlyEndAttempt).resolves.toBe(false);
    expect(mocks.subscriptionSchedulesUpdate).toHaveBeenCalledTimes(1);
    expect(mocks.subscriptionSchedulesUpdate).toHaveBeenCalledWith(originalSchedule.id,
      expect.objectContaining({ end_behavior: "cancel" }), expect.anything());
    expect(providerSchedule.end_behavior).toBe("cancel");
    expect(providerSchedule.phases).toHaveLength(1);
    expect(mocks.rpc).not.toHaveBeenCalledWith("service_confirm_free_invite_early_end", expect.anything());
  });

  it("uses a fresh repair key when an earlier provider update failed on the same schedule state", async () => {
    const originalSchedule = cancellationSchedule();
    const canceledSchedule = cancellationSchedule(COMP_END, "cancel");
    configureMembership();
    mocks.subscriptionsRetrieve.mockResolvedValue(subscription({ schedule: originalSchedule.id }));
    mocks.scheduleRetrieve
      .mockResolvedValueOnce(originalSchedule)
      .mockResolvedValueOnce(originalSchedule)
      .mockResolvedValue(canceledSchedule);
    mocks.subscriptionSchedulesUpdate
      .mockRejectedValueOnce(new Error("synthetic Stripe interruption"))
      .mockResolvedValue(canceledSchedule);

    await cancelFreeInviteCompAtEnd(USER_ID);
    mocks.userCancellationRows = [{ invite_id: INVITE_ID, user_id: USER_ID }];
    await runFreeInviteLifecycleTick();

    const firstKey = (mocks.subscriptionSchedulesUpdate.mock.calls[0]?.[2] as { idempotencyKey: string }).idempotencyKey;
    const retryKey = (mocks.subscriptionSchedulesUpdate.mock.calls[1]?.[2] as { idempotencyKey: string }).idempotencyKey;
    expect(firstKey).not.toBe(retryKey);
    expect(mocks.rpc).toHaveBeenCalledWith("service_confirm_free_invite_comp_cancellation", expect.objectContaining({
      target_invite_id: INVITE_ID,
      target_schedule_id: originalSchedule.id,
      target_cancel_at: COMP_END,
    }));
  });

  it("immediately stops a released past-due subscription after the sticky opt-out boundary", async () => {
    const expiredAt = new Date(Date.now() - 60_000).toISOString();
    const requestedAt = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
    const endedAt = Math.floor(Date.now() / 1000);
    mocks.billingInvite = {
      ...mocks.billingInvite,
      comp_ends_at: expiredAt,
      effective_comp_ends_at: expiredAt,
      user_cancel_requested_at: requestedAt,
      stripe_schedule_id: "sub_sched_released_optout",
    };
    mocks.userCancellationRows = [{ invite_id: INVITE_ID, user_id: USER_ID }];
    const pastDue = subscription({ status: "past_due", schedule: null });
    const canceled = subscription({ status: "canceled", ended_at: endedAt, schedule: null });
    mocks.subscriptionsRetrieve
      .mockResolvedValueOnce(pastDue)
      .mockResolvedValueOnce(canceled)
      .mockResolvedValue(canceled);
    mocks.subscriptionsCancel.mockResolvedValue(canceled);
    const defaultRpc = mocks.rpc.getMockImplementation();
    if (!defaultRpc) throw new Error("Default RPC mock is missing.");
    mocks.rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
      if (name === "service_get_free_invite_comp_marker") {
        return {
          data: compMarker({
            comp_ends_at: expiredAt,
            effective_comp_ends_at: expiredAt,
            user_cancel_requested_at: requestedAt,
          }),
          error: null,
        };
      }
      return defaultRpc(name, args);
    });

    const report = await runFreeInviteLifecycleTick();

    expect(report).toMatchObject({ status: "ok", cancellationsCompleted: 1, retry: 0 });
    expect(mocks.subscriptionsCancel).toHaveBeenCalledWith(SUBSCRIPTION_ID, { prorate: false }, {
      idempotencyKey: expect.stringContaining(`gymx2-free-invite-user-cancel-expired-${INVITE_ID}-`),
    });
    expect(mocks.rpc).toHaveBeenCalledWith("service_end_free_invite_comp", expect.objectContaining({
      target_invite_id: INVITE_ID,
      target_subscription_id: SUBSCRIPTION_ID,
      target_ended_at: new Date(endedAt * 1000).toISOString(),
    }));
    expect(mocks.subscriptionSchedulesUpdate).not.toHaveBeenCalled();
  });

  it("keeps a converted opt-out retryable until terminal membership sync succeeds", async () => {
    const endedAt = Math.floor(Date.now() / 1000);
    const expiredAt = new Date((endedAt - 60) * 1000).toISOString();
    const requestedAt = new Date((endedAt - 3 * 24 * 60 * 60) * 1000).toISOString();
    mocks.billingInvite = {
      ...mocks.billingInvite,
      status: "converted",
      comp_ends_at: expiredAt,
      effective_comp_ends_at: expiredAt,
      user_cancel_requested_at: requestedAt,
    };
    mocks.userCancellationRows = [{ invite_id: INVITE_ID, user_id: USER_ID }];
    const canceled = subscription({ status: "canceled", ended_at: endedAt, schedule: null });
    mocks.subscriptionsRetrieve.mockResolvedValue(canceled);
    let allowTerminalSync = false;
    const defaultRpc = mocks.rpc.getMockImplementation();
    if (!defaultRpc) throw new Error("Default RPC mock is missing.");
    mocks.rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
      if (name === "service_get_free_invite_comp_marker") {
        return {
          data: compMarker({
            status: "converted",
            comp_ends_at: expiredAt,
            effective_comp_ends_at: expiredAt,
            user_cancel_requested_at: requestedAt,
          }),
          error: null,
        };
      }
      if (name === "service_mark_converted_free_invite_subscription_canceled") {
        return { data: allowTerminalSync, error: null };
      }
      return defaultRpc(name, args);
    });

    const firstTick = await runFreeInviteLifecycleTick();
    expect(firstTick).toMatchObject({ status: "retry", cancellationsCompleted: 0, retry: 1 });
    expect(mocks.rpc).toHaveBeenCalledWith("service_mark_converted_free_invite_subscription_canceled", {
      target_invite_id: INVITE_ID,
      target_subscription_id: SUBSCRIPTION_ID,
      target_ended_at: new Date(endedAt * 1000).toISOString(),
    });
    expect(mocks.rpc).not.toHaveBeenCalledWith("service_end_free_invite_comp", expect.anything());

    allowTerminalSync = true;
    await expect(reconcileCanceledFreeInviteSubscription(SUBSCRIPTION_ID, INVITE_ID)).resolves.toBe(true);
  });
});

describe("Free Invite invoice billing evidence", () => {
  it("rejects a fully discounted base line even when Media Plus is paid", () => {
    const base = invoiceLine({
      id: "il_base_zero",
      itemId: BASE_ITEM_ID,
      priceId: BASE_PRICE_ID,
      amount: 800,
      discount: 800,
      start: COMP_END_UNIX,
      end: COMP_END_UNIX + 2_592_000,
    });
    const paidAddon = invoiceLine({
      id: "il_media_plus_paid",
      itemId: ADDON_ITEM_ID,
      priceId: "price_media_plus",
      amount: 2_900,
      start: COMP_END_UNIX,
      end: COMP_END_UNIX + 2_592_000,
    });
    const invoice = paidInvoice([base, paidAddon]);

    expect(paidFreeInviteBaseLineCents(invoice, subscription(), baseItem())).toBeNull();
  });

  it("uses the actual upcoming invoice due and keeps the base plan amount separate", () => {
    const base = invoiceLine({
      id: "il_base_upcoming",
      itemId: BASE_ITEM_ID,
      priceId: BASE_PRICE_ID,
      amount: 800,
      start: COMP_END_UNIX + 2_592_000,
      end: COMP_END_UNIX + 5_184_000,
    });
    const addon = invoiceLine({
      id: "il_addon_upcoming",
      itemId: ADDON_ITEM_ID,
      priceId: "price_media_plus",
      amount: 2_900,
      start: COMP_END_UNIX + 2_592_000,
      end: COMP_END_UNIX + 5_184_000,
    });
    const preview = {
      currency: "usd",
      amount_due: 100,
      lines: { data: [base, addon] },
    } as unknown as Pick<Stripe.Invoice, "currency" | "amount_due" | "lines">;

    expect(verifiedFreeInviteUpcomingCharge(preview, BASE_PRICE_ID)).toEqual({
      chargeAt: new Date(base.period.start * 1000).toISOString(),
      amountCents: 100,
      basePlanAmountCents: 800,
    });
  });

  it("treats a $0 invoice from customer credits as not yet the first charge", () => {
    const base = invoiceLine({
      id: "il_base_credit_covered",
      itemId: BASE_ITEM_ID,
      priceId: BASE_PRICE_ID,
      amount: 800,
      start: COMP_END_UNIX,
      end: COMP_END_UNIX + 2_592_000,
    });
    const preview = {
      currency: "usd",
      amount_due: 0,
      lines: { data: [base] },
    } as unknown as Pick<Stripe.Invoice, "currency" | "amount_due" | "lines">;

    expect(verifiedFreeInviteUpcomingCharge(preview, BASE_PRICE_ID)).toBeNull();
  });

  it("records a delayed first paid base invoice after the comp ends, including after cancellation", async () => {
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === "service_get_free_invite_comp_marker") return { data: compMarker({ status: "ended" }), error: null };
      if (name === "service_record_free_invite_conversion") return { data: true, error: null };
      throw new Error(`Unexpected RPC: ${name}`);
    });
    const firstPaidLine = invoiceLine({
      id: "il_first_paid_base",
      itemId: BASE_ITEM_ID,
      priceId: BASE_PRICE_ID,
      amount: 800,
      start: COMP_END_UNIX,
      end: COMP_END_UNIX + 2_592_000,
    });
    const addon = invoiceLine({
      id: "il_paid_media_plus",
      itemId: ADDON_ITEM_ID,
      priceId: "price_media_plus",
      amount: 2_900,
      start: COMP_END_UNIX,
      end: COMP_END_UNIX + 2_592_000,
    });
    const invoice = paidInvoice([firstPaidLine, addon]);

    await expect(recordFreeInviteConversion({
      invoice,
      subscription: subscription(),
      baseItem: baseItem(),
      memberId: USER_ID,
      tier: "regular",
    })).resolves.toBe(true);

    expect(mocks.rpc).toHaveBeenCalledWith("service_record_free_invite_conversion", {
      target_invite_id: INVITE_ID,
      target_subscription_id: SUBSCRIPTION_ID,
      target_invoice_id: "in_first_paid_synthetic",
      target_base_period_start: new Date(COMP_END_UNIX * 1000).toISOString(),
      target_paid_cents: 800,
    });
  });

  it("does not let a replayed invoice from a prior invite convert the current comp", async () => {
    const oldInvoice = paidInvoice([
      invoiceLine({
        id: "il_old_invite_paid",
        itemId: BASE_ITEM_ID,
        priceId: BASE_PRICE_ID,
        amount: 800,
        start: COMP_END_UNIX,
        end: COMP_END_UNIX + 2_592_000,
      }),
    ], {
      parent: {
        type: "subscription_details",
        subscription_details: {
          subscription: SUBSCRIPTION_ID,
          metadata: {
            kind: "platform_membership",
            member_id: USER_ID,
            free_invite_id: "old_free_invite_id",
            free_invite_role: "member",
            free_invite_duration: "3",
          },
        },
      },
    });

    await expect(recordFreeInviteConversion({
      invoice: oldInvoice,
      subscription: subscription(),
      baseItem: baseItem(),
      memberId: USER_ID,
      tier: "regular",
    })).resolves.toBe(false);

    expect(mocks.rpc).not.toHaveBeenCalledWith("service_record_free_invite_conversion", expect.anything());
  });
});

describe("Free Invite comp ending", () => {
  it("uses Stripe's effective ended_at when a scheduled cancellation was requested earlier", async () => {
    const requestedAt = Math.floor(Date.parse("2026-10-01T00:00:00.000Z") / 1000);
    mocks.subscriptionsRetrieve.mockResolvedValue(subscription({
      status: "canceled",
      canceled_at: requestedAt,
      ended_at: COMP_END_UNIX,
    }));

    await expect(reconcileCanceledFreeInviteSubscription(SUBSCRIPTION_ID, INVITE_ID)).resolves.toBe(true);

    expect(mocks.rpc).toHaveBeenCalledWith("service_end_free_invite_comp", {
      target_invite_id: INVITE_ID,
      target_subscription_id: SUBSCRIPTION_ID,
      target_ended_at: COMP_END,
    });
  });

  it("does not end a comp until Stripe confirms effective cancellation", async () => {
    mocks.subscriptionsRetrieve.mockResolvedValue(subscription({
      status: "canceled",
      canceled_at: COMP_END_UNIX,
      ended_at: COMP_END_UNIX - 1,
    }));

    await expect(reconcileCanceledFreeInviteSubscription(SUBSCRIPTION_ID, INVITE_ID)).resolves.toBe(false);
    expect(mocks.rpc).not.toHaveBeenCalledWith("service_end_free_invite_comp", expect.anything());

    mocks.subscriptionsRetrieve.mockResolvedValue(subscription({ status: "active", ended_at: null }));
    await expect(reconcileCanceledFreeInviteSubscription(SUBSCRIPTION_ID, INVITE_ID)).resolves.toBe(false);
    expect(mocks.rpc).not.toHaveBeenCalledWith("service_end_free_invite_comp", expect.anything());
  });

  it("reconciles due endings from the cron using Stripe's fresh subscription state", async () => {
    mocks.dueEndRows = [{ invite_id: INVITE_ID, stripe_subscription_id: SUBSCRIPTION_ID }];
    mocks.subscriptionsRetrieve.mockResolvedValue(subscription({
      status: "canceled",
      canceled_at: COMP_END_UNIX - 90 * 24 * 60 * 60,
      ended_at: COMP_END_UNIX,
    }));

    const report = await runFreeInviteLifecycleTick();

    expect(report).toMatchObject({ status: "ok", endingCandidates: 1, endedComps: 1 });
    expect(mocks.rpc).toHaveBeenCalledWith("service_list_free_invites_due_to_end", { target_limit: 50 });
    expect(mocks.rpc).toHaveBeenCalledWith("service_end_free_invite_comp", {
      target_invite_id: INVITE_ID,
      target_subscription_id: SUBSCRIPTION_ID,
      target_ended_at: COMP_END,
    });
  });
});

describe("terminal invite subscription rebinding", () => {
  it("allows a new grant to reuse the same verified subscription after conversion", () => {
    const priorSubscription = subscription({
      metadata: { ...subscription().metadata, free_invite_id: "old_free_invite_id" },
    });
    expect(freeInvitePriorCompCanBeRebound({
      id: "old_free_invite_id",
      redeemed_by: USER_ID,
      status: "converted",
      stripe_subscription_id: SUBSCRIPTION_ID,
      stripe_customer_id: CUSTOMER_ID,
      role: "member",
      duration_months: 3,
      is_lifetime: false,
    }, priorSubscription, USER_ID)).toBe(true);
  });

  it("rejects an active prior comp, a different user, or a different subscription", () => {
    const priorSubscription = subscription({
      metadata: { ...subscription().metadata, free_invite_id: "old_free_invite_id" },
    });
    const prior = {
      id: "old_free_invite_id",
      redeemed_by: USER_ID,
      status: "active_comp",
      stripe_subscription_id: SUBSCRIPTION_ID,
      stripe_customer_id: CUSTOMER_ID,
      role: "member" as const,
      duration_months: 3,
      is_lifetime: false,
    };
    expect(freeInvitePriorCompCanBeRebound(prior, priorSubscription, USER_ID)).toBe(false);
    expect(freeInvitePriorCompCanBeRebound({ ...prior, status: "converted" }, priorSubscription, "another_user"))
      .toBe(false);
    expect(freeInvitePriorCompCanBeRebound({ ...prior, status: "converted" }, subscription(), USER_ID))
      .toBe(false);
  });
});

describe("Lifetime Free Invite early end", () => {
  it("sets an idempotent no-proration cancellation at the seven-day notice boundary", async () => {
    const endUnix = Math.floor(Date.now() / 1000) + 8 * 24 * 60 * 60;
    const current = subscription({
      metadata: { ...subscription().metadata, free_invite_duration: "lifetime" },
      schedule: null,
      cancel_at: null,
    });
    const confirmed = { ...current, cancel_at: endUnix };
    mocks.subscriptionsRetrieve
      .mockResolvedValueOnce(current)
      .mockResolvedValueOnce(confirmed);
    mocks.subscriptionsUpdate.mockResolvedValue(confirmed);

    await expect(confirmLifetimeFreeInviteEndAfterNotice({
      id: INVITE_ID,
      email: "member@example.test",
      role: "member",
      duration_months: null,
      is_lifetime: true,
      status: "active_comp",
      redeemed_by: USER_ID,
      stripe_customer_id: CUSTOMER_ID,
      stripe_subscription_id: SUBSCRIPTION_ID,
      monthly_price_cents: 800,
      comp_started_at: COMP_END,
      comp_ends_at: null,
      early_end_at: null,
    }, USER_ID, endUnix)).resolves.toBe(true);

    expect(mocks.subscriptionsUpdate).toHaveBeenCalledWith(SUBSCRIPTION_ID, {
      cancel_at: endUnix,
      proration_behavior: "none",
    }, { idempotencyKey: `gymx2-free-invite-lifetime-end-${INVITE_ID}-${endUnix}` });
    expect(mocks.rpc).toHaveBeenCalledWith("service_confirm_free_invite_early_end", {
      target_invite_id: INVITE_ID,
      target_subscription_id: SUBSCRIPTION_ID,
      target_schedule_id: null,
      target_early_end_at: new Date(endUnix * 1000).toISOString(),
      target_first_charge_at: null,
      target_first_charge_amount_cents: null,
      target_first_charge_currency: null,
    });
  });
});

describe("existing Free Invite subscriptions", () => {
  it("preserves the current paid base phase when no invite coupon is attached yet", () => {
    vi.stubEnv("STRIPE_PLATFORM_REGULAR_PRICE_ID", BASE_PRICE_ID);
    expect(() => assertFreeInviteCompSubscription({
      subscription: subscription({
        metadata: { kind: "platform_membership", member_id: USER_ID },
        items: { data: [baseItem({ discounts: [] })] },
      }),
      memberId: USER_ID,
      inviteId: INVITE_ID,
      role: "member",
      isNewSignup: false,
      couponId: "coupon_free_invite",
    })).not.toThrow();
  });

  it("rejects subscription-wide discounts that could leak across phases or items", () => {
    vi.stubEnv("STRIPE_PLATFORM_REGULAR_PRICE_ID", BASE_PRICE_ID);
    expect(() => assertFreeInviteCompSubscription({
      subscription: subscription({
        metadata: { kind: "platform_membership", member_id: USER_ID },
        discounts: [{ id: "di_customer_wide" }],
      }),
      memberId: USER_ID,
      inviteId: INVITE_ID,
      role: "member",
      isNewSignup: false,
      couponId: "coupon_free_invite",
    })).toThrow(/subscription-wide discount/);
  });

  it("atomically moves a Lifetime Combined grant to the Combined base price and preserves add-ons", async () => {
    const coachPriceId = "price_coach_source";
    const combinedPriceId = "price_coach_nutrition_combined";
    const addon = {
      id: ADDON_ITEM_ID,
      quantity: 1,
      price: { id: "price_media_plus" },
      discounts: [],
    } as unknown as Stripe.SubscriptionItem;
    const before = subscription({ items: { data: [baseItem({ price: { id: coachPriceId } }), addon] } });
    const after = subscription({ items: { data: [
      baseItem({
        price: { id: combinedPriceId },
        discounts: [{ id: "di_combined_coupon", source: { type: "coupon", coupon: { id: "coupon_combined_lifetime" } } }],
      }),
      addon,
    ] } });
    mocks.subscriptionItemsUpdate.mockResolvedValue(after.items.data[0]);
    mocks.subscriptionsRetrieve.mockResolvedValue(after);

    const result = await updateFreeInviteLifetimeBaseItem({
      inviteId: INVITE_ID,
      subscription: before,
      baseItemId: BASE_ITEM_ID,
      targetPriceId: combinedPriceId,
      couponId: "coupon_combined_lifetime",
    });

    expect(mocks.subscriptionItemsUpdate).toHaveBeenCalledWith(BASE_ITEM_ID, {
      price: combinedPriceId,
      quantity: 1,
      discounts: [{ coupon: "coupon_combined_lifetime" }],
      proration_behavior: "none",
    }, { idempotencyKey: `gymx2-free-invite-item-${INVITE_ID}-${BASE_ITEM_ID}` });
    expect(result?.items.data.map((item) => [item.id, item.price.id])).toEqual([
      [BASE_ITEM_ID, combinedPriceId],
      [ADDON_ITEM_ID, "price_media_plus"],
    ]);
  });
});

describe("free invite Stripe schedule ownership", () => {
  const schedule = (metadata: Record<string, string> = {}) => ({
    id: "sub_sched_unmarked_synthetic",
    subscription: SUBSCRIPTION_ID,
    metadata,
  } as unknown as Stripe.SubscriptionSchedule);

  it("adopts an unmarked schedule only when the operation-specific create replay returns its exact ID", async () => {
    const replay = schedule();
    mocks.subscriptionSchedulesCreate.mockResolvedValue(replay);

    const owned = await proveFreeInviteScheduleOwnership({
      schedule: schedule(),
      subscriptionId: SUBSCRIPTION_ID,
      inviteId: INVITE_ID,
      idempotencyKey: `gymx2-free-invite-schedule-${INVITE_ID}`,
      operationStartedAt: new Date(Date.now() - 1000).toISOString(),
    });

    expect(owned?.id).toBe(replay.id);
    expect(mocks.subscriptionSchedulesCreate).toHaveBeenCalledWith({ from_subscription: SUBSCRIPTION_ID }, {
      idempotencyKey: `gymx2-free-invite-schedule-${INVITE_ID}`,
    });
  });

  it("rejects a foreign schedule without trying to overwrite its phases", async () => {
    const owned = await proveFreeInviteScheduleOwnership({
      schedule: schedule({ kind: "manual", free_invite_id: "another_invite" }),
      subscriptionId: SUBSCRIPTION_ID,
      inviteId: INVITE_ID,
      idempotencyKey: `gymx2-free-invite-schedule-${INVITE_ID}`,
      operationStartedAt: new Date(Date.now() - 1000).toISOString(),
    });

    expect(owned).toBeNull();
    expect(mocks.subscriptionSchedulesCreate).not.toHaveBeenCalled();
  });

  it("fails closed when replay cannot prove an unmarked schedule is ours", async () => {
    mocks.subscriptionSchedulesCreate.mockResolvedValue({ ...schedule(), id: "sub_sched_other" });
    await expect(proveFreeInviteScheduleOwnership({
      schedule: schedule(),
      subscriptionId: SUBSCRIPTION_ID,
      inviteId: INVITE_ID,
      idempotencyKey: `gymx2-free-invite-schedule-${INVITE_ID}`,
      operationStartedAt: new Date(Date.now() - 1000).toISOString(),
    })).resolves.toBeNull();
  });

  it("does not replay an unmarked schedule create after Stripe's idempotency window", async () => {
    await expect(proveFreeInviteScheduleOwnership({
      schedule: schedule(),
      subscriptionId: SUBSCRIPTION_ID,
      inviteId: INVITE_ID,
      idempotencyKey: `gymx2-free-invite-schedule-${INVITE_ID}`,
      operationStartedAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
    })).resolves.toBeNull();
    expect(mocks.subscriptionSchedulesCreate).not.toHaveBeenCalled();
  });
});

describe("existing account billing safety", () => {
  it.each(["past_due", "unpaid", "incomplete", "paused", "trialing"] as Stripe.Subscription.Status[])(
    "does not treat %s as a terminal subscription state",
    (status) => expect(freeInviteSubscriptionMayBeReplaced(status)).toBe(false),
  );

  it.each(["canceled", "incomplete_expired"] as Stripe.Subscription.Status[])(
    "allows %s only as a terminal replacement state",
    (status) => expect(freeInviteSubscriptionMayBeReplaced(status)).toBe(true),
  );

  it("does not start a replacement subscription while the existing one is past_due", async () => {
    const priceId = "price_RegularFreeInvite";
    vi.stubEnv("STRIPE_PLATFORM_REGULAR_PRICE_ID", priceId);
    const invite = {
      ...mocks.billingInvite,
      status: "accepted",
      is_lifetime: false,
      duration_months: 3,
      stripe_customer_id: CUSTOMER_ID,
      stripe_subscription_id: SUBSCRIPTION_ID,
      prior_customer_id: null,
      prior_subscription_id: null,
      prior_payment_method_id: null,
      coupon_id: "coupon_free_invite",
      price_id: priceId,
    };
    mocks.billingInvite = invite;
    mocks.pricesRetrieve.mockResolvedValue({
      id: priceId, product: { id: "prod_regular", active: true }, active: true, currency: "usd", unit_amount: 800,
      recurring: { interval: "month", interval_count: 1 },
    });
    mocks.couponsRetrieve.mockResolvedValue({
      id: "coupon_free_invite", valid: true, percent_off: 100, duration: "repeating", duration_in_months: 3,
      applies_to: { products: ["prod_regular"] },
      metadata: { kind: "gymx2_free_invite", free_invite_id: INVITE_ID, free_invite_role: "member", free_invite_duration: "3" },
    });
    mocks.subscriptionsRetrieve.mockResolvedValue(subscription({ status: "past_due" }));

    await expect(applyFreeInviteCompToExisting({ inviteId: INVITE_ID, userId: USER_ID }))
      .resolves.toEqual({ ok: false, error: "invite_subscription_pending" });

    expect(mocks.subscriptionsCreate).not.toHaveBeenCalled();
    expect(mocks.customersCreate).not.toHaveBeenCalled();
  });

  it("creates a customer and no-card lifetime subscription when there is no billing history", async () => {
    const priceId = "price_RegularFreeInvite";
    vi.stubEnv("STRIPE_PLATFORM_REGULAR_PRICE_ID", priceId);
    const invite = {
      ...mocks.billingInvite,
      status: "accepted",
      is_lifetime: true,
      duration_months: null,
      stripe_customer_id: null,
      stripe_subscription_id: null,
      prior_customer_id: null,
      prior_subscription_id: null,
      prior_payment_method_id: null,
      coupon_id: "coupon_free_invite",
      price_id: priceId,
    };
    mocks.billingInvite = invite;
    mocks.pricesRetrieve.mockResolvedValue({
      id: priceId, product: { id: "prod_regular", active: true }, active: true, currency: "usd", unit_amount: 800,
      recurring: { interval: "month", interval_count: 1 },
    });
    mocks.couponsRetrieve.mockResolvedValue({
      id: "coupon_free_invite", valid: true, percent_off: 100, duration: "forever",
      applies_to: { products: ["prod_regular"] },
      metadata: { kind: "gymx2_free_invite", free_invite_id: INVITE_ID, free_invite_role: "member", free_invite_duration: "lifetime" },
    });
    const lifetimeSubscription = subscription({
      metadata: {
        kind: "platform_membership", member_id: USER_ID, free_invite_id: INVITE_ID,
        free_invite_role: "member", free_invite_duration: "lifetime", tier: "regular", media_plus: "false",
      },
      items: { data: [baseItem({ price: { id: priceId }, discounts: [{ id: "di_lifetime", source: { type: "coupon", coupon: { id: "coupon_free_invite" } } }] })] },
    });
    mocks.customersCreate.mockResolvedValue({ id: CUSTOMER_ID });
    mocks.customersRetrieve.mockResolvedValue({ id: CUSTOMER_ID, email: "member@example.test", invoice_settings: {} });
    mocks.subscriptionsList.mockResolvedValue({ data: [] });
    mocks.subscriptionsCreate.mockResolvedValue(lifetimeSubscription);
    mocks.subscriptionsRetrieve.mockResolvedValue(lifetimeSubscription);
    mocks.subscriptionsUpdate.mockResolvedValue(lifetimeSubscription);

    await expect(applyFreeInviteCompToExisting({ inviteId: INVITE_ID, userId: USER_ID }))
      .resolves.toEqual({ ok: true });

    expect(mocks.customersCreate).toHaveBeenCalledWith({
      email: "member@example.test",
      metadata: { kind: "gymx2_free_invite", free_invite_id: INVITE_ID, member_id: USER_ID },
    }, { idempotencyKey: `gymx2-free-invite-existing-customer-${INVITE_ID}` });
    expect(mocks.subscriptionsCreate).toHaveBeenCalledWith(expect.objectContaining({
      customer: CUSTOMER_ID,
      items: [{ price: priceId, discounts: [{ coupon: "coupon_free_invite" }] }],
      payment_behavior: "default_incomplete",
    }), expect.objectContaining({ idempotencyKey: `gymx2-free-invite-existing-subscription-${INVITE_ID}` }));
  });
});

describe("timed comp schedule retry validation", () => {
  it("recognizes a real Discount ID through its expanded Coupon source", () => {
    const couponId = "coupon_free_invite";
    const compStart = COMP_END_UNIX - 3 * 2_592_000;
    const compEnd = COMP_END_UNIX;
    const realDiscount = {
      id: "di_coupon_real_id",
      source: { type: "coupon", coupon: { id: couponId } },
    };
    const schedule = {
      id: "sub_sched_free_invite",
      status: "active",
      metadata: { free_invite_id: INVITE_ID },
      subscription: SUBSCRIPTION_ID,
      phases: [
        {
          start_date: compStart,
          end_date: compEnd,
          items: [{ price: BASE_PRICE_ID, quantity: 1, discounts: [{ coupon: null, discount: realDiscount, promotion_code: null }] }],
          discounts: [],
        },
        {
          start_date: compEnd,
          end_date: compEnd + 2_592_000,
          items: [{ price: BASE_PRICE_ID, quantity: 1, discounts: [] }],
          discounts: [],
        },
      ],
    } as unknown as Stripe.SubscriptionSchedule;

    expect(hasConfirmedFreeInviteTimedSchedule(schedule, INVITE_ID, BASE_PRICE_ID, couponId)).toBe(true);
  });

  it("does not treat a coupon on a same-product add-on as the base item comp", () => {
    const couponId = "coupon_free_invite";
    const compStart = COMP_END_UNIX - 3 * 2_592_000;
    const compEnd = COMP_END_UNIX;
    const realDiscount = {
      id: "di_coupon_real_id",
      source: { type: "coupon", coupon: { id: couponId } },
    };
    const schedule = {
      id: "sub_sched_addon_only",
      status: "active",
      metadata: { free_invite_id: INVITE_ID },
      subscription: SUBSCRIPTION_ID,
      phases: [
        {
          start_date: compStart,
          end_date: compEnd,
          items: [
            { price: BASE_PRICE_ID, quantity: 1, discounts: [] },
            { price: "price_media_plus_same_product", quantity: 1, discounts: [{ coupon: null, discount: realDiscount, promotion_code: null }] },
          ],
          discounts: [],
        },
        {
          start_date: compEnd,
          end_date: compEnd + 2_592_000,
          items: [{ price: BASE_PRICE_ID, quantity: 1, discounts: [] }],
          discounts: [],
        },
      ],
    } as unknown as Stripe.SubscriptionSchedule;

    expect(hasConfirmedFreeInviteTimedSchedule(schedule, INVITE_ID, BASE_PRICE_ID, couponId)).toBe(false);
  });
});

describe("existing Free Invite card setup and preflight", () => {
  const pendingSetup = {
    redemption_id: "redemption_existing_synthetic",
    invite_id: INVITE_ID,
    auth_user_id: USER_ID,
    email: "member@example.test",
    role: "member",
    duration_months: 3,
    is_lifetime: false,
    state: "reserved",
    setup_session_id: null,
    setup_session_expires_at: null,
    stripe_customer_id: null,
    price_id: BASE_PRICE_ID,
    coupon_id: "coupon_free_invite",
    monthly_price_cents: 800,
    setup_attempt_generation: 1,
  };

  it("requires explicit billing consent before reserving or creating card setup", async () => {
    await expect(createFreeInviteExistingSetupCheckout({
      userId: USER_ID,
      consent: false,
      returnTo: "membership",
    })).resolves.toEqual({ ok: false, error: "invite_setup_consent_required" });

    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.setupCheckoutCreate).not.toHaveBeenCalled();
  });

  it("creates one user-bound setup session with a literal Stripe return placeholder", async () => {
    mocks.pendingExistingSetup = pendingSetup;
    mocks.setupCheckoutCreate.mockResolvedValue({
      id: "cs_existing_setup_synthetic",
      url: "https://checkout.stripe.example/existing-setup",
      expires_at: 1_800_000_000,
      setup_intent: "seti_existing_setup_synthetic",
    });
    mocks.setupCheckoutUpdate.mockResolvedValue({
      id: "cs_existing_setup_synthetic",
      setup_intent: "seti_existing_setup_synthetic",
      metadata: {
        kind: "free_invite_existing_setup",
        free_invite_id: INVITE_ID,
        free_invite_redemption_id: pendingSetup.redemption_id,
        member_id: USER_ID,
        setup_session_id: "cs_existing_setup_synthetic",
      },
    });
    mocks.setupIntentUpdate.mockResolvedValue({
      id: "seti_existing_setup_synthetic",
      metadata: {
        kind: "free_invite_existing_setup",
        free_invite_id: INVITE_ID,
        free_invite_redemption_id: pendingSetup.redemption_id,
        member_id: USER_ID,
        setup_session_id: "cs_existing_setup_synthetic",
      },
    });

    await expect(createFreeInviteExistingSetupCheckout({
      userId: USER_ID,
      consent: true,
      returnTo: "membership",
    })).resolves.toEqual({ ok: true, url: "https://checkout.stripe.example/existing-setup" });

    const [payload] = mocks.setupCheckoutCreate.mock.calls[0] ?? [];
    expect(payload).toMatchObject({
      mode: "setup",
      customer: CUSTOMER_ID,
      client_reference_id: pendingSetup.redemption_id,
      metadata: {
        kind: "free_invite_existing_setup",
        free_invite_id: INVITE_ID,
        free_invite_redemption_id: pendingSetup.redemption_id,
        member_id: USER_ID,
      },
    });
    expect(payload.success_url).toContain("free_invite_setup_session_id={CHECKOUT_SESSION_ID}");
    expect(payload.success_url).not.toContain("redemption_id=");
    expect(payload.setup_intent_data).not.toHaveProperty("usage");
    expect(mocks.setupIntentUpdate).toHaveBeenCalledWith("seti_existing_setup_synthetic", {
      metadata: expect.objectContaining({ setup_session_id: "cs_existing_setup_synthetic" }),
    });
  });

  it("creates the first bound redemption for an accepted invite with no redemption row", async () => {
    mocks.pendingExistingSetup = { ...pendingSetup, redemption_id: null };
    mocks.preparedExistingSetup = pendingSetup;

    await expect(createFreeInviteExistingSetupCheckout({
      userId: USER_ID,
      consent: true,
      returnTo: "membership",
    })).resolves.toEqual({ ok: true, url: "https://checkout.stripe.example/session" });

    expect(mocks.rpc).toHaveBeenCalledWith("service_prepare_free_invite_existing_setup", {
      target_invite_id: INVITE_ID,
      target_user_id: USER_ID,
      target_expired_session_id: null,
    });
    expect(mocks.rpc).toHaveBeenCalledWith("service_confirm_free_invite_existing_setup_consent", {
      target_invite_id: INVITE_ID,
      target_user_id: USER_ID,
      target_redemption_id: pendingSetup.redemption_id,
    });
    expect(mocks.setupCheckoutCreate.mock.calls[0]?.[0]).toMatchObject({
      client_reference_id: pendingSetup.redemption_id,
    });
  });

  it("replays the same Setup Checkout request after a post-create failure as time advances", async () => {
    mocks.pendingExistingSetup = pendingSetup;
    mocks.setupCheckoutCreate.mockResolvedValue({
      id: "cs_replay_existing_setup_synthetic",
      url: "https://checkout.stripe.example/replay-setup",
      expires_at: 1_800_000_000,
      setup_intent: "seti_replay_existing_setup_synthetic",
    });
    mocks.setupCheckoutUpdate.mockRejectedValueOnce(new Error("metadata update failed after Stripe create"));
    const dateNow = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-20T12:00:00.000Z"));

    try {
      await expect(createFreeInviteExistingSetupCheckout({
        userId: USER_ID,
        consent: true,
        returnTo: "membership",
      })).resolves.toEqual({ ok: false, error: "invite_setup_unavailable" });

      dateNow.mockReturnValue(Date.parse("2026-12-20T12:15:00.000Z"));
      await expect(createFreeInviteExistingSetupCheckout({
        userId: USER_ID,
        consent: true,
        returnTo: "membership",
      })).resolves.toEqual({ ok: true, url: "https://checkout.stripe.example/replay-setup" });

      expect(mocks.setupCheckoutCreate).toHaveBeenCalledTimes(2);
      const firstRequest = mocks.setupCheckoutCreate.mock.calls[0]?.[0];
      const retryRequest = mocks.setupCheckoutCreate.mock.calls[1]?.[0];
      expect(firstRequest).toEqual(retryRequest);
      expect(firstRequest).not.toHaveProperty("expires_at");
      expect(mocks.setupCheckoutCreate.mock.calls[0]?.[1]).toEqual(
        mocks.setupCheckoutCreate.mock.calls[1]?.[1],
      );
    } finally {
      dateNow.mockRestore();
    }
  });

  it("recovers a completed setup session when its browser return query was lost", async () => {
    const sessionId = "cs_completed_existing_setup_synthetic";
    const setupIntentId = "seti_completed_existing_setup_synthetic";
    mocks.pendingExistingSetup = {
      ...pendingSetup,
      setup_session_id: sessionId,
      setup_session_expires_at: "2026-12-21T12:00:00.000Z",
      stripe_customer_id: CUSTOMER_ID,
    };
    mocks.billingInvite = null;
    mocks.setupCheckoutRetrieve.mockResolvedValue({
      id: sessionId,
      mode: "setup",
      status: "complete",
      livemode: false,
      customer: CUSTOMER_ID,
      customer_details: { email: "member@example.test" },
      client_reference_id: pendingSetup.redemption_id,
      metadata: {
        kind: "free_invite_existing_setup",
        free_invite_id: INVITE_ID,
        free_invite_redemption_id: pendingSetup.redemption_id,
        member_id: USER_ID,
        setup_session_id: sessionId,
      },
      setup_intent: setupIntentId,
    });
    mocks.setupIntentRetrieve.mockResolvedValue({
      id: setupIntentId,
      status: "succeeded",
      usage: "off_session",
      payment_method: "pm_completed_existing_setup_synthetic",
      livemode: false,
      metadata: {
        kind: "free_invite_existing_setup",
        free_invite_id: INVITE_ID,
        free_invite_redemption_id: pendingSetup.redemption_id,
        member_id: USER_ID,
        setup_session_id: sessionId,
      },
    });
    mocks.paymentMethodRetrieve.mockResolvedValue({
      id: "pm_completed_existing_setup_synthetic",
      type: "card",
      customer: CUSTOMER_ID,
    });

    const result = await createFreeInviteExistingSetupCheckout({
      userId: USER_ID,
      consent: true,
      returnTo: "membership",
    });

    expect(result).not.toEqual({ ok: false, error: "invite_setup_pending" });
    expect(mocks.setupCheckoutCreate).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith("service_mark_free_invite_existing_payment_ready", {
      target_invite_id: INVITE_ID,
      target_user_id: USER_ID,
      target_redemption_id: pendingSetup.redemption_id,
      target_payment_method_id: "pm_completed_existing_setup_synthetic",
      target_customer_id: CUSTOMER_ID,
    });
  });

  it("rejects a setup return that is not the saved session for the current account", async () => {
    mocks.pendingExistingSetup = { ...pendingSetup, setup_session_id: "cs_expected_synthetic", stripe_customer_id: CUSTOMER_ID };

    await expect(completeFreeInviteExistingSetup({
      userId: USER_ID,
      sessionId: "cs_other_synthetic",
    })).resolves.toEqual({ ok: false, error: "invite_setup_invalid" });

    expect(mocks.setupCheckoutRetrieve).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalledWith("service_mark_free_invite_existing_payment_ready", expect.anything());
  });

  it("requires the returned SetupIntent to prove off-session use before saving the card", async () => {
    const sessionId = "cs_existing_setup_synthetic";
    const setupIntentId = "seti_existing_setup_synthetic";
    mocks.pendingExistingSetup = {
      ...pendingSetup,
      setup_session_id: sessionId,
      stripe_customer_id: CUSTOMER_ID,
    };
    mocks.billingInvite = null;
    mocks.setupCheckoutRetrieve.mockResolvedValue({
      id: sessionId,
      mode: "setup",
      status: "complete",
      livemode: false,
      customer: CUSTOMER_ID,
      customer_details: { email: "member@example.test" },
      client_reference_id: pendingSetup.redemption_id,
      metadata: {
        kind: "free_invite_existing_setup",
        free_invite_id: INVITE_ID,
        free_invite_redemption_id: pendingSetup.redemption_id,
        member_id: USER_ID,
        setup_session_id: sessionId,
      },
      setup_intent: setupIntentId,
    });
    mocks.setupIntentRetrieve.mockResolvedValue({
      id: setupIntentId,
      status: "succeeded",
      usage: "on_session",
      payment_method: "pm_existing_setup_synthetic",
      livemode: false,
      metadata: {
        kind: "free_invite_existing_setup",
        free_invite_id: INVITE_ID,
        free_invite_redemption_id: pendingSetup.redemption_id,
        member_id: USER_ID,
        setup_session_id: sessionId,
      },
    });
    mocks.paymentMethodRetrieve.mockResolvedValue({
      id: "pm_existing_setup_synthetic",
      type: "card",
      customer: CUSTOMER_ID,
    });

    await expect(completeFreeInviteExistingSetup({ userId: USER_ID, sessionId }))
      .resolves.toEqual({ ok: false, error: "invite_setup_invalid" });
    expect(mocks.rpc).not.toHaveBeenCalledWith("service_mark_free_invite_existing_payment_ready", expect.anything());

    mocks.setupIntentRetrieve.mockResolvedValue({
      id: setupIntentId,
      status: "succeeded",
      usage: "off_session",
      payment_method: "pm_existing_setup_synthetic",
      livemode: false,
      metadata: {
        kind: "free_invite_existing_setup",
        free_invite_id: INVITE_ID,
        free_invite_redemption_id: pendingSetup.redemption_id,
        member_id: USER_ID,
        setup_session_id: sessionId,
      },
    });

    await completeFreeInviteExistingSetup({ userId: USER_ID, sessionId });
    expect(mocks.rpc).toHaveBeenCalledWith("service_mark_free_invite_existing_payment_ready", {
      target_invite_id: INVITE_ID,
      target_user_id: USER_ID,
      target_redemption_id: pendingSetup.redemption_id,
      target_payment_method_id: "pm_existing_setup_synthetic",
      target_customer_id: CUSTOMER_ID,
    });
  });

  it("preflights past_due before the admin can accept an existing-account grant", async () => {
    const row = {
      member_id: USER_ID,
      stripe_subscription_id: SUBSCRIPTION_ID,
      stripe_customer_id: CUSTOMER_ID,
      status: "past_due",
    };
    const query: Record<string, unknown> = {};
    for (const method of ["select", "eq", "order", "limit"]) query[method] = () => query;
    query.maybeSingle = async () => ({ data: row, error: null });
    mocks.from.mockReturnValue(query as never);
    mocks.subscriptionsRetrieve.mockResolvedValue(subscription({ status: "past_due" }));

    await expect(preflightFreeInviteExistingSubscription(USER_ID)).resolves.toEqual({
      ok: false,
      error: "invite_subscription_pending",
    });
    expect(mocks.subscriptionsCreate).not.toHaveBeenCalled();
    expect(mocks.subscriptionsUpdate).not.toHaveBeenCalled();
  });

  it("reads paid phase items from schedule.phases when current_phase contains only dates", async () => {
    const scheduleId = "sub_sched_prior_comp_synthetic";
    const compEnd = COMP_END_UNIX;
    const couponId = "coupon_free_invite";
    const schedule = {
      id: scheduleId,
      status: "active",
      end_behavior: "release",
      metadata: { free_invite_id: INVITE_ID },
      subscription: SUBSCRIPTION_ID,
      current_phase: { start_date: compEnd, end_date: compEnd + 31 * 24 * 60 * 60 },
      phases: [
        {
          start_date: compEnd - 3 * 31 * 24 * 60 * 60,
          end_date: compEnd,
          items: [{
            price: { id: BASE_PRICE_ID },
            discounts: [{ coupon: couponId, discount: null, promotion_code: null }],
          }],
        },
        {
          start_date: compEnd,
          end_date: compEnd + 31 * 24 * 60 * 60,
          items: [
            { price: { id: BASE_PRICE_ID }, discounts: [] },
            { price: { id: "price_media_plus" }, discounts: [] },
          ],
        },
      ],
    };
    mocks.billingInvite = {
      ...mocks.billingInvite,
      status: "converted",
      redeemed_by: USER_ID,
      stripe_subscription_id: SUBSCRIPTION_ID,
      stripe_customer_id: CUSTOMER_ID,
      stripe_schedule_id: scheduleId,
      stripe_coupon_id: couponId,
      stripe_price_id: BASE_PRICE_ID,
      comp_ends_at: COMP_END,
      early_end_at: null,
    };
    mocks.from.mockImplementation(() => {
      const query: Record<string, unknown> = {};
      for (const method of ["select", "eq", "order", "limit"]) query[method] = () => query;
      query.maybeSingle = async () => ({
        data: {
          member_id: USER_ID,
          stripe_subscription_id: SUBSCRIPTION_ID,
          stripe_customer_id: CUSTOMER_ID,
          status: "active",
        },
        error: null,
      });
      return query;
    });
    mocks.subscriptionsRetrieve.mockResolvedValue(subscription({ schedule: scheduleId }));
    mocks.scheduleRetrieve.mockResolvedValue(schedule);

    expect("items" in schedule.current_phase).toBe(false);
    await expect(preflightFreeInviteExistingSubscription(USER_ID)).resolves.toEqual({ ok: true });
  });

  it("keeps Lifetime access through the notice and schedules native cancellation when no card exists", async () => {
    const endAt = "2027-01-08T00:00:00.000Z";
    const endUnix = Math.floor(Date.parse(endAt) / 1000);
    const lifetime = subscription({
      livemode: false,
      cancel_at: null,
      default_payment_method: null,
      schedule: null,
      metadata: {
        kind: "platform_membership",
        member_id: USER_ID,
        free_invite_id: INVITE_ID,
        free_invite_role: "member",
        free_invite_duration: "lifetime",
      },
    });
    mocks.customersRetrieve.mockResolvedValue({
      id: CUSTOMER_ID,
      email: "member@example.test",
      invoice_settings: { default_payment_method: null },
    });
    mocks.subscriptionsRetrieve
      .mockResolvedValueOnce(lifetime)
      .mockResolvedValueOnce(lifetime)
      .mockResolvedValueOnce({ ...lifetime, cancel_at: endUnix });

    await expect(monitorLifetimeFreeInviteEnd({
      ...mocks.billingInvite,
      status: "active_comp",
      is_lifetime: true,
      duration_months: null,
      stripe_subscription_id: SUBSCRIPTION_ID,
      stripe_customer_id: CUSTOMER_ID,
      stripe_coupon_id: "coupon_lifetime",
      stripe_price_id: BASE_PRICE_ID,
      early_end_at: null,
      early_end_requested_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      livemode: false,
    } as never, USER_ID, endAt)).resolves.toBe(true);

    expect(mocks.subscriptionsUpdate).toHaveBeenCalledWith(SUBSCRIPTION_ID, {
      cancel_at: endUnix,
      proration_behavior: "none",
    }, { idempotencyKey: `gymx2-free-invite-lifetime-end-${INVITE_ID}-${endUnix}` });
    expect(mocks.rpc).toHaveBeenCalledWith("service_confirm_free_invite_early_end", expect.objectContaining({
      target_invite_id: INVITE_ID,
      target_schedule_id: null,
      target_early_end_at: endAt,
    }));
  });

  it("replaces Lifetime cancel fallback with the paid phase when a card is added before the boundary", async () => {
    const endAt = "2027-01-08T00:00:00.000Z";
    const endUnix = Math.floor(Date.parse(endAt) / 1000);
    const currentStart = endUnix - 20 * 24 * 60 * 60;
    const couponId = "coupon_lifetime";
    const couponDiscount = {
      discount: { id: "di_lifetime", source: { type: "coupon", coupon: { id: couponId } } },
      coupon: null,
      promotion_code: null,
    };
    const currentPhase = {
      start_date: currentStart,
      end_date: endUnix + 10 * 24 * 60 * 60,
      items: [{ price: BASE_PRICE_ID, quantity: 1, discounts: [couponDiscount] }],
      discounts: [],
    };
    const createdSchedule = {
      id: "sub_sched_lifetime_end",
      status: "active",
      end_behavior: "release",
      metadata: {},
      subscription: SUBSCRIPTION_ID,
      current_phase: { start_date: currentPhase.start_date, end_date: currentPhase.end_date },
      phases: [currentPhase],
    };
    const updatedSchedule = {
      ...createdSchedule,
      metadata: { kind: "gymx2_free_invite", free_invite_id: INVITE_ID },
      current_phase: { start_date: currentStart, end_date: endUnix },
      phases: [
        { ...currentPhase, end_date: endUnix },
        {
          start_date: endUnix,
          end_date: endUnix + 30 * 24 * 60 * 60,
          items: [{ price: BASE_PRICE_ID, quantity: 1, discounts: [] }],
          discounts: [],
        },
      ],
    };
    const withLifetimeCoupon = subscription({
      livemode: false,
      cancel_at: endUnix,
      default_payment_method: "pm_saved",
      schedule: null,
      metadata: {
        kind: "platform_membership",
        member_id: USER_ID,
        free_invite_id: INVITE_ID,
        free_invite_role: "member",
        free_invite_duration: "lifetime",
      },
      items: { data: [baseItem({ discounts: [{ id: "di_lifetime", source: { type: "coupon", coupon: { id: couponId } } }] })] },
    });
    const attachedScheduled = { ...withLifetimeCoupon, schedule: createdSchedule.id };
    const clearedScheduled = { ...attachedScheduled, cancel_at: null };
    mocks.subscriptionsRetrieve
      .mockResolvedValueOnce(withLifetimeCoupon)
      .mockResolvedValueOnce(withLifetimeCoupon)
      .mockResolvedValueOnce(withLifetimeCoupon)
      .mockResolvedValueOnce(withLifetimeCoupon)
      .mockResolvedValueOnce(attachedScheduled)
      .mockResolvedValueOnce(attachedScheduled)
      .mockResolvedValueOnce(attachedScheduled)
      .mockResolvedValueOnce(attachedScheduled)
      .mockResolvedValueOnce(clearedScheduled);
    mocks.subscriptionSchedulesUpdate
      .mockRejectedValueOnce(new Error("synthetic attach recovery interruption"))
      .mockResolvedValue(updatedSchedule);
    mocks.subscriptionsUpdate.mockRejectedValueOnce(new Error("synthetic provider interruption"));
    mocks.scheduleRetrieve.mockResolvedValueOnce(createdSchedule).mockResolvedValue(updatedSchedule);
    mocks.subscriptionSchedulesCreate.mockResolvedValue(createdSchedule);
    mocks.subscriptionSchedulesUpdate.mockResolvedValue(updatedSchedule);
    mocks.scheduleRetrieve.mockResolvedValue(updatedSchedule);
    mocks.invoicesCreatePreview.mockResolvedValue({
      currency: "usd",
      amount_due: 800,
      lines: {
        has_more: false,
        data: [invoiceLine({
          id: "il_lifetime_first_paid",
          itemId: BASE_ITEM_ID,
          priceId: BASE_PRICE_ID,
          amount: 800,
          start: endUnix,
          end: endUnix + 30 * 24 * 60 * 60,
        })],
      },
    });

    const lifetimeInvite = {
      ...mocks.billingInvite,
      status: "active_comp",
      is_lifetime: true,
      duration_months: null,
      stripe_subscription_id: SUBSCRIPTION_ID,
      stripe_customer_id: CUSTOMER_ID,
      stripe_coupon_id: couponId,
      stripe_price_id: BASE_PRICE_ID,
      early_end_at: endAt,
      early_end_requested_at: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(),
      early_end_schedule_id: null,
      livemode: false,
    } as never;
    expect("items" in createdSchedule.current_phase).toBe(false);
    await expect(monitorLifetimeFreeInviteEnd(lifetimeInvite, USER_ID, endAt))
      .rejects.toThrow("synthetic attach recovery interruption");
    await expect(monitorLifetimeFreeInviteEnd(lifetimeInvite, USER_ID, endAt))
      .rejects.toThrow("synthetic provider interruption");
    await expect(monitorLifetimeFreeInviteEnd(lifetimeInvite, USER_ID, endAt)).resolves.toBe(true);

    expect(mocks.subscriptionSchedulesUpdate).toHaveBeenCalledWith(
      createdSchedule.id,
      expect.objectContaining({
        end_behavior: "release",
        phases: expect.arrayContaining([
          expect.objectContaining({ end_date: endUnix }),
          expect.objectContaining({
            start_date: endUnix,
            items: [expect.objectContaining({ price: BASE_PRICE_ID, discounts: [] })],
          }),
        ]),
      }),
      { idempotencyKey: `gymx2-free-invite-early-end-paid:${INVITE_ID}:${endUnix}` },
    );
    expect(mocks.subscriptionsUpdate).toHaveBeenCalledWith(SUBSCRIPTION_ID, {
      cancel_at: null,
      proration_behavior: "none",
    }, { idempotencyKey: `gymx2-free-invite-lifetime-clear-cancel:${INVITE_ID}:${endUnix}` });
    expect(mocks.rpc).toHaveBeenCalledWith("service_confirm_free_invite_early_end", expect.objectContaining({
      target_invite_id: INVITE_ID,
      target_schedule_id: createdSchedule.id,
      target_early_end_at: endAt,
      target_first_charge_at: endAt,
      target_first_charge_currency: "USD",
    }));
    expect(mocks.subscriptionSchedulesUpdate).toHaveBeenCalledTimes(2);
    expect(mocks.rpc).toHaveBeenCalledWith("service_attach_free_invite_lifetime_early_end_schedule", expect.objectContaining({
      target_invite_id: INVITE_ID,
      target_user_id: USER_ID,
      target_early_end_at: endAt,
      target_operation_key: `gymx2-free-invite-lifetime-early-end:${INVITE_ID}`,
      target_schedule_id: createdSchedule.id,
    }));
    expect(mocks.rpc).toHaveBeenCalledWith("service_reserve_free_invite_lifetime_early_end_schedule", {
      target_invite_id: INVITE_ID,
      target_user_id: USER_ID,
      target_early_end_at: endAt,
    });
  });

  it("does not create a paid phase after the Lifetime notice boundary", async () => {
    const endedAt = new Date(Date.now() - 60_000).toISOString();
    await expect(monitorLifetimeFreeInviteEnd({
      ...mocks.billingInvite,
      status: "active_comp",
      is_lifetime: true,
      stripe_subscription_id: SUBSCRIPTION_ID,
    } as never, USER_ID, endedAt)).resolves.toBe(true);
    expect(mocks.subscriptionSchedulesCreate).not.toHaveBeenCalled();
    expect(mocks.subscriptionsCreate).not.toHaveBeenCalled();
  });
});

describe("nutritionist closure identity", () => {
  const closure = {
    outcome: "pending_cancel",
    invite_id: INVITE_ID,
    user_id: USER_ID,
    role: "nutritionist",
    stripe_subscription_id: SUBSCRIPTION_ID,
  };

  it("does not ban or cancel when the current closure is stale or rebound", async () => {
    mocks.nutritionClosure = closure;
    mocks.nutritionClosureRevalidation = {
      ...closure,
      outcome: "stale_pending_review",
      invite_id: "e3000000-0000-4000-8000-000000000004",
    };

    await expect(closeRejectedFreeInviteNutritionistAccount(USER_ID)).resolves.toEqual({
      ok: false,
      error: "invite_account_closure_pending",
    });

    expect(mocks.rpc).toHaveBeenCalledWith("service_revalidate_free_invite_nutritionist_closure", {
      target_user_id: USER_ID,
      target_invite_id: INVITE_ID,
      target_subscription_id: SUBSCRIPTION_ID,
    });
    expect(mocks.authUpdateUserById).not.toHaveBeenCalled();
    expect(mocks.subscriptionsRetrieve).not.toHaveBeenCalled();
    expect(mocks.subscriptionsCancel).not.toHaveBeenCalled();
  });

  it("checks the exact invite on Stripe before banning or canceling the account", async () => {
    mocks.nutritionClosure = closure;
    mocks.nutritionClosureRevalidation = closure;
    mocks.subscriptionsRetrieve.mockResolvedValue({
      id: SUBSCRIPTION_ID,
      status: "active",
      metadata: {
        kind: "platform_membership",
        member_id: USER_ID,
        free_invite_role: "nutritionist",
        free_invite_id: "e3000000-0000-4000-8000-000000000004",
      },
      schedule: null,
    });

    await expect(closeRejectedFreeInviteNutritionistAccount(USER_ID)).resolves.toEqual({
      ok: false,
      error: "invite_account_closure_pending",
    });

    expect(mocks.authUpdateUserById).not.toHaveBeenCalled();
    expect(mocks.subscriptionsCancel).not.toHaveBeenCalled();
  });

  it("revalidates after Auth update before canceling if the account becomes protected", async () => {
    mocks.nutritionClosure = closure;
    mocks.nutritionClosureRevalidation = closure;
    mocks.subscriptionsRetrieve.mockResolvedValue({
      id: SUBSCRIPTION_ID,
      status: "active",
      metadata: {
        kind: "platform_membership",
        member_id: USER_ID,
        free_invite_role: "nutritionist",
        free_invite_id: INVITE_ID,
      },
      schedule: null,
    });
    mocks.authUpdateUserById.mockImplementationOnce(async () => {
      mocks.nutritionClosureRevalidation = {
        ...closure,
        outcome: "protected_pending_review",
      };
      return { data: { user: { id: USER_ID } }, error: null };
    });

    await expect(closeRejectedFreeInviteNutritionistAccount(USER_ID)).resolves.toEqual({
      ok: false,
      error: "invite_account_closure_pending",
    });

    expect(mocks.authUpdateUserById).toHaveBeenCalledTimes(1);
    expect(mocks.rpc.mock.calls.filter(([name]) => name === "service_revalidate_free_invite_nutritionist_closure"))
      .toHaveLength(2);
    expect(mocks.subscriptionsCancel).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalledWith("service_complete_free_invite_nutritionist_closure", expect.anything());
  });

  it("completes only the same validated closure invite", async () => {
    const noSubscription = { ...closure, outcome: "closed", stripe_subscription_id: null };
    mocks.nutritionClosure = noSubscription;
    mocks.nutritionClosureRevalidation = noSubscription;

    await expect(closeRejectedFreeInviteNutritionistAccount(USER_ID)).resolves.toEqual({ ok: true });

    expect(mocks.rpc).toHaveBeenCalledWith("service_complete_free_invite_nutritionist_closure", {
      target_user_id: USER_ID,
      target_invite_id: INVITE_ID,
      target_subscription_id: null,
    });
  });

  it("revalidates the invite ID on queued closure rows before any side effect", async () => {
    mocks.pendingNutritionistClosures = [closure];
    mocks.nutritionClosureRevalidation = {
      ...closure,
      outcome: "stale_pending_review",
      invite_id: "e3000000-0000-4000-8000-000000000004",
    };

    await runFreeInviteLifecycleTick();

    expect(mocks.rpc).toHaveBeenCalledWith("service_revalidate_free_invite_nutritionist_closure", {
      target_user_id: USER_ID,
      target_invite_id: INVITE_ID,
      target_subscription_id: SUBSCRIPTION_ID,
    });
    expect(mocks.authUpdateUserById).not.toHaveBeenCalled();
    expect(mocks.subscriptionsRetrieve).not.toHaveBeenCalled();
    expect(mocks.subscriptionsCancel).not.toHaveBeenCalled();
  });
});

describe("Free Invite setup checkout return URL", () => {
  it("keeps Stripe's literal session placeholder and puts no invite code or redemption ID in URLs", async () => {
    const redemptionId = "e4000000-0000-4000-8000-000000000004";
    vi.stubEnv("STRIPE_PLATFORM_REGULAR_PRICE_ID", BASE_PRICE_ID);
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === "service_get_free_invite_redemption") {
        return {
          data: {
            redemption_id: redemptionId,
            invite_id: INVITE_ID,
            email: "member@example.test",
            role: "member",
            duration_months: 3,
            is_lifetime: false,
            state: "reserved",
            setup_session_id: null,
            price_id: BASE_PRICE_ID,
          },
          error: null,
        };
      }
      if (name === "service_attach_free_invite_setup_session") return { data: true, error: null };
      throw new Error(`Unexpected RPC: ${name}`);
    });

    await expect(createFreeInviteSetupCheckout({
      inviteId: INVITE_ID,
      redemptionId,
      email: "member@example.test",
      priceId: BASE_PRICE_ID,
      siteUrl: "https://gymx2.example",
    })).resolves.toMatchObject({
      url: "https://checkout.stripe.example/session",
      sessionId: "cs_setup_synthetic",
    });

    const [params] = mocks.setupCheckoutCreate.mock.calls[0] as [Record<string, unknown>];
    const successUrl = String(params.success_url);
    const cancelUrl = String(params.cancel_url);
    expect(successUrl).toContain("invite_setup_session_id={CHECKOUT_SESSION_ID}");
    expect(successUrl).not.toContain("%7BCHECKOUT_SESSION_ID%7D");
    expect(successUrl).not.toContain(redemptionId);
    expect(cancelUrl).not.toContain(redemptionId);
    expect(successUrl).not.toContain("invite=");
    expect(cancelUrl).not.toContain("invite=");
    expect(params.metadata).toMatchObject({ free_invite_id: INVITE_ID, free_invite_redemption_id: redemptionId });
    expect(mocks.rpc).toHaveBeenCalledWith("service_attach_free_invite_setup_session", {
      target_redemption_id: redemptionId,
      target_session_id: "cs_setup_synthetic",
      target_expires_at: new Date(1_800_000_000 * 1000).toISOString(),
    });
  });
});

describe("first positive charge discovery", () => {
  const candidate = {
    invite_id: INVITE_ID,
    user_id: USER_ID,
    email: "member@example.test",
    role: "member",
    duration_months: 3,
    is_lifetime: false,
    stripe_customer_id: CUSTOMER_ID,
    stripe_subscription_id: SUBSCRIPTION_ID,
    stripe_schedule_id: "sub_sched_free_invite",
    stripe_coupon_id: "coupon_free_invite",
    stripe_price_id: BASE_PRICE_ID,
    stripe_livemode: false,
    comp_ends_at: COMP_END,
    early_end_at: null,
  };

  function compSchedule() {
    return {
      id: candidate.stripe_schedule_id,
      status: "active",
      metadata: { free_invite_id: INVITE_ID },
      subscription: SUBSCRIPTION_ID,
      phases: [
        {
          start_date: COMP_END_UNIX - 3 * 2_592_000,
          end_date: COMP_END_UNIX,
          items: [{ price: BASE_PRICE_ID, discounts: [{ coupon: candidate.stripe_coupon_id }] }],
        },
        { start_date: COMP_END_UNIX, items: [{ price: BASE_PRICE_ID, discounts: [] }] },
      ],
    };
  }

  it("sets the reminder snapshot only after Stripe previews a positive actual invoice", async () => {
    mocks.firstChargeRows = [candidate];
    mocks.subscriptionsRetrieve.mockResolvedValue(subscription({
      livemode: false,
      schedule: { id: candidate.stripe_schedule_id },
    }));
    mocks.scheduleRetrieve.mockResolvedValue(compSchedule());
    const line = invoiceLine({
      id: "il_first_charge_preview",
      itemId: BASE_ITEM_ID,
      priceId: BASE_PRICE_ID,
      amount: 800,
      start: COMP_END_UNIX + 2_592_000,
      end: COMP_END_UNIX + 5_184_000,
    });
    mocks.invoicesCreatePreview.mockResolvedValue({
      currency: "usd",
      amount_due: 3_700,
      lines: { data: [line] },
    });

    const report = await runFreeInviteLifecycleTick();

    expect(report).toMatchObject({ status: "ok", firstChargeCandidates: 1, firstChargesSet: 1 });
    expect(mocks.rpc).toHaveBeenCalledWith("service_set_free_invite_first_charge", {
      target_invite_id: INVITE_ID,
      target_subscription_id: SUBSCRIPTION_ID,
      target_schedule_id: candidate.stripe_schedule_id,
      target_first_charge_at: new Date(line.period.start * 1000).toISOString(),
      target_first_charge_amount_cents: 3_700,
      target_first_charge_currency: "USD",
    });
  });

  it("defers when customer credits make the upcoming base invoice $0", async () => {
    mocks.firstChargeRows = [candidate];
    mocks.subscriptionsRetrieve.mockResolvedValue(subscription({
      livemode: false,
      schedule: { id: candidate.stripe_schedule_id },
    }));
    mocks.scheduleRetrieve.mockResolvedValue(compSchedule());
    const line = invoiceLine({
      id: "il_credit_covered_preview",
      itemId: BASE_ITEM_ID,
      priceId: BASE_PRICE_ID,
      amount: 800,
      start: COMP_END_UNIX,
      end: COMP_END_UNIX + 2_592_000,
    });
    mocks.invoicesCreatePreview.mockResolvedValue({ currency: "usd", amount_due: 0, lines: { data: [line] } });

    const report = await runFreeInviteLifecycleTick();

    expect(report).toMatchObject({ status: "ok", firstChargeCandidates: 1, firstChargesSet: 0 });
    expect(mocks.rpc).not.toHaveBeenCalledWith("service_set_free_invite_first_charge", expect.anything());
  });
});

describe("lifecycle email account links", () => {
  it("uses the configured site URL for the reminder cancellation link", async () => {
    const now = new Date("2026-12-19T12:00:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const chargeAt = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);
    mocks.outboxRows = [{
      outbox_id: "outbox_reminder_synthetic",
      lease_token: "lease_reminder_synthetic",
      invite_id: INVITE_ID,
      user_id: USER_ID,
      kind: "reminder",
      email: "member@example.test",
      locale: "en",
      role: "member",
      duration_months: 3,
      is_lifetime: false,
      comp_ends_at: COMP_END,
      early_end_at: null,
      first_charge_at: chargeAt.toISOString(),
      first_charge_amount_cents: 800,
      first_charge_currency: "usd",
      monthly_price_cents: 800,
    }];
    mocks.subscriptionsRetrieve.mockResolvedValue(subscription({ schedule: "sub_sched_email" }));
    mocks.invoicesCreatePreview.mockResolvedValue({
      currency: "usd",
      amount_due: 800,
      lines: { data: [invoiceLine({
        id: "il_reminder_preview",
        itemId: BASE_ITEM_ID,
        priceId: BASE_PRICE_ID,
        amount: 800,
        start: Math.floor(chargeAt.getTime() / 1000),
        end: Math.floor(chargeAt.getTime() / 1000) + 2_592_000,
      })] },
    });

    await runFreeInviteLifecycleTick();
    expect(mocks.reminderEmail).toHaveBeenCalledWith(expect.objectContaining({
      cancelUrl: "https://configured-gymx2.example.test/membership",
    }));
  });

  it("uses the configured site URL for the early-ending manage link", async () => {
    const noticeEndAt = "2027-01-08T12:00:00.000Z";
    mocks.billingInvite = {
      ...mocks.billingInvite,
      early_end_notice_end_at: noticeEndAt,
      early_end_notice_sent_at: "2026-12-19T12:00:00.000Z",
    };
    mocks.outboxRows = [{
      outbox_id: "outbox_early_synthetic",
      lease_token: "lease_early_synthetic",
      invite_id: INVITE_ID,
      user_id: USER_ID,
      kind: "early_ending",
      email: "member@example.test",
      locale: "en",
      role: "member",
      duration_months: 3,
      is_lifetime: false,
      comp_ends_at: COMP_END,
      early_end_at: null,
      notice_end_at: noticeEndAt,
      first_charge_at: null,
      first_charge_amount_cents: null,
      first_charge_currency: null,
      monthly_price_cents: 800,
    }];
    mocks.subscriptionsRetrieve.mockResolvedValue(subscription({ default_payment_method: "pm_saved" }));

    await runFreeInviteLifecycleTick();

    expect(mocks.endingEmail).toHaveBeenCalledWith(expect.objectContaining({
      billingUrl: "https://configured-gymx2.example.test/membership",
    }));
  });

  it("uses the confirmed seven-day deadline after a delayed early-ending email", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-21T12:00:00.500Z"));
    const provisionalEndAt = "2026-12-24T12:00:00.123Z";
    const confirmedEndAt = "2026-12-28T12:00:01.000Z";
    const confirmedEndUnix = Math.floor(Date.parse(confirmedEndAt) / 1000);
    mocks.billingInvite = {
      ...mocks.billingInvite,
      duration_months: null,
      is_lifetime: true,
      early_end_requested_at: "2026-12-19T12:00:00.123Z",
      early_end_notice_end_at: provisionalEndAt,
      early_end_notice_sent_at: null,
    };
    mocks.outboxRows = [{
      outbox_id: "outbox_delayed_early_synthetic",
      lease_token: "lease_delayed_early_synthetic",
      invite_id: INVITE_ID,
      user_id: USER_ID,
      kind: "early_ending",
      email: "member@example.test",
      locale: "en",
      role: "member",
      duration_months: null,
      is_lifetime: true,
      comp_ends_at: null,
      early_end_at: null,
      notice_end_at: provisionalEndAt,
      first_charge_at: null,
      first_charge_amount_cents: null,
      first_charge_currency: null,
      monthly_price_cents: 800,
    }];
    const lifetime = subscription({
      livemode: false,
      cancel_at: null,
      default_payment_method: null,
      schedule: null,
      metadata: {
        kind: "platform_membership",
        member_id: USER_ID,
        free_invite_id: INVITE_ID,
        free_invite_role: "member",
        free_invite_duration: "lifetime",
      },
    });
    mocks.subscriptionsRetrieve
      .mockResolvedValueOnce(lifetime)
      .mockResolvedValueOnce(lifetime)
      .mockResolvedValueOnce(lifetime)
      .mockResolvedValueOnce({ ...lifetime, cancel_at: confirmedEndUnix });
    const defaultRpc = mocks.rpc.getMockImplementation();
    if (!defaultRpc) throw new Error("Default RPC mock is missing.");
    mocks.rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
      if (name === "service_finish_free_invite_outbox") {
        mocks.billingInvite = {
          ...mocks.billingInvite,
          early_end_notice_end_at: confirmedEndAt,
          early_end_notice_sent_at: "2026-12-21T12:00:00.500Z",
        };
      }
      return defaultRpc(name, args);
    });

    const report = await runFreeInviteLifecycleTick();

    expect(mocks.endingEmail).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith("service_finish_free_invite_outbox", {
      target_outbox_id: "outbox_delayed_early_synthetic",
      target_lease_token: "lease_delayed_early_synthetic",
    });
    expect(mocks.rpc).toHaveBeenCalledWith("service_confirm_free_invite_early_end", expect.objectContaining({
      target_early_end_at: confirmedEndAt,
      target_schedule_id: null,
    }));
    expect(report).toMatchObject({ sent: 1, retry: 0 });
    expect(mocks.endingEmail).toHaveBeenCalledWith({
      locale: "en",
      amountCents: 800,
      requiresCard: true,
      billingUrl: "https://configured-gymx2.example.test/membership",
    });
    expect(mocks.subscriptionsRetrieve).toHaveBeenCalledTimes(4);
    expect(mocks.subscriptionsUpdate).toHaveBeenCalledWith(SUBSCRIPTION_ID, {
      cancel_at: confirmedEndUnix,
      proration_behavior: "none",
    }, { idempotencyKey: `gymx2-free-invite-lifetime-end-${INVITE_ID}-${confirmedEndUnix}` });
    expect(mocks.rpc).toHaveBeenCalledWith("service_confirm_free_invite_early_end", expect.objectContaining({
      target_early_end_at: confirmedEndAt,
      target_schedule_id: null,
    }));
  });

  it("uses the configured site URL for the ended account and billing link", async () => {
    mocks.billingInvite = { ...mocks.billingInvite, status: "ended" };
    mocks.outboxRows = [{
      outbox_id: "outbox_ended_synthetic",
      lease_token: "lease_ended_synthetic",
      invite_id: INVITE_ID,
      user_id: USER_ID,
      kind: "ended",
      email: "member@example.test",
      locale: "en",
      role: "member",
      duration_months: 3,
      is_lifetime: false,
      comp_ends_at: COMP_END,
      early_end_at: null,
      first_charge_at: null,
      first_charge_amount_cents: null,
      first_charge_currency: null,
      monthly_price_cents: 800,
    }];
    mocks.subscriptionsRetrieve.mockResolvedValue(subscription({ status: "canceled", default_payment_method: "pm_saved" }));

    await runFreeInviteLifecycleTick();

    expect(mocks.endedEmail).toHaveBeenCalledWith(expect.objectContaining({
      billingUrl: "https://configured-gymx2.example.test/membership",
    }));
  });
});
