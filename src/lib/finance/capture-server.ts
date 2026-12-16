import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import {
  createFinanceCaptureRpcApi,
  FinanceCaptureError,
  type FinanceCaptureRpcClient,
  type FinanceCaptureConfiguration,
  type FinanceCaptureJob,
  type FinanceCaptureMaterializeInput,
  type FinanceCaptureMaterializeResult,
  type FinanceCaptureReceiptCompletion,
  type FinanceCaptureFinishInput,
  type FinanceCaptureFinishResult,
  type RecordFinanceDomainOutcomeInput,
} from "./capture-rpc";
import type { CaptureStripeReadClient } from "./capture-provider";
import { readCaptureEvidence, type CaptureEvidenceDependencies, type CaptureEvidenceInput } from "./capture-evidence";

export interface FinanceCaptureRecoveryReport {
  readonly status: "inactive" | "paused" | "processed";
  readonly claimed: number;
  readonly materialized: number;
  readonly receipts_completed: number;
  readonly attention: number;
  readonly retryable: number;
}

export interface FinanceCaptureRecoveryApi {
  getConfiguration(): Promise<FinanceCaptureConfiguration>;
  claimJobs(limit?: number): Promise<FinanceCaptureJob[]>;
  claimReceiptCompletions(limit?: number): Promise<FinanceCaptureReceiptCompletion[]>;
  renew(jobId: string, leaseToken: string, leaseGeneration: number): Promise<boolean>;
  materialize(jobId: string, leaseToken: string, leaseGeneration: number, result: FinanceCaptureMaterializeInput): Promise<FinanceCaptureMaterializeResult>;
  finishWebhook(input: FinanceCaptureFinishInput): Promise<FinanceCaptureFinishResult>;
  fail(input: { target_id: string; target_kind: "job" | "receipt"; lease_token: string; lease_generation: number; safe_code: string; retryable: boolean }): Promise<boolean>;
  recordFinanceDomainOutcome(input: RecordFinanceDomainOutcomeInput): Promise<{ status: "inactive" } | { status: "recorded"; outcome: RecordFinanceDomainOutcomeInput["outcome"] }>;
}

export interface FinanceCaptureRecoveryDependencies {
  readonly api: FinanceCaptureRecoveryApi;
  readonly readEvidence: (job: FinanceCaptureJob, configuration: FinanceCaptureConfiguration) => Promise<FinanceCaptureMaterializeInput>;
  readonly recoverCommissionVoid?: (purchaseId: string) => Promise<{
    readonly outcome: "recorded" | "ineligible" | "no_op" | "retryable_failure" | "needs_review";
  }>;
  readonly heartbeatMilliseconds?: number;
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function requiredStages(facts: Readonly<Record<string, unknown>>): string[] {
  const stages = facts.required_domain_stages;
  if (!Array.isArray(stages)) return [];
  return stages.filter((stage): stage is string => typeof stage === "string");
}

function stageOutcomes(facts: Readonly<Record<string, unknown>>): Map<string, string | null> {
  const outcomes = new Map<string, string | null>();
  if (!Array.isArray(facts.domain_stage_outcomes)) return outcomes;
  for (const raw of facts.domain_stage_outcomes) {
    const row = asObject(raw);
    if (row && typeof row.stage === "string") outcomes.set(row.stage, typeof row.outcome === "string" ? row.outcome : null);
  }
  return outcomes;
}

function stageIsSatisfied(outcome: string | null | undefined): boolean {
  return outcome === "recorded" || outcome === "ineligible" || outcome === "no_op";
}

function acceptedMaterialization(result: FinanceCaptureMaterializeResult): boolean {
  return (result.status === "ingested" || result.status === "zero_fact" || result.status === "no_movement") &&
    result.outcome === result.status && result.exception_ids.length === 0 &&
    result.event_results.every((event) => event.status === "recorded" || event.status === "duplicate");
}

async function renewWhile<T>(
  api: FinanceCaptureRecoveryApi,
  job: FinanceCaptureJob,
  milliseconds: number,
  operation: () => Promise<T>,
): Promise<T> {
  let leaseLost = false;
  let renewing = false;
  const timer = setInterval(() => {
    if (renewing || leaseLost) return;
    renewing = true;
    void api.renew(job.job_id, job.lease_token, job.lease_generation)
      .then((ok) => { if (!ok) leaseLost = true; })
      .catch(() => { leaseLost = true; })
      .finally(() => { renewing = false; });
  }, milliseconds);
  timer.unref?.();
  try {
    const result = await operation();
    if (leaseLost) throw new FinanceCaptureError("durable_failure", "Finance capture lease is no longer current.");
    return result;
  } finally {
    clearInterval(timer);
  }
}

async function resolvePurchaseDomainStages(
  job: FinanceCaptureJob,
  api: FinanceCaptureRecoveryApi,
  dependencies: FinanceCaptureRecoveryDependencies,
): Promise<boolean> {
  const facts = job.facts;
  if (facts.source_kind !== "purchase") return false;
  const purchaseId = typeof facts.source_id === "string" ? facts.source_id : facts.source_reference;
  if (typeof purchaseId !== "string") return false;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(purchaseId)) return false;
  const required = new Set(requiredStages(facts));
  const existing = stageOutcomes(facts);
  const hasRefundEvidence = typeof facts.facts === "object" && facts.facts !== null &&
    typeof (facts.facts as Record<string, unknown>).refunded_at === "string";
  let attention = false;

  if (required.has("refund.record") && !stageIsSatisfied(existing.get("refund.record"))) {
    if (
      existing.get("refund.record") !== undefined && existing.get("refund.record") !== null &&
      existing.get("refund.record") !== "retryable_failure"
    ) {
      attention = true;
    } else if (hasRefundEvidence) {
      const result = await api.recordFinanceDomainOutcome({
        source_kind: "purchase", source_id: purchaseId, stage: "refund.record", outcome: "no_op",
        safe_code: "refund_already_recorded",
        safe_evidence: { decision_code: "not_applicable", replayable: true },
      });
      if (result.status !== "recorded" || result.outcome !== "no_op") attention = true;
    } else {
      attention = true;
    }
  }

  if (required.has("commission.create") && !stageIsSatisfied(existing.get("commission.create"))) {
    if (existing.get("commission.create") !== undefined && existing.get("commission.create") !== null) {
      attention = true;
    } else {
      // A purchase row does not preserve its transaction-time affiliate/rate inputs.
      // Recovery records the provenance gap and never recalculates a commission.
      const result = await api.recordFinanceDomainOutcome({
        source_kind: "purchase", source_id: purchaseId, stage: "commission.create", outcome: "needs_review",
        safe_code: "affiliate_rule_provenance_gap",
        safe_evidence: {
          related_source_id: purchaseId,
          rule_version: "legacy-unknown",
          decision_code: "missing_historical_inputs",
          replayable: false,
        },
      });
      if (result.status !== "recorded" || result.outcome !== "needs_review") attention = true;
      else attention = true;
    }
  }

  if (required.has("commission.void") && !stageIsSatisfied(existing.get("commission.void"))) {
    const priorVoidOutcome = existing.get("commission.void");
    if (!hasRefundEvidence || (priorVoidOutcome != null && priorVoidOutcome !== "retryable_failure")) {
      attention = true;
    } else if (dependencies.recoverCommissionVoid) {
      // A failed DB-only void may be retried from durable refund evidence. Other
      // unresolved outcomes need review and must not repeat the mutation.
      const result = await dependencies.recoverCommissionVoid(purchaseId);
      if (!stageIsSatisfied(result.outcome)) attention = true;
    } else {
      attention = true;
    }
  }
  return attention;
}

/** Injectable claim/read/materialize recovery. Paused configurations are checked
 * before claim_jobs so containment never leases work.
 */
export async function runFinanceCaptureRecovery(
  dependencies: FinanceCaptureRecoveryDependencies,
  limit = 25,
): Promise<FinanceCaptureRecoveryReport> {
  const { api } = dependencies;
  const configuration = await api.getConfiguration();
  if (!configuration.active) return { status: "inactive", claimed: 0, materialized: 0, receipts_completed: 0, attention: 0, retryable: 0 };
  if (!configuration.processing_enabled) return { status: "paused", claimed: 0, materialized: 0, receipts_completed: 0, attention: 0, retryable: 0 };
  const jobs = await api.claimJobs(limit);
  let materialized = 0;
  let receiptsCompleted = 0;
  let attention = 0;
  let retryable = 0;

  for (const job of jobs) {
    try {
      if (job.kind === "webhook_event") {
        const receipt = asObject(job.facts.receipt);
        if (!receipt || (receipt.domain_outcome !== "completed" && receipt.domain_outcome !== "no_op")) {
          // The POST handler owns domain dispatch. A missing checkpoint must
          // never cause cron to replay it or poison a receipt that may still
          // be completing its fenced checkpoint.
          retryable += 1;
          continue;
        }
      }
      let domainAttention = false;
      if (job.kind === "purchase") domainAttention = await resolvePurchaseDomainStages(job, api, dependencies);
      const result = await renewWhile(api, job, dependencies.heartbeatMilliseconds ?? 20_000, async () => {
        const evidence = await dependencies.readEvidence(job, configuration);
        return api.materialize(job.job_id, job.lease_token, job.lease_generation, evidence);
      });
      if (acceptedMaterialization(result)) {
        materialized += 1;
        if (domainAttention) attention += 1;
      } else {
        const isRetryable = result.status === "needs_evidence" || result.status === "retryable_failure" || result.status === "paused" || result.outcome === "retryable_failure";
        const failurePersisted = await api.fail({
          target_id: job.job_id,
          target_kind: "job",
          lease_token: job.lease_token,
          lease_generation: job.lease_generation,
          safe_code: result.safe_code ?? "finance_capture_materialization_failed",
          retryable: isRetryable,
        });
        if (!failurePersisted || isRetryable) retryable += 1;
        else attention += 1;
      }
    } catch {
      try {
        await api.fail({
          target_id: job.job_id,
          target_kind: "job",
          lease_token: job.lease_token,
          lease_generation: job.lease_generation,
          safe_code: "finance_capture_provider_read_failed",
          retryable: true,
        });
        retryable += 1;
      } catch {
        // If persisting the failure also failed, surface retryable work so the
        // cron route returns 503 instead of acknowledging an undurable error.
        retryable += 1;
      }
    }
  }
  const completions = await api.claimReceiptCompletions(limit);
  for (const completion of completions) {
    try {
      const result = await api.finishWebhook({
        receipt_id: completion.receipt_id,
        lease_token: completion.lease_token,
        lease_generation: completion.lease_generation,
        domain_outcome: completion.domain_outcome,
        finance_outcome: completion.finance_outcome,
      });
      if (result.status === "complete") receiptsCompleted += 1;
      else if (result.status === "incomplete" && result.domain_outcome !== "needs_review" && result.exception_ids.length === 0) retryable += 1;
      else if (result.status === "stale") retryable += 1;
      else attention += 1;
    } catch {
      retryable += 1;
    }
  }
  return { status: "processed", claimed: jobs.length, materialized, receipts_completed: receiptsCompleted, attention, retryable };
}

export function createFinanceCaptureServiceApi(createServiceClient: () => FinanceCaptureRpcClient) {
  const rpc = createFinanceCaptureRpcApi(createServiceClient);

  return {
    getConfiguration: rpc.getConfiguration,
    beginWebhook: rpc.beginWebhook,
    claimJobs: rpc.claimJobs,
    claimReceiptCompletions: rpc.claimReceiptCompletions,
    renew: rpc.renew,
    materialize: rpc.materialize,
    finishWebhook: rpc.finishWebhook,
    fail: rpc.fail,

    async recordFinanceDomainOutcome(input: RecordFinanceDomainOutcomeInput) {
      // Inactive configuration is the only legacy-compatibility path. A missing
      // configuration RPC, database denial, or malformed DTO remains an error.
      const configuration = await rpc.getConfiguration();
      if (!configuration.active) return { status: "inactive" as const };
      return rpc.noteDomainResult(input);
    },
  };
}

const productionServiceApi = createFinanceCaptureServiceApi(
  () => createAdminClient() as unknown as FinanceCaptureRpcClient,
);

export async function recordFinanceDomainOutcome(input: RecordFinanceDomainOutcomeInput) {
  return productionServiceApi.recordFinanceDomainOutcome(input);
}

export const getFinanceCaptureConfiguration = productionServiceApi.getConfiguration;
export const beginFinanceCaptureWebhook = productionServiceApi.beginWebhook;
export const claimFinanceCaptureJobs = productionServiceApi.claimJobs;
export const claimFinanceCaptureReceiptCompletions = productionServiceApi.claimReceiptCompletions;
export const renewFinanceCaptureJob = productionServiceApi.renew;
export const materializeFinanceCaptureJob = productionServiceApi.materialize;
export const finishFinanceCaptureWebhook = productionServiceApi.finishWebhook;
export const failFinanceCaptureWork = productionServiceApi.fail;

function sourceEnvelope(facts: Readonly<Record<string, unknown>>) {
  const nested = asObject(facts.facts);
  const sourceId = typeof facts.source_id === "string" ? facts.source_id : facts.source_reference;
  if (!nested || typeof facts.source_kind !== "string" || typeof sourceId !== "string") return null;
  return { source_kind: facts.source_kind, source_id: sourceId, facts: nested };
}

function webhookEventDescriptor(facts: Readonly<Record<string, unknown>>) {
  const receipt = asObject(facts.receipt) ?? {};
  const descriptor = asObject(facts.event) ?? facts;
  const id = typeof descriptor.id === "string" ? descriptor.id :
    typeof descriptor.event_id === "string" ? descriptor.event_id : receipt.event_id;
  const type = typeof descriptor.type === "string" ? descriptor.type :
    typeof descriptor.event_type === "string" ? descriptor.event_type : receipt.event_type;
  const createdSeconds = typeof descriptor.created === "number"
    ? descriptor.created
    : (() => {
        const createdAt = typeof descriptor.event_created_at === "string" ? descriptor.event_created_at : receipt.event_created_at;
        if (typeof createdAt !== "string" || !Number.isFinite(Date.parse(createdAt))) return null;
        return Math.floor(Date.parse(createdAt) / 1000);
      })();
  const livemode = typeof descriptor.livemode === "boolean" ? descriptor.livemode : receipt.livemode;
  const account = typeof descriptor.account_id === "string" || descriptor.account_id === null
    ? descriptor.account_id
    : typeof descriptor.delivery_account_id === "string" || descriptor.delivery_account_id === null
      ? descriptor.delivery_account_id
      : receipt.delivery_account_id;
  const objectId = typeof descriptor.object_id === "string" || descriptor.object_id === null ? descriptor.object_id : receipt.object_id;
  const objectKind = typeof descriptor.object_kind === "string" || descriptor.object_kind === null ? descriptor.object_kind : receipt.object_kind;
  const applicationFeeId = descriptor.application_fee_id;
  if (
    typeof id !== "string" || typeof type !== "string" || typeof createdSeconds !== "number" || !Number.isSafeInteger(createdSeconds) ||
    typeof livemode !== "boolean" || !(account === null || typeof account === "string") ||
    !(objectId === null || typeof objectId === "string") || !(objectKind === null || typeof objectKind === "string") ||
    !(applicationFeeId === null || typeof applicationFeeId === "string") ||
    (applicationFeeId !== null && (!/^fee_[A-Za-z0-9]{1,120}$/.test(applicationFeeId) ||
      type !== "application_fee.refund.updated" || objectKind !== "application_fee_refund"))
  ) return null;
  return {
    id,
    type,
    created: createdSeconds,
    account_id: account,
    livemode,
    object_id: objectId,
    object_kind: objectKind,
    application_fee_id: applicationFeeId,
  };
}

export function captureJobEvidenceInput(
  job: FinanceCaptureJob,
  configuration: FinanceCaptureConfiguration,
): CaptureEvidenceInput {
  const facts = job.facts;
  if (job.kind === "future_watch") {
    if (
      typeof facts.operation_kind !== "string" || typeof facts.operation_id !== "string" ||
      typeof facts.account_id !== "string" || typeof facts.livemode !== "boolean"
    ) throw new FinanceCaptureError("invalid_response", "Finance capture future-watch descriptor is incomplete.");
    if (facts.operation_kind !== "refund" && facts.operation_kind !== "dispute") {
      throw new FinanceCaptureError("invalid_response", "Finance capture future-watch operation is unsupported.");
    }
    return {
      kind: "future_watch",
      operation_kind: facts.operation_kind,
      operation_id: facts.operation_id,
      account_id: facts.account_id,
      livemode: facts.livemode,
      forward_after: configuration.forward_after,
    };
  }
  if (job.kind === "webhook_event") {
    const event = webhookEventDescriptor(facts);
    if (!event) throw new FinanceCaptureError("invalid_response", "Finance capture webhook descriptor is incomplete.");
    return {
      kind: "provider_event",
      event,
      account_id: configuration.account_id,
      livemode: configuration.livemode,
      forward_after: configuration.forward_after,
    };
  }
  const source = sourceEnvelope(facts);
  if (!source) throw new FinanceCaptureError("invalid_response", "Finance capture source envelope is incomplete.");
  return {
    kind: "source",
    ...source,
    account_id: configuration.account_id,
    livemode: configuration.livemode,
    forward_after: configuration.forward_after,
  };
}

export async function readFinanceCaptureEvidence(input: CaptureEvidenceInput): Promise<FinanceCaptureMaterializeInput> {
  const { getStripe } = await import("@/lib/stripe");
  const stripe = getStripe() as unknown as CaptureStripeReadClient;
  const dependencies: CaptureEvidenceDependencies = {
    stripe,
    async resolveManagedPayerBinding(request: {
      platform_account_id: string;
      livemode: boolean;
      connected_account_id: string;
      originating_transaction_id: string;
    }) {
      const { data, error } = await createAdminClient()
        .from("payout_accounts")
        .select("coach_id, stripe_account_id")
        .eq("stripe_account_id", request.connected_account_id)
        .maybeSingle();
      if (error || !data || data.stripe_account_id !== request.connected_account_id || typeof data.coach_id !== "string") return null;
      return {
        verified: true as const,
        platform_account_id: request.platform_account_id,
        livemode: request.livemode,
        connected_account_id: request.connected_account_id,
        originating_transaction_id: request.originating_transaction_id,
        managed_payer_account_id: data.coach_id,
      };
    },
  };
  return readCaptureEvidence(input, dependencies);
}

/** Cron recovery uses only read-only Stripe evidence and the capture materializer.
 * It never replays the legacy webhook POST or invokes a provider write API.
 */
export async function recoverFinanceCaptureJobs(limit = 25): Promise<FinanceCaptureRecoveryReport> {
  return runFinanceCaptureRecovery({
    api: productionServiceApi as FinanceCaptureRecoveryApi,
    heartbeatMilliseconds: 20_000,
    async recoverCommissionVoid(purchaseId) {
      const affiliate = await import("@/lib/affiliate-server");
      return affiliate.recoverCommissionVoidForPurchase(purchaseId);
    },
    async readEvidence(job, configuration) {
      return readFinanceCaptureEvidence(captureJobEvidenceInput(job, configuration));
    },
  }, limit);
}
