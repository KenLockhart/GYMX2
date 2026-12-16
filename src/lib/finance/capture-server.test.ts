import { beforeEach, describe, expect, it, vi } from "vitest";
import { FINANCE_CAPTURE_RPC, FinanceCaptureError, type FinanceCaptureRpcClient } from "./capture-rpc";
import { captureJobEvidenceInput, createFinanceCaptureServiceApi, runFinanceCaptureRecovery } from "./capture-server";
import type { FinanceCaptureConfiguration, FinanceCaptureJob, FinanceCaptureMaterializeInput, RecordFinanceDomainOutcomeInput } from "./capture-rpc";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const PURCHASE_ID = "7a110000-0000-4000-8000-000000000001";
const RELATED_ID = "7a110000-0000-4000-8000-000000000002";
const EXCEPTION_ID = "7a110000-0000-4000-8000-000000000003";

function configuration(active: boolean, processingEnabled = false) {
  return {
    active,
    processing_enabled: processingEnabled,
    provider: active ? "stripe" : null,
    account_id: active ? "acct_synthetic" : null,
    livemode: active ? false : null,
    forward_after: active ? "2026-12-01T00:00:00Z" : null,
    deployment_revision: active ? "rev_synthetic" : null,
  };
}

function makeApi(options: {
  configuration?: unknown;
  noteResult?: unknown;
  configurationError?: unknown;
} = {}) {
  const rpc = vi.fn(async (functionName: string) => {
    if (functionName === FINANCE_CAPTURE_RPC.configuration) {
      return { data: options.configuration ?? configuration(true, true), error: options.configurationError ?? null };
    }
    if (functionName === FINANCE_CAPTURE_RPC.noteDomainResult) {
      return { data: options.noteResult ?? { status: "recorded", outcome: "recorded" }, error: null };
    }
    return { data: null, error: null };
  });
  const client = { rpc } as unknown as FinanceCaptureRpcClient;
  const api = createFinanceCaptureServiceApi(() => client);
  return { api, rpc };
}

const input = {
  source_kind: "purchase" as const,
  source_id: PURCHASE_ID,
  stage: "commission.create" as const,
  outcome: "needs_review" as const,
  safe_code: "affiliate_rule_provenance_gap" as const,
  safe_evidence: {
    related_source_id: RELATED_ID,
    rule_version: "legacy-unknown",
    decision_code: "missing_historical_inputs" as const,
    replayable: false,
  },
};

beforeEach(() => vi.clearAllMocks());

describe("finance capture domain outcome service wrapper", () => {
  it("returns inactive only for the explicit preactivation configuration", async () => {
    const { api, rpc } = makeApi({ configuration: configuration(false, false) });

    await expect(api.recordFinanceDomainOutcome(input)).resolves.toEqual({ status: "inactive" });

    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith(FINANCE_CAPTURE_RPC.configuration, {});
  });

  it("records a domain attention outcome while processing is paused", async () => {
    const { api, rpc } = makeApi({
      configuration: configuration(true, false),
      noteResult: { status: "recorded", outcome: "needs_review" },
    });

    await expect(api.recordFinanceDomainOutcome(input)).resolves.toEqual({
      status: "recorded",
      outcome: "needs_review",
    });

    expect(rpc).toHaveBeenNthCalledWith(1, FINANCE_CAPTURE_RPC.configuration, {});
    expect(rpc).toHaveBeenNthCalledWith(2, FINANCE_CAPTURE_RPC.noteDomainResult, {
      p_source_kind: "purchase",
      p_source_id: PURCHASE_ID,
      p_stage: "commission.create",
      p_outcome: "needs_review",
      p_safe_code: "affiliate_rule_provenance_gap",
      p_evidence: {
        related_source_id: RELATED_ID,
        rule_version: "legacy-unknown",
        decision_code: "missing_historical_inputs",
        replayable: false,
      },
    });
  });

  it("preserves the no-referral not-applicable decision in the RPC DTO", async () => {
    const { api, rpc } = makeApi({ noteResult: { status: "recorded", outcome: "no_op" } });

    await expect(api.recordFinanceDomainOutcome({
      source_kind: "purchase",
      source_id: PURCHASE_ID,
      stage: "commission.create",
      outcome: "no_op",
      safe_code: "affiliate_no_referral",
      safe_evidence: { decision_code: "not_applicable", replayable: false },
    })).resolves.toEqual({ status: "recorded", outcome: "no_op" });

    expect(rpc).toHaveBeenNthCalledWith(2, FINANCE_CAPTURE_RPC.noteDomainResult, {
      p_source_kind: "purchase",
      p_source_id: PURCHASE_ID,
      p_stage: "commission.create",
      p_outcome: "no_op",
      p_safe_code: "affiliate_no_referral",
      p_evidence: { decision_code: "not_applicable", replayable: false },
    });
  });

  it("does not treat a missing configuration RPC as inactive", async () => {
    const { api } = makeApi({ configurationError: { code: "42883", message: "sensitive database detail" } });

    const error = await api.recordFinanceDomainOutcome(input).catch((value: unknown) => value);
    expect(error).toMatchObject({
      name: "FinanceCaptureError",
      kind: "database",
      functionName: FINANCE_CAPTURE_RPC.configuration,
    });
    expect((error as Error).message).not.toContain("sensitive database detail");
  });

  it("returns a committed needs_review stage without claiming domain completion", async () => {
    const { api } = makeApi({ noteResult: { status: "recorded", outcome: "needs_review" } });

    const result = await api.recordFinanceDomainOutcome(input);

    expect(result).toEqual({ status: "recorded", outcome: "needs_review" });
    expect(result.status === "recorded" && result.outcome).toBe("needs_review");
  });

  it("surfaces durable finance failures with their safe exception ID", async () => {
    const { api } = makeApi({
      noteResult: { status: "failed", exception_id: EXCEPTION_ID, safe_code: "capture_write_failed" },
    });

    const error = await api.recordFinanceDomainOutcome(input).catch((value: unknown) => value);

    expect(error).toBeInstanceOf(FinanceCaptureError);
    expect(error).toMatchObject({ kind: "durable_failure", exceptionId: EXCEPTION_ID, safeCode: "capture_write_failed" });
  });

  it("rejects arbitrary metadata before writing a domain result", async () => {
    const { api, rpc } = makeApi();

    await expect(api.recordFinanceDomainOutcome({
      ...input,
      safe_evidence: { ...input.safe_evidence, email: "person@example.test" } as never,
    })).rejects.toMatchObject({ kind: "invalid_request" });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith(FINANCE_CAPTURE_RPC.configuration, {});
  });
});

const activeConfiguration: FinanceCaptureConfiguration = configuration(true, true);
const JOB_ID = "7a110000-0000-4000-8000-000000000010";
const RECOVERY_PURCHASE_ID = "7a110000-0000-4000-8000-000000000011";
const TOKEN_ID = "7a110000-0000-4000-8000-000000000012";

function recoveryJob(overrides: Partial<FinanceCaptureJob> = {}): FinanceCaptureJob {
  return {
    job_id: JOB_ID,
    source_id: "7a110000-0000-4000-8000-000000000013",
    receipt_id: null,
    kind: "purchase",
    facts: {
      source_kind: "purchase",
      source_id: RECOVERY_PURCHASE_ID,
      change_kind: "purchase_paid",
      occurred_at: null,
      observed_at: "2026-12-15T10:00:00Z",
      adapter_version: "v1",
      facts: { purchase_id: RECOVERY_PURCHASE_ID, amount_cents: "1000", refunded_at: null },
      required_domain_stages: [],
      domain_stage_outcomes: [],
      money_conflict: false,
    },
    lease_token: TOKEN_ID,
    lease_generation: 1,
    ...overrides,
  };
}

function recoveryMaterialization(outcome: FinanceCaptureMaterializeInput["outcome"] = "ingested"): FinanceCaptureMaterializeInput {
  return { outcome, events: [], observations: [], links: [], followups: [], safe_code: null, proof: { evidence_complete: true } };
}

function recoveryApi(options: {
  active?: boolean;
  processingEnabled?: boolean;
  jobs?: FinanceCaptureJob[];
  receipts?: Array<{
    receipt_id: string;
    job_id: string;
    lease_token: string;
    lease_generation: number;
    domain_outcome: "completed" | "no_op";
    finance_outcome: "ingested" | "zero_fact" | "no_movement";
  }>;
  materializeError?: boolean;
} = {}) {
  const api = {
    getConfiguration: vi.fn().mockResolvedValue({ ...activeConfiguration, active: options.active ?? true, processing_enabled: options.processingEnabled ?? true }),
    claimJobs: vi.fn().mockResolvedValue(options.jobs ?? []),
    claimReceiptCompletions: vi.fn().mockResolvedValue(options.receipts ?? []),
    renew: vi.fn().mockResolvedValue(true),
    materialize: vi.fn().mockImplementation(async () => {
      if (options.materializeError) throw new Error("synthetic materialization error");
      return {
        status: "ingested", outcome: "ingested", event_ids: [], transaction_ids: [], exception_ids: [], exception_count: 0,
        exception_digest: null, event_results: [], safe_code: null,
      };
    }),
    finishWebhook: vi.fn().mockResolvedValue({
      status: "complete", receipt_id: JOB_ID, job_id: JOB_ID, domain_outcome: "completed", finance_outcome: "ingested", exception_ids: [],
    }),
    fail: vi.fn().mockResolvedValue(true),
    recordFinanceDomainOutcome: vi.fn().mockImplementation(async (input: RecordFinanceDomainOutcomeInput) => ({ status: "recorded", outcome: input.outcome })),
  };
  return api;
}

describe("finance capture recovery worker", () => {
  it("maps the SQL claim source envelope to the original purchase reference, not capture UUID", () => {
    const job = recoveryJob({
      source_id: "7a110000-0000-4000-8000-000000000020",
      facts: {
        source_kind: "purchase",
        source_id: RECOVERY_PURCHASE_ID,
        change_kind: "purchase_paid",
        occurred_at: null,
        observed_at: "2026-12-15T10:00:00Z",
        adapter_version: "capture-v1",
        facts: { purchase_id: RECOVERY_PURCHASE_ID, amount_cents: "1000" },
        required_domain_stages: ["commission.create"],
        domain_stage_outcomes: [{ stage: "commission.create", outcome: null, safe_code: null }],
        money_conflict: false,
      },
    });

    expect(captureJobEvidenceInput(job, activeConfiguration)).toEqual({
      kind: "source",
      source_kind: "purchase",
      source_id: RECOVERY_PURCHASE_ID,
      facts: { purchase_id: RECOVERY_PURCHASE_ID, amount_cents: "1000" },
      account_id: "acct_synthetic",
      livemode: false,
      forward_after: "2026-12-01T00:00:00Z",
    });
  });

  it("maps the persisted SQL webhook descriptor and keeps delivery/book scopes separate", () => {
    const job = recoveryJob({ kind: "webhook_event", facts: {
      source_kind: "webhook_event",
      source_id: "evt_synthetic",
      event: {
        id: "evt_synthetic", type: "charge.refunded", created: 1_800_000_000,
        account_id: "acct_connected_synthetic", livemode: false,
        object_id: "re_synthetic", object_kind: "refund", application_fee_id: null,
      },
      receipt: { receipt_id: JOB_ID, domain_outcome: "completed", finance_outcome: "pending" },
    } });

    expect(captureJobEvidenceInput(job, activeConfiguration)).toEqual({
      kind: "provider_event",
      event: {
        id: "evt_synthetic", type: "charge.refunded", created: 1_800_000_000,
        account_id: "acct_connected_synthetic", livemode: false,
        object_id: "re_synthetic", object_kind: "refund", application_fee_id: null,
      },
      account_id: "acct_synthetic",
      livemode: false,
      forward_after: "2026-12-01T00:00:00Z",
    });
  });

  it("reconstructs the verified parent application fee after the signed body is discarded", () => {
    const job = recoveryJob({ kind: "webhook_event", facts: {
      source_kind: "webhook_event",
      source_id: "evt_feerefund",
      event: {
        id: "evt_feerefund", type: "application_fee.refund.updated", created: 1_800_000_001,
        account_id: "acct_connected_synthetic", livemode: false,
        object_id: "fr_synthetic", object_kind: "application_fee_refund", application_fee_id: "fee_synthetic",
      },
      receipt: { receipt_id: JOB_ID, domain_outcome: "completed", finance_outcome: "pending" },
    } });

    expect(captureJobEvidenceInput(job, activeConfiguration)).toEqual({
      kind: "provider_event",
      event: {
        id: "evt_feerefund", type: "application_fee.refund.updated", created: 1_800_000_001,
        account_id: "acct_connected_synthetic", livemode: false,
        object_id: "fr_synthetic", object_kind: "application_fee_refund", application_fee_id: "fee_synthetic",
      },
      account_id: "acct_synthetic", livemode: false, forward_after: "2026-12-01T00:00:00Z",
    });
  });

  it("maps the pinned future-watch SQL row without source-envelope assumptions", () => {
    const job = recoveryJob({ kind: "future_watch", facts: {
      followup_id: "watch-synthetic", kind: "refund_movement_watch", provider: "stripe",
      account_id: "acct_synthetic", livemode: false, operation_kind: "refund", operation_id: "re_synthetic",
      next_attempt_at: "2026-12-15T12:00:00Z", terminal: false, collection_complete: true,
      safe_code: "refund_movement_pending", proof: { complete: true },
    } });

    expect(captureJobEvidenceInput(job, activeConfiguration)).toEqual({
      kind: "future_watch", operation_kind: "refund", operation_id: "re_synthetic",
      account_id: "acct_synthetic", livemode: false, forward_after: "2026-12-01T00:00:00Z",
    });
  });

  it("reports the operator processing pause without claiming jobs", async () => {
    const api = recoveryApi({ processingEnabled: false });
    const report = await runFinanceCaptureRecovery({ api, readEvidence: vi.fn() });

    expect(report).toEqual({ status: "paused", claimed: 0, materialized: 0, receipts_completed: 0, attention: 0, retryable: 0 });
    expect(api.claimJobs).not.toHaveBeenCalled();
    expect(api.claimReceiptCompletions).not.toHaveBeenCalled();
  });

  it("records missing historical commission inputs for attention and still ingests source cash", async () => {
    const job = recoveryJob({ facts: {
      ...recoveryJob().facts,
      required_domain_stages: ["commission.create"],
      domain_stage_outcomes: [{ stage: "commission.create", outcome: null, safe_code: null }],
    } });
    const api = recoveryApi({ jobs: [job] });
    const readEvidence = vi.fn().mockResolvedValue(recoveryMaterialization());

    const report = await runFinanceCaptureRecovery({ api, readEvidence });
    expect(api.recordFinanceDomainOutcome).toHaveBeenCalledWith(expect.objectContaining({
      source_kind: "purchase", source_id: RECOVERY_PURCHASE_ID, stage: "commission.create", outcome: "needs_review",
      safe_code: "affiliate_rule_provenance_gap",
      safe_evidence: expect.objectContaining({ decision_code: "missing_historical_inputs", replayable: false }),
    }));
    expect(api.materialize).toHaveBeenCalledOnce();
    expect(report).toMatchObject({ claimed: 1, materialized: 1, attention: 1, retryable: 0 });
  });

  it("recovers refund recording and the pending-only commission void from persisted refund evidence", async () => {
    const base = recoveryJob().facts;
    const job = recoveryJob({ facts: {
      ...base,
      change_kind: "purchase_refunded",
      facts: { purchase_id: RECOVERY_PURCHASE_ID, refunded_at: "2026-12-15T09:00:00Z" },
      required_domain_stages: ["refund.record", "commission.void"],
      domain_stage_outcomes: [
        { stage: "refund.record", outcome: null, safe_code: null },
        { stage: "commission.void", outcome: null, safe_code: null },
      ],
    } });
    const api = recoveryApi({ jobs: [job] });
    const recoverCommissionVoid = vi.fn().mockResolvedValue({ outcome: "recorded" });

    const report = await runFinanceCaptureRecovery({
      api,
      readEvidence: vi.fn().mockResolvedValue(recoveryMaterialization()),
      recoverCommissionVoid,
    });

    expect(api.recordFinanceDomainOutcome).toHaveBeenCalledWith(expect.objectContaining({
      stage: "refund.record", outcome: "no_op", safe_code: "refund_already_recorded",
    }));
    expect(recoverCommissionVoid).toHaveBeenCalledWith(RECOVERY_PURCHASE_ID);
    expect(report).toMatchObject({ materialized: 1, attention: 0 });
  });

  it("retries a prior retryable commission void using verified persisted refund evidence", async () => {
    const base = recoveryJob().facts;
    const job = recoveryJob({ facts: {
      ...base,
      change_kind: "purchase_refunded",
      facts: { purchase_id: RECOVERY_PURCHASE_ID, refunded_at: "2026-12-15T09:00:00Z" },
      required_domain_stages: ["commission.void"],
      domain_stage_outcomes: [{ stage: "commission.void", outcome: "retryable_failure", safe_code: "commission_void_retryable" }],
    } });
    const api = recoveryApi({ jobs: [job] });
    const recoverCommissionVoid = vi.fn().mockResolvedValue({ outcome: "no_op" });

    const report = await runFinanceCaptureRecovery({
      api,
      readEvidence: vi.fn().mockResolvedValue(recoveryMaterialization()),
      recoverCommissionVoid,
    });

    expect(recoverCommissionVoid).toHaveBeenCalledWith(RECOVERY_PURCHASE_ID);
    expect(report).toMatchObject({ materialized: 1, attention: 0 });
  });

  it("turns a retryable refund-record result into a persisted no-op only when refunded_at exists", async () => {
    const base = recoveryJob().facts;
    const job = recoveryJob({ facts: {
      ...base,
      change_kind: "purchase_refunded",
      facts: { purchase_id: RECOVERY_PURCHASE_ID, refunded_at: "2026-12-15T09:00:00Z" },
      required_domain_stages: ["refund.record"],
      domain_stage_outcomes: [{ stage: "refund.record", outcome: "retryable_failure", safe_code: "refund_update_retryable" }],
    } });
    const api = recoveryApi({ jobs: [job] });

    const report = await runFinanceCaptureRecovery({ api, readEvidence: vi.fn().mockResolvedValue(recoveryMaterialization()) });

    expect(api.recordFinanceDomainOutcome).toHaveBeenCalledWith(expect.objectContaining({
      stage: "refund.record", outcome: "no_op", safe_code: "refund_already_recorded",
      safe_evidence: { decision_code: "not_applicable", replayable: true },
    }));
    expect(report).toMatchObject({ materialized: 1, attention: 0 });
  });

  it("does not retry commission void without persisted refund evidence", async () => {
    const base = recoveryJob().facts;
    const job = recoveryJob({ facts: {
      ...base,
      change_kind: "purchase_refunded",
      facts: { purchase_id: RECOVERY_PURCHASE_ID, refunded_at: null },
      required_domain_stages: ["commission.void"],
      domain_stage_outcomes: [{ stage: "commission.void", outcome: "retryable_failure", safe_code: "commission_void_retryable" }],
    } });
    const api = recoveryApi({ jobs: [job] });
    const recoverCommissionVoid = vi.fn();

    const report = await runFinanceCaptureRecovery({
      api,
      readEvidence: vi.fn().mockResolvedValue(recoveryMaterialization()),
      recoverCommissionVoid,
    });

    expect(recoverCommissionVoid).not.toHaveBeenCalled();
    expect(report).toMatchObject({ materialized: 1, attention: 1 });
  });

  it("does not replay a commission void already marked for review", async () => {
    const base = recoveryJob().facts;
    const job = recoveryJob({ facts: {
      ...base,
      change_kind: "purchase_refunded",
      facts: { purchase_id: RECOVERY_PURCHASE_ID, refunded_at: "2026-12-15T09:00:00Z" },
      required_domain_stages: ["commission.void"],
      domain_stage_outcomes: [{ stage: "commission.void", outcome: "needs_review", safe_code: "commission_void_refund_evidence_missing" }],
    } });
    const api = recoveryApi({ jobs: [job] });
    const recoverCommissionVoid = vi.fn();

    const report = await runFinanceCaptureRecovery({
      api,
      readEvidence: vi.fn().mockResolvedValue(recoveryMaterialization()),
      recoverCommissionVoid,
    });

    expect(recoverCommissionVoid).not.toHaveBeenCalled();
    expect(report).toMatchObject({ materialized: 1, attention: 1 });
  });

  it("does not replay or terminally fail webhook work when its domain checkpoint is missing", async () => {
    const webhook = recoveryJob({ kind: "webhook_event", facts: {
      event: { id: "evt_synthetic", type: "charge.refunded" },
      receipt: { domain_outcome: "pending", finance_outcome: "pending" },
    } });
    const api = recoveryApi({ jobs: [webhook] });
    const readEvidence = vi.fn();

    const report = await runFinanceCaptureRecovery({ api, readEvidence });

    expect(readEvidence).not.toHaveBeenCalled();
    expect(api.materialize).not.toHaveBeenCalled();
    expect(api.fail).not.toHaveBeenCalled();
    expect(api.claimReceiptCompletions).toHaveBeenCalledOnce();
    expect(report).toMatchObject({ attention: 0, retryable: 1 });
  });

  it("uses the reclaimed SQL webhook lease fence for heartbeat and provider-read failure", async () => {
    const receiptId = "7a110000-0000-4000-8000-000000000040";
    const reclaimedToken = "7a110000-0000-4000-8000-000000000041";
    const expiredToken = "7a110000-0000-4000-8000-000000000042";
    const reclaimedGeneration = 8;
    const webhook = recoveryJob({
      kind: "webhook_event",
      receipt_id: receiptId,
      lease_token: reclaimedToken,
      lease_generation: reclaimedGeneration,
      facts: {
        source_kind: "webhook_event",
        source_id: "stripe:acct_synthetic:test:evt_synthetic",
        change_kind: "webhook_received",
        occurred_at: null,
        observed_at: "2026-12-15T10:00:00Z",
        adapter_version: "capture-core-v1",
        facts: {
          provider: "stripe", account_id: "acct_synthetic", delivery_account_id: null,
          livemode: false, event_id: "evt_synthetic", event_type: "charge.refunded",
          event_created_at: "2026-12-15T09:00:00Z", object_id: "ch_synthetic",
          object_kind: "charge", application_fee_id: null,
        },
        required_domain_stages: [],
        domain_stage_outcomes: [],
        money_conflict: false,
        event: {
          id: "evt_synthetic", type: "charge.refunded", created: 1_800_000_000,
          account_id: null, livemode: false, object_id: "ch_synthetic", object_kind: "charge",
          application_fee_id: null,
        },
        receipt: { receipt_id: receiptId, domain_outcome: "completed", finance_outcome: "pending" },
      },
    });
    const api = recoveryApi({ jobs: [webhook] });
    api.renew.mockResolvedValue(false);
    api.fail.mockResolvedValue(false);
    const readEvidence = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      throw new Error("provider read failed after the reclaimed lease expired");
    });

    const report = await runFinanceCaptureRecovery({ api, readEvidence, heartbeatMilliseconds: 5 });

    expect(api.renew).toHaveBeenCalledWith(webhook.job_id, reclaimedToken, reclaimedGeneration);
    expect(api.renew).not.toHaveBeenCalledWith(webhook.job_id, expiredToken, reclaimedGeneration - 1);
    expect(api.fail).toHaveBeenCalledWith({
      target_id: webhook.job_id,
      target_kind: "job",
      lease_token: reclaimedToken,
      lease_generation: reclaimedGeneration,
      safe_code: "finance_capture_provider_read_failed",
      retryable: true,
    });
    expect(report).toMatchObject({ materialized: 0, attention: 0, retryable: 1 });
  });

  it("finishes a committed receipt through the separate receipt fence without provider or domain replay", async () => {
    const receipt = {
      receipt_id: "7a110000-0000-4000-8000-000000000030",
      job_id: JOB_ID,
      lease_token: "7a110000-0000-4000-8000-000000000031",
      lease_generation: 8,
      domain_outcome: "completed" as const,
      finance_outcome: "ingested" as const,
    };
    const api = recoveryApi({ receipts: [receipt] });
    const readEvidence = vi.fn();

    const report = await runFinanceCaptureRecovery({ api, readEvidence });

    expect(api.finishWebhook).toHaveBeenCalledWith({
      receipt_id: receipt.receipt_id,
      lease_token: receipt.lease_token,
      lease_generation: receipt.lease_generation,
      domain_outcome: "completed",
      finance_outcome: "ingested",
    });
    expect(api.renew).not.toHaveBeenCalled();
    expect(api.materialize).not.toHaveBeenCalled();
    expect(api.recordFinanceDomainOutcome).not.toHaveBeenCalled();
    expect(api.fail).not.toHaveBeenCalled();
    expect(readEvidence).not.toHaveBeenCalled();
    expect(report).toMatchObject({ claimed: 0, materialized: 0, receipts_completed: 1, attention: 0, retryable: 0 });
  });

  it("claims receipt completion after cash materialization and does not count it as another movement", async () => {
    const order: string[] = [];
    const job = recoveryJob();
    const api = recoveryApi({ jobs: [job], receipts: [{
      receipt_id: "7a110000-0000-4000-8000-000000000032", job_id: JOB_ID,
      lease_token: "7a110000-0000-4000-8000-000000000033", lease_generation: 9,
      domain_outcome: "no_op", finance_outcome: "no_movement",
    }] });
    api.materialize.mockImplementation(async () => {
      order.push("materialize");
      return {
        status: "ingested", outcome: "ingested", event_ids: [], transaction_ids: [], exception_ids: [], exception_count: 0,
        exception_digest: null, event_results: [], safe_code: null,
      };
    });
    api.claimReceiptCompletions.mockImplementation(async () => {
      order.push("claim_receipt_completions");
      return [{
        receipt_id: "7a110000-0000-4000-8000-000000000032", job_id: JOB_ID,
        lease_token: "7a110000-0000-4000-8000-000000000033", lease_generation: 9,
        domain_outcome: "no_op", finance_outcome: "no_movement",
      }];
    });
    api.finishWebhook.mockImplementation(async () => {
      order.push("finish");
      return { status: "complete", receipt_id: "7a110000-0000-4000-8000-000000000032", job_id: JOB_ID,
        domain_outcome: "no_op", finance_outcome: "no_movement", exception_ids: [] };
    });

    const report = await runFinanceCaptureRecovery({ api, readEvidence: vi.fn().mockResolvedValue(recoveryMaterialization()) });

    expect(order).toEqual(["materialize", "claim_receipt_completions", "finish"]);
    expect(report).toMatchObject({ materialized: 1, receipts_completed: 1 });
  });

  it("leaves incomplete or stale receipt fences retryable without touching the cash job", async () => {
    const receipt = {
      receipt_id: "7a110000-0000-4000-8000-000000000034", job_id: JOB_ID,
      lease_token: "7a110000-0000-4000-8000-000000000035", lease_generation: 10,
      domain_outcome: "completed" as const, finance_outcome: "ingested" as const,
    };
    const api = recoveryApi({ receipts: [receipt] });
    api.finishWebhook.mockResolvedValueOnce({ status: "incomplete", receipt_id: receipt.receipt_id, job_id: JOB_ID,
      domain_outcome: "completed", finance_outcome: "ingested", exception_ids: [] });
    api.finishWebhook.mockResolvedValueOnce({ status: "stale", receipt_id: receipt.receipt_id, job_id: JOB_ID,
      domain_outcome: "completed", finance_outcome: "ingested", exception_ids: [] });

    const first = await runFinanceCaptureRecovery({ api, readEvidence: vi.fn() });
    const second = await runFinanceCaptureRecovery({ api, readEvidence: vi.fn() });

    expect(first).toMatchObject({ receipts_completed: 0, attention: 0, retryable: 1 });
    expect(second).toMatchObject({ receipts_completed: 0, attention: 0, retryable: 1 });
    expect(api.fail).not.toHaveBeenCalled();
  });

  it("reports retryable when persisting a worker failure also fails", async () => {
    const api = recoveryApi({ jobs: [recoveryJob()], materializeError: true });
    api.fail.mockRejectedValue(new Error("synthetic failure RPC unavailable"));

    const report = await runFinanceCaptureRecovery({ api, readEvidence: vi.fn().mockResolvedValue(recoveryMaterialization()) });

    expect(report).toMatchObject({ attention: 0, retryable: 1 });
  });

  it("reports retryable when the failure fence was not durably applied", async () => {
    const api = recoveryApi({ jobs: [recoveryJob()] });
    api.materialize.mockResolvedValue({
      status: "conflict", outcome: "conflict", event_ids: [], transaction_ids: [], exception_ids: [EXCEPTION_ID],
      exception_count: 1, exception_digest: null, event_results: [], safe_code: "capture_conflict",
    });
    api.fail.mockResolvedValue(false);

    const report = await runFinanceCaptureRecovery({ api, readEvidence: vi.fn().mockResolvedValue(recoveryMaterialization()) });

    expect(report).toMatchObject({ attention: 0, retryable: 1 });
  });

  it("materializes durable nonblocking watch followups while leaving them for the next cron scan", async () => {
    const watch = recoveryJob({ kind: "future_watch", facts: {
      followup_id: "watch-synthetic", kind: "refund_movement_watch", provider: "stripe", account_id: "acct_synthetic",
      livemode: false, operation_kind: "refund", operation_id: "re_synthetic", next_attempt_at: "2026-12-15T12:00:00Z",
      terminal: false, collection_complete: true, safe_code: "refund_movement_pending", proof: { complete: true },
    } });
    const api = recoveryApi({ jobs: [watch] });
    const evidence = recoveryMaterialization("no_movement");
    const readEvidence = vi.fn().mockResolvedValue(evidence);

    const report = await runFinanceCaptureRecovery({ api, readEvidence });

    expect(api.materialize).toHaveBeenCalledWith(JOB_ID, TOKEN_ID, 1, evidence);
    expect(report).toMatchObject({ materialized: 1, attention: 0 });
  });
});
