import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { freeInviteBillingReminderEmail, freeInviteEndedEmail, freeInviteEndingEarlyEmail } from "@/lib/free-invite-emails";
import { sendEmail } from "@/lib/email";
import type { Locale } from "@/i18n/config";
import { requireAdmin } from "@/lib/auth";
import { syncPlatformSubscriptionById } from "@/lib/platform-membership-server";
import { platformPlan } from "@/lib/platform-memberships";
import { getStripe, isStripeTestMode } from "@/lib/stripe";
import { getSiteUrl } from "@/lib/supabase/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export type FreeInvitePlatformTier =
  | "regular"
  | "coach"
  | "nutritionist"
  | "coach_nutritionist";
export type FreeInviteRole = "member" | "coach" | "nutritionist" | "coach_nutritionist";

const ROLE_TO_TIER: Record<FreeInviteRole, FreeInvitePlatformTier> = {
  member: "regular",
  coach: "coach",
  nutritionist: "nutritionist",
  coach_nutritionist: "coach_nutritionist",
};

const PRICE_ENV: Record<FreeInvitePlatformTier, string> = {
  regular: "STRIPE_PLATFORM_REGULAR_PRICE_ID",
  coach: "STRIPE_PLATFORM_COACH_PRICE_ID",
  nutritionist: "STRIPE_PLATFORM_NUTRITIONIST_PRICE_ID",
  coach_nutritionist: "STRIPE_PLATFORM_COACH_NUTRITIONIST_PRICE_ID",
};

export type FreeInviteCompMarker = {
  id: string;
  redeemed_by: string | null;
  role: FreeInviteRole;
  duration_months: number | null;
  is_lifetime: boolean;
  status: string;
  stripe_subscription_id: string | null;
  stripe_customer_id?: string | null;
  comp_started_at: string | null;
  comp_ends_at: string | null;
  early_end_at: string | null;
  early_end_notice_end_at?: string | null;
  early_end_notice_sent_at?: string | null;
  user_cancel_requested_at?: string | null;
  user_cancel_confirmed_at?: string | null;
  effective_comp_ends_at?: string | null;
  stripe_schedule_id?: string | null;
  redemption_id?: string | null;
  redemption_state?: string | null;
  monthly_price_cents: number;
};

export type FreeInviteRedemption = {
  redemption_id: string;
  invite_id: string;
  email: string;
  role: FreeInviteRole;
  duration_months: number | null;
  is_lifetime: boolean;
  state: string;
  setup_session_id: string | null;
  setup_session_expires_at: string | null;
  payment_method_id: string | null;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  auth_user_id: string | null;
  code_generation: number;
  failure_code: string | null;
  coupon_id: string | null;
  price_id: string | null;
  monthly_price_cents: number;
  comp_started_at: string | null;
  comp_ends_at: string | null;
  early_end_at: string | null;
  early_end_notice_end_at?: string | null;
  early_end_notice_sent_at?: string | null;
  user_cancel_requested_at?: string | null;
  user_cancel_confirmed_at?: string | null;
  effective_comp_ends_at?: string | null;
  first_charge_at: string | null;
  first_charge_amount_cents: number | null;
  first_charge_currency: string | null;
  first_charge_source_id: string | null;
};

type FreeInviteBilling = {
  id: string;
  email: string;
  role: FreeInviteRole;
  duration_months: number | null;
  is_lifetime: boolean;
  status: string;
  redeemed_by: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  stripe_coupon_id?: string | null;
  coupon_id?: string | null;
  price_id?: string | null;
  stripe_price_id?: string | null;
  monthly_price_cents: number;
  comp_started_at: string | null;
  comp_ends_at: string | null;
  early_end_at: string | null;
  early_end_requested_at?: string | null;
  early_end_notice_end_at?: string | null;
  early_end_notice_sent_at?: string | null;
  early_end_schedule_id?: string | null;
  user_cancel_requested_at?: string | null;
  effective_comp_ends_at?: string | null;
  stripe_schedule_id?: string | null;
  prior_customer_id?: string | null;
  prior_subscription_id?: string | null;
  prior_payment_method_id?: string | null;
  payment_method_id?: string | null;
  setup_customer_id?: string | null;
  grant_kind?: "signup" | "existing";
  livemode?: boolean;
};

type FreeInviteExistingSetup = {
  redemption_id: string | null;
  invite_id: string;
  auth_user_id: string;
  email: string;
  role: FreeInviteRole;
  duration_months: number | null;
  is_lifetime: boolean;
  state: string;
  setup_session_id: string | null;
  setup_session_expires_at: string | null;
  stripe_customer_id: string | null;
  price_id: string | null;
  coupon_id: string | null;
  monthly_price_cents: number;
  setup_attempt_generation: number;
  payment_method_id?: string | null;
};

type FreeInviteOutboxRow = {
  outbox_id: string;
  lease_token: string;
  invite_id: string;
  user_id: string;
  kind: string;
  email: string;
  locale?: "en" | "es" | null;
  role: FreeInviteRole;
  duration_months: number | null;
  is_lifetime: boolean;
  comp_ends_at: string | null;
  early_end_at: string | null;
  early_end_requested_at?: string | null;
  early_end_notice_end_at?: string | null;
  notice_end_at?: string | null;
  first_charge_at: string | null;
  first_charge_amount_cents: number | null;
  first_charge_currency: string | null;
  first_charge_source_id?: string | null;
  monthly_price_cents: number;
  payload?: Record<string, unknown> | null;
};

type FreeInviteFirstChargeCandidate = {
  invite_id: string;
  user_id: string;
  email: string;
  role: FreeInviteRole;
  duration_months: number | null;
  is_lifetime: boolean;
  stripe_customer_id: string;
  stripe_subscription_id: string;
  stripe_schedule_id: string;
  stripe_coupon_id: string;
  stripe_price_id: string;
  stripe_livemode: boolean;
  comp_ends_at: string;
  early_end_at: string | null;
  early_end_schedule_id?: string | null;
};

export type FreeInviteLifecycleResult =
  | { ok: true }
  | { ok: false; error: string };

function one<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

export function freeInviteRoleMatchesTier(
  role: FreeInviteCompMarker["role"],
  tier: FreeInvitePlatformTier,
) {
  return ROLE_TO_TIER[role] === tier;
}

export function freeInviteDurationMatches(
  invite: Pick<FreeInviteCompMarker, "duration_months" | "is_lifetime">,
  metadataDuration: string | undefined,
) {
  if (invite.is_lifetime) return metadataDuration === "lifetime";
  return invite.duration_months != null && metadataDuration === String(invite.duration_months);
}

export function freeInviteCouponDuration(durationMonths: number | null, isLifetime: boolean) {
  if (isLifetime) {
    if (durationMonths !== null) throw new Error("Lifetime invite duration is invalid.");
    return { duration: "forever" as const };
  }
  if (![1, 3, 6, 12].includes(durationMonths ?? 0)) {
    throw new Error("Time-limited invite duration is invalid.");
  }
  return { duration: "repeating" as const, duration_in_months: durationMonths! };
}

export function normalizeFreeInviteEmail(value: string) {
  return value.trim().toLowerCase();
}

function safeSiteUrl(siteUrl: string) {
  const parsed = new URL(siteUrl);
  if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error("The invitation setup page is unavailable.");
  }
  return parsed;
}

async function loadFreeInviteRedemption(redemptionId: string) {
  const { data, error } = await createAdminClient().rpc("service_get_free_invite_redemption", {
    target_redemption_id: redemptionId,
  });
  if (error) throw new Error("The invitation setup could not be verified.");
  return one(data) as FreeInviteRedemption | null;
}

function tierForRole(role: FreeInviteRole): FreeInvitePlatformTier {
  return ROLE_TO_TIER[role];
}

export function freeInviteSubscriptionMayBeReplaced(status: Stripe.Subscription.Status) {
  return status === "canceled" || status === "incomplete_expired";
}

function configuredPriceTier(priceId: string) {
  const tier = (Object.keys(PRICE_ENV) as FreeInvitePlatformTier[])
    .find((candidate) => process.env[PRICE_ENV[candidate]] === priceId);
  return tier ?? null;
}

function inviteMetadata(input: {
  inviteId: string;
  redemptionId: string;
  role: FreeInviteRole;
  durationMonths: number | null;
}) {
  return {
    kind: "platform_membership",
    free_invite_id: input.inviteId,
    free_invite_redemption_id: input.redemptionId,
    free_invite_role: input.role,
    free_invite_duration: input.durationMonths === null ? "lifetime" : String(input.durationMonths),
    tier: tierForRole(input.role),
    media_plus: "false",
  };
}

export async function createFreeInviteSetupCheckout(input: {
  inviteId: string;
  redemptionId: string;
  email: string;
  priceId: string;
  siteUrl: string;
}): Promise<{ url: string; sessionId: string; expiresAt: string }> {
  const redemption = await loadFreeInviteRedemption(input.redemptionId);
  if (
    !redemption || redemption.invite_id !== input.inviteId || redemption.is_lifetime ||
    !redemption.email || normalizeFreeInviteEmail(redemption.email) !== normalizeFreeInviteEmail(input.email) ||
    redemption.price_id !== input.priceId || !configuredPriceTier(input.priceId) ||
    ![1, 3, 6, 12].includes(redemption.duration_months ?? 0)
  ) throw new Error("The invitation setup could not be verified.");
  if (redemption.setup_session_id) {
    const existing = await getStripe().checkout.sessions.retrieve(redemption.setup_session_id);
    if (
      existing.mode === "setup" && existing.status === "open" && existing.url &&
      existing.metadata?.free_invite_id === input.inviteId &&
      existing.metadata?.free_invite_redemption_id === input.redemptionId
    ) {
      return {
        url: existing.url,
        sessionId: existing.id,
        expiresAt: new Date(existing.expires_at * 1000).toISOString(),
      };
    }
    throw new Error("The invitation setup is already being processed.");
  }

  const root = safeSiteUrl(input.siteUrl);
  const success = new URL("/signup", root);
  success.searchParams.set("invite_checkout", "complete");
  success.searchParams.set("invite_setup_session_id", "{CHECKOUT_SESSION_ID}");
  const successUrl = success.toString().replace(
    "invite_setup_session_id=%7BCHECKOUT_SESSION_ID%7D",
    "invite_setup_session_id={CHECKOUT_SESSION_ID}",
  );
  const cancel = new URL("/signup", root);
  cancel.searchParams.set("invite_checkout", "cancelled");
  const session = await getStripe().checkout.sessions.create({
    mode: "setup",
    payment_method_types: ["card"],
    customer_creation: "always",
    customer_email: normalizeFreeInviteEmail(input.email),
    client_reference_id: input.redemptionId,
    metadata: {
      kind: "free_invite_setup",
      free_invite_id: input.inviteId,
      free_invite_redemption_id: input.redemptionId,
    },
    setup_intent_data: {
      metadata: {
        kind: "free_invite_setup",
        free_invite_id: input.inviteId,
        free_invite_redemption_id: input.redemptionId,
      },
    },
    success_url: successUrl,
    cancel_url: cancel.toString(),
  }, {
    idempotencyKey: `gymx2-free-invite-setup-${input.redemptionId}`,
  });
  if (!session.url) throw new Error("Stripe did not return an invitation setup page.");
  const { data, error } = await createAdminClient().rpc("service_attach_free_invite_setup_session", {
    target_redemption_id: input.redemptionId,
    target_session_id: session.id,
    target_expires_at: new Date(session.expires_at * 1000).toISOString(),
  });
  if (error || data !== true) throw new Error("The invitation setup could not be saved.");
  return {
    url: session.url,
    sessionId: session.id,
    expiresAt: new Date(session.expires_at * 1000).toISOString(),
  };
}

export async function completeFreeInviteSetupCheckout(input: {
  redemptionId: string;
  sessionId: string;
  email: string;
}): Promise<FreeInviteLifecycleResult> {
  try {
    const redemption = await loadFreeInviteRedemption(input.redemptionId);
    if (
      !redemption || redemption.is_lifetime || redemption.setup_session_id !== input.sessionId ||
      normalizeFreeInviteEmail(redemption.email) !== normalizeFreeInviteEmail(input.email)
    ) return { ok: false, error: "invite_setup_invalid" };

    const stripe = getStripe();
    const session = await stripe.checkout.sessions.retrieve(input.sessionId, { expand: ["setup_intent"] });
    const sessionEmail = session.customer_details?.email ?? session.customer_email ?? "";
    const customerId = typeof session.customer === "string" ? session.customer : session.customer?.id;
    const setupIntentRef = session.setup_intent;
    const setupIntent = typeof setupIntentRef === "string"
      ? await stripe.setupIntents.retrieve(setupIntentRef)
      : setupIntentRef;
    const paymentMethodRef = setupIntent?.payment_method;
    const paymentMethodId = typeof paymentMethodRef === "string" ? paymentMethodRef : paymentMethodRef?.id;
    if (
      session.mode !== "setup" || session.status !== "complete" ||
      session.metadata?.kind !== "free_invite_setup" ||
      session.metadata.free_invite_redemption_id !== input.redemptionId ||
      session.metadata.free_invite_id !== redemption.invite_id ||
      session.client_reference_id !== input.redemptionId ||
      !customerId || !setupIntent || setupIntent.status !== "succeeded" ||
      setupIntent.usage !== "off_session" ||
      setupIntent.metadata?.free_invite_redemption_id !== input.redemptionId ||
      normalizeFreeInviteEmail(sessionEmail) !== normalizeFreeInviteEmail(redemption.email) ||
      !paymentMethodId
    ) return { ok: false, error: "invite_setup_invalid" };
    const paymentMethod = typeof paymentMethodRef === "string"
      ? await stripe.paymentMethods.retrieve(paymentMethodRef)
      : paymentMethodRef;
    const paymentMethodCustomer = paymentMethod?.customer;
    const paymentMethodCustomerId = typeof paymentMethodCustomer === "string"
      ? paymentMethodCustomer
      : paymentMethodCustomer?.id;
    if (
      !paymentMethod || paymentMethod.type !== "card" ||
      paymentMethodCustomerId !== customerId
    ) return { ok: false, error: "invite_setup_invalid" };

    const { data, error } = await createAdminClient().rpc("service_mark_free_invite_payment_ready", {
      target_redemption_id: input.redemptionId,
      target_payment_method_id: paymentMethodId,
      target_customer_id: customerId,
    });
    if (error || data !== true) return { ok: false, error: "invite_setup_unavailable" };
    return { ok: true };
  } catch {
    return { ok: false, error: "invite_setup_unavailable" };
  }
}

export async function getFreeInviteSetupContext(input: {
  redemptionId: string;
  sessionId?: string | null;
}): Promise<{
  email: string;
  role: FreeInviteRole;
  duration: number | "lifetime";
  requiresCard: true;
  checkoutUrl: string | null;
  paymentReady: boolean;
} | null> {
  const redemption = await loadFreeInviteRedemption(input.redemptionId);
  if (
    !redemption || redemption.is_lifetime || !redemption.email ||
    ![1, 3, 6, 12].includes(redemption.duration_months ?? 0) ||
    !redemption.setup_session_id ||
    (input.sessionId && input.sessionId !== redemption.setup_session_id)
  ) return null;

  const stripe = getStripe();
  const session = await stripe.checkout.sessions.retrieve(redemption.setup_session_id);
  if (
    session.mode !== "setup" ||
    session.metadata?.kind !== "free_invite_setup" ||
    session.metadata.free_invite_redemption_id !== redemption.redemption_id ||
    session.metadata.free_invite_id !== redemption.invite_id ||
    session.client_reference_id !== redemption.redemption_id
  ) return null;
  let paymentReady = ["payment_ready", "account_created", "active_comp"].includes(redemption.state);
  if (session.status === "complete") {
    const result = await completeFreeInviteSetupCheckout({
      redemptionId: redemption.redemption_id,
      sessionId: session.id,
      email: redemption.email,
    });
    if (!result.ok) return null;
    paymentReady = true;
  }
  return {
    email: redemption.email,
    role: redemption.role,
    duration: redemption.duration_months ?? "lifetime",
    requiresCard: true,
    checkoutUrl: session.status === "open" ? session.url : null,
    paymentReady,
  };
}

async function loadPendingFreeInviteExistingSetup(userId: string) {
  const { data, error } = await createAdminClient().rpc("service_get_pending_free_invite_existing", {
    target_user_id: userId,
  });
  if (error) throw new Error("The pending Free Invite could not be loaded.");
  const setup = one(data) as FreeInviteExistingSetup | null;
  if (
    !setup || setup.auth_user_id !== userId || !setup.invite_id ||
    !setup.email || setup.is_lifetime || ![1, 3, 6, 12].includes(setup.duration_months ?? 0) ||
    !setup.role || !Number.isSafeInteger(setup.setup_attempt_generation) || setup.setup_attempt_generation < 1
  ) return null;
  // An accepted existing-account invite is durable before a redemption exists. The first
  // authenticated setup attempt creates that redemption through the locked prepare RPC below.
  // Any state that depends on a session or saved payment method still requires the binding.
  if (!setup.redemption_id && (
    setup.state !== "reserved" || setup.setup_session_id || setup.payment_method_id
  )) return null;
  return setup;
}

export async function getPendingFreeInviteExistingSetupState(userId: string) {
  try {
    const setup = await loadPendingFreeInviteExistingSetup(userId);
    if (!setup) return null;
    return {
      inviteId: setup.invite_id,
      role: setup.role,
      durationMonths: setup.duration_months!,
      monthlyPriceCents: setup.monthly_price_cents,
      ready: setup.state === "payment_ready" || Boolean(setup.payment_method_id),
      hasOpenSetup: Boolean(setup.setup_session_id && setup.setup_session_expires_at &&
        Date.parse(setup.setup_session_expires_at) > Date.now()),
    };
  } catch {
    return null;
  }
}

export async function createFreeInviteExistingSetupCheckout(input: {
  userId: string;
  consent: boolean;
  returnTo: "membership" | "join";
}): Promise<FreeInviteLifecycleResult & { url?: string }> {
  if (!input.consent) return { ok: false, error: "invite_setup_consent_required" };
  try {
    let setup = await loadPendingFreeInviteExistingSetup(input.userId);
    if (!setup) return { ok: false, error: "invite_setup_unavailable" };
    const expectedInviteId = setup.invite_id;
    if (setup.state === "payment_ready" || setup.payment_method_id) {
      if (!setup.redemption_id) return { ok: false, error: "invite_setup_unavailable" };
      const result = await applyFreeInviteCompToExisting({ inviteId: setup.invite_id, userId: input.userId });
      return result.ok ? result : { ok: false, error: result.error };
    }
    if (setup.setup_session_id) {
      if (!setup.redemption_id) return { ok: false, error: "invite_setup_unavailable" };
      const current = await getStripe().checkout.sessions.retrieve(setup.setup_session_id);
      const sessionCustomerId = stripeId(current.customer);
      const isExpired = current.status === "expired" &&
        current.metadata?.kind === "free_invite_existing_setup" &&
        current.metadata.free_invite_id === setup.invite_id &&
        current.metadata.free_invite_redemption_id === setup.redemption_id &&
        current.metadata.member_id === input.userId &&
        current.metadata.setup_session_id === setup.setup_session_id &&
        current.client_reference_id === setup.redemption_id &&
        current.livemode === !isStripeTestMode() &&
        sessionCustomerId === setup.stripe_customer_id;
      if (!isExpired && current.status === "open" && current.url &&
        current.mode === "setup" && current.metadata?.kind === "free_invite_existing_setup" &&
        current.metadata.free_invite_id === setup.invite_id &&
        current.metadata.free_invite_redemption_id === setup.redemption_id &&
        current.metadata.member_id === input.userId &&
        current.metadata.setup_session_id === setup.setup_session_id &&
        current.client_reference_id === setup.redemption_id &&
        current.livemode === !isStripeTestMode() && sessionCustomerId === setup.stripe_customer_id) {
        return { ok: true, url: current.url };
      }
      if (current.status === "complete") {
        // The user may reach Membership again without Stripe's return query. Re-run the same
        // bound session/SetupIntent verifier and provisioning path instead of leaving them
        // stuck on a completed Checkout forever.
        return completeFreeInviteExistingSetup({ userId: input.userId, sessionId: setup.setup_session_id });
      }
      if (!isExpired) return { ok: false, error: "invite_setup_pending" };
      const { data: rotated, error: rotateError } = await createAdminClient().rpc(
        "service_prepare_free_invite_existing_setup",
        {
          target_invite_id: setup.invite_id,
          target_user_id: input.userId,
          target_expired_session_id: setup.setup_session_id,
        },
      );
      if (rotateError) return { ok: false, error: "invite_setup_unavailable" };
      setup = one(rotated) as FreeInviteExistingSetup | null;
      if (!setup || !setup.redemption_id || setup.auth_user_id !== input.userId || setup.invite_id !== expectedInviteId) {
        return { ok: false, error: "invite_setup_unavailable" };
      }
    } else {
      const { data: prepared, error: prepareError } = await createAdminClient().rpc(
        "service_prepare_free_invite_existing_setup",
        { target_invite_id: setup.invite_id, target_user_id: input.userId, target_expired_session_id: null },
      );
      if (prepareError) return { ok: false, error: "invite_setup_unavailable" };
      setup = one(prepared) as FreeInviteExistingSetup | null;
      if (!setup || !setup.redemption_id || setup.auth_user_id !== input.userId || setup.invite_id !== expectedInviteId) {
        return { ok: false, error: "invite_setup_unavailable" };
      }
    }
    const { data: consented, error: consentError } = await createAdminClient().rpc(
      "service_confirm_free_invite_existing_setup_consent",
      {
        target_invite_id: setup.invite_id,
        target_user_id: input.userId,
        target_redemption_id: setup.redemption_id,
      },
    );
    if (consentError || consented !== true) return { ok: false, error: "invite_setup_unavailable" };

    const stripe = getStripe();
    let customerId = setup.stripe_customer_id;
    if (!customerId) {
      const query = `metadata['kind']:'gymx2_free_invite' AND metadata['free_invite_id']:'${setup.invite_id}' AND metadata['member_id']:'${input.userId}'`;
      const matches = await stripe.customers.search({ query, limit: 5 });
      const existing = matches.data.find((customer) =>
        customer.metadata.kind === "gymx2_free_invite" &&
        customer.metadata.free_invite_id === setup!.invite_id &&
        customer.metadata.member_id === input.userId &&
        normalizeFreeInviteEmail(customer.email ?? "") === normalizeFreeInviteEmail(setup!.email),
      );
      if (existing) customerId = existing.id;
      else {
        const created = await stripe.customers.create({
          email: normalizeFreeInviteEmail(setup.email),
          metadata: {
            kind: "gymx2_free_invite",
            free_invite_id: setup.invite_id,
            member_id: input.userId,
          },
        }, { idempotencyKey: `gymx2-free-invite-customer:${setup.invite_id}` });
        customerId = created.id;
      }
    }
    const customer = await stripe.customers.retrieve(customerId);
    if ((customer as Stripe.DeletedCustomer).deleted ||
      normalizeFreeInviteEmail((customer as Stripe.Customer).email ?? "") !== normalizeFreeInviteEmail(setup.email)) {
      return { ok: false, error: "invite_setup_unavailable" };
    }
    const site = safeSiteUrl(getSiteUrl());
    // Key the return route to the durable grant role so retries from either billing page
    // replay identical Stripe parameters for this redemption/generation.
    const returnPath = setup.role === "member" ? "/membership" : "/join";
    const success = new URL(returnPath, site);
    success.searchParams.set("free_invite_setup_session_id", "{CHECKOUT_SESSION_ID}");
    const successUrl = success.toString().replace(
      "free_invite_setup_session_id=%7BCHECKOUT_SESSION_ID%7D",
      "free_invite_setup_session_id={CHECKOUT_SESSION_ID}",
    );
    const cancel = new URL(returnPath, site);
    cancel.searchParams.set("free_invite_setup", "cancelled");
    const metadata = {
      kind: "free_invite_existing_setup",
      free_invite_id: setup.invite_id,
      free_invite_redemption_id: setup.redemption_id,
      member_id: input.userId,
    };
    const session = await stripe.checkout.sessions.create({
      mode: "setup",
      payment_method_types: ["card"],
      customer: customerId,
      client_reference_id: setup.redemption_id,
      metadata,
      setup_intent_data: { metadata },
      success_url: successUrl,
      cancel_url: cancel.toString(),
    }, { idempotencyKey: `gymx2-free-invite-existing-setup:${setup.redemption_id}:${setup.setup_attempt_generation}` });
    if (!session.url) return { ok: false, error: "invite_setup_unavailable" };
    const withSessionId = await stripe.checkout.sessions.update(session.id, {
      metadata: { ...metadata, setup_session_id: session.id },
    });
    const setupIntentId = stripeId(withSessionId.setup_intent);
    if (!setupIntentId) return { ok: false, error: "invite_setup_unavailable" };
    const withSetupIntentSession = await stripe.setupIntents.update(setupIntentId, {
      metadata: { ...metadata, setup_session_id: session.id },
    });
    if (withSessionId.metadata?.setup_session_id !== session.id ||
      withSessionId.metadata?.free_invite_id !== setup.invite_id ||
      withSessionId.metadata?.free_invite_redemption_id !== setup.redemption_id ||
      withSessionId.metadata?.member_id !== input.userId ||
      withSetupIntentSession.metadata?.setup_session_id !== session.id ||
      withSetupIntentSession.metadata?.free_invite_id !== setup.invite_id ||
      withSetupIntentSession.metadata?.free_invite_redemption_id !== setup.redemption_id ||
      withSetupIntentSession.metadata?.member_id !== input.userId) return { ok: false, error: "invite_setup_unavailable" };
    const { data: attached, error: attachError } = await createAdminClient().rpc(
      "service_attach_free_invite_existing_setup_session",
      {
        target_invite_id: setup.invite_id,
        target_user_id: input.userId,
        target_redemption_id: setup.redemption_id,
        target_session_id: session.id,
        target_expires_at: new Date(session.expires_at * 1000).toISOString(),
        target_customer_id: customerId,
      },
    );
    if (attachError || attached !== true) return { ok: false, error: "invite_setup_unavailable" };
    return { ok: true, url: session.url };
  } catch {
    return { ok: false, error: "invite_setup_unavailable" };
  }
}

export async function completeFreeInviteExistingSetup(input: {
  userId: string;
  sessionId: string;
}) : Promise<FreeInviteLifecycleResult> {
  try {
    const setup = await loadPendingFreeInviteExistingSetup(input.userId);
    if (!setup || !setup.redemption_id || setup.setup_session_id !== input.sessionId || !setup.stripe_customer_id) {
      return { ok: false, error: "invite_setup_invalid" };
    }
    if (setup.payment_method_id && setup.state === "payment_ready") {
      return applyFreeInviteCompToExisting({ inviteId: setup.invite_id, userId: input.userId });
    }
    const stripe = getStripe();
    const session = await stripe.checkout.sessions.retrieve(input.sessionId, { expand: ["setup_intent"] });
    const customerId = typeof session.customer === "string" ? session.customer : session.customer?.id;
    const setupIntentRef = session.setup_intent;
    const setupIntent = typeof setupIntentRef === "string"
      ? await stripe.setupIntents.retrieve(setupIntentRef)
      : setupIntentRef;
    const paymentMethodRef = setupIntent?.payment_method;
    const paymentMethodId = typeof paymentMethodRef === "string" ? paymentMethodRef : paymentMethodRef?.id;
    const sessionEmail = session.customer_details?.email ?? session.customer_email ?? "";
    if (
      session.mode !== "setup" || session.status !== "complete" ||
      session.livemode !== !isStripeTestMode() ||
      session.metadata?.kind !== "free_invite_existing_setup" ||
      session.metadata.free_invite_id !== setup.invite_id ||
      session.metadata.free_invite_redemption_id !== setup.redemption_id ||
      session.metadata.member_id !== input.userId ||
      session.metadata.setup_session_id !== session.id ||
      session.client_reference_id !== setup.redemption_id ||
      customerId !== setup.stripe_customer_id ||
      normalizeFreeInviteEmail(sessionEmail) !== normalizeFreeInviteEmail(setup.email) ||
      !setupIntent || setupIntent.status !== "succeeded" ||
      setupIntent.usage !== "off_session" ||
      setupIntent.metadata?.kind !== "free_invite_existing_setup" ||
      setupIntent.metadata.free_invite_id !== setup.invite_id ||
      setupIntent.metadata.free_invite_redemption_id !== setup.redemption_id ||
      setupIntent.metadata.member_id !== input.userId ||
      setupIntent.metadata.setup_session_id !== session.id ||
      setupIntent.livemode !== !isStripeTestMode() || !paymentMethodId
    ) return { ok: false, error: "invite_setup_invalid" };
    const paymentMethod = typeof paymentMethodRef === "string"
      ? await stripe.paymentMethods.retrieve(paymentMethodRef)
      : paymentMethodRef;
    if (paymentMethod?.type !== "card" || stripeId(paymentMethod.customer) !== customerId) {
      return { ok: false, error: "invite_setup_invalid" };
    }
    const { data: saved, error: saveError } = await createAdminClient().rpc(
      "service_mark_free_invite_existing_payment_ready",
      {
        target_invite_id: setup.invite_id,
        target_user_id: input.userId,
        target_redemption_id: setup.redemption_id,
        target_payment_method_id: paymentMethodId,
        target_customer_id: customerId,
      },
    );
    if (saveError || saved !== true) return { ok: false, error: "invite_setup_unavailable" };
    await stripe.customers.update(customerId, {
      invoice_settings: { default_payment_method: paymentMethodId },
    }, { idempotencyKey: `gymx2-free-invite-existing-default-pm:${setup.invite_id}:${paymentMethodId}` });
    const billing = await loadFreeInviteForBilling(setup.invite_id, input.userId);
    if (billing?.stripe_subscription_id) {
      const current = await stripe.subscriptions.retrieve(billing.stripe_subscription_id);
      if (current.status === "active" && current.metadata?.member_id === input.userId) {
        await stripe.subscriptions.update(current.id, { default_payment_method: paymentMethodId }, {
          idempotencyKey: `gymx2-free-invite-existing-sub-pm:${setup.invite_id}:${paymentMethodId}`,
        });
      }
    }
    return applyFreeInviteCompToExisting({ inviteId: setup.invite_id, userId: input.userId });
  } catch {
    return { ok: false, error: "invite_setup_unavailable" };
  }
}

export async function createFreeInviteCoupon(input: {
  inviteId: string;
  role: FreeInviteRole;
  durationMonths: number | null | "lifetime";
  priceId: string;
}) {
  if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(input.inviteId)) {
    throw new Error("Invite identity is invalid.");
  }
  const isLifetime = input.durationMonths === null || input.durationMonths === "lifetime";
  const durationMonths: number | null = typeof input.durationMonths === "number"
    ? input.durationMonths
    : null;
  const tier = ROLE_TO_TIER[input.role];
  if (!tier) throw new Error("Invite role is invalid.");
  const duration = freeInviteCouponDuration(durationMonths, isLifetime);
  const expectedPriceId = process.env[PRICE_ENV[tier]];
  if (!expectedPriceId || input.priceId !== expectedPriceId || !/^price_[A-Za-z0-9]+$/.test(input.priceId)) {
    throw new Error("The configured platform price could not be verified.");
  }

  const stripe = getStripe();
  let price: Stripe.Price;
  try {
    price = await stripe.prices.retrieve(input.priceId, { expand: ["product"] });
  } catch {
    throw new Error("The configured platform price could not be verified.");
  }
  const plan = platformPlan(tier);
  const product = price.product;
  const productId = typeof product === "string" ? product : product?.id;
  if (
    !price.active || price.id !== input.priceId || price.currency !== "usd" ||
    price.unit_amount !== plan.priceCents || price.recurring?.interval !== "month" ||
    price.recurring.interval_count !== 1 || !productId ||
    (typeof product !== "string" && (product.deleted || !product.active))
  ) {
    throw new Error("The configured platform price could not be verified.");
  }

  const coupon = await stripe.coupons.create({
    percent_off: 100,
    ...duration,
    applies_to: { products: [productId] },
    name: `GYMX2 Free Invite (${isLifetime ? "Lifetime" : `${durationMonths} months`})`,
    metadata: {
      kind: "gymx2_free_invite",
      free_invite_id: input.inviteId,
      free_invite_role: input.role,
      free_invite_duration: isLifetime ? "lifetime" : String(durationMonths),
    },
  }, {
    idempotencyKey: `gymx2-free-invite-${input.inviteId}-${isLifetime ? "lifetime" : `${durationMonths}m`}`,
  });
  const { data, error } = await createAdminClient().rpc("service_attach_free_invite_coupon", {
    target_invite_id: input.inviteId,
    target_coupon_id: coupon.id,
    target_price_id: input.priceId,
    target_monthly_price_cents: plan.priceCents,
  });
  if (error || data !== true) throw new Error("Free invite coupon could not be linked to its invite.");
  return { couponId: coupon.id };
}

async function verifiedPlanPrice(tier: FreeInvitePlatformTier, priceId: string) {
  if (process.env[PRICE_ENV[tier]] !== priceId || !/^price_[A-Za-z0-9]+$/.test(priceId)) {
    throw new Error("The configured platform price could not be verified.");
  }
  const price = await getStripe().prices.retrieve(priceId, { expand: ["product"] });
  const product = price.product;
  const productId = typeof product === "string" ? product : product?.id;
  if (
    !price.active || price.id !== priceId || price.currency !== "usd" ||
    price.unit_amount !== platformPlan(tier).priceCents ||
    price.recurring?.interval !== "month" || price.recurring.interval_count !== 1 ||
    !productId || (typeof product !== "string" && (product.deleted || !product.active))
  ) throw new Error("The configured platform price could not be verified.");
  return { price, productId };
}

function stripeId(value: string | { id: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id ?? null;
}

function stripeDiscountCouponId(value: string | Stripe.Discount) {
  if (typeof value === "string") return null;
  return value.source?.type === "coupon" ? stripeId(value.source.coupon) : null;
}

function existingItemDiscountParams(item: Stripe.SubscriptionItem) {
  const discounts = item.discounts ?? [];
  if (discounts.length === 0) return "" as const;
  return discounts.map((discount) => ({ discount: typeof discount === "string" ? discount : discount.id }));
}

export function assertFreeInviteCompSubscription(input: {
  subscription: Stripe.Subscription;
  memberId: string;
  inviteId: string;
  role: FreeInviteRole;
  isNewSignup: boolean;
  couponId: string;
}) {
  const metadata = input.subscription.metadata ?? {};
  if (
    metadata.kind !== "platform_membership" || metadata.member_id !== input.memberId ||
    (input.isNewSignup && metadata.free_invite_id !== input.inviteId) ||
    (!input.isNewSignup && metadata.free_invite_id && metadata.free_invite_id !== input.inviteId)
  ) throw new Error("The platform subscription could not be verified for this invite.");
  if (input.subscription.status !== "active") {
    throw new Error("The platform subscription is not ready for a comp.");
  }
  const items = input.subscription.items.data;
  const targetTier = tierForRole(input.role);
  const targetPriceId = process.env[PRICE_ENV[targetTier]];
  if (!targetPriceId) throw new Error("The platform plan is not configured.");
  const allTierPriceIds = (Object.keys(PRICE_ENV) as FreeInvitePlatformTier[])
    .map((tier) => process.env[PRICE_ENV[tier]])
    .filter((id): id is string => Boolean(id));
  const base = items.find((item) => allTierPriceIds.includes(item.price.id));
  if (!base || (base.quantity ?? 1) !== 1 || items.length > 2) {
    throw new Error("The platform subscription has an unsupported plan item.");
  }
  const sourceTier = configuredPriceTier(base.price.id);
  if (!sourceTier || (sourceTier !== targetTier && targetTier !== "coach_nutritionist")) {
    throw new Error("The platform subscription cannot be changed to this invite plan safely.");
  }
  const mediaPlusPriceId = process.env.STRIPE_PLATFORM_MEDIA_PLUS_PRICE_ID;
  const extras = items.filter((item) => item.id !== base.id);
  if (
    extras.length > 1 || extras.some((item) => !mediaPlusPriceId || item.price.id !== mediaPlusPriceId || (item.quantity ?? 1) !== 1)
  ) throw new Error("The platform subscription has an unsupported add-on.");
  const baseDiscounts = base.discounts ?? [];
  if ((input.subscription.discounts ?? []).length > 0) {
    throw new Error("A platform subscription with a subscription-wide discount cannot be comped safely.");
  }
  // Existing subscriptions keep their current item-scoped discount through the already-paid
  // phase. The future comp phase replaces that item discount with only this invite's coupon.
  // New signup subscriptions are created with this exact coupon before scheduling anything.
  if (input.isNewSignup &&
    (baseDiscounts.length !== 1 || stripeDiscountCouponId(baseDiscounts[0]) !== input.couponId)) {
    throw new Error("The new platform subscription is missing its invite coupon.");
  }
  return { base, extras, tier: targetTier, sourceTier, targetPriceId };
}

export async function proveFreeInviteScheduleOwnership(input: {
  schedule: Stripe.SubscriptionSchedule;
  subscriptionId: string;
  inviteId: string;
  idempotencyKey: string;
  knownScheduleId?: string | null;
  operationStartedAt?: string | null;
}) {
  const schedule = input.schedule;
  if (schedule.subscription !== input.subscriptionId) return null;
  if (input.knownScheduleId && input.knownScheduleId !== schedule.id) return null;
  if (schedule.metadata?.kind === "gymx2_free_invite" && schedule.metadata.free_invite_id === input.inviteId) {
    return schedule;
  }
  if (input.knownScheduleId === schedule.id) return schedule;
  if (schedule.metadata && Object.keys(schedule.metadata).length > 0) return null;
  const operationStarted = input.operationStartedAt ? Date.parse(input.operationStartedAt) : Number.NaN;
  if (!Number.isFinite(operationStarted) || Date.now() - operationStarted > 24 * 60 * 60 * 1000 ||
    operationStarted > Date.now() + 60_000) return null;
  try {
    const replay = await getStripe().subscriptionSchedules.create({ from_subscription: input.subscriptionId }, {
      idempotencyKey: input.idempotencyKey,
    });
    return replay.id === schedule.id && replay.subscription === input.subscriptionId ? replay : null;
  } catch {
    return null;
  }
}

async function reserveFreeInviteScheduleOperation(inviteId: string, userId: string) {
  const { data, error } = await createAdminClient().rpc("service_reserve_free_invite_schedule_operation", {
    target_invite_id: inviteId,
    target_user_id: userId,
  });
  if (error) throw new Error("The Free Invite schedule operation could not be reserved.");
  const operation = one(data) as {
    invite_id?: string;
    user_id?: string;
    operation_key?: string;
    operation_started_at?: string;
    schedule_id?: string | null;
  } | null;
  const expectedKey = `gymx2-free-invite-schedule:${inviteId}`;
  if (!operation || operation.invite_id !== inviteId || operation.user_id !== userId ||
    operation.operation_key !== expectedKey || !operation.operation_started_at ||
    !Number.isFinite(Date.parse(operation.operation_started_at))) {
    throw new Error("The Free Invite schedule operation could not be verified.");
  }
  return operation as {
    invite_id: string;
    user_id: string;
    operation_key: string;
    operation_started_at: string;
    schedule_id: string | null;
  };
}

async function attachFreeInviteScheduleOperation(input: {
  inviteId: string;
  userId: string;
  operationKey: string;
  scheduleId: string;
}) {
  const { data, error } = await createAdminClient().rpc("service_attach_free_invite_schedule_operation", {
    target_invite_id: input.inviteId,
    target_user_id: input.userId,
    target_operation_key: input.operationKey,
    target_schedule_id: input.scheduleId,
  });
  if (error || data !== true) throw new Error("The Free Invite schedule identity could not be saved.");
}

export type FreeInviteCompSchedule = {
  scheduleId: string;
  compStartedAt: string;
  compEndsAt: string;
  firstChargeAt: string | null;
  firstChargeAmountCents: number | null;
  currency: "usd" | null;
};

async function createOrUpdateTimedCompSchedule(input: {
  inviteId: string;
  redemptionId?: string;
  userId: string;
  subscription: Stripe.Subscription;
  couponId: string;
  role: FreeInviteRole;
  durationMonths: number;
  isNewSignup: boolean;
  existingPhaseStart?: number;
}) : Promise<FreeInviteCompSchedule> {
  if (![1, 3, 6, 12].includes(input.durationMonths)) throw new Error("Free invite duration is invalid.");
  const validated = assertFreeInviteCompSubscription({
    subscription: input.subscription,
    memberId: input.userId,
    inviteId: input.inviteId,
    role: input.role,
    isNewSignup: input.isNewSignup,
    couponId: input.couponId,
  });
  const basePriceId = process.env[PRICE_ENV[validated.tier]];
  if (!basePriceId) throw new Error("The platform plan is not configured.");
  const { price } = await verifiedPlanPrice(validated.tier, basePriceId);
  const coupon = await getStripe().coupons.retrieve(input.couponId);
  const product = price.product;
  const productId = typeof product === "string" ? product : product.id;
  const couponProductIds = coupon.applies_to?.products ?? [];
  if (
    coupon.deleted || !coupon.valid || coupon.percent_off !== 100 ||
    coupon.metadata?.kind !== "gymx2_free_invite" || coupon.metadata?.free_invite_id !== input.inviteId ||
    coupon.metadata?.free_invite_role !== input.role ||
    coupon.metadata?.free_invite_duration !== String(input.durationMonths) ||
    coupon.duration !== "repeating" || coupon.duration_in_months !== input.durationMonths ||
    couponProductIds.length !== 1 || couponProductIds[0] !== productId
  ) throw new Error("The free invite coupon does not match the base plan.");

  const stripe = getStripe();
  const operation = await reserveFreeInviteScheduleOperation(input.inviteId, input.userId);
  const existingScheduleId = stripeId(input.subscription.schedule);
  let schedule: Stripe.SubscriptionSchedule;
  const candidateScheduleId = existingScheduleId ?? operation.schedule_id;
  if (candidateScheduleId) {
    const existing = await stripe.subscriptionSchedules.retrieve(candidateScheduleId);
    const owned = await proveFreeInviteScheduleOwnership({
      schedule: existing,
      subscriptionId: input.subscription.id,
      inviteId: input.inviteId,
      idempotencyKey: operation.operation_key,
      knownScheduleId: operation.schedule_id,
      operationStartedAt: operation.operation_started_at,
    });
    if (!owned) throw new Error("The platform subscription schedule ownership could not be proven.");
    schedule = owned;
  } else {
    // Stripe prohibits combining `from_subscription` with phase or metadata parameters.
    // Create the schedule in its default migrated state, then update it in the next call.
    schedule = await stripe.subscriptionSchedules.create({
      from_subscription: input.subscription.id,
    }, {
      idempotencyKey: operation.operation_key,
    });
    await attachFreeInviteScheduleOperation({
      inviteId: input.inviteId,
      userId: input.userId,
      operationKey: operation.operation_key,
      scheduleId: schedule.id,
    });
  }
  if (schedule.id !== operation.schedule_id) {
    await attachFreeInviteScheduleOperation({
      inviteId: input.inviteId,
      userId: input.userId,
      operationKey: operation.operation_key,
      scheduleId: schedule.id,
    });
  }

  const currentStart = input.existingPhaseStart ?? schedule.current_phase?.start_date ?? validated.base.current_period_start;
  const currentEnd = input.isNewSignup
    ? null
    : schedule.current_phase?.end_date ?? validated.base.current_period_end;
  if (!Number.isSafeInteger(currentStart) || (currentEnd != null && currentEnd <= currentStart)) {
    throw new Error("The platform billing period could not be verified.");
  }
  const phaseItems = (couponForBase: boolean, currentTier = false) => validated.base && validated.extras
    ? [
        {
          price: currentTier ? validated.base.price.id : basePriceId,
          quantity: 1,
          discounts: couponForBase
            ? [{ coupon: input.couponId }]
            : currentTier
              ? existingItemDiscountParams(validated.base)
              : "" as const,
        },
        ...validated.extras.map((item) => ({
          price: item.price.id,
          quantity: item.quantity ?? 1,
          discounts: existingItemDiscountParams(item),
        })),
      ]
    : [];
  const standardPhase = {
    duration: { interval: "month" as const, interval_count: 1 },
    items: phaseItems(false),
    discounts: "" as const,
    billing_cycle_anchor: "phase_start" as const,
    proration_behavior: "none" as const,
    metadata: inviteMetadata({
      inviteId: input.inviteId,
      redemptionId: input.redemptionId ?? "",
      role: input.role,
      durationMonths: input.durationMonths,
    }),
  };

  const phases: Stripe.SubscriptionScheduleUpdateParams.Phase[] = input.isNewSignup
    ? [
        {
          start_date: currentStart,
          duration: { interval: "month", interval_count: input.durationMonths },
          items: phaseItems(true),
          discounts: "",
          proration_behavior: "none",
          metadata: inviteMetadata({
            inviteId: input.inviteId,
            redemptionId: input.redemptionId ?? "",
            role: input.role,
            durationMonths: input.durationMonths,
          }),
        },
        standardPhase,
      ]
    : [
        {
          start_date: currentStart,
          end_date: currentEnd!,
          items: phaseItems(false, true),
          discounts: "",
          proration_behavior: "none",
        },
        {
          duration: { interval: "month", interval_count: input.durationMonths },
          items: phaseItems(true),
          discounts: "",
          proration_behavior: "none",
          metadata: inviteMetadata({
            inviteId: input.inviteId,
            redemptionId: input.redemptionId ?? "",
            role: input.role,
            durationMonths: input.durationMonths,
          }),
        },
        standardPhase,
      ];

  // The Stripe phase update is atomic. If it succeeded and a later sync/database write failed,
  // reuse the verified phases on retry instead of restarting the promised comp duration.
  const updated = hasConfirmedFreeInviteTimedSchedule(schedule, input.inviteId, basePriceId, input.couponId)
    ? schedule
    : await stripe.subscriptionSchedules.update(schedule.id, {
        end_behavior: "release",
        proration_behavior: "none",
        metadata: {
          kind: "gymx2_free_invite",
          free_invite_id: input.inviteId,
          free_invite_redemption_id: input.redemptionId ?? "",
        schedule_operation_key: operation.operation_key,
        },
        phases,
      }, {
      idempotencyKey: `${operation.operation_key}:phases`,
      });
  const compPhase = updated.phases.find((phase) =>
    phase.items.some((item) => item.price === basePriceId && Array.isArray(item.discounts) && item.discounts.some((discount) =>
      scheduleDiscountHasCoupon(discount, input.couponId)
    )),
  );
  const firstPaidPhase = compPhase && updated.phases.find((phase) =>
    phase.start_date === compPhase.end_date &&
    phase.items.some((item) => item.price === basePriceId) &&
    !phase.items.some((item) => item.price === basePriceId && Array.isArray(item.discounts) && item.discounts.some((discount) =>
      scheduleDiscountHasCoupon(discount, input.couponId)
    )),
  );
  if (!compPhase?.start_date || !compPhase.end_date || !firstPaidPhase?.start_date || !price.unit_amount) {
    throw new Error("Stripe did not confirm the comp and first-charge schedule.");
  }
  return {
    scheduleId: updated.id,
    compStartedAt: new Date(compPhase.start_date * 1000).toISOString(),
    compEndsAt: new Date(compPhase.end_date * 1000).toISOString(),
    // Actual invoice amount can change because of customer balance credits. The lifecycle cron
    // records the first positive upcoming invoice once Stripe can verify it.
    firstChargeAt: null,
    firstChargeAmountCents: null,
    currency: null,
  };
}

export function invoiceSubscriptionId(invoice: Stripe.Invoice) {
  const reference = invoice.parent?.subscription_details?.subscription;
  return typeof reference === "string" ? reference : reference?.id ?? null;
}

export function invoiceCustomerId(invoice: Stripe.Invoice) {
  return typeof invoice.customer === "string" ? invoice.customer : invoice.customer?.id ?? null;
}

export function subscriptionCustomerId(subscription: Stripe.Subscription) {
  return typeof subscription.customer === "string" ? subscription.customer : subscription.customer.id;
}

function matchingPlanLine(
  invoice: Stripe.Invoice,
  subscription: Stripe.Subscription,
  item: Stripe.SubscriptionItem,
  lines: Stripe.InvoiceLineItem[],
) {
  if (
    invoice.status !== "paid" || invoiceSubscriptionId(invoice) !== subscription.id ||
    invoiceCustomerId(invoice) !== subscriptionCustomerId(subscription) ||
    invoice.currency !== "usd" || (item.quantity ?? 1) !== 1
  ) return null;
  return lines.find((line) => {
    const details = line.parent?.type === "subscription_item_details"
      ? line.parent.subscription_item_details
      : null;
    return line.quantity === 1 && details?.subscription === subscription.id &&
      details.subscription_item === item.id && line.pricing?.type === "price_details" &&
      line.pricing.price_details?.price === item.price.id &&
      Number.isSafeInteger(line.period.start) && Number.isSafeInteger(line.period.end) &&
      line.period.end > line.period.start;
  }) ?? null;
}

export function isFreeInviteZeroBaseInvoice(
  invoice: Stripe.Invoice,
  subscription: Stripe.Subscription,
  item: Stripe.SubscriptionItem,
) {
  const line = matchingPlanLine(invoice, subscription, item, invoice.lines?.data ?? []);
  return line?.amount === 0 && line.quantity === 1;
}

export function paidFreeInviteBaseLineCents(
  invoice: Stripe.Invoice,
  subscription: Stripe.Subscription,
  item: Stripe.SubscriptionItem,
  lines: Stripe.InvoiceLineItem[] = invoice.lines?.data ?? [],
) {
  const line = matchingPlanLine(invoice, subscription, item, lines);
  if (!line || !Number.isSafeInteger(line.amount) ||
    !Number.isSafeInteger(invoice.amount_paid) || invoice.amount_paid <= 0) return null;
  return netFreeInviteInvoiceLineCents(line);
}

function netFreeInviteInvoiceLineCents(line: Stripe.InvoiceLineItem) {
  if (!Number.isSafeInteger(line.amount)) return null;
  // Prefer Stripe's aggregate pretax credits. They include discounts and credit grants and avoid
  // subtracting the same coupon twice when `discount_amounts` is also present.
  const discountAmounts = line.discount_amounts ?? [];
  const pretaxCredits = line.pretax_credit_amounts ?? [];
  if ([...discountAmounts, ...pretaxCredits].some((credit) =>
    !Number.isSafeInteger(credit.amount) || credit.amount < 0
  )) return null;
  // The pretax list also contains discounts on newer Stripe API versions. Taking the larger
  // aggregate accounts for credit grants without double-subtracting a discount in both lists.
  const totalDiscount = discountAmounts.reduce((sum, credit) => sum + credit.amount, 0);
  const totalCredit = pretaxCredits.reduce((sum, credit) => sum + credit.amount, 0);
  const netBaseLineCents = line.amount - Math.max(totalDiscount, totalCredit);
  return Number.isSafeInteger(netBaseLineCents) && netBaseLineCents > 0
    ? netBaseLineCents
    : null;
}

export function verifiedFreeInviteUpcomingCharge(
  invoice: Pick<Stripe.Invoice, "currency" | "amount_due" | "lines">,
  basePriceId: string,
) {
  if (invoice.currency !== "usd" || !Number.isSafeInteger(invoice.amount_due) || invoice.amount_due <= 0) return null;
  const lines = (invoice.lines?.data ?? []).filter((line) =>
    line.quantity === 1 && line.pricing?.type === "price_details" &&
    line.pricing.price_details?.price === basePriceId &&
    !(line.parent?.type === "subscription_item_details" && line.parent.subscription_item_details?.proration),
  );
  const basePlanAmountCents = lines.length === 1 ? netFreeInviteInvoiceLineCents(lines[0]) : null;
  if (basePlanAmountCents == null ||
    !Number.isSafeInteger(lines[0].period.start) || lines[0].period.start <= 0) return null;
  return {
    chargeAt: new Date(lines[0].period.start * 1000).toISOString(),
    amountCents: invoice.amount_due,
    basePlanAmountCents,
  };
}

export function freeInviteSubscriptionMarkerMatches(
  invite: FreeInviteCompMarker,
  subscription: Stripe.Subscription,
  memberId: string,
  tier: FreeInvitePlatformTier,
) {
  const metadata = subscription.metadata ?? {};
  return metadata.kind === "platform_membership" &&
    metadata.free_invite_id === invite.id &&
    metadata.free_invite_role === invite.role &&
    freeInviteDurationMatches(invite, metadata.free_invite_duration) &&
    invite.redeemed_by === memberId && invite.stripe_subscription_id === subscription.id &&
    freeInviteRoleMatchesTier(invite.role, tier) &&
    invite.monthly_price_cents === platformPlan(tier).priceCents &&
    ["active_comp", "converted", "ended"].includes(invite.status);
}

export function freeInvitePriorCompCanBeRebound(
  invite: Pick<FreeInviteBilling, "id" | "redeemed_by" | "status" | "stripe_subscription_id" | "stripe_customer_id" | "role" | "duration_months" | "is_lifetime"> | null,
  subscription: Stripe.Subscription,
  userId: string,
) {
  const metadata = subscription.metadata ?? {};
  return Boolean(invite) && metadata.kind === "platform_membership" &&
    metadata.free_invite_id === invite!.id && metadata.member_id === userId &&
    metadata.free_invite_role === invite!.role &&
    freeInviteDurationMatches(invite!, metadata.free_invite_duration) &&
    invite!.redeemed_by === userId && invite!.stripe_subscription_id === subscription.id &&
    invite!.stripe_customer_id === subscriptionCustomerId(subscription) &&
    ["converted", "ended"].includes(invite!.status);
}

export async function loadFreeInviteCompMarker(inviteId: string, subscriptionId: string) {
  const { data, error } = await createAdminClient().rpc("service_get_free_invite_comp_marker", {
    target_invite_id: inviteId,
    target_subscription_id: subscriptionId,
  });
  if (error) throw new Error("Free invite state could not be verified.");
  return one(data) as FreeInviteCompMarker | null;
}

export async function findFreeInviteInvoiceLines(invoice: Stripe.Invoice) {
  const lines = [...(invoice.lines?.data ?? [])];
  if (!invoice.lines?.has_more) return lines;
  let startingAfter = lines.at(-1)?.id;
  for (let page = 0; page < 20; page += 1) {
    const result = await getStripe().invoices.listLineItems(invoice.id, {
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    lines.push(...result.data);
    if (!result.has_more || result.data.length === 0) return lines;
    startingAfter = result.data.at(-1)?.id;
    if (!startingAfter) return lines;
  }
  throw new Error("Stripe invoice lines could not be fully verified.");
}

export async function recordFreeInviteConversion(input: {
  invoice: Stripe.Invoice;
  subscription: Stripe.Subscription;
  baseItem: Stripe.SubscriptionItem;
  memberId: string;
  tier: FreeInvitePlatformTier;
}) {
  const inviteId = input.subscription.metadata?.free_invite_id;
  const metadata = input.invoice.parent?.subscription_details?.metadata;
  if (
    !inviteId || metadata?.free_invite_id !== inviteId ||
    metadata?.kind !== "platform_membership" || input.invoice.status !== "paid" ||
    invoiceSubscriptionId(input.invoice) !== input.subscription.id ||
    input.subscription.metadata?.free_invite_role == null ||
    input.subscription.metadata?.free_invite_duration == null
  ) return false;

  const invite = await loadFreeInviteCompMarker(inviteId, input.subscription.id);
  if (!invite || !freeInviteSubscriptionMarkerMatches(
    invite,
    input.subscription,
    input.memberId,
    input.tier,
  )) return false;
  const lines = await findFreeInviteInvoiceLines(input.invoice);
  const baseLine = matchingPlanLine(input.invoice, input.subscription, input.baseItem, lines);
  if (!baseLine || !invite.comp_ends_at ||
    baseLine.period.start < Math.floor(Date.parse(invite.comp_ends_at) / 1000)) return false;
  const paidBaseCents = paidFreeInviteBaseLineCents(
    input.invoice,
    input.subscription,
    input.baseItem,
    lines,
  );
  if (paidBaseCents == null) return false;

  const { data, error } = await createAdminClient().rpc("service_record_free_invite_conversion", {
    target_invite_id: inviteId,
    target_subscription_id: input.subscription.id,
    target_invoice_id: input.invoice.id,
    target_base_period_start: new Date(baseLine.period.start * 1000).toISOString(),
    target_paid_cents: paidBaseCents,
  });
  if (error) throw new Error("Free invite conversion could not be recorded.");
  if (data !== true) return false;
  return true;
}

export async function recordFreeInviteConversionForInvoice(
  invoice: Stripe.Invoice,
  subscriptionId: string,
) {
  const stripe = getStripe();
  const subscription = await stripe.subscriptions.retrieve(subscriptionId, {
    expand: ["items.data.discounts"],
  });
  if (
    subscription.id !== subscriptionId ||
    subscription.metadata?.kind !== "platform_membership" ||
    !subscription.metadata.free_invite_id ||
    !subscription.metadata.member_id
  ) return false;
  const baseItems = subscription.items.data.filter((item) => configuredPriceTier(item.price.id));
  if (baseItems.length !== 1) return false;
  const baseItem = baseItems[0];
  const tier = configuredPriceTier(baseItem.price.id);
  if (!tier) return false;
  return recordFreeInviteConversion({
    invoice,
    subscription,
    baseItem,
    memberId: subscription.metadata.member_id,
    tier,
  });
}

export async function reconcileCanceledFreeInviteSubscription(subscriptionId: string, expectedInviteId?: string) {
  if (!subscriptionId) return false;
  const subscription = await getStripe().subscriptions.retrieve(subscriptionId);
  const inviteId = subscription.metadata?.free_invite_id;
  if (
    subscription.status !== "canceled" || !Number.isSafeInteger(subscription.ended_at) ||
    subscription.metadata?.kind !== "platform_membership" || !inviteId ||
    (expectedInviteId && inviteId !== expectedInviteId) || typeof subscription.metadata.member_id !== "string"
  ) return false;
  const invite = await loadFreeInviteCompMarker(inviteId, subscription.id);
  if (!invite || !freeInviteSubscriptionMarkerMatches(
    invite,
    subscription,
    subscription.metadata.member_id,
    tierForRole(invite.role),
  ) || invite.stripe_customer_id !== subscriptionCustomerId(subscription)) return false;
  const promisedEnd = invite.effective_comp_ends_at ?? invite.early_end_at ??
    (invite.early_end_notice_sent_at ? invite.early_end_notice_end_at : null) ?? invite.comp_ends_at;
  if (!promisedEnd || subscription.ended_at! * 1000 < Date.parse(promisedEnd)) return false;
  if (invite.status === "converted") {
    if (!invite.user_cancel_requested_at) return false;
    const { data, error } = await createAdminClient().rpc(
      "service_mark_converted_free_invite_subscription_canceled",
      {
        target_invite_id: inviteId,
        target_subscription_id: subscription.id,
        target_ended_at: new Date(subscription.ended_at! * 1000).toISOString(),
      },
    );
    if (error) throw new Error("Canceled converted membership could not be recorded.");
    return data === true;
  }
  if (invite.status !== "active_comp") return false;
  const { data, error } = await createAdminClient().rpc("service_end_free_invite_comp", {
    target_invite_id: inviteId,
    target_subscription_id: subscription.id,
    target_ended_at: new Date(subscription.ended_at! * 1000).toISOString(),
  });
  if (error) throw new Error("Canceled Free Invite could not be recorded.");
  return data === true;
}

async function loadFreeInviteForBilling(inviteId: string, userId: string) {
  const { data, error } = await createAdminClient().rpc("service_get_free_invite_for_billing", {
    target_invite_id: inviteId,
    target_user_id: userId,
  });
  if (error) throw new Error("Free invite billing could not be verified.");
  return one(data) as FreeInviteBilling | null;
}

/**
 * Read-only gate for the admin's apply-existing action. Run it before creating the durable
 * accepted invite operation so an unsupported Stripe state cannot strand the member in the
 * Free Invite billing lock.
 */
export async function preflightFreeInviteExistingSubscription(
  userId: string,
): Promise<FreeInviteLifecycleResult> {
  try {
    const membership = await readLatestPlatformMembership(userId);
    if (!membership) return { ok: true };
    const stripe = getStripe();
    const subscription = await stripe.subscriptions.retrieve(membership.stripe_subscription_id, {
      expand: ["items.data.discounts", "discounts", "schedule"],
    });
    if (
      subscription.metadata?.kind !== "platform_membership" ||
      subscription.metadata.member_id !== userId ||
      subscriptionCustomerId(subscription) !== membership.stripe_customer_id
    ) return { ok: false, error: "invite_subscription_invalid" };
    if (subscription.status !== "active") {
      return freeInviteSubscriptionMayBeReplaced(subscription.status) && !stripeId(subscription.schedule)
        ? { ok: true }
        : { ok: false, error: "invite_subscription_pending" };
    }
    if (subscription.cancel_at || subscription.cancel_at_period_end ||
      (subscription.discounts ?? []).length > 0) {
      return { ok: false, error: "invite_subscription_pending" };
    }
    const knownPrices = new Set((Object.keys(PRICE_ENV) as FreeInvitePlatformTier[])
      .map((tier) => process.env[PRICE_ENV[tier]])
      .filter((priceId): priceId is string => Boolean(priceId)));
    const baseItems = subscription.items.data.filter((item) => knownPrices.has(item.price.id));
    const mediaPlusPriceId = process.env.STRIPE_PLATFORM_MEDIA_PLUS_PRICE_ID;
    const extras = subscription.items.data.filter((item) => !knownPrices.has(item.price.id));
    if (
      baseItems.length !== 1 || baseItems[0].id == null || (baseItems[0].quantity ?? 1) !== 1 ||
      extras.length > 1 || extras.some((item) => !mediaPlusPriceId || item.price.id !== mediaPlusPriceId || (item.quantity ?? 1) !== 1) ||
      (baseItems[0].discounts ?? []).length > 0
    ) return { ok: false, error: "invite_subscription_unsupported" };
    const scheduleId = stripeId(subscription.schedule);
    if (scheduleId) {
      const schedule = await stripe.subscriptionSchedules.retrieve(scheduleId);
      const priorInviteId = schedule.metadata?.free_invite_id;
      const prior = priorInviteId ? await loadFreeInviteForBilling(priorInviteId, userId) : null;
      const priorCoupon = prior?.coupon_id || prior?.stripe_coupon_id;
      const priorPriceId = prior && invitePriceId(prior);
      const comp = priorCoupon && priorPriceId ? scheduleCompPhase(schedule, priorPriceId, priorCoupon) : null;
      const current = schedule.current_phase;
      const currentIndex = current
        ? schedule.phases.findIndex((phase) => phase.start_date === current.start_date && phase.end_date === current.end_date)
        : -1;
      const currentPhase = currentIndex >= 0 ? schedule.phases[currentIndex] : null;
      const safePriorSchedule = Boolean(
        prior && priorCoupon && priorPriceId && current &&
        prior.stripe_schedule_id === schedule.id &&
        freeInvitePriorCompCanBeRebound(prior, subscription, userId) &&
        schedule.status === "active" && schedule.subscription === subscription.id &&
        schedule.end_behavior === "release" && comp && comp.end_date <= current.start_date &&
        (!prior.comp_ends_at || comp.end_date === Math.floor(Date.parse(prior.early_end_at ?? prior.comp_ends_at) / 1000)) &&
        currentPhase && currentIndex === schedule.phases.length - 1 &&
        !currentPhase.items.some((item) => stripeId(item.price) === priorPriceId &&
          item.discounts.some((discount) => scheduleDiscountHasCoupon(discount, priorCoupon)))
      );
      if (!safePriorSchedule) return { ok: false, error: "invite_subscription_unsupported" };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "invite_billing_preflight_unavailable" };
  }
}

function invitePriceId(invite: FreeInviteBilling) {
  return invite.price_id || invite.stripe_price_id || null;
}

async function loadFreeInviteCoupon(input: {
  inviteId: string;
  role: FreeInviteRole;
  durationMonths: number | null;
  priceId: string;
  couponId: string;
}) {
  const tier = tierForRole(input.role);
  const { price } = await verifiedPlanPrice(tier, input.priceId);
  const coupon = await getStripe().coupons.retrieve(input.couponId);
  const productId = stripeId(price.product);
  const couponProducts = coupon.applies_to?.products ?? [];
  const durationOkay = input.durationMonths === null
    ? coupon.duration === "forever"
    : coupon.duration === "repeating" && coupon.duration_in_months === input.durationMonths;
  if (
    !productId || coupon.deleted || !coupon.valid || coupon.percent_off !== 100 || !durationOkay ||
    coupon.metadata?.kind !== "gymx2_free_invite" ||
    coupon.metadata?.free_invite_id !== input.inviteId ||
    coupon.metadata?.free_invite_role !== input.role ||
    coupon.metadata?.free_invite_duration !== (input.durationMonths === null ? "lifetime" : String(input.durationMonths)) ||
    couponProducts.length !== 1 || couponProducts[0] !== productId
  ) throw new Error("The free invite coupon could not be verified.");
  return { tier, price, coupon };
}

async function bindFreeInviteSubscription(
  subscriptionId: string,
  input: { inviteId: string; redemptionId?: string; userId: string; role: FreeInviteRole; durationMonths: number | null },
) {
  const stripe = getStripe();
  const current = await stripe.subscriptions.retrieve(subscriptionId);
  if (
    current.metadata?.kind !== "platform_membership" ||
    current.metadata.member_id !== input.userId ||
    (current.metadata.free_invite_id && current.metadata.free_invite_id !== input.inviteId &&
      !freeInvitePriorCompCanBeRebound(
        await loadFreeInviteForBilling(current.metadata.free_invite_id, input.userId),
        current,
        input.userId,
      ))
  ) throw new Error("The platform subscription does not belong to this invite account.");
  const metadata = {
    ...current.metadata,
    ...inviteMetadata({
      inviteId: input.inviteId,
      redemptionId: input.redemptionId ?? "",
      role: input.role,
      durationMonths: input.durationMonths,
    }),
    member_id: input.userId,
  };
  await stripe.subscriptions.update(subscriptionId, { metadata }, {
    idempotencyKey: `gymx2-free-invite-bind-${input.inviteId}-${subscriptionId}`,
  });
  return stripe.subscriptions.retrieve(subscriptionId, {
    expand: ["items.data.discounts", "discounts", "schedule"],
  });
}

async function persistFreeInviteSubscription(input: {
  inviteId: string;
  redemptionId?: string;
  userId: string;
  customerId: string;
  subscription: Stripe.Subscription;
  scheduleId: string | null;
  compStartedAt: string;
  compEndsAt: string | null;
  isLifetime: boolean;
  firstCharge?: { at: string; amountCents: number; currency: "usd"; sourceId: string };
}) {
  const { data, error } = await createAdminClient().rpc("service_record_free_invite_subscription", {
    target_invite_id: input.inviteId,
    target_redemption_id: input.redemptionId ?? null,
    target_user_id: input.userId,
    target_customer_id: input.customerId,
    target_subscription_id: input.subscription.id,
    target_livemode: input.subscription.livemode,
    target_schedule_id: input.scheduleId,
    target_comp_started_at: input.compStartedAt,
    target_comp_ends_at: input.compEndsAt,
    target_is_lifetime: input.isLifetime,
    target_first_charge_at: input.firstCharge?.at ?? null,
    target_first_charge_amount_cents: input.firstCharge?.amountCents ?? null,
    target_first_charge_currency: input.firstCharge?.currency.toUpperCase() ?? null,
    target_first_charge_source_kind: input.firstCharge ? "subscription_schedule" : null,
    target_first_charge_source_id: input.firstCharge?.sourceId ?? null,
  });
  if (error || data !== true) throw new Error("Free invite subscription evidence could not be saved.");
}

async function syncFreeInvitePlatformMembership(subscriptionId: string, userId: string) {
  const outcome = await syncPlatformSubscriptionById(subscriptionId, null, { memberId: userId });
  if (!outcome) throw new Error("Free invite membership could not be synchronized.");
}

async function createSubscriptionForExistingInvite(input: {
  invite: FreeInviteBilling;
  userId: string;
  customerId: string;
  paymentMethodId?: string | null;
  priceId: string;
  couponId: string;
}) {
  const { invite } = input;
  const stripe = getStripe();
  const customer = await stripe.customers.retrieve(input.customerId);
  if ((customer as Stripe.DeletedCustomer).deleted ||
    normalizeFreeInviteEmail((customer as Stripe.Customer).email ?? "") !== normalizeFreeInviteEmail(invite.email)) {
    throw new Error("Existing invite customer could not be verified.");
  }
  const paymentMethodId = input.paymentMethodId ?? stripeId((customer as Stripe.Customer).invoice_settings?.default_payment_method);
  if (!invite.is_lifetime && !paymentMethodId) throw new Error("invite_payment_method_required");
  if (paymentMethodId) {
    const paymentMethod = await stripe.paymentMethods.retrieve(paymentMethodId);
    if (paymentMethod.type !== "card" || stripeId(paymentMethod.customer) !== input.customerId) {
      throw new Error("invite_payment_method_required");
    }
  }
  let subscription: Stripe.Subscription | null = null;
  const previous = await stripe.subscriptions.list({ customer: input.customerId, status: "all", limit: 100 });
  subscription = previous.data.find((candidate) =>
    candidate.metadata?.kind === "platform_membership" &&
    candidate.metadata?.member_id === input.userId &&
    candidate.metadata?.free_invite_id === invite.id &&
    !["canceled", "incomplete_expired"].includes(candidate.status),
  ) ?? null;
  if (!subscription) {
    subscription = await stripe.subscriptions.create({
      customer: input.customerId,
      items: [{ price: input.priceId, discounts: [{ coupon: input.couponId }] }],
      collection_method: "charge_automatically",
      payment_behavior: "default_incomplete",
      ...(paymentMethodId ? { default_payment_method: paymentMethodId } : {}),
      payment_settings: { save_default_payment_method: "on_subscription" },
      metadata: {
        ...inviteMetadata({
          inviteId: invite.id,
          redemptionId: "",
          role: invite.role,
          durationMonths: invite.is_lifetime ? null : invite.duration_months,
        }),
        member_id: input.userId,
      },
      expand: ["items.data.discounts", "discounts", "schedule"],
    }, {
      idempotencyKey: `gymx2-free-invite-existing-subscription-${invite.id}`,
    });
  }
  if (subscription.status !== "active") throw new Error("invite_subscription_pending");
  return bindFreeInviteSubscription(subscription.id, {
    inviteId: invite.id,
    userId: input.userId,
    role: invite.role,
    durationMonths: invite.is_lifetime ? null : invite.duration_months,
  });
}

function redemptionMatchesInvite(redemption: FreeInviteRedemption, input: {
  inviteId: string; userId: string; role: FreeInviteRole; isLifetime: boolean; durationMonths: number | null;
}) {
  return redemption.invite_id === input.inviteId &&
    redemption.auth_user_id === input.userId &&
    redemption.role === input.role &&
    redemption.is_lifetime === input.isLifetime &&
    redemption.duration_months === input.durationMonths;
}

export async function provisionFreeInviteSignup(input: {
  inviteId: string;
  redemptionId: string;
  userId: string;
}): Promise<FreeInviteLifecycleResult> {
  try {
    const redemption = await loadFreeInviteRedemption(input.redemptionId);
    if (!redemption || !redemptionMatchesInvite(redemption, {
      inviteId: input.inviteId,
      userId: input.userId,
      role: redemption.role,
      isLifetime: redemption.is_lifetime,
      durationMonths: redemption.duration_months,
    })) return { ok: false, error: "invite_redemption_invalid" };
    if (redemption.state === "closed" || redemption.state === "failed") {
      return { ok: false, error: "invite_redemption_closed" };
    }
    const priceId = redemption.price_id;
    const couponId = redemption.coupon_id;
    if (!priceId || !couponId || !configuredPriceTier(priceId) || !redemption.email) {
      return { ok: false, error: "invite_billing_unavailable" };
    }
    await loadFreeInviteCoupon({
      inviteId: input.inviteId,
      role: redemption.role,
      durationMonths: redemption.is_lifetime ? null : redemption.duration_months,
      priceId,
      couponId,
    });
    const stripe = getStripe();
    let customerId = redemption.stripe_customer_id;
    const paymentMethodId = redemption.payment_method_id;
    if (!redemption.is_lifetime && (!customerId || !paymentMethodId)) {
      return { ok: false, error: "invite_payment_method_required" };
    }
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: normalizeFreeInviteEmail(redemption.email),
        metadata: { kind: "gymx2_free_invite", free_invite_id: input.inviteId, member_id: input.userId },
      }, { idempotencyKey: `gymx2-free-invite-customer-${input.redemptionId}` });
      customerId = customer.id;
    }
    const customer = await stripe.customers.retrieve(customerId);
    if ((customer as Stripe.DeletedCustomer).deleted) return { ok: false, error: "invite_billing_unavailable" };
    if (normalizeFreeInviteEmail((customer as Stripe.Customer).email ?? "") !== normalizeFreeInviteEmail(redemption.email)) {
      return { ok: false, error: "invite_billing_unavailable" };
    }
    if (paymentMethodId) {
      const paymentMethod = await stripe.paymentMethods.retrieve(paymentMethodId);
      if (paymentMethod.type !== "card" || stripeId(paymentMethod.customer) !== customerId) {
        return { ok: false, error: "invite_payment_method_required" };
      }
    }

    let subscription: Stripe.Subscription | null = null;
    if (redemption.stripe_subscription_id) {
      subscription = await stripe.subscriptions.retrieve(redemption.stripe_subscription_id, {
        expand: ["items.data.discounts", "discounts", "schedule"],
      });
    } else {
      const existing = await stripe.subscriptions.list({ customer: customerId, status: "all", limit: 100 });
      subscription = existing.data.find((candidate) =>
        candidate.metadata?.free_invite_id === input.inviteId &&
        candidate.metadata?.free_invite_redemption_id === input.redemptionId &&
        candidate.metadata?.member_id === input.userId &&
        !["canceled", "incomplete_expired"].includes(candidate.status),
      ) ?? null;
    }
    if (!subscription) {
      const subscriptionParams: Stripe.SubscriptionCreateParams = {
        customer: customerId,
        items: [{ price: priceId, discounts: [{ coupon: couponId }] }],
        collection_method: "charge_automatically",
        payment_behavior: "default_incomplete",
        ...(paymentMethodId ? { default_payment_method: paymentMethodId } : {}),
        payment_settings: { save_default_payment_method: "on_subscription" },
        metadata: {
          ...inviteMetadata({
            inviteId: input.inviteId,
            redemptionId: input.redemptionId,
            role: redemption.role,
            durationMonths: redemption.is_lifetime ? null : redemption.duration_months,
          }),
          member_id: input.userId,
        },
        expand: ["items.data.discounts", "discounts", "schedule"],
      };
      subscription = await stripe.subscriptions.create(subscriptionParams, {
        idempotencyKey: `gymx2-free-invite-subscription-${input.redemptionId}`,
      });
    }
    subscription = await bindFreeInviteSubscription(subscription.id, {
      inviteId: input.inviteId,
      redemptionId: input.redemptionId,
      userId: input.userId,
      role: redemption.role,
      durationMonths: redemption.is_lifetime ? null : redemption.duration_months,
    });
    if (subscription.status !== "active") return { ok: false, error: "invite_subscription_pending" };

    const base = subscription.items.data.find((item) => item.price.id === priceId);
    if (!base) return { ok: false, error: "invite_subscription_invalid" };
    if (redemption.is_lifetime) {
      if (base.discounts?.length !== 1 || stripeDiscountCouponId(base.discounts[0]) !== couponId) {
        return { ok: false, error: "invite_subscription_invalid" };
      }
      const startedAt = new Date(base.current_period_start * 1000).toISOString();
      await syncFreeInvitePlatformMembership(subscription.id, input.userId);
      await persistFreeInviteSubscription({
        inviteId: input.inviteId,
        redemptionId: input.redemptionId,
        userId: input.userId,
        customerId,
        subscription,
        scheduleId: null,
        compStartedAt: startedAt,
        compEndsAt: null,
        isLifetime: true,
      });
      return { ok: true };
    }
    const schedule = await createOrUpdateTimedCompSchedule({
      inviteId: input.inviteId,
      redemptionId: input.redemptionId,
      userId: input.userId,
      subscription,
      couponId,
      role: redemption.role,
      durationMonths: redemption.duration_months!,
      isNewSignup: true,
    });
    await syncFreeInvitePlatformMembership(subscription.id, input.userId);
    await persistFreeInviteSubscription({
      inviteId: input.inviteId,
      redemptionId: input.redemptionId,
      userId: input.userId,
      customerId,
      subscription,
      scheduleId: schedule.scheduleId,
      compStartedAt: schedule.compStartedAt,
      compEndsAt: schedule.compEndsAt,
      isLifetime: false,
    });
    return { ok: true };
  } catch {
    return { ok: false, error: "invite_billing_unavailable" };
  }
}

export async function recoverFreeInviteAccountCreatedRedemptions(limit = 20) {
  const boundedLimit = Math.max(1, Math.min(Math.floor(limit), 100));
  const { data, error } = await createAdminClient().rpc("service_list_pending_free_invite_redemptions", {
    target_limit: boundedLimit,
  });
  if (error) throw new Error("Pending invite billing could not be loaded.");
  const rows = Array.isArray(data) ? data as FreeInviteRedemption[] : [];
  let completed = 0;
  let retry = 0;
  for (const row of rows) {
    if (!row.auth_user_id || row.state !== "account_created") continue;
    const result = await provisionFreeInviteSignup({
      inviteId: row.invite_id,
      redemptionId: row.redemption_id,
      userId: row.auth_user_id,
    });
    if (result.ok) completed += 1;
    else retry += 1;
  }
  return { candidates: rows.length, completed, retry };
}

function freeInviteAddOnItemsPreserved(
  before: Stripe.SubscriptionItem[],
  after: Stripe.SubscriptionItem[],
  baseItemId: string,
) {
  const previous = before.filter((item) => item.id !== baseItemId);
  const current = after.filter((item) => item.id !== baseItemId);
  return previous.length === current.length && previous.every((item) => {
    const matched = current.find((candidate) => candidate.id === item.id);
    return matched?.price.id === item.price.id && (matched.quantity ?? 1) === (item.quantity ?? 1);
  });
}

export async function updateFreeInviteLifetimeBaseItem(input: {
  inviteId: string;
  subscription: Stripe.Subscription;
  baseItemId: string;
  targetPriceId: string;
  couponId: string;
}) {
  const base = input.subscription.items.data.find((item) => item.id === input.baseItemId);
  if (!base || input.subscription.status !== "active" || (input.subscription.discounts ?? []).length > 0) return null;
  const hasInviteCoupon = (base.discounts ?? []).some((discount) => stripeDiscountCouponId(discount) === input.couponId);
  if ((base.discounts?.length ?? 0) > 0 && !hasInviteCoupon) return null;
  const scheduleId = stripeId(input.subscription.schedule);
  if (scheduleId) {
    const schedule = await getStripe().subscriptionSchedules.retrieve(scheduleId);
    if (schedule.status === "active") return null;
  }
  await getStripe().subscriptionItems.update(base.id, {
    price: input.targetPriceId,
    quantity: base.quantity ?? 1,
    discounts: [{ coupon: input.couponId }],
    proration_behavior: "none",
  }, { idempotencyKey: `gymx2-free-invite-item-${input.inviteId}-${base.id}` });
  const verified = await getStripe().subscriptions.retrieve(input.subscription.id, {
    expand: ["items.data.discounts", "discounts", "schedule"],
  });
  const appliedBase = verified.items.data.find((item) => item.id === base.id);
  return verified.metadata?.kind === "platform_membership" &&
    verified.metadata.member_id === input.subscription.metadata?.member_id &&
    verified.status === "active" && appliedBase?.price.id === input.targetPriceId &&
    appliedBase.discounts?.length === 1 && stripeDiscountCouponId(appliedBase.discounts[0]) === input.couponId &&
    freeInviteAddOnItemsPreserved(input.subscription.items.data, verified.items.data, base.id)
    ? verified
    : null;
}

export async function applyFreeInviteCompToExisting(input: {
  inviteId: string;
  userId: string;
}): Promise<FreeInviteLifecycleResult> {
  try {
    const invite = await loadFreeInviteForBilling(input.inviteId, input.userId);
    const existingMembership = await readLatestPlatformMembership(input.userId);
    const priceId = invite && invitePriceId(invite);
    let customerId = invite?.stripe_customer_id || existingMembership?.stripe_customer_id ||
      invite?.setup_customer_id || invite?.prior_customer_id || null;
    let subscriptionId = invite?.stripe_subscription_id ||
      (existingMembership?.status === "active" ? existingMembership.stripe_subscription_id : null);
    const priorSubscriptionId = invite?.prior_subscription_id ||
      (existingMembership?.status !== "active" ? existingMembership?.stripe_subscription_id : null);
    if (!invite || invite.redeemed_by !== input.userId || !priceId ||
      !(invite.coupon_id || invite.stripe_coupon_id)) {
      return { ok: false, error: "invite_billing_unavailable" };
    }
    const durationMonths = invite.is_lifetime ? null : invite.duration_months;
    if (!invite.is_lifetime && ![1, 3, 6, 12].includes(durationMonths ?? 0)) {
      return { ok: false, error: "invite_billing_unavailable" };
    }
    const couponId = (invite.coupon_id || invite.stripe_coupon_id)!;
    await loadFreeInviteCoupon({
      inviteId: invite.id,
      role: invite.role,
      durationMonths,
      priceId,
      couponId,
    });
    const stripe = getStripe();
    let subscription: Stripe.Subscription | null = null;
    if (subscriptionId) {
      subscription = await stripe.subscriptions.retrieve(subscriptionId, {
        expand: ["items.data.discounts", "discounts", "schedule"],
      });
      if (subscriptionCustomerId(subscription) !== customerId) {
        return { ok: false, error: "invite_subscription_invalid" };
      }
      if (subscription.status !== "active") {
        if (!freeInviteSubscriptionMayBeReplaced(subscription.status)) {
          return { ok: false, error: "invite_subscription_pending" };
        }
        customerId = subscriptionCustomerId(subscription);
        subscription = null;
        subscriptionId = null;
      }
    }
    if (!subscription) {
      if (priorSubscriptionId) {
        const prior = await stripe.subscriptions.retrieve(priorSubscriptionId);
        if (!freeInviteSubscriptionMayBeReplaced(prior.status)) {
          return { ok: false, error: "invite_subscription_pending" };
        }
        if (prior.metadata?.kind !== "platform_membership" || prior.metadata.member_id !== input.userId) {
          return { ok: false, error: "invite_subscription_invalid" };
        }
        if (customerId && subscriptionCustomerId(prior) !== customerId) {
          return { ok: false, error: "invite_subscription_invalid" };
        }
        customerId = subscriptionCustomerId(prior);
      }
      if (!customerId && !invite.is_lifetime) {
        return { ok: false, error: "invite_payment_method_required" };
      }
      if (!customerId) {
        const customer = await stripe.customers.create({
          email: normalizeFreeInviteEmail(invite.email),
          metadata: { kind: "gymx2_free_invite", free_invite_id: invite.id, member_id: input.userId },
        }, { idempotencyKey: `gymx2-free-invite-existing-customer-${invite.id}` });
        customerId = customer.id;
      }
      if (invite.prior_customer_id && invite.prior_customer_id !== customerId) {
        return { ok: false, error: "invite_subscription_invalid" };
      }
      subscription = await createSubscriptionForExistingInvite({
        invite,
        userId: input.userId,
        customerId,
        paymentMethodId: invite.payment_method_id || invite.prior_payment_method_id,
        priceId,
        couponId,
      });
      const base = subscription.items.data.find((item) => item.price.id === priceId);
      if (!base || base.discounts?.length !== 1 || stripeDiscountCouponId(base.discounts[0]) !== couponId) {
        return { ok: false, error: "invite_subscription_invalid" };
      }
      if (invite.is_lifetime) {
        await syncFreeInvitePlatformMembership(subscription.id, input.userId);
        await persistFreeInviteSubscription({
          inviteId: input.inviteId,
          userId: input.userId,
          customerId,
          subscription,
          scheduleId: null,
          compStartedAt: new Date(base.current_period_start * 1000).toISOString(),
          compEndsAt: null,
          isLifetime: true,
        });
        return { ok: true };
      }
      const schedule = await createOrUpdateTimedCompSchedule({
        inviteId: invite.id,
        userId: input.userId,
        subscription,
        couponId,
        role: invite.role,
        durationMonths: durationMonths!,
        isNewSignup: true,
      });
      await syncFreeInvitePlatformMembership(subscription.id, input.userId);
      await persistFreeInviteSubscription({
        inviteId: input.inviteId,
        userId: input.userId,
        customerId,
        subscription,
        scheduleId: schedule.scheduleId,
        compStartedAt: schedule.compStartedAt,
        compEndsAt: schedule.compEndsAt,
        isLifetime: false,
      });
      return { ok: true };
    }
    if (!customerId) return { ok: false, error: "invite_billing_unavailable" };
    subscription = await bindFreeInviteSubscription(subscription.id, {
      inviteId: input.inviteId,
      userId: input.userId,
      role: invite.role,
      durationMonths,
    });
    const base = subscription.items.data.find((item) => configuredPriceTier(item.price.id) != null);
    if (!base) return { ok: false, error: "invite_subscription_invalid" };
    const hasInviteCoupon = (base.discounts ?? []).some((discount) => stripeDiscountCouponId(discount) === couponId);
    if (invite.is_lifetime) {
      const targetPriceId = priceId;
      if (invite.comp_started_at && hasInviteCoupon && base.price.id === targetPriceId) return { ok: true };
      const verified = await updateFreeInviteLifetimeBaseItem({
        inviteId: invite.id,
        subscription,
        baseItemId: base.id,
        targetPriceId,
        couponId,
      });
      if (!verified) {
        if ((base.discounts?.length ?? 0) > 0 && !hasInviteCoupon) {
          return { ok: false, error: "invite_subscription_discounted" };
        }
        return { ok: false, error: "invite_subscription_invalid" };
      }
      await syncFreeInvitePlatformMembership(verified.id, input.userId);
      const { data: attached, error: attachError } = await createAdminClient().rpc("service_attach_free_invite_existing_subscription", {
        target_invite_id: input.inviteId,
        target_user_id: input.userId,
        target_customer_id: customerId,
        target_subscription_id: subscription.id,
      });
      if (attachError || attached !== true) return { ok: false, error: "invite_billing_unavailable" };
      await persistFreeInviteSubscription({
        inviteId: input.inviteId,
        userId: input.userId,
        customerId,
        subscription: verified,
        scheduleId: null,
        compStartedAt: invite.comp_started_at ?? new Date(base.current_period_end * 1000).toISOString(),
        compEndsAt: null,
        isLifetime: true,
      });
      return { ok: true };
    }
    const schedule = await createOrUpdateTimedCompSchedule({
      inviteId: input.inviteId,
      userId: input.userId,
      subscription,
      couponId,
      role: invite.role,
      durationMonths: durationMonths!,
      isNewSignup: false,
    });
    await syncFreeInvitePlatformMembership(subscription.id, input.userId);
    const { data: attached, error: attachError } = await createAdminClient().rpc("service_attach_free_invite_existing_subscription", {
      target_invite_id: input.inviteId,
      target_user_id: input.userId,
      target_customer_id: customerId,
      target_subscription_id: subscription.id,
    });
    if (attachError || attached !== true) return { ok: false, error: "invite_billing_unavailable" };
    await persistFreeInviteSubscription({
      inviteId: input.inviteId,
      userId: input.userId,
      customerId,
      subscription,
      scheduleId: schedule.scheduleId,
      compStartedAt: schedule.compStartedAt,
      compEndsAt: schedule.compEndsAt,
      isLifetime: false,
    });
    return { ok: true };
  } catch (error) {
    if (error instanceof Error && error.message === "invite_payment_method_required") {
      return { ok: false, error: "invite_payment_method_required" };
    }
    return { ok: false, error: "invite_billing_unavailable" };
  }
}

async function closeNutritionistAuthAccount(userId: string) {
  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.getUserById(userId);
  const user = data.user;
  if (error || !user) throw new Error("Nutritionist account could not be closed.");
  const { error: updateError } = await admin.auth.admin.updateUserById(userId, {
    ban_duration: "876000h",
    app_metadata: {
      ...user.app_metadata,
      gymx2_free_invite_account_closed: true,
    },
  });
  if (updateError) throw new Error("Nutritionist account could not be closed.");
}

async function verifyClosedNutritionistSubscription(
  subscriptionId: string | null,
  userId: string,
  inviteId: string,
) {
  if (!subscriptionId) return;
  const subscription = await getStripe().subscriptions.retrieve(subscriptionId);
  if (
    subscription.metadata?.kind !== "platform_membership" ||
    subscription.metadata.member_id !== userId ||
    subscription.metadata.free_invite_role !== "nutritionist" ||
    subscription.metadata.free_invite_id !== inviteId
  ) throw new Error("Nutritionist subscription ownership could not be verified.");
}

async function cancelClosedNutritionistSubscription(
  subscriptionId: string | null,
  userId: string,
  inviteId: string,
) {
  if (!subscriptionId) return;
  const stripe = getStripe();
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  if (
    subscription.metadata?.kind !== "platform_membership" ||
    subscription.metadata.member_id !== userId ||
    subscription.metadata.free_invite_role !== "nutritionist" ||
    subscription.metadata.free_invite_id !== inviteId
  ) throw new Error("Nutritionist subscription ownership could not be verified.");
  if (["canceled", "incomplete_expired"].includes(subscription.status)) return;
  if (!await revalidateNutritionistClosure(userId, inviteId, subscriptionId)) {
    throw new Error("Nutritionist account closure changed before Stripe cancellation.");
  }
  const scheduleId = stripeId(subscription.schedule);
  if (scheduleId) {
    await stripe.subscriptionSchedules.cancel(scheduleId, { prorate: false }, {
      idempotencyKey: `gymx2-free-invite-close-${userId}-${inviteId}-${scheduleId}`,
    });
  } else {
    await stripe.subscriptions.cancel(subscriptionId, { prorate: false }, {
      idempotencyKey: `gymx2-free-invite-close-${userId}-${inviteId}-${subscriptionId}`,
    });
  }
  const after = await stripe.subscriptions.retrieve(subscriptionId);
  if (
    after.metadata?.kind !== "platform_membership" ||
    after.metadata.member_id !== userId ||
    after.metadata.free_invite_role !== "nutritionist" ||
    after.metadata.free_invite_id !== inviteId ||
    !["canceled", "incomplete_expired"].includes(after.status)
  ) {
    throw new Error("Nutritionist subscription cancellation is pending.");
  }
}

async function completeNutritionistClosure(userId: string, inviteId: string, subscriptionId: string | null) {
  const { data, error } = await createAdminClient().rpc("service_complete_free_invite_nutritionist_closure", {
    target_user_id: userId,
    target_invite_id: inviteId,
    target_subscription_id: subscriptionId,
  });
  if (error || data !== true) throw new Error("Nutritionist account closure is pending.");
}

async function revalidateNutritionistClosure(userId: string, inviteId: string, subscriptionId: string | null) {
  const { data, error } = await createAdminClient().rpc("service_revalidate_free_invite_nutritionist_closure", {
    target_user_id: userId,
    target_invite_id: inviteId,
    target_subscription_id: subscriptionId,
  });
  if (error) throw new Error("Nutritionist account closure could not be revalidated.");
  const result = one(data) as {
    outcome?: string;
    invite_id?: string;
    user_id?: string;
    role?: string;
    stripe_subscription_id?: string | null;
  } | null;
  if (["protected_pending_review", "stale_pending_review"].includes(result?.outcome ?? "")) return false;
  if (
    !result || !["closed", "pending_cancel"].includes(result.outcome ?? "") ||
    result.invite_id !== inviteId || result.user_id !== userId || result.role !== "nutritionist" ||
    result.stripe_subscription_id !== subscriptionId
  ) throw new Error("Nutritionist account closure is not eligible.");
  return true;
}

export async function closeRejectedFreeInviteNutritionistAccount(userId: string): Promise<FreeInviteLifecycleResult> {
  try {
    const { data, error } = await createAdminClient().rpc("service_close_free_invite_nutritionist_account", {
      target_user_id: userId,
    });
    if (error) return { ok: false, error: "invite_account_closure_unavailable" };
    const result = one(data) as {
      outcome?: string;
      invite_id?: string;
      user_id?: string;
      role?: string;
      stripe_subscription_id?: string | null;
    } | null;
    if (!result || result.outcome === "not_applicable") return { ok: true };
    if (!result.invite_id || result.user_id !== userId || result.role !== "nutritionist" ||
      !["closed", "pending_cancel"].includes(result.outcome ?? "")) {
      return { ok: false, error: "invite_account_closure_unavailable" };
    }
    if (!await revalidateNutritionistClosure(userId, result.invite_id, result.stripe_subscription_id ?? null)) {
      return { ok: false, error: "invite_account_closure_pending" };
    }
    await verifyClosedNutritionistSubscription(result.stripe_subscription_id ?? null, userId, result.invite_id);
    await closeNutritionistAuthAccount(userId);
    await cancelClosedNutritionistSubscription(result.stripe_subscription_id ?? null, userId, result.invite_id);
    await completeNutritionistClosure(userId, result.invite_id, result.stripe_subscription_id ?? null);
    return { ok: true };
  } catch {
    return { ok: false, error: "invite_account_closure_pending" };
  }
}

export async function reopenFreeInviteAccountAfterConfirmation(input: {
  inviteId: string;
  userId: string;
}): Promise<FreeInviteLifecycleResult> {
  await requireAdmin();
  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.getUserById(input.userId);
  const user = data.user;
  if (error || !user) return { ok: false, error: "invite_account_reopen_unavailable" };
  const appMetadata = { ...user.app_metadata };
  delete appMetadata.gymx2_free_invite_account_closed;
  const { error: updateError } = await admin.auth.admin.updateUserById(input.userId, {
    ban_duration: "none",
    app_metadata: appMetadata,
  });
  if (updateError) return { ok: false, error: "invite_account_reopen_unavailable" };

  const { data: reopened, error: reopenError } = await (await createClient()).rpc(
    "admin_reopen_free_invite_account",
    {
      target_invite_id: input.inviteId,
      target_user_id: input.userId,
    },
  );
  if (reopenError || reopened !== true) {
    await admin.auth.admin.updateUserById(input.userId, {
      ban_duration: "876000h",
      app_metadata: { ...appMetadata, gymx2_free_invite_account_closed: true },
    }).catch(() => undefined);
    return { ok: false, error: "invite_account_reopen_unavailable" };
  }
  return { ok: true };
}

type CompMembershipRow = {
  member_id: string;
  tier: FreeInvitePlatformTier;
  stripe_subscription_id: string;
  stripe_customer_id: string;
  stripe_price_id: string;
  status: string;
  free_invite_id: string | null;
  comp_started_at: string | null;
  comp_ends_at: string | null;
  comp_is_lifetime: boolean | null;
  cancel_at: string | null;
};

async function readCompMembership(userId: string) {
  const { data, error } = await createAdminClient()
    .from("platform_memberships")
    .select("member_id,tier,stripe_subscription_id,stripe_customer_id,stripe_price_id,status,free_invite_id,comp_started_at,comp_ends_at,comp_is_lifetime,cancel_at")
    .eq("member_id", userId)
    .eq("status", "active")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("Platform comp membership could not be loaded.");
  return data as CompMembershipRow | null;
}

async function readLatestPlatformMembership(userId: string) {
  const { data, error } = await createAdminClient()
    .from("platform_memberships")
    .select("member_id,tier,stripe_subscription_id,stripe_customer_id,stripe_price_id,status,free_invite_id,comp_started_at,comp_ends_at,comp_is_lifetime,cancel_at")
    .eq("member_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("Platform membership could not be loaded.");
  return data as CompMembershipRow | null;
}

export async function getFreeInviteCompCancellationState(userId: string) {
  try {
    const membership = await readCompMembership(userId);
    if (
      !membership?.free_invite_id || !membership.stripe_subscription_id ||
      membership.member_id !== userId
    ) return null;
    const marker = await loadFreeInviteCompMarker(membership.free_invite_id, membership.stripe_subscription_id);
    if (
      marker?.status !== "active_comp" || marker.id !== membership.free_invite_id ||
      marker.redeemed_by !== userId || marker.stripe_subscription_id !== membership.stripe_subscription_id
    ) return null;
    const effectiveCompEnd = marker.effective_comp_ends_at ?? marker.early_end_at ??
      (marker.early_end_notice_sent_at ? marker.early_end_notice_end_at : null) ?? marker.comp_ends_at;
    if (!effectiveCompEnd || (!marker.is_lifetime && !membership.comp_ends_at)) return null;
    const effectiveEndAt = Date.parse(effectiveCompEnd);
    if (!Number.isFinite(effectiveEndAt) || effectiveEndAt <= Date.now()) return null;
    return {
      compEndsAt: effectiveCompEnd,
      cancelAt: membership.cancel_at ?? null,
      lifetime: marker.is_lifetime,
      userCancelRequestedAt: marker.user_cancel_requested_at ?? null,
      userCancelConfirmedAt: marker.user_cancel_confirmed_at ?? null,
    };
  } catch {
    return null;
  }
}

type ScheduleDiscountInput = {
  coupon?: string | Stripe.Coupon | null;
  discount?: string | Stripe.Discount | null;
  promotion_code?: string | Stripe.PromotionCode | null;
};

type ScheduleDiscountParam = {
  coupon?: string;
  discount?: string;
  promotion_code?: string;
};

function schedulePhaseDiscounts(discounts: ScheduleDiscountInput[]): ScheduleDiscountParam[] {
  const result: ScheduleDiscountParam[] = [];
  for (const discount of discounts) {
    const couponId = stripeId(discount.coupon);
    if (couponId) {
      result.push({ coupon: couponId });
      continue;
    }
    const promotionCodeId = stripeId(discount.promotion_code);
    if (promotionCodeId) {
      result.push({ promotion_code: promotionCodeId });
      continue;
    }
    const discountId = stripeId(discount.discount);
    if (discountId) result.push({ discount: discountId });
  }
  return result;
}

function scheduleDiscountHasCoupon(
  discount: ScheduleDiscountInput,
  couponId: string,
) {
  if (stripeId(discount.coupon) === couponId) return true;
  return typeof discount.discount !== "string" && discount.discount?.source?.type === "coupon" &&
    stripeId(discount.discount.source.coupon) === couponId;
}

function schedulePhaseInput(
  phase: Stripe.SubscriptionSchedule.Phase,
  options: { endDate?: number; removeCouponId?: string; basePriceId?: string } = {},
): Stripe.SubscriptionScheduleUpdateParams.Phase {
  return {
    start_date: phase.start_date,
    ...(options.endDate ? { end_date: options.endDate } : { end_date: phase.end_date }),
    items: phase.items.map((item) => {
      const priceId = stripeId(item.price);
      if (!priceId) throw new Error("The platform schedule has an invalid price.");
      const isBase = options.basePriceId === priceId;
      return {
        price: priceId,
        quantity: item.quantity ?? 1,
        discounts: schedulePhaseDiscounts(isBase && options.removeCouponId
          ? item.discounts.filter((discount) => !scheduleDiscountHasCoupon(discount, options.removeCouponId!))
          : item.discounts),
        ...(item.tax_rates?.length
          ? { tax_rates: item.tax_rates.map((rate) => stripeId(rate)!).filter(Boolean) }
          : {}),
      };
    }),
    discounts: schedulePhaseDiscounts(phase.discounts),
    proration_behavior: "none",
    ...(phase.billing_cycle_anchor ? { billing_cycle_anchor: phase.billing_cycle_anchor } : {}),
    ...(phase.collection_method ? { collection_method: phase.collection_method } : {}),
    ...(stripeId(phase.default_payment_method)
      ? { default_payment_method: stripeId(phase.default_payment_method)! }
      : {}),
    ...(phase.default_tax_rates?.length
      ? { default_tax_rates: phase.default_tax_rates.map((rate) => stripeId(rate)!).filter(Boolean) }
      : {}),
    ...(phase.automatic_tax
      ? {
        automatic_tax: {
          enabled: phase.automatic_tax.enabled,
          ...(phase.automatic_tax.liability?.account
            ? {
              liability: {
                type: phase.automatic_tax.liability.type,
                account: stripeId(phase.automatic_tax.liability.account)!,
              },
            }
            : phase.automatic_tax.liability?.type === "self"
              ? { liability: { type: "self" as const } }
              : {}),
        },
      }
      : {}),
    ...(phase.metadata ? { metadata: phase.metadata } : {}),
  };
}

async function loadBoundInviteSubscription(input: { inviteId: string; userId: string }) {
  const invite = await loadFreeInviteForBilling(input.inviteId, input.userId);
  if (!invite || invite.redeemed_by !== input.userId || !invite.stripe_subscription_id) {
    throw new Error("Free invite subscription could not be verified.");
  }
  const subscription = await getStripe().subscriptions.retrieve(invite.stripe_subscription_id, {
    expand: ["items.data.discounts", "discounts", "schedule"],
  });
  if (
    subscription.metadata?.kind !== "platform_membership" ||
    subscription.metadata.free_invite_id !== input.inviteId ||
    subscription.metadata.member_id !== input.userId ||
    subscriptionCustomerId(subscription) !== invite.stripe_customer_id
  ) throw new Error("Free invite subscription could not be verified.");
  return { invite, subscription };
}

function scheduleCompPhase(
  schedule: Stripe.SubscriptionSchedule,
  priceId: string,
  couponId: string,
) {
  return schedule.phases.find((phase) => phase.items.some((item) =>
    stripeId(item.price) === priceId && item.discounts.some((discount) =>
      scheduleDiscountHasCoupon(discount, couponId)
    ),
  )) ?? null;
}

export function hasConfirmedFreeInviteTimedSchedule(
  schedule: Stripe.SubscriptionSchedule,
  inviteId: string,
  basePriceId: string,
  couponId: string,
) {
  if (schedule.metadata?.free_invite_id !== inviteId) return false;
  const comp = scheduleCompPhase(schedule, basePriceId, couponId);
  if (!comp?.start_date || !comp.end_date) return false;
  return schedule.phases.some((phase) =>
    phase.start_date === comp.end_date &&
    phase.items.some((item) => stripeId(item.price) === basePriceId) &&
    !phase.items.some((item) => stripeId(item.price) === basePriceId &&
      item.discounts.some((discount) => scheduleDiscountHasCoupon(discount, couponId))),
  );
}

function effectiveFreeInviteCompEnd(invite: FreeInviteBilling) {
  if (invite.effective_comp_ends_at !== undefined) return invite.effective_comp_ends_at;
  const noticeEnd = invite.early_end_notice_sent_at ? invite.early_end_notice_end_at : null;
  const candidate = invite.early_end_at ?? noticeEnd ?? invite.comp_ends_at;
  if (!invite.is_lifetime && invite.comp_ends_at && candidate &&
    Date.parse(candidate) > Date.parse(invite.comp_ends_at)) return invite.comp_ends_at;
  return candidate;
}

function scheduleCancellationFingerprint(schedule: Stripe.SubscriptionSchedule) {
  const fingerprint = JSON.stringify({
    id: schedule.id,
    status: schedule.status,
    endBehavior: schedule.end_behavior,
    currentPhase: schedule.current_phase
      ? [schedule.current_phase.start_date, schedule.current_phase.end_date]
      : null,
    phases: schedule.phases.map((phase) => [
      phase.start_date,
      phase.end_date,
      phase.items.map((item) => [
        stripeId(item.price),
        item.quantity ?? 1,
        item.discounts.map((discount) => [
          stripeId(discount.coupon),
          stripeId(discount.discount),
          stripeId(discount.promotion_code),
        ]),
      ]),
    ]),
  });
  return createHash("sha256").update(fingerprint).digest("hex").slice(0, 16);
}

async function ensureFreeInviteUserCancellationSchedule(input: {
  invite: FreeInviteBilling;
  schedule: Stripe.SubscriptionSchedule;
  cancelAt: string;
  basePriceId: string;
  couponId: string;
}) {
  const { invite, schedule, cancelAt, basePriceId, couponId } = input;
  const cancelAtMs = Date.parse(cancelAt);
  const expectedCompEndMs = effectiveFreeInviteCompEnd(invite)
    ? Date.parse(effectiveFreeInviteCompEnd(invite)!)
    : Number.NaN;
  const endUnix = Math.floor(cancelAtMs / 1000);
  if (
    !invite.stripe_subscription_id || !Number.isFinite(cancelAtMs) ||
    !Number.isFinite(expectedCompEndMs) || cancelAtMs !== expectedCompEndMs ||
    schedule.status !== "active" || schedule.subscription !== invite.stripe_subscription_id ||
    schedule.metadata?.free_invite_id !== invite.id
  ) return false;
  const comp = scheduleCompPhase(schedule, basePriceId, couponId);
  if (!comp || endUnix <= comp.start_date) return false;

  const { data: recorded, error: recordError } = await createAdminClient().rpc(
    "service_schedule_free_invite_comp_cancellation",
    {
      target_invite_id: invite.id,
      target_subscription_id: invite.stripe_subscription_id,
      target_schedule_id: schedule.id,
      target_cancel_at: cancelAt,
    },
  );
  if (recordError || recorded !== true) return false;

  const compIndex = schedule.phases.indexOf(comp);
  const last = schedule.phases.at(-1);
  if (
    schedule.end_behavior === "cancel" && last?.end_date === endUnix &&
    comp.end_date === endUnix && schedule.phases.length === compIndex + 1
  ) return confirmVerifiedFreeInviteUserCancellation(invite, schedule.id, cancelAt);

  const phases = schedule.phases.slice(0, compIndex + 1).map((phase, index) =>
    schedulePhaseInput(phase, index === compIndex ? { endDate: endUnix } : {}),
  );
  const updated = await getStripe().subscriptionSchedules.update(schedule.id, {
    end_behavior: "cancel",
    proration_behavior: "none",
    phases,
  }, {
    idempotencyKey: `gymx2-free-invite-user-cancel-${invite.id}-${endUnix}-${scheduleCancellationFingerprint(schedule)}-${randomUUID()}`,
  });
  const confirmed = await getStripe().subscriptionSchedules.retrieve(updated.id);
  const confirmedComp = scheduleCompPhase(confirmed, basePriceId, couponId);
  const providerConfirmed = confirmed.status === "active" && confirmed.end_behavior === "cancel" &&
    confirmed.subscription === invite.stripe_subscription_id &&
    confirmed.metadata?.free_invite_id === invite.id &&
    confirmed.phases.length === compIndex + 1 && confirmed.phases.at(-1)?.end_date === endUnix &&
    confirmedComp?.end_date === endUnix;
  return providerConfirmed
    ? confirmVerifiedFreeInviteUserCancellation(invite, confirmed.id, cancelAt)
    : false;
}

async function confirmVerifiedFreeInviteUserCancellation(
  invite: FreeInviteBilling,
  scheduleId: string | null,
  cancelAt: string,
) {
  if (!invite.stripe_subscription_id) return false;
  const { data, error } = await createAdminClient().rpc("service_confirm_free_invite_comp_cancellation", {
    target_invite_id: invite.id,
    target_subscription_id: invite.stripe_subscription_id,
    target_schedule_id: scheduleId,
    target_cancel_at: cancelAt,
  });
  return !error && data === true;
}

async function cancelExpiredFreeInviteUserOptOut(
  invite: FreeInviteBilling,
  subscription: Stripe.Subscription,
  cancelAt: string,
) {
  if (!invite.user_cancel_requested_at || Date.parse(cancelAt) > Date.now()) return false;
  if (subscription.status === "incomplete_expired") {
    if (invite.status !== "converted") return true;
    const { data, error } = await createAdminClient().rpc(
      "service_mark_converted_free_invite_subscription_canceled",
      {
        target_invite_id: invite.id,
        target_subscription_id: subscription.id,
        target_ended_at: new Date().toISOString(),
      },
    );
    return !error && data === true;
  }
  if (subscription.status === "canceled") {
    return reconcileCanceledFreeInviteSubscription(subscription.id, invite.id).catch(() => false);
  }
  const fingerprint = createHash("sha256").update(JSON.stringify({
    status: subscription.status,
    cancelAt: subscription.cancel_at,
    schedule: stripeId(subscription.schedule),
    periodEnd: subscription.items.data[0]?.current_period_end ?? null,
  })).digest("hex").slice(0, 16);
  const stripe = getStripe();
  await stripe.subscriptions.cancel(subscription.id, { prorate: false }, {
    idempotencyKey: `gymx2-free-invite-user-cancel-expired-${invite.id}-${Math.floor(Date.parse(cancelAt) / 1000)}-${fingerprint}-${randomUUID()}`,
  });
  const confirmed = await stripe.subscriptions.retrieve(subscription.id);
  if (!["canceled", "incomplete_expired"].includes(confirmed.status)) return false;
  if (confirmed.status === "canceled") {
    return reconcileCanceledFreeInviteSubscription(subscription.id, invite.id).catch(() => false);
  }
  if (invite.status === "converted") {
    const { data, error } = await createAdminClient().rpc(
      "service_mark_converted_free_invite_subscription_canceled",
      {
        target_invite_id: invite.id,
        target_subscription_id: subscription.id,
        target_ended_at: new Date().toISOString(),
      },
    );
    return !error && data === true;
  }
  return true;
}

async function ensureLifetimeNativeUserCancellation(input: {
  invite: FreeInviteBilling;
  userId: string;
  subscription: Stripe.Subscription;
  cancelAt: string;
}) {
  const { invite, userId, subscription, cancelAt } = input;
  const cancelAtMs = Date.parse(cancelAt);
  const effectiveEnd = effectiveFreeInviteCompEnd(invite);
  const endUnix = Math.floor(cancelAtMs / 1000);
  if (!effectiveEnd || !invite.is_lifetime || !invite.stripe_subscription_id ||
    !Number.isFinite(cancelAtMs) || Date.parse(effectiveEnd) !== cancelAtMs ||
    subscription.id !== invite.stripe_subscription_id || subscription.status !== "active" ||
    subscription.metadata?.kind !== "platform_membership" ||
    subscription.metadata.free_invite_id !== invite.id || subscription.metadata.member_id !== userId ||
    subscriptionCustomerId(subscription) !== invite.stripe_customer_id || stripeId(subscription.schedule)) return false;

  const { data: recorded, error: recordError } = await createAdminClient().rpc(
    "service_schedule_free_invite_comp_cancellation",
    {
      target_invite_id: invite.id,
      target_subscription_id: subscription.id,
      target_schedule_id: null,
      target_cancel_at: cancelAt,
    },
  );
  if (recordError || recorded !== true) return false;
  if (subscription.cancel_at === endUnix) {
    return confirmVerifiedFreeInviteUserCancellation(invite, null, cancelAt);
  }

  const fingerprint = createHash("sha256").update(JSON.stringify({
    status: subscription.status,
    cancelAt: subscription.cancel_at,
    schedule: stripeId(subscription.schedule),
  })).digest("hex").slice(0, 16);
  await getStripe().subscriptions.update(subscription.id, {
    cancel_at: endUnix,
    proration_behavior: "none",
  }, { idempotencyKey: `gymx2-free-invite-user-cancel-${invite.id}-${endUnix}-${fingerprint}-${randomUUID()}` });
  const confirmed = await getStripe().subscriptions.retrieve(subscription.id, { expand: ["schedule"] });
  const providerConfirmed = confirmed.status === "active" && confirmed.cancel_at === endUnix &&
    confirmed.metadata?.kind === "platform_membership" &&
    confirmed.metadata.free_invite_id === invite.id && confirmed.metadata.member_id === userId &&
    subscriptionCustomerId(confirmed) === invite.stripe_customer_id && !stripeId(confirmed.schedule);
  return providerConfirmed
    ? confirmVerifiedFreeInviteUserCancellation(invite, null, cancelAt)
    : false;
}

async function reconcileFreeInviteUserCancellation(invite: FreeInviteBilling, userId: string) {
  const cancelAt = effectiveFreeInviteCompEnd(invite);
  if (!invite.user_cancel_requested_at || !cancelAt || !invite.stripe_subscription_id) return false;
  const subscription = await getStripe().subscriptions.retrieve(invite.stripe_subscription_id, {
    expand: ["items.data.discounts", "schedule"],
  });
  if (
    subscription.metadata?.kind !== "platform_membership" || subscription.metadata.free_invite_id !== invite.id ||
    subscription.metadata.member_id !== userId || subscriptionCustomerId(subscription) !== invite.stripe_customer_id
  ) return false;
  if (Date.parse(cancelAt) <= Date.now()) {
    return cancelExpiredFreeInviteUserOptOut(invite, subscription, cancelAt);
  }
  if (subscription.status !== "active") return false;
  const scheduleId = stripeId(subscription.schedule);
  if (!scheduleId) {
    return invite.is_lifetime
      ? ensureLifetimeNativeUserCancellation({ invite, userId, subscription, cancelAt })
      : false;
  }
  const basePriceId = invitePriceId(invite);
  const couponId = invite.coupon_id || invite.stripe_coupon_id;
  if (!basePriceId || !couponId) return false;
  const schedule = await getStripe().subscriptionSchedules.retrieve(scheduleId);
  return ensureFreeInviteUserCancellationSchedule({ invite, schedule, cancelAt, basePriceId, couponId });
}

export async function cancelFreeInviteCompAtEnd(userId: string): Promise<FreeInviteLifecycleResult> {
  let inviteId: string | null = null;
  try {
    const membership = await readCompMembership(userId);
    if (!membership?.free_invite_id || !membership.stripe_subscription_id || membership.member_id !== userId) {
      return { ok: false, error: "invite_comp_cancellation_unavailable" };
    }
    inviteId = membership.free_invite_id;
    const { invite, subscription } = await loadBoundInviteSubscription({
      inviteId,
      userId,
    });
    const cancelAt = effectiveFreeInviteCompEnd(invite);
    if (subscription.id !== membership.stripe_subscription_id || invite.status !== "active_comp" ||
      invite.is_lifetime !== Boolean(membership.comp_is_lifetime) || !cancelAt || Date.parse(cancelAt) <= Date.now()) {
      return { ok: false, error: "invite_comp_cancellation_unavailable" };
    }
    const couponId = invite.coupon_id || invite.stripe_coupon_id;
    const basePriceId = invitePriceId(invite);
    if (!couponId || !basePriceId) return { ok: false, error: "invite_comp_cancellation_unavailable" };
    const scheduleId = stripeId(subscription.schedule);
    let saved = false;
    if (scheduleId) {
      const schedule = await getStripe().subscriptionSchedules.retrieve(scheduleId);
      saved = await ensureFreeInviteUserCancellationSchedule({ invite, schedule, cancelAt, basePriceId, couponId });
    } else if (invite.is_lifetime) {
      saved = await ensureLifetimeNativeUserCancellation({ invite, userId, subscription, cancelAt });
    }
    if (saved) return { ok: true };
    const latest = await loadFreeInviteForBilling(invite.id, userId).catch(() => null);
    return latest?.user_cancel_requested_at
      ? { ok: false, error: "invite_comp_cancellation_pending" }
      : { ok: false, error: "invite_comp_cancellation_unavailable" };
  } catch {
    const latest = inviteId ? await loadFreeInviteForBilling(inviteId, userId).catch(() => null) : null;
    return latest?.user_cancel_requested_at
      ? { ok: false, error: "invite_comp_cancellation_pending" }
      : { ok: false, error: "invite_comp_cancellation_unavailable" };
  }
}

function localeDate(value: string, locale: Locale) {
  return new Date(value).toLocaleDateString(locale === "es" ? "es-419" : "en-US", {
    month: "long", day: "numeric", year: "numeric", timeZone: "UTC",
  });
}

async function claimFreeInviteOutbox(limit: number) {
  const { data, error } = await createAdminClient().rpc("service_claim_free_invite_outbox", {
    target_limit: limit,
  });
  if (error) throw new Error("Free invite email work could not be claimed.");
  return Array.isArray(data) ? data as FreeInviteOutboxRow[] : [];
}

async function finishFreeInviteOutbox(row: FreeInviteOutboxRow) {
  const { data, error } = await createAdminClient().rpc("service_finish_free_invite_outbox", {
    target_outbox_id: row.outbox_id,
    target_lease_token: row.lease_token,
  });
  if (error || data !== true) throw new Error("Free invite email work could not be completed.");
}

async function retryFreeInviteOutbox(row: FreeInviteOutboxRow, errorCode: string) {
  const safeCode = /^[a-z0-9_]{1,64}$/.test(errorCode) ? errorCode : "delivery_unavailable";
  const { data, error } = await createAdminClient().rpc("service_fail_free_invite_outbox", {
    target_outbox_id: row.outbox_id,
    target_lease_token: row.lease_token,
    target_error_code: safeCode,
  });
  if (error || data !== true) throw new Error("Free invite email retry could not be scheduled.");
}

async function upcomingScheduleBaseCharge(input: {
  scheduleId: string;
  basePriceId: string;
}) {
  const invoice = await getStripe().invoices.createPreview({
    schedule: input.scheduleId,
    preview_mode: "next",
  });
  return verifiedFreeInviteUpcomingCharge(invoice, input.basePriceId);
}

async function refreshReminderSnapshot(row: FreeInviteOutboxRow, invite: FreeInviteBilling) {
  const isLifetimePaidTransition = invite.is_lifetime && Boolean(invite.early_end_at && invite.early_end_schedule_id);
  if (invite.user_cancel_requested_at || invite.status !== "active_comp" || (invite.is_lifetime && !isLifetimePaidTransition) ||
    (invite.early_end_at && !isLifetimePaidTransition) ||
    (invite.early_end_requested_at && !isLifetimePaidTransition) ||
    (invite.early_end_notice_end_at && !isLifetimePaidTransition) ||
    !invite.stripe_subscription_id || !invitePriceId(invite) || !row.first_charge_at) return null;
  const stripe = getStripe();
  const subscription = await stripe.subscriptions.retrieve(invite.stripe_subscription_id, {
    expand: ["schedule"],
  });
  if (
    subscription.metadata?.kind !== "platform_membership" ||
    subscription.metadata.free_invite_id !== invite.id ||
    subscription.metadata.member_id !== row.user_id ||
    subscriptionCustomerId(subscription) !== invite.stripe_customer_id
  ) return null;
  const scheduleId = stripeId(subscription.schedule);
  if (!scheduleId) return null;
  const actual = await upcomingScheduleBaseCharge({ scheduleId, basePriceId: invitePriceId(invite)! });
  if (!actual) return null;
  const { data, error } = await createAdminClient().rpc("service_set_free_invite_first_charge", {
    target_invite_id: invite.id,
    target_subscription_id: subscription.id,
    target_schedule_id: scheduleId,
    target_first_charge_at: actual.chargeAt,
    target_first_charge_amount_cents: actual.amountCents,
    target_first_charge_currency: "USD",
  });
  if (error || data !== true) return null;
  const now = Date.now();
  const daysUntilCharge = (Date.parse(actual.chargeAt) - now) / (24 * 60 * 60 * 1000);
  if (daysUntilCharge <= 0 || daysUntilCharge > 7) return null;
  return actual;
}

async function hasUsableDefaultPaymentMethod(subscription: Stripe.Subscription) {
  if (stripeId(subscription.default_payment_method)) return true;
  const customer = await getStripe().customers.retrieve(subscriptionCustomerId(subscription));
  if ((customer as Stripe.DeletedCustomer).deleted) return false;
  return Boolean(stripeId((customer as Stripe.Customer).invoice_settings?.default_payment_method));
}

async function confirmEarlyEndAfterNotice(
  row: Pick<FreeInviteOutboxRow, "invite_id" | "user_id">,
  invite: FreeInviteBilling,
  noticeEndAt: string,
) {
  const basePriceId = invitePriceId(invite);
  if (invite.status !== "active_comp" || !invite.stripe_subscription_id || !noticeEndAt) return false;
  if (invite.user_cancel_requested_at) {
    await reconcileFreeInviteUserCancellation(invite, row.user_id).catch(() => false);
    return false;
  }
  const endUnix = Math.floor(Date.parse(noticeEndAt) / 1000);
  // Retries after the notice was already delivered may occur closer to the scheduled end.
  if (!Number.isSafeInteger(endUnix) || endUnix * 1000 <= Date.now() + 60_000) return false;
  if (invite.is_lifetime) return monitorLifetimeFreeInviteEnd(invite, row.user_id, noticeEndAt);
  if (!basePriceId || !(invite.coupon_id || invite.stripe_coupon_id)) return false;
  const stripe = getStripe();
  const subscription = await stripe.subscriptions.retrieve(invite.stripe_subscription_id, {
    expand: ["items.data.discounts", "discounts", "schedule"],
  });
  if (
    subscription.metadata?.kind !== "platform_membership" ||
    subscription.metadata.free_invite_id !== invite.id ||
    subscription.metadata.member_id !== row.user_id ||
    subscriptionCustomerId(subscription) !== invite.stripe_customer_id ||
    subscription.status !== "active"
  ) return false;
  const beforeMutationInvite = await loadFreeInviteForBilling(invite.id, row.user_id);
  if (!beforeMutationInvite || beforeMutationInvite.status !== "active_comp") return false;
  if (beforeMutationInvite.user_cancel_requested_at) {
    await reconcileFreeInviteUserCancellation(beforeMutationInvite, row.user_id).catch(() => false);
    return false;
  }
  const scheduleId = stripeId(subscription.schedule);
  let schedule: Stripe.SubscriptionSchedule;
  if (scheduleId) {
    schedule = await stripe.subscriptionSchedules.retrieve(scheduleId);
  } else {
    schedule = await stripe.subscriptionSchedules.create({ from_subscription: subscription.id }, {
      idempotencyKey: `gymx2-free-invite-early-end-schedule-${invite.id}`,
    });
  }
  const owned = await proveFreeInviteScheduleOwnership({
    schedule,
    subscriptionId: subscription.id,
    inviteId: invite.id,
    idempotencyKey: `gymx2-free-invite-early-end-schedule-${invite.id}`,
  });
  if (!owned) return false;
  schedule = owned;
  const couponId = invite.coupon_id || invite.stripe_coupon_id!;
  const comp = scheduleCompPhase(schedule, basePriceId, couponId);
  const currentStart = schedule.current_phase?.start_date;
  if (!comp || !currentStart || comp.start_date !== currentStart) return false;
  const firstPaidAlready = schedule.phases.some((phase) =>
    phase.start_date === endUnix && phase.items.some((item) => stripeId(item.price) === basePriceId) &&
    !phase.items.some((item) => stripeId(item.price) === basePriceId &&
      item.discounts.some((discount) => scheduleDiscountHasCoupon(discount, couponId))),
  );
  const alreadyScheduled = comp.end_date === endUnix && firstPaidAlready;
  if (!alreadyScheduled && comp.end_date <= endUnix) return false;
  let updated = schedule;
  if (!alreadyScheduled) {
    const compIndex = schedule.phases.indexOf(comp);
    const phases: Stripe.SubscriptionScheduleUpdateParams.Phase[] = [
      ...schedule.phases.slice(0, compIndex).map((phase) => schedulePhaseInput(phase)),
      schedulePhaseInput(comp, { endDate: endUnix }),
      {
        duration: { interval: "month", interval_count: 1 },
        items: comp.items.map((item) => {
          const priceId = stripeId(item.price);
          if (!priceId) throw new Error("The platform schedule has an invalid price.");
          return {
            price: priceId,
            quantity: item.quantity ?? 1,
            discounts: schedulePhaseDiscounts(priceId === basePriceId
              ? item.discounts.filter((discount) => !scheduleDiscountHasCoupon(discount, couponId))
              : item.discounts),
            ...(item.tax_rates?.length
              ? { tax_rates: item.tax_rates.map((rate) => stripeId(rate)!).filter(Boolean) }
              : {}),
          };
        }),
        discounts: schedulePhaseDiscounts(comp.discounts),
        billing_cycle_anchor: "phase_start",
        proration_behavior: "none",
        ...(comp.default_tax_rates?.length
          ? { default_tax_rates: comp.default_tax_rates.map((rate) => stripeId(rate)!).filter(Boolean) }
          : {}),
        ...(comp.automatic_tax
          ? {
            automatic_tax: {
              enabled: comp.automatic_tax.enabled,
              ...(comp.automatic_tax.liability?.account
                ? {
                  liability: {
                    type: comp.automatic_tax.liability.type,
                    account: stripeId(comp.automatic_tax.liability.account)!,
                  },
                }
                : comp.automatic_tax.liability?.type === "self"
                  ? { liability: { type: "self" as const } }
                  : {}),
            },
          }
          : {}),
        ...(comp.metadata ? { metadata: comp.metadata } : {}),
      },
    ];
    updated = await stripe.subscriptionSchedules.update(schedule.id, {
      end_behavior: "release",
      proration_behavior: "none",
      metadata: {
        kind: "gymx2_free_invite",
        free_invite_id: invite.id,
      },
      phases,
    }, {
      idempotencyKey: `gymx2-free-invite-early-end-${invite.id}-${endUnix}`,
    });
  }
  const confirmed = await stripe.subscriptionSchedules.retrieve(updated.id);
  const afterMutationInvite = await loadFreeInviteForBilling(invite.id, row.user_id);
  if (!afterMutationInvite || afterMutationInvite.status !== "active_comp") return false;
  if (afterMutationInvite.user_cancel_requested_at) {
    await reconcileFreeInviteUserCancellation(afterMutationInvite, row.user_id).catch(() => false);
    return false;
  }
  const confirmedComp = scheduleCompPhase(confirmed, basePriceId, couponId);
  const firstPaid = confirmed.phases.find((phase) =>
    phase.start_date === endUnix && phase.items.some((item) => stripeId(item.price) === basePriceId) &&
    !phase.items.some((item) => stripeId(item.price) === basePriceId && item.discounts.some((discount) => scheduleDiscountHasCoupon(discount, couponId))),
  );
  if (
    confirmed.status !== "active" || confirmed.end_behavior !== "release" ||
    confirmed.subscription !== subscription.id || confirmedComp?.end_date !== endUnix ||
    !firstPaid
  ) return false;
  const charge = invite.is_lifetime
    ? null
    : await upcomingScheduleBaseCharge({ scheduleId: confirmed.id, basePriceId });
  if (!invite.is_lifetime && charge && Date.parse(charge.chargeAt) !== endUnix * 1000) return false;
  const { data, error } = await createAdminClient().rpc("service_confirm_free_invite_early_end", {
    target_invite_id: invite.id,
    target_subscription_id: subscription.id,
    target_schedule_id: confirmed.id,
    target_early_end_at: noticeEndAt,
    target_first_charge_at: charge?.chargeAt ?? null,
    target_first_charge_amount_cents: charge?.amountCents ?? null,
    target_first_charge_currency: charge ? "USD" : null,
  });
  if (!error && data === true) return true;
  const latestInvite = await loadFreeInviteForBilling(invite.id, row.user_id).catch(() => null);
  if (latestInvite?.user_cancel_requested_at) {
    await reconcileFreeInviteUserCancellation(latestInvite, row.user_id).catch(() => false);
  }
  return false;
}

export async function confirmLifetimeFreeInviteEndAfterNotice(
  invite: FreeInviteBilling,
  userId: string,
  endUnix: number,
) {
  if (!invite.is_lifetime || invite.status !== "active_comp" || !invite.stripe_subscription_id ||
    !Number.isSafeInteger(endUnix) || endUnix * 1000 <= Date.now() + 60_000) return false;
  if (invite.user_cancel_requested_at) {
    await reconcileFreeInviteUserCancellation(invite, userId).catch(() => false);
    return false;
  }
  const latestBeforeMutation = await loadFreeInviteForBilling(invite.id, userId);
  if (!latestBeforeMutation || latestBeforeMutation.status !== "active_comp") return false;
  if (latestBeforeMutation.user_cancel_requested_at) {
    await reconcileFreeInviteUserCancellation(latestBeforeMutation, userId).catch(() => false);
    return false;
  }
  const stripe = getStripe();
  const subscription = await stripe.subscriptions.retrieve(invite.stripe_subscription_id);
  if (
    subscription.metadata?.kind !== "platform_membership" ||
    subscription.metadata.free_invite_id !== invite.id ||
    subscription.metadata.member_id !== userId ||
    subscription.metadata.free_invite_role !== invite.role ||
    subscription.metadata.free_invite_duration !== "lifetime" ||
    subscriptionCustomerId(subscription) !== invite.stripe_customer_id ||
    subscription.status !== "active" || stripeId(subscription.schedule) ||
    (invite.livemode != null && subscription.livemode !== invite.livemode) ||
    (subscription.cancel_at != null && subscription.cancel_at !== endUnix)
  ) return false;
  if (subscription.cancel_at !== endUnix) {
    await stripe.subscriptions.update(subscription.id, {
      cancel_at: endUnix,
      proration_behavior: "none",
    }, {
      idempotencyKey: `gymx2-free-invite-lifetime-end-${invite.id}-${endUnix}`,
    });
  }
  const confirmed = await stripe.subscriptions.retrieve(subscription.id);
  const latestAfterMutation = await loadFreeInviteForBilling(invite.id, userId);
  if (!latestAfterMutation || latestAfterMutation.status !== "active_comp") return false;
  if (latestAfterMutation.user_cancel_requested_at) {
    await reconcileFreeInviteUserCancellation(latestAfterMutation, userId).catch(() => false);
    return false;
  }
  if (
    confirmed.status !== "active" || confirmed.cancel_at !== endUnix ||
    confirmed.metadata?.free_invite_id !== invite.id || confirmed.metadata.member_id !== userId ||
    stripeId(confirmed.schedule)
  ) return false;
  const { data, error } = await createAdminClient().rpc("service_confirm_free_invite_early_end", {
    target_invite_id: invite.id,
    target_subscription_id: subscription.id,
    target_schedule_id: null,
    target_early_end_at: new Date(endUnix * 1000).toISOString(),
    target_first_charge_at: null,
    target_first_charge_amount_cents: null,
    target_first_charge_currency: null,
  });
  if (!error && data === true) return true;
  const latestInvite = await loadFreeInviteForBilling(invite.id, userId).catch(() => null);
  if (latestInvite?.user_cancel_requested_at) {
    await reconcileFreeInviteUserCancellation(latestInvite, userId).catch(() => false);
  }
  return false;
}

export async function monitorLifetimeFreeInviteEnd(invite: FreeInviteBilling, userId: string, endAt: string) {
  const endUnix = Math.floor(Date.parse(endAt) / 1000);
  if (!invite.is_lifetime || invite.status !== "active_comp" || !invite.stripe_subscription_id ||
    !Number.isSafeInteger(endUnix)) return false;
  if (invite.user_cancel_requested_at) {
    return reconcileFreeInviteUserCancellation(invite, userId).catch(() => false);
  }
  // The seven-day deadline is the cancellation fallback. A card added after the boundary requires
  // an ordinary new checkout and must not resurrect this comp subscription.
  if (endUnix * 1000 <= Date.now()) return true;
  const stripe = getStripe();
  let subscription = await stripe.subscriptions.retrieve(invite.stripe_subscription_id, {
    expand: ["items.data.discounts", "discounts", "schedule"],
  });
  if (
    subscription.status !== "active" ||
    subscription.metadata?.kind !== "platform_membership" ||
    subscription.metadata.free_invite_id !== invite.id ||
    subscription.metadata.member_id !== userId ||
    subscription.metadata.free_invite_role !== invite.role ||
    subscription.metadata.free_invite_duration !== "lifetime" ||
    subscriptionCustomerId(subscription) !== invite.stripe_customer_id ||
    (invite.livemode != null && subscription.livemode !== invite.livemode)
  ) return false;

  const beforeScheduleOperation = await loadFreeInviteForBilling(invite.id, userId);
  if (!beforeScheduleOperation || beforeScheduleOperation.status !== "active_comp") return false;
  if (beforeScheduleOperation.user_cancel_requested_at) {
    await reconcileFreeInviteUserCancellation(beforeScheduleOperation, userId).catch(() => false);
    return false;
  }

  if (!await hasUsableDefaultPaymentMethod(subscription)) {
    return confirmLifetimeFreeInviteEndAfterNotice(invite, userId, endUnix);
  }
  const basePriceId = invitePriceId(invite);
  const couponId = invite.coupon_id || invite.stripe_coupon_id;
  if (!basePriceId || !couponId || (subscription.discounts ?? []).length > 0) return false;
  const matchingItem = subscription.items.data.find((item) => item.price.id === basePriceId);
  if (!matchingItem || (matchingItem.quantity ?? 1) !== 1 || !matchingItem.discounts?.some((discount) =>
    stripeDiscountCouponId(discount) === couponId)) return false;

  // First persist the no-card fallback. The next call can replace it only after the schedule is
  // attached and reread with the exact paid phase at the notice boundary.
  if (!stripeId(subscription.schedule)) {
    if (!await confirmLifetimeFreeInviteEndAfterNotice(invite, userId, endUnix)) return false;
    subscription = await stripe.subscriptions.retrieve(invite.stripe_subscription_id, {
      expand: ["items.data.discounts", "discounts", "schedule"],
    });
  }

  const { data: operationData, error: operationError } = await createAdminClient().rpc(
    "service_reserve_free_invite_lifetime_early_end_schedule",
    {
      target_invite_id: invite.id,
      target_user_id: userId,
      target_early_end_at: endAt,
    },
  );
  const operation = one(operationData) as {
    invite_id?: string;
    user_id?: string;
    operation_key?: string;
    operation_started_at?: string;
    schedule_id?: string | null;
    operation_schedule_id?: string | null;
    manual_attention?: boolean;
  } | null;
  const expectedScheduleKey = `gymx2-free-invite-lifetime-early-end:${invite.id}`;
  if (
    operationError || !operation || operation.manual_attention ||
    operation.invite_id !== invite.id || operation.user_id !== userId ||
    operation.operation_key !== expectedScheduleKey ||
    !operation.operation_started_at || !Number.isFinite(Date.parse(operation.operation_started_at)) ||
    (operation.operation_schedule_id && operation.schedule_id !== operation.operation_schedule_id)
  ) return false;
  const persistedScheduleId = operation.schedule_id ?? null;
  const scheduleKey = operation.operation_key;
  const attachedScheduleId = stripeId(subscription.schedule);
  if (persistedScheduleId && attachedScheduleId !== persistedScheduleId) return false;
  if (!attachedScheduleId && persistedScheduleId) return false;
  let schedule: Stripe.SubscriptionSchedule;
  if (attachedScheduleId) {
    schedule = await stripe.subscriptionSchedules.retrieve(attachedScheduleId);
  } else {
    schedule = await stripe.subscriptionSchedules.create({ from_subscription: subscription.id }, {
      idempotencyKey: scheduleKey,
    });
  }
  if (stripeId(schedule.subscription) !== subscription.id || schedule.status !== "active") return false;
  const owned = await proveFreeInviteScheduleOwnership({
    schedule,
    subscriptionId: subscription.id,
    inviteId: invite.id,
    idempotencyKey: scheduleKey,
    knownScheduleId: persistedScheduleId,
    operationStartedAt: operation.operation_started_at,
  });
  if (!owned) return false;
  schedule = owned;
  const beforeAttach = await loadFreeInviteForBilling(invite.id, userId);
  if (!beforeAttach || beforeAttach.status !== "active_comp") return false;
  if (beforeAttach.user_cancel_requested_at) {
    await reconcileFreeInviteUserCancellation(beforeAttach, userId).catch(() => false);
    return false;
  }
  const { data: attached, error: attachError } = await createAdminClient().rpc(
    "service_attach_free_invite_lifetime_early_end_schedule",
    {
      target_invite_id: invite.id,
      target_user_id: userId,
      target_early_end_at: endAt,
      target_operation_key: scheduleKey,
      target_schedule_id: schedule.id,
    },
  );
  if (attachError || attached !== true) return false;
  const beforePhaseMutation = await loadFreeInviteForBilling(invite.id, userId);
  if (!beforePhaseMutation || beforePhaseMutation.status !== "active_comp") return false;
  if (beforePhaseMutation.user_cancel_requested_at) {
    await reconcileFreeInviteUserCancellation(beforePhaseMutation, userId).catch(() => false);
    return false;
  }

  const comp = scheduleCompPhase(schedule, basePriceId, couponId);
  const current = schedule.current_phase;
  const currentIndex = current
    ? schedule.phases.findIndex((phase) => phase.start_date === current.start_date && phase.end_date === current.end_date)
    : -1;
  const alreadyConfigured = schedule.metadata?.kind === "gymx2_free_invite" &&
    schedule.metadata.free_invite_id === invite.id && comp?.end_date === endUnix &&
    schedule.phases.some((phase) => phase.start_date === endUnix &&
      phase.items.some((item) => stripeId(item.price) === basePriceId) &&
      !phase.items.some((item) => stripeId(item.price) === basePriceId &&
        item.discounts.some((discount) => scheduleDiscountHasCoupon(discount, couponId))));
  if (!comp || !current || comp.start_date !== current.start_date || currentIndex < 0 ||
    (comp.end_date <= endUnix && !alreadyConfigured) || endUnix <= current.start_date) return false;
  if (!alreadyConfigured) {
    const paidPhase: Stripe.SubscriptionScheduleUpdateParams.Phase = {
      start_date: endUnix,
      duration: { interval: "month", interval_count: 1 },
      items: comp.items.map((item) => {
        const priceId = stripeId(item.price);
        if (!priceId) throw new Error("The platform schedule has an invalid price.");
        return {
          price: priceId,
          quantity: item.quantity ?? 1,
          discounts: schedulePhaseDiscounts(priceId === basePriceId
            ? item.discounts.filter((discount) => !scheduleDiscountHasCoupon(discount, couponId))
            : item.discounts),
          ...(item.tax_rates?.length
            ? { tax_rates: item.tax_rates.map((rate) => stripeId(rate)!).filter(Boolean) }
            : {}),
        };
      }),
      discounts: schedulePhaseDiscounts(comp.discounts),
      billing_cycle_anchor: "phase_start",
      proration_behavior: "none",
      metadata: inviteMetadata({ inviteId: invite.id, redemptionId: "", role: invite.role, durationMonths: null }),
      ...(comp.default_tax_rates?.length
        ? { default_tax_rates: comp.default_tax_rates.map((rate) => stripeId(rate)!).filter(Boolean) }
        : {}),
    };
    const updated = await stripe.subscriptionSchedules.update(schedule.id, {
      end_behavior: "release",
      proration_behavior: "none",
      metadata: { kind: "gymx2_free_invite", free_invite_id: invite.id },
      phases: [schedulePhaseInput(comp, { endDate: endUnix }), paidPhase],
    }, { idempotencyKey: `gymx2-free-invite-early-end-paid:${invite.id}:${endUnix}` });
    schedule = await stripe.subscriptionSchedules.retrieve(updated.id);
  }

  const afterPhaseMutation = await loadFreeInviteForBilling(invite.id, userId);
  if (!afterPhaseMutation || afterPhaseMutation.status !== "active_comp") return false;
  if (afterPhaseMutation.user_cancel_requested_at) {
    await reconcileFreeInviteUserCancellation(afterPhaseMutation, userId).catch(() => false);
    return false;
  }

  const verifiedComp = scheduleCompPhase(schedule, basePriceId, couponId);
  const paidPhase = schedule.phases.find((phase) => phase.start_date === endUnix &&
    phase.items.some((item) => stripeId(item.price) === basePriceId) &&
    !phase.items.some((item) => stripeId(item.price) === basePriceId &&
      item.discounts.some((discount) => scheduleDiscountHasCoupon(discount, couponId))));
  if (
    schedule.id !== stripeId(subscription.schedule) && stripeId(subscription.schedule) !== null ||
    schedule.metadata?.free_invite_id !== invite.id || schedule.status !== "active" ||
    schedule.end_behavior !== "release" || schedule.subscription !== subscription.id ||
    verifiedComp?.end_date !== endUnix || !paidPhase || paidPhase.start_date !== endUnix
  ) return false;

  subscription = await stripe.subscriptions.retrieve(subscription.id, {
    expand: ["items.data.discounts", "schedule"],
  });
  const beforeCancelAtClear = await loadFreeInviteForBilling(invite.id, userId);
  if (!beforeCancelAtClear || beforeCancelAtClear.status !== "active_comp") return false;
  if (beforeCancelAtClear.user_cancel_requested_at) {
    await reconcileFreeInviteUserCancellation(beforeCancelAtClear, userId).catch(() => false);
    return false;
  }
  if (subscription.cancel_at === endUnix) {
    await stripe.subscriptions.update(subscription.id, { cancel_at: null, proration_behavior: "none" }, {
      idempotencyKey: `gymx2-free-invite-lifetime-clear-cancel:${invite.id}:${endUnix}`,
    });
    subscription = await stripe.subscriptions.retrieve(subscription.id, { expand: ["schedule"] });
  }
  const afterCancelAtClear = await loadFreeInviteForBilling(invite.id, userId);
  if (!afterCancelAtClear || afterCancelAtClear.status !== "active_comp") return false;
  if (afterCancelAtClear.user_cancel_requested_at) {
    await reconcileFreeInviteUserCancellation(afterCancelAtClear, userId).catch(() => false);
    return false;
  }
  if (subscription.status !== "active" || stripeId(subscription.schedule) !== schedule.id ||
    subscription.cancel_at === endUnix) return false;
  const preview = await upcomingScheduleBaseCharge({ scheduleId: schedule.id, basePriceId });
  if (preview && Date.parse(preview.chargeAt) !== endUnix * 1000) return false;
  const beforeConfirm = await loadFreeInviteForBilling(invite.id, userId);
  if (!beforeConfirm || beforeConfirm.status !== "active_comp") return false;
  if (beforeConfirm.user_cancel_requested_at) {
    await reconcileFreeInviteUserCancellation(beforeConfirm, userId).catch(() => false);
    return false;
  }
  const { data, error } = await createAdminClient().rpc("service_confirm_free_invite_early_end", {
    target_invite_id: invite.id,
    target_subscription_id: subscription.id,
    target_schedule_id: schedule.id,
    target_early_end_at: endAt,
    target_first_charge_at: preview?.chargeAt ?? null,
    target_first_charge_amount_cents: preview?.amountCents ?? null,
    target_first_charge_currency: preview ? "USD" : null,
  });
  if (!error && data === true) return true;
  const latestInvite = await loadFreeInviteForBilling(invite.id, userId).catch(() => null);
  if (latestInvite?.user_cancel_requested_at) {
    await reconcileFreeInviteUserCancellation(latestInvite, userId).catch(() => false);
  }
  return false;
}

async function processFreeInviteOutboxRow(row: FreeInviteOutboxRow) {
  if (!row.outbox_id || !row.lease_token || !row.invite_id || !row.user_id || !row.email) {
    await retryFreeInviteOutbox(row, "invalid_outbox_row");
    return false;
  }
  const locale: Locale = row.locale === "es" ? "es" : "en";
  const accountUrl = new URL("/membership", getSiteUrl()).toString();
  const invite = await loadFreeInviteForBilling(row.invite_id, row.user_id);
  if (
    !invite || invite.redeemed_by !== row.user_id ||
    normalizeFreeInviteEmail(invite.email) !== normalizeFreeInviteEmail(row.email) ||
    invite.role !== row.role || invite.is_lifetime !== row.is_lifetime
  ) {
    await retryFreeInviteOutbox(row, "invite_state_unavailable");
    return false;
  }

  let email;
  let earlyEnd = false;
  if (row.kind === "reminder" || row.kind === "billing_reminder" || row.kind === "first_charge_reminder") {
    if (invite.user_cancel_requested_at) {
      await finishFreeInviteOutbox(row);
      return true;
    }
    const actual = await refreshReminderSnapshot(row, invite);
    if (!actual) {
      const latestInvite = await loadFreeInviteForBilling(row.invite_id, row.user_id).catch(() => null);
      if (latestInvite?.user_cancel_requested_at) {
        await finishFreeInviteOutbox(row);
        return true;
      }
      await retryFreeInviteOutbox(row, "charge_preview_not_ready");
      return false;
    }
    email = freeInviteBillingReminderEmail({
      locale,
      chargeDate: localeDate(actual.chargeAt, locale),
      amountCents: actual.amountCents,
      basePlanAmountCents: actual.basePlanAmountCents,
      cancelUrl: accountUrl,
    });
  } else if (row.kind === "early_ending" || row.kind === "early_end_notice") {
    // A delivered notice is immutable. If the member opted out before a delayed retry,
    // finish the stale lease without sending or reinstalling the Owner's paid phase.
    if (invite.user_cancel_requested_at) {
      await finishFreeInviteOutbox(row);
      return true;
    }
    const noticeEndAt = row.notice_end_at || row.early_end_notice_end_at ||
      invite.early_end_notice_end_at || null;
    if (!noticeEndAt || invite.status !== "active_comp") {
      await retryFreeInviteOutbox(row, "early_end_state_unavailable");
      return false;
    }
    const subscription = invite.stripe_subscription_id
      ? await getStripe().subscriptions.retrieve(invite.stripe_subscription_id)
      : null;
    if (!subscription) {
      await retryFreeInviteOutbox(row, "early_end_subscription_missing");
      return false;
    }
    const hasCard = await hasUsableDefaultPaymentMethod(subscription);
    email = freeInviteEndingEarlyEmail({
      locale,
      amountCents: invite.monthly_price_cents,
      requiresCard: !hasCard,
      billingUrl: accountUrl,
    });
    earlyEnd = true;
  } else if (row.kind === "ended" || row.kind === "invite_ended") {
    if (!["ended", "converted"].includes(invite.status)) {
      await retryFreeInviteOutbox(row, "invite_not_ended");
      return false;
    }
    const subscription = invite.stripe_subscription_id
      ? await getStripe().subscriptions.retrieve(invite.stripe_subscription_id)
      : null;
    const hasCard = subscription ? await hasUsableDefaultPaymentMethod(subscription) : false;
    email = freeInviteEndedEmail({
      locale,
      ...(row.first_charge_at ? { billingDate: localeDate(row.first_charge_at, locale) } : {}),
      ...(Number.isSafeInteger(row.first_charge_amount_cents) && row.first_charge_amount_cents! > 0
        ? { amountCents: row.first_charge_amount_cents! }
        : {}),
      requiresCard: !hasCard,
      billingUrl: accountUrl,
    });
  } else {
    await retryFreeInviteOutbox(row, "unknown_outbox_kind");
    return false;
  }

  const proposedDelivery = {
    to: row.email,
    subject: email.subject,
    html: email.html,
    text: email.text,
  };
  const { data: frozenDelivery, error: prepareError } = await createAdminClient().rpc(
    "service_prepare_free_invite_outbox_delivery",
    {
      target_outbox_id: row.outbox_id,
      target_lease_token: row.lease_token,
      target_delivery_payload: proposedDelivery,
    },
  );
  const frozen = one(frozenDelivery) as typeof proposedDelivery | null;
  if (
    prepareError || !frozen || typeof frozen.to !== "string" ||
    normalizeFreeInviteEmail(frozen.to) !== normalizeFreeInviteEmail(row.email) ||
    typeof frozen.subject !== "string" || typeof frozen.html !== "string" || typeof frozen.text !== "string"
  ) {
    await retryFreeInviteOutbox(row, "delivery_payload_unavailable");
    return false;
  }
  const sent = await sendEmail(frozen.to, {
    subject: frozen.subject,
    html: frozen.html,
    text: frozen.text,
  }, {
    idempotencyKey: `free-invite-outbox:${row.outbox_id}`,
    sensitive: true,
  });
  if (!sent) {
    await retryFreeInviteOutbox(row, "email_delivery_failed");
    return false;
  }
  await finishFreeInviteOutbox(row);
  if (earlyEnd) {
    try {
      // The first successful notice send starts the full seven-day clock. Reload the durable
      // deadline after finishing the outbox lease; the claimed row may contain a provisional date.
      const confirmedInvite = await loadFreeInviteForBilling(row.invite_id, row.user_id);
      const noticeEndAt = confirmedInvite?.early_end_notice_end_at ?? null;
      if (
        !confirmedInvite || confirmedInvite.id !== row.invite_id ||
        confirmedInvite.redeemed_by !== row.user_id || confirmedInvite.status !== "active_comp" ||
        !confirmedInvite.early_end_notice_sent_at || !noticeEndAt ||
        !Number.isFinite(Date.parse(noticeEndAt))
      ) return false;
      return await confirmEarlyEndAfterNotice(row, confirmedInvite, noticeEndAt);
    } catch {
      return false;
    }
  }
  return true;
}

async function processPendingNutritionistClosures(limit: number) {
  const { data, error } = await createAdminClient().rpc("service_list_pending_free_invite_account_closures", {
    target_limit: limit,
  });
  if (error) throw new Error("Pending nutritionist closures could not be loaded.");
  const rows = Array.isArray(data) ? data as Array<{
    invite_id: string;
    user_id: string;
    stripe_subscription_id: string | null;
    role: string;
  }> : [];
  let completed = 0;
  let retry = 0;
  for (const row of rows) {
    if (!row.invite_id || !row.user_id || row.role !== "nutritionist") {
      retry += 1;
      continue;
    }
    try {
      if (!await revalidateNutritionistClosure(row.user_id, row.invite_id, row.stripe_subscription_id)) continue;
      await verifyClosedNutritionistSubscription(row.stripe_subscription_id, row.user_id, row.invite_id);
      await closeNutritionistAuthAccount(row.user_id);
      await cancelClosedNutritionistSubscription(row.stripe_subscription_id, row.user_id, row.invite_id);
      await completeNutritionistClosure(row.user_id, row.invite_id, row.stripe_subscription_id);
      completed += 1;
    } catch {
      retry += 1;
    }
  }
  return { candidates: rows.length, completed, retry };
}

async function processPendingFreeInviteUserCancellations(limit: number) {
  const { data, error } = await createAdminClient().rpc("service_list_pending_free_invite_user_cancellations", {
    target_limit: Math.max(1, Math.min(Math.floor(limit), 100)),
  });
  if (error) throw new Error("Pending Free Invite cancellations could not be loaded.");
  const rows = Array.isArray(data) ? data as Array<{ invite_id?: unknown; user_id?: unknown }> : [];
  let completed = 0;
  let retry = 0;
  for (const row of rows) {
    if (typeof row.invite_id !== "string" || typeof row.user_id !== "string") {
      retry += 1;
      continue;
    }
    try {
      const invite = await loadFreeInviteForBilling(row.invite_id, row.user_id);
      if (!invite || invite.id !== row.invite_id || invite.redeemed_by !== row.user_id ||
        !["active_comp", "converted"].includes(invite.status) || !invite.user_cancel_requested_at) {
        retry += 1;
        continue;
      }
      if (await reconcileFreeInviteUserCancellation(invite, row.user_id)) completed += 1;
      else retry += 1;
    } catch {
      retry += 1;
    }
  }
  return { candidates: rows.length, completed, retry };
}

async function processPendingEarlyEnds(limit: number) {
  const { data, error } = await createAdminClient().rpc("service_list_pending_free_invite_early_ends", {
    target_limit: limit,
  });
  if (error) throw new Error("Pending comp endings could not be loaded.");
  const rows = Array.isArray(data) ? data as Array<{
    invite_id: string;
    user_id: string;
    notice_end_at: string;
    early_end_at?: string | null;
    monitor_lifetime_cancel?: boolean;
    has_saved_payment_method?: boolean;
  }> : [];
  let completed = 0;
  let retry = 0;
  for (const row of rows) {
    try {
      const invite = await loadFreeInviteForBilling(row.invite_id, row.user_id);
      if (!invite) {
        retry += 1;
        continue;
      }
      if (row.monitor_lifetime_cancel && row.early_end_at) {
        if (Date.parse(row.early_end_at) <= Date.now()) continue;
        if (await monitorLifetimeFreeInviteEnd(invite, row.user_id, row.early_end_at)) completed += 1;
        else retry += 1;
      } else if (await confirmEarlyEndAfterNotice(row, invite, row.notice_end_at)) completed += 1;
      else retry += 1;
    } catch {
      retry += 1;
    }
  }
  return { candidates: rows.length, completed, retry };
}

async function processDueFreeInviteEnds(limit: number) {
  const { data, error } = await createAdminClient().rpc("service_list_free_invites_due_to_end", {
    target_limit: Math.max(1, Math.min(Math.floor(limit), 100)),
  });
  if (error) throw new Error("Due Free Invite endings could not be loaded.");
  const rows = Array.isArray(data) ? data as Array<{
    invite_id?: unknown;
    stripe_subscription_id?: unknown;
  }> : [];
  let completed = 0;
  let retry = 0;
  for (const row of rows) {
    if (typeof row.invite_id !== "string" || typeof row.stripe_subscription_id !== "string") {
      retry += 1;
      continue;
    }
    try {
      if (await reconcileCanceledFreeInviteSubscription(row.stripe_subscription_id, row.invite_id)) completed += 1;
      else retry += 1;
    } catch {
      retry += 1;
    }
  }
  return { candidates: rows.length, completed, retry };
}

async function discoverPendingFirstCharges(limit: number) {
  const { data, error } = await createAdminClient().rpc("service_list_free_invites_needing_first_charge", {
    target_limit: Math.max(1, Math.min(Math.floor(limit), 100)),
  });
  if (error) throw new Error("Pending Free Invite charge previews could not be loaded.");
  const rows = Array.isArray(data) ? data as FreeInviteFirstChargeCandidate[] : [];
  let set = 0;
  let retry = 0;
  const liveMode = !isStripeTestMode();
  for (const row of rows) {
    const lifetimePaidTransition = row.is_lifetime && Boolean(row.early_end_at && row.early_end_schedule_id);
    if (!row.invite_id || !row.user_id || !row.email || !row.stripe_subscription_id ||
      !row.stripe_customer_id || !row.stripe_schedule_id || !row.stripe_coupon_id ||
      !row.stripe_price_id || typeof row.stripe_livemode !== "boolean" ||
      !row.comp_ends_at || (row.is_lifetime && !lifetimePaidTransition) || row.stripe_livemode !== liveMode ||
      (lifetimePaidTransition && row.early_end_schedule_id !== row.stripe_schedule_id) ||
      !configuredPriceTier(row.stripe_price_id)) {
      retry += 1;
      continue;
    }
    try {
      const stripe = getStripe();
      const subscription = await stripe.subscriptions.retrieve(row.stripe_subscription_id, {
        expand: ["items.data.discounts", "schedule"],
      });
      if (
        subscription.livemode !== row.stripe_livemode ||
        subscription.metadata?.kind !== "platform_membership" ||
        subscription.metadata.free_invite_id !== row.invite_id ||
        subscription.metadata.member_id !== row.user_id ||
        subscription.metadata.free_invite_role !== row.role ||
        subscription.metadata.free_invite_duration !== (row.is_lifetime ? "lifetime" : String(row.duration_months)) ||
        subscriptionCustomerId(subscription) !== row.stripe_customer_id ||
        subscription.status !== "active" ||
        stripeId(subscription.schedule) !== row.stripe_schedule_id
      ) {
        retry += 1;
        continue;
      }
      const schedule = await stripe.subscriptionSchedules.retrieve(row.stripe_schedule_id);
      const expectedEnd = row.early_end_at ?? row.comp_ends_at;
      const compPhase = scheduleCompPhase(schedule, row.stripe_price_id, row.stripe_coupon_id);
      if (
        schedule.id !== row.stripe_schedule_id || schedule.subscription !== row.stripe_subscription_id ||
        schedule.metadata?.free_invite_id !== row.invite_id || schedule.status !== "active" ||
        !compPhase || compPhase.end_date !== Math.floor(Date.parse(expectedEnd) / 1000)
      ) {
        retry += 1;
        continue;
      }
      const actual = await upcomingScheduleBaseCharge({
        scheduleId: row.stripe_schedule_id,
        basePriceId: row.stripe_price_id,
      });
      if (!actual || Date.parse(actual.chargeAt) < Date.parse(expectedEnd)) continue;
      const { data: saved, error: saveError } = await createAdminClient().rpc("service_set_free_invite_first_charge", {
        target_invite_id: row.invite_id,
        target_subscription_id: row.stripe_subscription_id,
        target_schedule_id: row.stripe_schedule_id,
        target_first_charge_at: actual.chargeAt,
        target_first_charge_amount_cents: actual.amountCents,
        target_first_charge_currency: "USD",
      });
      if (saveError || saved !== true) {
        retry += 1;
        continue;
      }
      set += 1;
    } catch {
      retry += 1;
    }
  }
  return { candidates: rows.length, set, retry };
}

export async function runFreeInviteLifecycleTick() {
  const firstCharges = await discoverPendingFirstCharges(50);
  const rows = await claimFreeInviteOutbox(20);
  let sent = 0;
  let retry = 0;
  for (const row of rows) {
    try {
      if (await processFreeInviteOutboxRow(row)) sent += 1;
      else retry += 1;
    } catch {
      try {
        await retryFreeInviteOutbox(row, "lifecycle_delivery_failed");
      } catch {
        // The lease will expire and the RPC will requeue the row if this final write fails.
      }
      retry += 1;
    }
  }
  const closures = await processPendingNutritionistClosures(20);
  const cancellations = await processPendingFreeInviteUserCancellations(50);
  const earlyEnds = await processPendingEarlyEnds(20);
  const endings = await processDueFreeInviteEnds(50);
  const recoveries = await recoverFreeInviteAccountCreatedRedemptions(20);
  return {
    status: retry || closures.retry || cancellations.retry || earlyEnds.retry || endings.retry || recoveries.retry || firstCharges.retry
      ? "retry" as const : "ok" as const,
    claimed: rows.length,
    sent,
    retry: retry + closures.retry + cancellations.retry + earlyEnds.retry + endings.retry + recoveries.retry + firstCharges.retry,
    closuresCompleted: closures.completed,
    cancellationsCompleted: cancellations.completed,
    earlyEndsCompleted: earlyEnds.completed,
    endingCandidates: endings.candidates,
    endedComps: endings.completed,
    redemptionsRecovered: recoveries.completed,
    firstChargeCandidates: firstCharges.candidates,
    firstChargesSet: firstCharges.set,
  };
}
