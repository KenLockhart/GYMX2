import { createHash } from "node:crypto";
import type {
  FinanceCaptureBeginResult,
  FinanceCaptureConfiguration,
  FinanceCaptureEventDescriptor,
  FinanceCaptureFinishResult,
  FinanceCaptureJob,
  FinanceCaptureMaterializeInput,
  FinanceCaptureMaterializeResult,
} from "./capture-rpc";

export interface VerifiedStripeWebhookEvent {
  readonly id: string;
  readonly type: string;
  readonly created: number;
  readonly account_id: string | null;
  readonly livemode: boolean;
  readonly data: { readonly object: unknown };
}

export interface StripeWebhookDispatchResult {
  readonly response: Response;
  readonly domain_outcome: "completed" | "no_op" | "retryable_failure" | "needs_review" | "unknown";
}

export interface FinanceCaptureWebhookApi {
  getConfiguration(): Promise<FinanceCaptureConfiguration>;
  beginWebhook(event: FinanceCaptureEventDescriptor, digest: string): Promise<FinanceCaptureBeginResult>;
  renew(jobId: string, leaseToken: string, leaseGeneration: number): Promise<boolean>;
  materialize(jobId: string, leaseToken: string, leaseGeneration: number, result: FinanceCaptureMaterializeInput): Promise<FinanceCaptureMaterializeResult>;
  finishWebhook(input: {
    readonly receipt_id: string;
    readonly lease_token: string;
    readonly lease_generation: number;
    readonly domain_outcome: "completed" | "no_op";
    readonly finance_outcome: FinanceCaptureMaterializeInput["outcome"] | "pending";
    readonly safe_code?: string | null;
  }): Promise<FinanceCaptureFinishResult>;
  fail(input: {
    readonly target_id: string;
    readonly target_kind: "job" | "receipt";
    readonly lease_token: string;
    readonly lease_generation: number;
    readonly safe_code: string;
    readonly retryable: boolean;
  }): Promise<boolean>;
}

export interface FinanceCaptureWebhookDependencies {
  readonly api: FinanceCaptureWebhookApi;
  readonly dispatchLegacy: (event: VerifiedStripeWebhookEvent) => Promise<StripeWebhookDispatchResult>;
  readonly readEvidence: (
    event: VerifiedStripeWebhookEvent,
    job: FinanceCaptureJob,
    configuration: FinanceCaptureConfiguration,
  ) => Promise<FinanceCaptureMaterializeInput>;
  readonly heartbeatMilliseconds?: number;
}

const DOMAIN_ACKS = new Set(["completed", "no_op"]);
const FINANCE_ACKS = new Set(["ingested", "zero_fact", "no_movement"]);

function response(status: number, message: string): Response {
  return new Response(message, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

export function toFinanceCaptureEventDescriptor(event: VerifiedStripeWebhookEvent): FinanceCaptureEventDescriptor {
  const object = event.data.object && typeof event.data.object === "object"
    ? event.data.object as Record<string, unknown>
    : {};
  const id = typeof object.id === "string" ? object.id : null;
  const rawKind = typeof object.object === "string" ? object.object : null;
  const isApplicationFeeRefund = event.type === "application_fee.refund.updated" &&
    (rawKind === "fee_refund" || rawKind === "application_fee_refund");
  const kind = isApplicationFeeRefund ? "application_fee_refund" : rawKind;
  const fee = object.fee && typeof object.fee === "object" ? object.fee as Record<string, unknown> : null;
  const rawApplicationFeeId = typeof object.fee === "string" ? object.fee : fee && typeof fee.id === "string" ? fee.id : null;
  const applicationFeeId = isApplicationFeeRefund && typeof rawApplicationFeeId === "string" &&
    /^fee_[A-Za-z0-9]{1,120}$/.test(rawApplicationFeeId) ? rawApplicationFeeId : null;
  return {
    id: event.id,
    type: event.type,
    created: event.created,
    account_id: event.account_id,
    livemode: event.livemode,
    object_id: id,
    object_kind: kind,
    application_fee_id: applicationFeeId,
  };
}

export function digestVerifiedWebhookBody(rawBody: Uint8Array): string {
  return createHash("sha256").update(rawBody).digest("hex");
}

function ackable(begin: Pick<FinanceCaptureBeginResult, "domain_outcome" | "finance_outcome">): boolean {
  return DOMAIN_ACKS.has(begin.domain_outcome) && FINANCE_ACKS.has(begin.finance_outcome);
}

function successfulMaterialization(result: FinanceCaptureMaterializeResult): boolean {
  if (!FINANCE_ACKS.has(result.status) || result.outcome !== result.status || result.exception_ids.length > 0) return false;
  return result.event_results.every((event) => event.status === "recorded" || event.status === "duplicate");
}

async function fencedFailure(
  api: FinanceCaptureWebhookApi,
  input: {
    targetId: string | null;
    targetKind: "job" | "receipt";
    token: string | null;
    generation: number | null;
    safeCode: string;
    retryable: boolean;
  },
): Promise<void> {
  if (!input.targetId || !input.token || input.generation === null) return;
  try {
    await api.fail({
      target_id: input.targetId,
      target_kind: input.targetKind,
      lease_token: input.token,
      lease_generation: input.generation,
      safe_code: input.safeCode,
      retryable: input.retryable,
    });
  } catch {
    // The original failure remains non-acknowledged; do not replace it with diagnostics.
  }
}

async function withLeaseHeartbeat<T>(
  api: FinanceCaptureWebhookApi,
  job: FinanceCaptureJob,
  heartbeatMilliseconds: number,
  operation: () => Promise<T>,
): Promise<T> {
  let lost = false;
  let renewing = false;
  const timer = setInterval(() => {
    if (renewing || lost) return;
    renewing = true;
    void api.renew(job.job_id, job.lease_token, job.lease_generation)
      .then((renewed) => { if (!renewed) lost = true; })
      .catch(() => { lost = true; })
      .finally(() => { renewing = false; });
  }, heartbeatMilliseconds);
  timer.unref?.();
  try {
    const value = await operation();
    if (lost) throw new Error("capture_lease_lost");
    return value;
  } finally {
    clearInterval(timer);
  }
}

/** Process only an already signature-verified event. Raw bytes are hashed in memory;
 * only the SHA-256 digest crosses the persistence boundary.
 */
export async function handleVerifiedStripeWebhook(
  event: VerifiedStripeWebhookEvent,
  rawBody: Uint8Array,
  dependencies: FinanceCaptureWebhookDependencies,
): Promise<Response> {
  const { api } = dependencies;
  let configuration: FinanceCaptureConfiguration;
  try {
    configuration = await api.getConfiguration();
  } catch {
    return response(500, "Finance capture configuration unavailable");
  }

  if (!configuration.active) {
    try {
      return (await dependencies.dispatchLegacy(event)).response;
    } catch {
      return response(500, "Could not process webhook");
    }
  }

  let begin: FinanceCaptureBeginResult;
  try {
    begin = await api.beginWebhook(toFinanceCaptureEventDescriptor(event), digestVerifiedWebhookBody(rawBody));
  } catch {
    return response(500, "Could not record webhook evidence");
  }

  if (begin.status === "inactive") {
    try {
      return (await dependencies.dispatchLegacy(event)).response;
    } catch {
      return response(500, "Could not process webhook");
    }
  }
  if (begin.status === "historical") {
    try {
      const dispatch = await dependencies.dispatchLegacy(event);
      return dispatch.response.ok && (dispatch.domain_outcome === "completed" || dispatch.domain_outcome === "no_op")
        ? dispatch.response
        : response(503, "Historical webhook domain outcome needs attention");
    } catch {
      return response(500, "Could not process historical webhook");
    }
  }
  if (begin.status === "duplicate") {
    return ackable(begin) ? Response.json({ received: true }) : response(503, "Webhook receipt is not complete");
  }
  if (begin.status === "busy") return response(503, "Webhook receipt is being processed");
  if (begin.status === "conflict") return response(409, "Webhook receipt conflicts with prior evidence");

  const receiptId = begin.receipt_id;
  const jobId = begin.job_id;
  const token = begin.lease_token;
  const generation = begin.lease_generation;
  if (!receiptId || !jobId || !token || generation === null) return response(500, "Webhook receipt fence is incomplete");

  const job: FinanceCaptureJob = {
    job_id: jobId,
    source_id: null,
    receipt_id: receiptId,
    kind: "webhook_event",
    facts: {},
    lease_token: token,
    lease_generation: generation,
  };
  let domainOutcome: "completed" | "no_op";

  // A retryable failure has no committed successful dispatch checkpoint, so a
  // later signature-verified POST may retry the idempotent legacy handler.
  // Successful checkpoints are immutable in SQL and arrive as completed/no_op,
  // which continues to skip domain dispatch after any lost response.
  if (begin.domain_outcome === "pending" || begin.domain_outcome === "retryable_failure") {
    let dispatch: StripeWebhookDispatchResult;
    try {
      dispatch = await withLeaseHeartbeat(api, job, dependencies.heartbeatMilliseconds ?? 20_000, () => dependencies.dispatchLegacy(event));
    } catch {
      await fencedFailure(api, { targetId: receiptId, targetKind: "receipt", token, generation, safeCode: "webhook_domain_dispatch_failed", retryable: true });
      return response(500, "Could not process webhook");
    }
    if (!dispatch.response.ok) {
      await fencedFailure(api, { targetId: receiptId, targetKind: "receipt", token, generation, safeCode: "webhook_domain_dispatch_failed", retryable: dispatch.response.status >= 500 || dispatch.response.status === 429 });
      return dispatch.response;
    }
    if (dispatch.domain_outcome !== "completed" && dispatch.domain_outcome !== "no_op") {
      await fencedFailure(api, {
        targetId: receiptId,
        targetKind: "receipt",
        token,
        generation,
        safeCode: dispatch.domain_outcome === "retryable_failure" ? "webhook_domain_dispatch_failed" : "webhook_domain_outcome_needs_review",
        retryable: dispatch.domain_outcome === "retryable_failure",
      });
      return response(503, "Webhook domain outcome needs attention");
    }
    domainOutcome = dispatch.domain_outcome;
    let checkpoint: FinanceCaptureFinishResult;
    try {
      checkpoint = await api.finishWebhook({
        receipt_id: receiptId,
        lease_token: token,
        lease_generation: generation,
        domain_outcome: domainOutcome,
        finance_outcome: "pending",
      });
    } catch {
      await fencedFailure(api, { targetId: receiptId, targetKind: "receipt", token, generation, safeCode: "webhook_checkpoint_failed", retryable: true });
      return response(503, "Webhook dispatch checkpoint is pending");
    }
    if (checkpoint.status !== "incomplete") return response(503, "Webhook dispatch checkpoint is incomplete");
  } else if (begin.domain_outcome === "completed" || begin.domain_outcome === "no_op") {
    domainOutcome = begin.domain_outcome;
  } else {
    return response(503, "Webhook domain outcome needs attention");
  }

  if (FINANCE_ACKS.has(begin.finance_outcome)) {
    let finish: FinanceCaptureFinishResult;
    try {
      finish = await api.finishWebhook({
        receipt_id: receiptId,
        lease_token: token,
        lease_generation: generation,
        domain_outcome: domainOutcome,
        finance_outcome: begin.finance_outcome,
      });
    } catch {
      return response(503, "Webhook capture completion is pending");
    }
    return finish.status === "complete" && ackable(finish)
      ? Response.json({ received: true })
      : response(503, "Webhook capture completion is pending");
  }
  if (begin.status === "paused" || !configuration.processing_enabled) {
    return response(503, "Finance capture processing is paused");
  }
  if (begin.finance_outcome !== "pending") return response(503, "Webhook finance outcome needs attention");

  try {
    const materialization = await withLeaseHeartbeat(api, job, dependencies.heartbeatMilliseconds ?? 20_000, async () => {
      const evidence = await dependencies.readEvidence(event, job, configuration);
      return api.materialize(jobId, token, generation, evidence);
    });
    if (!successfulMaterialization(materialization)) {
      await fencedFailure(api, {
        targetId: jobId,
        targetKind: "job",
        token,
        generation,
        safeCode: materialization.safe_code ?? "finance_capture_materialization_failed",
        retryable: materialization.status === "needs_evidence" || materialization.status === "retryable_failure" || materialization.outcome === "retryable_failure",
      });
      const status = materialization.status === "conflict" ? 409 : materialization.status === "unsupported" ? 422 : 503;
      return response(status, "Finance capture requires attention");
    }
    const finish = await api.finishWebhook({
      receipt_id: receiptId,
      lease_token: token,
      lease_generation: generation,
      domain_outcome: domainOutcome,
      finance_outcome: materialization.outcome as FinanceCaptureMaterializeInput["outcome"],
      safe_code: materialization.safe_code,
    });
    return finish.status === "complete" && ackable(finish)
      ? Response.json({ received: true })
      : response(503, "Webhook capture completion is pending");
  } catch {
    await fencedFailure(api, { targetId: jobId, targetKind: "job", token, generation, safeCode: "finance_capture_provider_read_failed", retryable: true });
    return response(503, "Finance capture evidence is incomplete");
  }
}
