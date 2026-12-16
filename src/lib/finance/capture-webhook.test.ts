import { describe, expect, it, vi } from "vitest";
import {
  handleVerifiedStripeWebhook,
  toFinanceCaptureEventDescriptor,
  type FinanceCaptureWebhookDependencies,
  type VerifiedStripeWebhookEvent,
} from "./capture-webhook";
import type {
  FinanceCaptureBeginResult,
  FinanceCaptureConfiguration,
  FinanceCaptureFinishResult,
  FinanceCaptureMaterializeInput,
  FinanceCaptureMaterializeResult,
} from "./capture-rpc";

const RECEIPT_ID = "8f440000-0000-4000-8000-000000000001";
const JOB_ID = "8f440000-0000-4000-8000-000000000002";
const TOKEN_ID = "8f440000-0000-4000-8000-000000000003";
const EXCEPTION_ID = "8f440000-0000-4000-8000-000000000004";
const RAW = new TextEncoder().encode('{"id":"evt_synthetic","private":"never persisted"}');

const config: FinanceCaptureConfiguration = {
  active: true,
  processing_enabled: true,
  provider: "stripe",
  account_id: "acct_synthetic",
  livemode: false,
  forward_after: "2026-12-01T00:00:00Z",
  deployment_revision: "rev_synthetic",
};

const event: VerifiedStripeWebhookEvent = {
  id: "evt_synthetic",
  type: "charge.refunded",
  created: 1_800_000_000,
  account_id: null,
  livemode: false,
  data: { object: { id: "ch_synthetic", object: "charge" } },
};

function begin(overrides: Partial<FinanceCaptureBeginResult> = {}): FinanceCaptureBeginResult {
  return {
    status: "claimed",
    receipt_id: RECEIPT_ID,
    job_id: JOB_ID,
    lease_token: TOKEN_ID,
    lease_generation: 2,
    domain_outcome: "pending",
    finance_outcome: "pending",
    ...overrides,
  };
}

function materializeResult(
  status: FinanceCaptureMaterializeResult["status"],
  overrides: Partial<FinanceCaptureMaterializeResult> = {},
): FinanceCaptureMaterializeResult {
  return {
    status,
    outcome: status === "ingested" || status === "zero_fact" || status === "no_movement" || status === "needs_evidence" || status === "unsupported" || status === "conflict" || status === "needs_review" || status === "retryable_failure" ? status : null,
    event_ids: [],
    transaction_ids: [],
    exception_ids: [],
    exception_count: 0,
    exception_digest: null,
    event_results: [],
    safe_code: null,
    ...overrides,
  };
}

function finish(status: FinanceCaptureFinishResult["status"], financeOutcome: FinanceCaptureFinishResult["finance_outcome"]): FinanceCaptureFinishResult {
  return {
    status,
    receipt_id: RECEIPT_ID,
    job_id: JOB_ID,
    domain_outcome: "completed",
    finance_outcome: financeOutcome,
    exception_ids: [],
  };
}

function setup(options: {
  active?: boolean;
  processingEnabled?: boolean;
  begin?: FinanceCaptureBeginResult;
  dispatchStatus?: number;
  dispatchOutcome?: "completed" | "no_op" | "retryable_failure" | "needs_review" | "unknown";
  evidence?: FinanceCaptureMaterializeInput;
  evidenceError?: boolean;
  materialize?: FinanceCaptureMaterializeResult;
  materializeError?: boolean;
  finishes?: FinanceCaptureFinishResult[];
} = {}) {
  const api = {
    getConfiguration: vi.fn().mockResolvedValue({
      ...config,
      active: options.active ?? true,
      processing_enabled: options.processingEnabled ?? true,
    }),
    beginWebhook: vi.fn().mockResolvedValue(options.begin ?? begin()),
    renew: vi.fn().mockResolvedValue(true),
    materialize: vi.fn().mockImplementation(async () => {
      if (options.materializeError) throw new Error("synthetic transport error");
      return options.materialize ?? materializeResult("ingested");
    }),
    finishWebhook: vi.fn().mockImplementation(async (input: { finance_outcome: string }) => {
      const next = options.finishes?.shift();
      if (next) return next;
      return input.finance_outcome === "pending" ? finish("incomplete", "pending") : finish("complete", input.finance_outcome as FinanceCaptureFinishResult["finance_outcome"]);
    }),
    fail: vi.fn().mockResolvedValue(true),
  };
  const evidence: FinanceCaptureMaterializeInput = options.evidence ?? {
    outcome: "ingested",
    events: [],
    observations: [],
    links: [],
    followups: [],
    safe_code: null,
    proof: { evidence_complete: true },
  };
  const dependencies: FinanceCaptureWebhookDependencies = {
    api,
    dispatchLegacy: vi.fn().mockResolvedValue({
      response: new Response("legacy dispatch", { status: options.dispatchStatus ?? 200 }),
      domain_outcome: options.dispatchOutcome ?? "completed",
    }),
    readEvidence: vi.fn().mockImplementation(async () => {
      if (options.evidenceError) throw new Error("synthetic provider failure");
      return evidence;
    }),
    heartbeatMilliseconds: 60_000,
  };
  return { dependencies, api };
}

describe("verified Stripe webhook capture lifecycle", () => {
  it("preserves legacy dispatch when finance capture is explicitly inactive", async () => {
    const { dependencies, api } = setup({ active: false });
    const response = await handleVerifiedStripeWebhook(event, RAW, dependencies);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("legacy dispatch");
    expect(api.beginWebhook).not.toHaveBeenCalled();
  });

  it("hashes raw bytes and skips committed domain and finance work on a completed duplicate", async () => {
    const { dependencies, api } = setup({
      begin: begin({ status: "duplicate", lease_token: null, lease_generation: null, domain_outcome: "completed", finance_outcome: "ingested" }),
    });
    const response = await handleVerifiedStripeWebhook(event, RAW, dependencies);

    expect(response.status).toBe(200);
    expect(dependencies.dispatchLegacy).not.toHaveBeenCalled();
    expect(dependencies.readEvidence).not.toHaveBeenCalled();
    expect(api.materialize).not.toHaveBeenCalled();
    expect(api.beginWebhook).toHaveBeenCalledWith(expect.objectContaining({ object_id: "ch_synthetic", object_kind: "charge" }), expect.stringMatching(/^[0-9a-f]{64}$/));
  });

  it("persists only a bounded parent fee ID from a verified fee-refund event", async () => {
    const feeRefund: VerifiedStripeWebhookEvent = {
      id: "evt_fee_refund",
      type: "application_fee.refund.updated",
      created: 1_800_000_001,
      account_id: "acct_connected_synthetic",
      livemode: false,
      data: { object: { id: "fr_synthetic", object: "fee_refund", fee: { id: "fee_synthetic" } } },
    };
    const descriptor = toFinanceCaptureEventDescriptor(feeRefund);
    const { dependencies, api } = setup();

    const response = await handleVerifiedStripeWebhook(feeRefund, RAW, dependencies);

    expect(descriptor).toMatchObject({
      type: "application_fee.refund.updated",
      object_id: "fr_synthetic",
      object_kind: "application_fee_refund",
      application_fee_id: "fee_synthetic",
    });
    expect(api.beginWebhook).toHaveBeenCalledWith(descriptor, expect.stringMatching(/^[0-9a-f]{64}$/));
    expect(response.status).toBe(200);
  });

  it("does not copy invalid or unrelated parent fee values into the signed descriptor", () => {
    const malformed: VerifiedStripeWebhookEvent = {
      ...event,
      type: "application_fee.refund.updated",
      data: { object: { id: "fr_synthetic", object: "fee_refund", fee: "fee bad" } },
    };
    const ordinary: VerifiedStripeWebhookEvent = {
      ...event,
      data: { object: { id: "ch_synthetic", object: "charge", fee: "fee_synthetic" } },
    };

    expect(toFinanceCaptureEventDescriptor(malformed)).toMatchObject({
      object_kind: "application_fee_refund", application_fee_id: null,
    });
    expect(toFinanceCaptureEventDescriptor(ordinary)).toMatchObject({ object_kind: "charge", application_fee_id: null });
  });

  it.each([
    { status: "busy" as const, http: 503 },
    { status: "conflict" as const, http: 409 },
  ])("does not acknowledge a $status receipt", async ({ status, http }) => {
    const { dependencies } = setup({ begin: begin({ status, lease_token: null, lease_generation: null }) });
    const response = await handleVerifiedStripeWebhook(event, RAW, dependencies);
    expect(response.status).toBe(http);
    expect(dependencies.dispatchLegacy).not.toHaveBeenCalled();
  });

  it("does not acknowledge finance policy holds or failed materialization RPC payloads", async () => {
    const { dependencies, api } = setup({
      materialize: materializeResult("unsupported", { safe_code: "provider_movement_type_unsupported" }),
    });
    const response = await handleVerifiedStripeWebhook(event, RAW, dependencies);

    expect(response.status).toBe(422);
    expect(api.fail).toHaveBeenCalledWith(expect.objectContaining({ target_kind: "job", retryable: false }));

    const failed = setup({
      materialize: materializeResult("failed", {
        outcome: "retryable_failure",
        exception_ids: [EXCEPTION_ID],
        exception_count: 1,
        event_results: [{ event_key: "key", status: "failed", event_id: null, transaction_id: null, exception_id: EXCEPTION_ID }],
      }),
    });
    expect((await handleVerifiedStripeWebhook(event, RAW, failed.dependencies)).status).toBe(503);
  });

  it("acknowledges a verified no_movement result only after its durable future watch is materialized", async () => {
    const evidence = {
      outcome: "no_movement" as const,
      events: [], observations: [], links: [],
      followups: [{ followup_id: "refund-watch-synthetic", kind: "refund_movement_watch", provider: "stripe", account_id: "acct_synthetic", livemode: false, operation_kind: "refund", operation_id: "re_synthetic", next_attempt_at: "2026-12-15T12:00:00Z", terminal: false, collection_complete: true, safe_code: "refund_movement_pending", proof: { complete: true } }],
      safe_code: "refund_movement_pending",
      proof: { collection_complete: true },
    };
    const { dependencies, api } = setup({ evidence, materialize: materializeResult("no_movement"), finishes: [finish("incomplete", "pending"), finish("complete", "no_movement")] });
    const response = await handleVerifiedStripeWebhook(event, RAW, dependencies);

    expect(response.status).toBe(200);
    expect(api.materialize).toHaveBeenCalledWith(JOB_ID, TOKEN_ID, 2, evidence);
    expect(api.finishWebhook).toHaveBeenNthCalledWith(1, expect.objectContaining({ domain_outcome: "completed", finance_outcome: "pending" }));
    expect(api.finishWebhook).toHaveBeenNthCalledWith(2, expect.objectContaining({ domain_outcome: "completed", finance_outcome: "no_movement" }));
  });

  it("checkpoints the completed domain stage and recovers after a crash without redispatching it", async () => {
    const first = setup({ evidenceError: true, finishes: [finish("incomplete", "pending")] });
    expect((await handleVerifiedStripeWebhook(event, RAW, first.dependencies)).status).toBe(503);
    expect(first.api.finishWebhook).toHaveBeenCalledTimes(1);
    expect(first.api.fail).toHaveBeenCalledWith(expect.objectContaining({ target_kind: "job", retryable: true }));

    const resumed = setup({
      begin: begin({ domain_outcome: "completed", finance_outcome: "pending" }),
      finishes: [finish("complete", "ingested")],
    });
    const response = await handleVerifiedStripeWebhook(event, RAW, resumed.dependencies);

    expect(response.status).toBe(200);
    expect(resumed.dependencies.dispatchLegacy).not.toHaveBeenCalled();
    expect(resumed.api.materialize).toHaveBeenCalledOnce();
  });

  it("does not redispatch when the checkpoint committed but its response was lost", async () => {
    const first = setup();
    first.api.finishWebhook.mockRejectedValueOnce(new Error("checkpoint committed; response lost"));

    expect((await handleVerifiedStripeWebhook(event, RAW, first.dependencies)).status).toBe(503);
    expect(first.dependencies.dispatchLegacy).toHaveBeenCalledOnce();
    expect(first.api.fail).toHaveBeenCalledWith({
      target_id: RECEIPT_ID,
      target_kind: "receipt",
      lease_token: TOKEN_ID,
      lease_generation: 2,
      safe_code: "webhook_checkpoint_failed",
      retryable: true,
    });

    // SQL preserves the already-committed completed checkpoint through fail;
    // begin_webhook returns that fact under the new receipt/job fence.
    const resumed = setup({ begin: begin({ domain_outcome: "completed", finance_outcome: "pending" }) });
    expect((await handleVerifiedStripeWebhook(event, RAW, resumed.dependencies)).status).toBe(200);
    expect(resumed.dependencies.dispatchLegacy).not.toHaveBeenCalled();
    expect(resumed.api.materialize).toHaveBeenCalledOnce();
  });

  it("retries a persisted retryable legacy dispatch on a later verified POST", async () => {
    const failed = setup({ dispatchStatus: 500, dispatchOutcome: "retryable_failure" });
    expect((await handleVerifiedStripeWebhook(event, RAW, failed.dependencies)).status).toBe(500);
    expect(failed.dependencies.dispatchLegacy).toHaveBeenCalledOnce();
    expect(failed.api.fail).toHaveBeenCalledWith(expect.objectContaining({
      target_id: RECEIPT_ID,
      target_kind: "receipt",
      lease_token: TOKEN_ID,
      lease_generation: 2,
      retryable: true,
    }));

    const retried = setup({
      begin: begin({ domain_outcome: "retryable_failure", finance_outcome: "pending" }),
      dispatchStatus: 200,
      dispatchOutcome: "completed",
    });
    expect((await handleVerifiedStripeWebhook(event, RAW, retried.dependencies)).status).toBe(200);
    expect(retried.dependencies.dispatchLegacy).toHaveBeenCalledOnce();
    expect(retried.api.finishWebhook).toHaveBeenNthCalledWith(1, expect.objectContaining({
      domain_outcome: "completed",
      finance_outcome: "pending",
    }));
    expect(retried.api.materialize).toHaveBeenCalledOnce();
  });

  it("checkpoints legacy work during an audited processing pause and returns non-2xx", async () => {
    const { dependencies, api } = setup({
      processingEnabled: false,
      begin: begin({ status: "paused" }),
      finishes: [finish("incomplete", "pending")],
    });
    const response = await handleVerifiedStripeWebhook(event, RAW, dependencies);

    expect(response.status).toBe(503);
    expect(api.finishWebhook).toHaveBeenCalledOnce();
    expect(dependencies.readEvidence).not.toHaveBeenCalled();
  });

  it("keeps expected read and application failures non-acknowledging", async () => {
    const { dependencies, api } = setup({ materializeError: true });
    const response = await handleVerifiedStripeWebhook(event, RAW, dependencies);

    expect(response.status).toBe(503);
    expect(api.fail).toHaveBeenCalledWith(expect.objectContaining({ target_kind: "job", safe_code: "finance_capture_provider_read_failed" }));
  });
});
