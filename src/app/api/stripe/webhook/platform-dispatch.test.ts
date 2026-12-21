import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import type Stripe from "stripe";
import { POST } from "@/app/api/stripe/webhook/route";

const mocks = vi.hoisted(() => ({
  constructEvent: vi.fn(() => null as unknown as Stripe.Event),
  updateArmoryCheckoutStatus: vi.fn(),
  recordPurchase: vi.fn(),
  recordMembershipInvoice: vi.fn(),
  syncSubscription: vi.fn(),
  syncSubscriptionById: vi.fn(),
  recordRefundFromCharge: vi.fn(),
  releasePlatformCheckout: vi.fn(),
  syncPlatformSubscriptionById: vi.fn(),
  recordFreeInviteConversionForInvoice: vi.fn(),
  reconcileCanceledFreeInviteSubscription: vi.fn(),
  handlePrintfulApparelRiskEvent: vi.fn(),
  handlePrintfulApparelStripeEvent: vi.fn(),
  handleProgramStripeEvent: vi.fn(),
  adminClient: vi.fn(() => ({})),
  getFinanceCaptureConfiguration: vi.fn(),
  beginFinanceCaptureWebhook: vi.fn(),
  failFinanceCaptureWork: vi.fn(),
  finishFinanceCaptureWebhook: vi.fn(),
  materializeFinanceCaptureJob: vi.fn(),
  readFinanceCaptureEvidence: vi.fn(),
  renewFinanceCaptureJob: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/armory-purchases", () => ({ updateArmoryCheckoutStatus: mocks.updateArmoryCheckoutStatus }));
vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({ webhooks: { constructEvent: mocks.constructEvent } }),
}));
vi.mock("@/lib/purchases", () => ({ recordPurchase: mocks.recordPurchase }));
vi.mock("@/lib/membership-server", () => ({
  recordMembershipInvoice: mocks.recordMembershipInvoice,
  syncSubscription: mocks.syncSubscription,
  syncSubscriptionById: mocks.syncSubscriptionById,
}));
vi.mock("@/lib/refunds", () => ({
  recordRefundFromCharge: mocks.recordRefundFromCharge,
}));
vi.mock("@/lib/platform-membership-server", () => ({
  releasePlatformCheckout: mocks.releasePlatformCheckout,
  syncPlatformSubscriptionById: mocks.syncPlatformSubscriptionById,
}));
vi.mock("@/lib/free-invite-lifecycle", () => ({
  recordFreeInviteConversionForInvoice: mocks.recordFreeInviteConversionForInvoice,
  reconcileCanceledFreeInviteSubscription: mocks.reconcileCanceledFreeInviteSubscription,
}));
vi.mock("@/lib/printful/apparel-stripe-events", () => ({
  handlePrintfulApparelRiskEvent: mocks.handlePrintfulApparelRiskEvent,
  handlePrintfulApparelStripeEvent: mocks.handlePrintfulApparelStripeEvent,
}));
vi.mock("@/lib/program-billing-server", () => ({
  handleProgramStripeEvent: mocks.handleProgramStripeEvent,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: mocks.adminClient,
}));
vi.mock("@/lib/finance/capture-server", () => ({
  getFinanceCaptureConfiguration: mocks.getFinanceCaptureConfiguration,
  beginFinanceCaptureWebhook: mocks.beginFinanceCaptureWebhook,
  failFinanceCaptureWork: mocks.failFinanceCaptureWork,
  finishFinanceCaptureWebhook: mocks.finishFinanceCaptureWebhook,
  materializeFinanceCaptureJob: mocks.materializeFinanceCaptureJob,
  readFinanceCaptureEvidence: mocks.readFinanceCaptureEvidence,
  renewFinanceCaptureJob: mocks.renewFinanceCaptureJob,
}));

const WEBHOOK_SECRET = "whsec_synthetic_test_only";

type SyntheticEvent = {
  id: string;
  type: string;
  created: number;
  account: string | null;
  livemode: boolean;
  data: { object: Record<string, unknown> };
};

function prepareEvent(type: string, object: Record<string, unknown>) {
  const event = {
    id: "evt_synthetic_dispatch",
    type,
    created: 1_800_000_000,
    account: null,
    livemode: false,
    data: { object },
  } as unknown as Stripe.Event;
  mocks.constructEvent.mockReturnValue(event);
  return event as unknown as SyntheticEvent;
}

function webhookRequest(options: { signature?: string } = {}) {
  const headers = new Headers();
  if (options.signature !== undefined) {
    headers.set("stripe-signature", options.signature);
  }
  return new Request("https://gymx2.example/api/stripe/webhook", {
    method: "POST",
    headers,
    body: "synthetic signed payload",
  });
}

async function postSignedWebhook() {
  return POST(webhookRequest({ signature: "synthetic-signature" }) as never);
}

function activateCapturePipeline(domainOutcome: "completed" | "no_op" = "no_op") {
  const receiptId = "8f440000-0000-4000-8000-000000000011";
  const jobId = "8f440000-0000-4000-8000-000000000012";
  const leaseToken = "8f440000-0000-4000-8000-000000000013";
  mocks.getFinanceCaptureConfiguration.mockResolvedValue({
    active: true, processing_enabled: true, provider: "stripe", account_id: "acct_book_synthetic", livemode: false,
    forward_after: "2026-12-01T00:00:00Z", deployment_revision: "rev_synthetic",
  });
  mocks.beginFinanceCaptureWebhook.mockResolvedValue({
    status: "claimed", receipt_id: receiptId, job_id: jobId, lease_token: leaseToken, lease_generation: 1,
    domain_outcome: "pending", finance_outcome: "pending",
  });
  mocks.readFinanceCaptureEvidence.mockResolvedValue({
    outcome: "no_movement", events: [], observations: [], links: [], followups: [], safe_code: "synthetic_no_movement",
    proof: { evidence_complete: true },
  });
  mocks.materializeFinanceCaptureJob.mockResolvedValue({
    status: "no_movement", outcome: "no_movement", event_ids: [], transaction_ids: [], exception_ids: [],
    exception_count: 0, exception_digest: null, event_results: [], safe_code: "synthetic_no_movement",
  });
  mocks.finishFinanceCaptureWebhook
    .mockResolvedValueOnce({
      status: "incomplete", receipt_id: receiptId, job_id: jobId, domain_outcome: domainOutcome, finance_outcome: "pending", exception_ids: [],
    })
    .mockResolvedValueOnce({
      status: "complete", receipt_id: receiptId, job_id: jobId, domain_outcome: domainOutcome, finance_outcome: "no_movement", exception_ids: [],
    });
}

function expectNoBusinessDispatch() {
  expect(mocks.syncPlatformSubscriptionById).not.toHaveBeenCalled();
  expect(mocks.releasePlatformCheckout).not.toHaveBeenCalled();
  expect(mocks.syncSubscription).not.toHaveBeenCalled();
  expect(mocks.syncSubscriptionById).not.toHaveBeenCalled();
  expect(mocks.recordMembershipInvoice).not.toHaveBeenCalled();
  expect(mocks.recordPurchase).not.toHaveBeenCalled();
  expect(mocks.recordRefundFromCharge).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", WEBHOOK_SECRET);
  mocks.recordPurchase.mockResolvedValue(true);
  mocks.updateArmoryCheckoutStatus.mockResolvedValue(true);
  mocks.recordMembershipInvoice.mockResolvedValue(true);
  mocks.syncSubscription.mockResolvedValue(undefined);
  mocks.syncSubscriptionById.mockResolvedValue(undefined);
  mocks.recordRefundFromCharge.mockResolvedValue(undefined);
  mocks.releasePlatformCheckout.mockResolvedValue(undefined);
  mocks.handlePrintfulApparelRiskEvent.mockResolvedValue("not_apparel");
  mocks.handlePrintfulApparelStripeEvent.mockResolvedValue("not_apparel");
  mocks.handleProgramStripeEvent.mockResolvedValue("not_program");
  mocks.syncPlatformSubscriptionById.mockResolvedValue(undefined);
  mocks.recordFreeInviteConversionForInvoice.mockResolvedValue(false);
  mocks.getFinanceCaptureConfiguration.mockResolvedValue({
    active: false, processing_enabled: false, provider: null, account_id: null, livemode: null, forward_after: null, deployment_revision: null,
  });
  mocks.beginFinanceCaptureWebhook.mockResolvedValue({
    status: "inactive", receipt_id: null, job_id: null, lease_token: null, lease_generation: null,
    domain_outcome: "pending", finance_outcome: "pending",
  });
  mocks.renewFinanceCaptureJob.mockResolvedValue(true);
  mocks.failFinanceCaptureWork.mockResolvedValue(true);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("Stripe webhook signature gate", () => {
  it.each([
    { label: "a missing signing secret", secret: "", signature: "synthetic-signature" },
    { label: "a missing signature", secret: WEBHOOK_SECRET, signature: undefined },
  ])("rejects before dispatch when there is $label", async ({ secret, signature }) => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", secret);
    prepareEvent("customer.subscription.created", { id: "sub_synthetic" });

    const response = await POST(webhookRequest({ signature }) as never);

    expect(response.status).toBe(400);
    expect(mocks.constructEvent).not.toHaveBeenCalled();
    expectNoBusinessDispatch();
  });

  it("rejects an invalid signature before any business handler runs", async () => {
    mocks.constructEvent.mockImplementation(() => {
      throw new Error("synthetic signature failure");
    });

    const response = await postSignedWebhook();

    expect(response.status).toBe(400);
    expect(mocks.constructEvent).toHaveBeenCalledTimes(1);
    expect(mocks.constructEvent).toHaveBeenCalledWith(
      Buffer.from("synthetic signed payload"),
      "synthetic-signature",
      WEBHOOK_SECRET,
    );
    expectNoBusinessDispatch();
  });

  it("passes only a digest of the original signed body to capture and skips a completed active duplicate", async () => {
    mocks.getFinanceCaptureConfiguration.mockResolvedValue({
      active: true, processing_enabled: true, provider: "stripe", account_id: "acct_book_synthetic", livemode: false,
      forward_after: "2026-12-01T00:00:00Z", deployment_revision: "rev_synthetic",
    });
    mocks.beginFinanceCaptureWebhook.mockResolvedValue({
      status: "duplicate", receipt_id: "8f440000-0000-4000-8000-000000000001", job_id: "8f440000-0000-4000-8000-000000000002",
      lease_token: null, lease_generation: null, domain_outcome: "completed", finance_outcome: "ingested",
    });
    prepareEvent("charge.refunded", { id: "ch_capture_synthetic", object: "charge" });
    const body = "{\"signed\":\"original bytes\"}";

    const response = await POST(new Request("https://gymx2.example/api/stripe/webhook", {
      method: "POST", headers: { "stripe-signature": "synthetic-signature" }, body,
    }) as never);

    expect(response.status).toBe(200);
    expect(mocks.beginFinanceCaptureWebhook).toHaveBeenCalledWith(expect.objectContaining({ id: "evt_synthetic_dispatch" }), createHash("sha256").update(Buffer.from(body)).digest("hex"));
    expect(mocks.recordRefundFromCharge).not.toHaveBeenCalled();
    expect(mocks.readFinanceCaptureEvidence).not.toHaveBeenCalled();
  });

  it("retries a genuinely failed legacy handler on a later signed POST", async () => {
    activateCapturePipeline("completed");
    const receiptId = "8f440000-0000-4000-8000-000000000021";
    const jobId = "8f440000-0000-4000-8000-000000000022";
    const charge = { id: "ch_refund_retry_synthetic", object: "charge" };
    prepareEvent("charge.refunded", charge);
    mocks.beginFinanceCaptureWebhook
      .mockResolvedValueOnce({
        status: "claimed", receipt_id: receiptId, job_id: jobId,
        lease_token: "8f440000-0000-4000-8000-000000000023", lease_generation: 1,
        domain_outcome: "pending", finance_outcome: "pending",
      })
      .mockResolvedValueOnce({
        status: "claimed", receipt_id: receiptId, job_id: jobId,
        lease_token: "8f440000-0000-4000-8000-000000000024", lease_generation: 2,
        domain_outcome: "retryable_failure", finance_outcome: "pending",
      });
    mocks.recordRefundFromCharge
      .mockRejectedValueOnce(new Error("synthetic retryable refund handler failure"))
      .mockResolvedValueOnce(undefined);

    const first = await postSignedWebhook();
    expect(first.status).toBe(500);
    expect(mocks.failFinanceCaptureWork).toHaveBeenCalledWith({
      target_id: receiptId,
      target_kind: "receipt",
      lease_token: "8f440000-0000-4000-8000-000000000023",
      lease_generation: 1,
      safe_code: "webhook_domain_dispatch_failed",
      retryable: true,
    });

    const retry = await postSignedWebhook();
    expect(retry.status).toBe(200);
    expect(mocks.beginFinanceCaptureWebhook).toHaveBeenCalledTimes(2);
    expect(mocks.recordRefundFromCharge).toHaveBeenCalledTimes(2);
    expect(mocks.finishFinanceCaptureWebhook).toHaveBeenNthCalledWith(1, expect.objectContaining({
      receipt_id: receiptId,
      lease_token: "8f440000-0000-4000-8000-000000000024",
      lease_generation: 2,
      domain_outcome: "completed",
      finance_outcome: "pending",
    }));
    expect(mocks.materializeFinanceCaptureJob).toHaveBeenCalledOnce();
  });

  it.each([
    { type: "application_fee.created", objectKind: "application_fee" },
    { type: "application_fee.refunded", objectKind: "application_fee" },
    { type: "application_fee.refund.updated", objectKind: "application_fee_refund" },
    { type: "refund.created", objectKind: "refund" },
    { type: "refund.updated", objectKind: "refund" },
    { type: "refund.failed", objectKind: "refund" },
    { type: "transfer.created", objectKind: "transfer" },
    { type: "transfer.updated", objectKind: "transfer" },
    { type: "transfer.reversed", objectKind: "transfer" },
    { type: "payout.created", objectKind: "payout" },
    { type: "payout.updated", objectKind: "payout" },
    { type: "payout.paid", objectKind: "payout" },
    { type: "payout.failed", objectKind: "payout" },
    { type: "payout.canceled", objectKind: "payout" },
  ])("checkpoints a supported finance-only $type event as no-op and still captures its evidence", async ({ type, objectKind }) => {
    activateCapturePipeline();
    prepareEvent(type, { id: "provider_object_synthetic", object: objectKind });

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.finishFinanceCaptureWebhook).toHaveBeenNthCalledWith(1, expect.objectContaining({
      domain_outcome: "no_op", finance_outcome: "pending",
    }));
    expect(mocks.readFinanceCaptureEvidence).toHaveBeenCalledOnce();
    expect(mocks.materializeFinanceCaptureJob).toHaveBeenCalledOnce();
    expect(mocks.finishFinanceCaptureWebhook).toHaveBeenNthCalledWith(2, expect.objectContaining({
      domain_outcome: "no_op", finance_outcome: "no_movement",
    }));
    expect(mocks.recordMembershipInvoice).not.toHaveBeenCalled();
    expect(mocks.recordRefundFromCharge).not.toHaveBeenCalled();
  });

  it("carries a verified fee-refund parent ID through signed receipt capture and provider recovery input", async () => {
    activateCapturePipeline();
    prepareEvent("application_fee.refund.updated", {
      id: "fr_synthetic",
      object: "fee_refund",
      fee: { id: "fee_synthetic" },
    });

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.beginFinanceCaptureWebhook).toHaveBeenCalledWith(expect.objectContaining({
      type: "application_fee.refund.updated",
      object_id: "fr_synthetic",
      object_kind: "application_fee_refund",
      application_fee_id: "fee_synthetic",
    }), expect.stringMatching(/^[0-9a-f]{64}$/));
    expect(mocks.readFinanceCaptureEvidence).toHaveBeenCalledWith(expect.objectContaining({
      kind: "provider_event",
      event: expect.objectContaining({ application_fee_id: "fee_synthetic" }),
    }));
  });

  it("holds a positive paid invoice with missing coach binding in attention despite the legacy early-return 200", async () => {
    activateCapturePipeline();
    const invoice = { id: "in_missing_binding_synthetic", amount_paid: 1_000, currency: "usd" };
    prepareEvent("invoice.paid", invoice);

    const response = await postSignedWebhook();

    expect(response.status).toBe(503);
    expect(mocks.recordMembershipInvoice).toHaveBeenCalledWith(invoice);
    expect(mocks.failFinanceCaptureWork).toHaveBeenCalledWith(expect.objectContaining({
      target_kind: "receipt", safe_code: "webhook_domain_outcome_needs_review", retryable: false,
    }));
    expect(mocks.finishFinanceCaptureWebhook).not.toHaveBeenCalled();
    expect(mocks.readFinanceCaptureEvidence).not.toHaveBeenCalled();
  });

  it("allows a zero-paid invoice to checkpoint as no-op while capturing the zero-fact evidence", async () => {
    activateCapturePipeline();
    const invoice = { id: "in_zero_synthetic", amount_paid: 0, currency: "usd" };
    prepareEvent("invoice.paid", invoice);

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.recordMembershipInvoice).toHaveBeenCalledWith(invoice);
    expect(mocks.finishFinanceCaptureWebhook).toHaveBeenNthCalledWith(1, expect.objectContaining({ domain_outcome: "no_op" }));
    expect(mocks.readFinanceCaptureEvidence).toHaveBeenCalledOnce();
    expect(mocks.materializeFinanceCaptureJob).toHaveBeenCalledOnce();
  });

  it("completes a paid platform invoice only after the platform subscription handler runs", async () => {
    activateCapturePipeline("completed");
    const invoice = {
      id: "in_platform_active_synthetic", amount_paid: 2_495, currency: "usd",
      parent: { subscription_details: { subscription: "sub_platform_active_synthetic", metadata: { kind: "platform_membership" } } },
    };
    const event = prepareEvent("invoice.paid", invoice);

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.syncPlatformSubscriptionById).toHaveBeenCalledWith(invoice.parent.subscription_details.subscription, {
      id: event.id, created: event.created,
    });
    expect(mocks.recordMembershipInvoice).not.toHaveBeenCalled();
    expect(mocks.finishFinanceCaptureWebhook).toHaveBeenNthCalledWith(1, expect.objectContaining({ domain_outcome: "completed" }));
    expect(mocks.readFinanceCaptureEvidence).toHaveBeenCalledOnce();
  });

  it("checkpoints a successfully handled failed Armory checkout before capturing provider evidence", async () => {
    activateCapturePipeline("completed");
    const session = { id: "cs_armory_failed_synthetic", metadata: { kind: "armory_purchase" } };
    prepareEvent("checkout.session.async_payment_failed", session);

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.updateArmoryCheckoutStatus).toHaveBeenCalledWith(session.id, "failed");
    expect(mocks.finishFinanceCaptureWebhook).toHaveBeenNthCalledWith(1, expect.objectContaining({ domain_outcome: "completed" }));
    expect(mocks.readFinanceCaptureEvidence).toHaveBeenCalledOnce();
    expect(mocks.materializeFinanceCaptureJob).toHaveBeenCalledOnce();
  });

  it("holds a coach subscription update with missing member binding after the legacy sync early return", async () => {
    activateCapturePipeline();
    const subscription = { id: "sub_missing_binding_synthetic", metadata: { kind: "membership" } };
    prepareEvent("customer.subscription.updated", subscription);

    const response = await postSignedWebhook();

    expect(response.status).toBe(503);
    expect(mocks.syncSubscription).toHaveBeenCalledWith(subscription);
    expect(mocks.failFinanceCaptureWork).toHaveBeenCalledWith(expect.objectContaining({
      target_kind: "receipt", safe_code: "webhook_domain_outcome_needs_review", retryable: false,
    }));
    expect(mocks.finishFinanceCaptureWebhook).not.toHaveBeenCalled();
    expect(mocks.readFinanceCaptureEvidence).not.toHaveBeenCalled();
  });
});

describe("paid Program webhook dispatch", () => {
  it("handles program settlements before legacy purchase fallbacks", async () => {
    const event = prepareEvent("checkout.session.completed", {
      id: "cs_program_synthetic",
      mode: "payment",
      metadata: { kind: "program_purchase", attempt_id: "attempt-synthetic" },
    });
    mocks.handleProgramStripeEvent.mockResolvedValue("handled");

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.handleProgramStripeEvent).toHaveBeenCalledWith(event);
    expect(mocks.recordPurchase).not.toHaveBeenCalled();
    expect(mocks.handlePrintfulApparelStripeEvent).not.toHaveBeenCalled();
  });
});

describe("platform membership dispatch", () => {
  it.each([
    "customer.subscription.created",
    "customer.subscription.updated",
    "customer.subscription.deleted",
  ])("routes %s only to the platform subscription synchronizer", async (type) => {
    const subscription = {
      id: "sub_platform_synthetic",
      metadata: { kind: "platform_membership" },
    };
    const event = prepareEvent(type, subscription);

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.constructEvent).toHaveBeenCalledTimes(1);
    expect(mocks.syncPlatformSubscriptionById).toHaveBeenCalledTimes(1);
    expect(mocks.syncPlatformSubscriptionById).toHaveBeenCalledWith(
      subscription.id,
      { id: event.id, created: event.created },
    );
    expect(mocks.syncSubscription).not.toHaveBeenCalled();
    expect(mocks.syncSubscriptionById).not.toHaveBeenCalled();
    expect(mocks.recordMembershipInvoice).not.toHaveBeenCalled();
    expect(mocks.recordPurchase).not.toHaveBeenCalled();
    expect(mocks.reconcileCanceledFreeInviteSubscription).not.toHaveBeenCalled();
  });

  it("reconciles a deleted Free Invite subscription after fresh platform sync", async () => {
    const subscription = {
      id: "sub_platform_free_invite_synthetic",
      metadata: { kind: "platform_membership", free_invite_id: "invite_synthetic" },
    };
    prepareEvent("customer.subscription.deleted", subscription);

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.syncPlatformSubscriptionById).toHaveBeenCalledWith(
      subscription.id,
      { id: "evt_synthetic_dispatch", created: 1_800_000_000 },
    );
    expect(mocks.reconcileCanceledFreeInviteSubscription).toHaveBeenCalledWith(
      subscription.id,
      "invite_synthetic",
    );
  });

  it.each([
    "customer.subscription.paused",
    "customer.subscription.resumed",
  ])("fresh-syncs platform %s lifecycle state only", async (type) => {
    const subscription = {
      id: "sub_platform_synthetic",
      metadata: { kind: "platform_membership" },
    };
    const event = prepareEvent(type, subscription);

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.syncPlatformSubscriptionById).toHaveBeenCalledWith(
      subscription.id,
      { id: event.id, created: event.created },
    );
    expect(mocks.syncSubscription).not.toHaveBeenCalled();
    expect(mocks.syncSubscriptionById).not.toHaveBeenCalled();
    expect(mocks.recordMembershipInvoice).not.toHaveBeenCalled();
  });

  it("routes a completed platform subscription checkout only to platform sync", async () => {
    const memberId = "00000000-0000-4000-8000-000000000001";
    const checkoutRequestId = "00000000-0000-4000-8000-000000000002";
    const session = {
      id: "cs_platform_synthetic",
      mode: "subscription",
      subscription: "sub_platform_synthetic",
      metadata: {
        kind: "platform_membership",
        member_id: memberId,
        checkout_request_id: checkoutRequestId,
      },
      url: "https://gymx2.example/membership/return?success=true",
    };
    const event = prepareEvent("checkout.session.completed", session);

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.syncPlatformSubscriptionById).toHaveBeenCalledTimes(1);
    expect(mocks.syncPlatformSubscriptionById).toHaveBeenCalledWith(
      session.subscription,
      { id: event.id, created: event.created },
      { memberId, checkoutRequestId },
    );
    expect(mocks.syncSubscriptionById).not.toHaveBeenCalled();
    expect(mocks.syncSubscription).not.toHaveBeenCalled();
    expect(mocks.recordPurchase).not.toHaveBeenCalled();
    expect(mocks.recordMembershipInvoice).not.toHaveBeenCalled();
  });

  it("does not route an incomplete platform checkout to the coach subscription helper", async () => {
    const session = {
      id: "cs_platform_missing_ownership_synthetic",
      mode: "subscription",
      subscription: "sub_platform_synthetic",
      metadata: { kind: "platform_membership" },
    };
    prepareEvent("checkout.session.completed", session);

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.syncPlatformSubscriptionById).not.toHaveBeenCalled();
    expect(mocks.syncSubscriptionById).not.toHaveBeenCalled();
    expect(mocks.syncSubscription).not.toHaveBeenCalled();
    expect(mocks.recordMembershipInvoice).not.toHaveBeenCalled();
    expect(mocks.recordPurchase).not.toHaveBeenCalled();
  });

  it.each([
    { label: "member ID", metadata: { kind: "platform_membership", checkout_request_id: "req_synthetic" }, subscription: "sub_synthetic" },
    { label: "checkout request ID", metadata: { kind: "platform_membership", member_id: "member_synthetic" }, subscription: "sub_synthetic" },
    { label: "subscription ID", metadata: { kind: "platform_membership", member_id: "member_synthetic", checkout_request_id: "req_synthetic" }, subscription: null },
  ])("keeps an active malformed platform checkout with missing $label in attention", async ({ metadata, subscription }) => {
    mocks.getFinanceCaptureConfiguration.mockResolvedValue({
      active: true, processing_enabled: true, provider: "stripe", account_id: "acct_book_synthetic", livemode: false,
      forward_after: "2026-12-01T00:00:00Z", deployment_revision: "rev_synthetic",
    });
    mocks.beginFinanceCaptureWebhook.mockResolvedValue({
      status: "claimed", receipt_id: "8f440000-0000-4000-8000-000000000001", job_id: "8f440000-0000-4000-8000-000000000002",
      lease_token: "8f440000-0000-4000-8000-000000000003", lease_generation: 1,
      domain_outcome: "pending", finance_outcome: "pending",
    });
    prepareEvent("checkout.session.completed", { id: "cs_platform_malformed", mode: "subscription", subscription, metadata });

    const response = await postSignedWebhook();

    expect(response.status).toBe(503);
    expect(mocks.syncPlatformSubscriptionById).not.toHaveBeenCalled();
    expect(mocks.syncSubscriptionById).not.toHaveBeenCalled();
    expect(mocks.syncSubscription).not.toHaveBeenCalled();
    expect(mocks.failFinanceCaptureWork).toHaveBeenCalledWith(expect.objectContaining({
      target_kind: "receipt", safe_code: "webhook_domain_outcome_needs_review", retryable: false,
    }));
    expect(mocks.finishFinanceCaptureWebhook).not.toHaveBeenCalled();
    expect(mocks.readFinanceCaptureEvidence).not.toHaveBeenCalled();
  });

  it("releases only the platform checkout session that expired", async () => {
    const session = {
      id: "cs_expired_platform_synthetic",
      mode: "subscription",
      metadata: { kind: "platform_membership" },
    };
    prepareEvent("checkout.session.expired", session);

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.releasePlatformCheckout).toHaveBeenCalledTimes(1);
    expect(mocks.releasePlatformCheckout).toHaveBeenCalledWith(session.id);
    expect(mocks.syncPlatformSubscriptionById).not.toHaveBeenCalled();
    expect(mocks.syncSubscription).not.toHaveBeenCalled();
    expect(mocks.syncSubscriptionById).not.toHaveBeenCalled();
    expect(mocks.recordPurchase).not.toHaveBeenCalled();
  });

  it("returns a retryable response if releasing the platform checkout fails", async () => {
    mocks.releasePlatformCheckout.mockRejectedValue(
      new Error("synthetic release failure"),
    );
    const session = {
      id: "cs_expired_platform_synthetic",
      mode: "subscription",
      metadata: { kind: "platform_membership" },
    };
    prepareEvent("checkout.session.expired", session);

    const response = await postSignedWebhook();

    expect(response.status).toBe(500);
    expect(mocks.releasePlatformCheckout).toHaveBeenCalledTimes(1);
    expect(mocks.releasePlatformCheckout).toHaveBeenCalledWith(session.id);
    expect(mocks.syncPlatformSubscriptionById).not.toHaveBeenCalled();
    expect(mocks.syncSubscription).not.toHaveBeenCalled();
    expect(mocks.syncSubscriptionById).not.toHaveBeenCalled();
    expect(mocks.recordPurchase).not.toHaveBeenCalled();
  });

  it("does not release an expired coach checkout", async () => {
    prepareEvent("checkout.session.expired", {
      id: "cs_expired_coach_synthetic",
      mode: "subscription",
      metadata: { kind: "membership", coach_id: "coach_synthetic" },
    });

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.releasePlatformCheckout).not.toHaveBeenCalled();
    expect(mocks.syncPlatformSubscriptionById).not.toHaveBeenCalled();
    expect(mocks.syncSubscription).not.toHaveBeenCalled();
    expect(mocks.syncSubscriptionById).not.toHaveBeenCalled();
  });

  it("fresh-syncs paid platform invoices without coach invoice recording", async () => {
    const invoice = {
      id: "in_platform_synthetic",
      amount_paid: 2_495,
      currency: "usd",
      parent: {
        type: "subscription_details",
        quote_details: null,
        subscription_details: {
          subscription: "sub_platform_synthetic",
          metadata: {
            kind: "platform_membership",
            member_id: "member_synthetic",
            coach_id: "coach_leaked_synthetic",
            plan_id: "plan_leaked_synthetic",
          },
        },
      },
    };
    const event = prepareEvent("invoice.paid", invoice);

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.syncPlatformSubscriptionById).toHaveBeenCalledWith(
      "sub_platform_synthetic",
      { id: event.id, created: event.created },
    );
    expect(mocks.recordMembershipInvoice).not.toHaveBeenCalled();
    expect(mocks.syncSubscription).not.toHaveBeenCalled();
    expect(mocks.syncSubscriptionById).not.toHaveBeenCalled();
    expect(mocks.recordPurchase).not.toHaveBeenCalled();
    expect(mocks.syncPlatformSubscriptionById).toHaveBeenCalledTimes(1);
  });

  it("records Free Invite conversion after successful sync of a paid platform invoice", async () => {
    const invoice = {
      id: "in_free_invite_positive_synthetic",
      amount_paid: 4_000,
      currency: "usd",
      parent: {
        type: "subscription_details",
        subscription_details: {
          subscription: "sub_free_invite_synthetic",
          metadata: {
            kind: "platform_membership",
            member_id: "member_synthetic",
            free_invite_id: "invite_synthetic",
          },
        },
      },
    };
    const event = prepareEvent("invoice.paid", invoice);

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.syncPlatformSubscriptionById).toHaveBeenCalledWith(
      "sub_free_invite_synthetic",
      { id: event.id, created: event.created },
    );
    expect(mocks.recordFreeInviteConversionForInvoice).toHaveBeenCalledWith(
      invoice,
      "sub_free_invite_synthetic",
    );
    expect(mocks.syncPlatformSubscriptionById.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.recordFreeInviteConversionForInvoice.mock.invocationCallOrder[0],
    );
  });

  it("fresh-syncs the current subscription after a platform invoice payment failure", async () => {
    const invoice = {
      id: "in_platform_failed_synthetic",
      parent: {
        type: "subscription_details",
        quote_details: null,
        subscription_details: {
          subscription: "sub_platform_synthetic",
          metadata: { kind: "platform_membership" },
        },
      },
    };
    const event = prepareEvent("invoice.payment_failed", invoice);

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.syncPlatformSubscriptionById).toHaveBeenCalledWith(
      "sub_platform_synthetic",
      { id: event.id, created: event.created },
    );
    expect(mocks.recordMembershipInvoice).not.toHaveBeenCalled();
    expect(mocks.syncSubscription).not.toHaveBeenCalled();
    expect(mocks.syncSubscriptionById).not.toHaveBeenCalled();
  });

  it("does not record Free Invite conversion after a failed platform invoice", async () => {
    const invoice = {
      id: "in_free_invite_failed_synthetic",
      parent: {
        type: "subscription_details",
        subscription_details: {
          subscription: "sub_free_invite_synthetic",
          metadata: {
            kind: "platform_membership",
            member_id: "member_synthetic",
            free_invite_id: "invite_synthetic",
          },
        },
      },
    };
    prepareEvent("invoice.payment_failed", invoice);

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.syncPlatformSubscriptionById).toHaveBeenCalledOnce();
    expect(mocks.recordFreeInviteConversionForInvoice).not.toHaveBeenCalled();
  });

  it("records conversion only when a later retry invoice is paid", async () => {
    const subscriptionDetails = {
      subscription: "sub_free_invite_synthetic",
      metadata: {
        kind: "platform_membership",
        member_id: "member_synthetic",
        free_invite_id: "invite_synthetic",
      },
    };
    prepareEvent("invoice.payment_failed", {
      id: "in_first_attempt_synthetic",
      parent: { type: "subscription_details", subscription_details: subscriptionDetails },
    });
    const failedResponse = await postSignedWebhook();
    expect(failedResponse.status).toBe(200);
    expect(mocks.recordFreeInviteConversionForInvoice).not.toHaveBeenCalled();

    prepareEvent("invoice.paid", {
      id: "in_paid_retry_synthetic",
      parent: { type: "subscription_details", subscription_details: subscriptionDetails },
    });
    const paidResponse = await postSignedWebhook();

    expect(paidResponse.status).toBe(200);
    expect(mocks.recordFreeInviteConversionForInvoice).toHaveBeenCalledWith(
      expect.objectContaining({ id: "in_paid_retry_synthetic" }),
      "sub_free_invite_synthetic",
    );
  });

  it("returns a retryable response when platform synchronization fails without coach dispatch", async () => {
    mocks.syncPlatformSubscriptionById.mockRejectedValue(
      new Error("synthetic platform sync failure"),
    );
    prepareEvent("customer.subscription.updated", {
      id: "sub_platform_synthetic",
      metadata: { kind: "platform_membership" },
    });

    const response = await postSignedWebhook();

    expect(response.status).toBe(500);
    expect(mocks.syncPlatformSubscriptionById).toHaveBeenCalledTimes(1);
    expect(mocks.syncSubscription).not.toHaveBeenCalled();
    expect(mocks.recordMembershipInvoice).not.toHaveBeenCalled();
    expect(mocks.recordPurchase).not.toHaveBeenCalled();
  });
});

describe("coach membership and armory dispatch", () => {
  it.each([
    "customer.subscription.created",
    "customer.subscription.updated",
    "customer.subscription.deleted",
  ])("keeps coach %s on the existing subscription synchronizer", async (type) => {
    const subscription = {
      id: "sub_coach_synthetic",
      metadata: { kind: "membership", coach_id: "coach_synthetic" },
    };
    prepareEvent(type, subscription);

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.syncSubscription).toHaveBeenCalledTimes(1);
    expect(mocks.syncSubscription).toHaveBeenCalledWith(subscription);
    expect(mocks.syncPlatformSubscriptionById).not.toHaveBeenCalled();
    expect(mocks.recordMembershipInvoice).not.toHaveBeenCalled();
    expect(mocks.recordPurchase).not.toHaveBeenCalled();
  });

  it.each([
    "customer.subscription.paused",
    "customer.subscription.resumed",
  ])("does not route coach %s events through platform membership sync", async (type) => {
    prepareEvent(type, {
      id: "sub_coach_synthetic",
      metadata: { kind: "membership", coach_id: "coach_synthetic" },
    });

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.syncPlatformSubscriptionById).not.toHaveBeenCalled();
    expect(mocks.syncSubscription).not.toHaveBeenCalled();
    expect(mocks.syncSubscriptionById).not.toHaveBeenCalled();
  });

  it("keeps coach subscription checkout on the existing coach helper", async () => {
    const session = {
      id: "cs_coach_synthetic",
      mode: "subscription",
      subscription: "sub_coach_synthetic",
      metadata: { kind: "membership", coach_id: "coach_synthetic" },
    };
    prepareEvent("checkout.session.completed", session);

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.syncSubscriptionById).toHaveBeenCalledTimes(1);
    expect(mocks.syncSubscriptionById).toHaveBeenCalledWith(session.subscription);
    expect(mocks.syncPlatformSubscriptionById).not.toHaveBeenCalled();
    expect(mocks.recordPurchase).not.toHaveBeenCalled();
  });

  it("keeps coach invoices on the legacy membership invoice recorder", async () => {
    const invoice = {
      id: "in_coach_synthetic",
      amount_paid: 800,
      currency: "usd",
      parent: {
        type: "subscription_details",
        quote_details: null,
        subscription_details: {
          subscription: "sub_coach_synthetic",
          metadata: {
            kind: "membership",
            member_id: "member_synthetic",
            coach_id: "coach_synthetic",
            plan_id: "plan_synthetic",
          },
        },
      },
    };
    prepareEvent("invoice.paid", invoice);

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.recordMembershipInvoice).toHaveBeenCalledTimes(1);
    expect(mocks.recordMembershipInvoice).toHaveBeenCalledWith(invoice);
    expect(mocks.syncPlatformSubscriptionById).not.toHaveBeenCalled();
    expect(mocks.recordPurchase).not.toHaveBeenCalled();
  });

  it("preserves legacy handling for invoices without platform metadata", async () => {
    const invoice = {
      id: "in_legacy_synthetic",
      amount_paid: 1_000,
      currency: "usd",
      parent: {
        type: "subscription_details",
        quote_details: null,
        subscription_details: {
          subscription: "sub_legacy_synthetic",
          metadata: { member_id: "member_synthetic", coach_id: "coach_synthetic" },
        },
      },
    };
    prepareEvent("invoice.paid", invoice);

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.recordMembershipInvoice).toHaveBeenCalledWith(invoice);
    expect(mocks.syncPlatformSubscriptionById).not.toHaveBeenCalled();
  });

  it.each([
    "checkout.session.completed",
    "checkout.session.async_payment_succeeded",
  ])("records a paid armory checkout for %s", async (type) => {
    const session = {
      id: "cs_armory_paid_synthetic",
      mode: "payment",
      payment_status: "paid",
      amount_total: 2_400,
      currency: "usd",
      metadata: {
        item_id: "item_synthetic",
        member_id: "member_synthetic",
        seller_id: "seller_synthetic",
        item_title: "Synthetic armory item",
      },
    };
    prepareEvent(type, session);

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.recordPurchase).toHaveBeenCalledTimes(1);
    expect(mocks.recordPurchase).toHaveBeenCalledWith(session);
    expect(mocks.constructEvent).toHaveBeenCalledTimes(1);
    expect(mocks.constructEvent.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.recordPurchase.mock.invocationCallOrder[0],
    );
    expect(mocks.syncPlatformSubscriptionById).not.toHaveBeenCalled();
    expect(mocks.syncSubscription).not.toHaveBeenCalled();
    expect(mocks.recordMembershipInvoice).not.toHaveBeenCalled();
  });

  it("asks Stripe to retry when saving an already-paid armory checkout fails", async () => {
    mocks.recordPurchase.mockResolvedValue(false);
    const session = {
      id: "cs_armory_failed_save_synthetic",
      mode: "payment",
      payment_status: "paid",
      metadata: { item_id: "item_synthetic", member_id: "member_synthetic" },
    };
    prepareEvent("checkout.session.completed", session);

    const response = await postSignedWebhook();

    expect(response.status).toBe(500);
    expect(mocks.recordPurchase).toHaveBeenCalledWith(session);
    expect(mocks.syncPlatformSubscriptionById).not.toHaveBeenCalled();
    expect(mocks.syncSubscription).not.toHaveBeenCalled();
  });

  it("records dashboard refunds through the existing refund path", async () => {
    const charge = { id: "ch_synthetic", refunded: true };
    prepareEvent("charge.refunded", charge);

    const response = await postSignedWebhook();

    expect(response.status).toBe(200);
    expect(mocks.handlePrintfulApparelRiskEvent).toHaveBeenCalledTimes(1);
    expect(mocks.recordRefundFromCharge).toHaveBeenCalledTimes(1);
    expect(mocks.recordRefundFromCharge).toHaveBeenCalledWith(charge);
    expect(mocks.syncPlatformSubscriptionById).not.toHaveBeenCalled();
    expect(mocks.syncSubscription).not.toHaveBeenCalled();
    expect(mocks.recordPurchase).not.toHaveBeenCalled();
  });

  it("returns a retryable response when dashboard refund recording fails", async () => {
    mocks.recordRefundFromCharge.mockRejectedValue(
      new Error("synthetic refund failure"),
    );
    const charge = { id: "ch_synthetic", refunded: true };
    prepareEvent("charge.refunded", charge);

    const response = await postSignedWebhook();

    expect(response.status).toBe(500);
    expect(mocks.handlePrintfulApparelRiskEvent).toHaveBeenCalledTimes(1);
    expect(mocks.recordRefundFromCharge).toHaveBeenCalledWith(charge);
    expect(mocks.syncPlatformSubscriptionById).not.toHaveBeenCalled();
    expect(mocks.syncSubscription).not.toHaveBeenCalled();
  });
});
