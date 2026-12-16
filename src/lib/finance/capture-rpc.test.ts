import { describe, expect, it, vi } from "vitest";
import {
  createFinanceCaptureRpcApi,
  FINANCE_CAPTURE_RPC,
  FinanceCaptureError,
  type FinanceCaptureRpcClient,
} from "./capture-rpc";

vi.mock("server-only", () => ({}));

const RECEIPT_ID = "7a220000-0000-4000-8000-000000000001";
const JOB_ID = "7a220000-0000-4000-8000-000000000002";
const TOKEN_ID = "7a220000-0000-4000-8000-000000000003";
const EXCEPTION_ID = "7a220000-0000-4000-8000-000000000005";

const config = {
  active: true,
  processing_enabled: true,
  provider: "stripe",
  account_id: "acct_synthetic",
  livemode: false,
  forward_after: "2026-12-01T00:00:00Z",
  deployment_revision: "rev_synthetic",
};

function mockApi(data: unknown, error: unknown = null) {
  const rpc = vi.fn().mockResolvedValue({ data, error });
  const client = { rpc } as unknown as FinanceCaptureRpcClient;
  return { api: createFinanceCaptureRpcApi(() => client), rpc };
}

describe("finance capture RPC wrappers", () => {
  it("requires complete configuration and preserves the distinct processing pause", async () => {
    const paused = { ...config, processing_enabled: false };
    const { api } = mockApi(paused);

    await expect(api.getConfiguration()).resolves.toEqual(paused);

    const malformed = mockApi({ ...paused, processing_enabled: true, active: false });
    await expect(malformed.api.getConfiguration()).rejects.toMatchObject({ kind: "invalid_response" });
  });

  it("fails closed when the configuration function is missing", async () => {
    const { api } = mockApi(null, { code: "42883", message: "private DB detail" });
    const error = await api.getConfiguration().catch((value: unknown) => value);

    expect(error).toBeInstanceOf(FinanceCaptureError);
    expect(error).toMatchObject({ kind: "database", functionName: FINANCE_CAPTURE_RPC.configuration });
    expect((error as Error).message).not.toContain("private DB detail");
  });

  it("sends only the signed webhook descriptor and raw-body SHA-256 digest", async () => {
    const result = {
      status: "claimed",
      receipt_id: RECEIPT_ID,
      job_id: JOB_ID,
      lease_token: TOKEN_ID,
      lease_generation: 3,
      domain_outcome: "pending",
      finance_outcome: "pending",
    };
    const { api, rpc } = mockApi(result);

    await expect(api.beginWebhook({
      id: "evt_synthetic",
      type: "charge.refunded",
      created: 1_800_000_000,
      account_id: null,
      livemode: false,
      object_id: "ch_synthetic",
      object_kind: "charge",
      application_fee_id: null,
    }, "a".repeat(64))).resolves.toEqual(result);

    expect(rpc).toHaveBeenCalledWith(FINANCE_CAPTURE_RPC.beginWebhook, {
      p_event: {
        id: "evt_synthetic",
        type: "charge.refunded",
        created: 1_800_000_000,
        account_id: null,
        livemode: false,
        object_id: "ch_synthetic",
        object_kind: "charge",
        application_fee_id: null,
      },
      p_digest: "a".repeat(64),
    });
    await expect(api.beginWebhook({
      id: "evt_synthetic", type: "charge.refunded", created: 1, account_id: null,
      livemode: false, object_id: null, object_kind: null, application_fee_id: null,
    }, "not-a-digest")).rejects.toMatchObject({ kind: "invalid_request" });
  });

  it("accepts a verified fee-refund parent ID only for the exact signed event type", async () => {
    const result = {
      status: "claimed", receipt_id: RECEIPT_ID, job_id: JOB_ID, lease_token: TOKEN_ID, lease_generation: 1,
      domain_outcome: "pending", finance_outcome: "pending",
    };
    const { api, rpc } = mockApi(result);
    const descriptor = {
      id: "evt_feerefund", type: "application_fee.refund.updated", created: 1,
      account_id: "acct_connected", livemode: false, object_id: "fr_synthetic",
      object_kind: "application_fee_refund", application_fee_id: "fee_synthetic",
    };

    await api.beginWebhook(descriptor, "a".repeat(64));
    expect(rpc).toHaveBeenCalledWith(FINANCE_CAPTURE_RPC.beginWebhook, { p_event: descriptor, p_digest: "a".repeat(64) });

    await expect(api.beginWebhook({ ...descriptor, type: "charge.refunded" }, "a".repeat(64)))
      .rejects.toMatchObject({ kind: "invalid_request" });
    await expect(api.beginWebhook({ ...descriptor, application_fee_id: "fee bad" }, "a".repeat(64)))
      .rejects.toMatchObject({ kind: "invalid_request" });
  });

  it("claims bounded receipt completions with the independent receipt fence DTO", async () => {
    const rows = [{
      receipt_id: RECEIPT_ID,
      job_id: JOB_ID,
      lease_token: TOKEN_ID,
      lease_generation: 4,
      domain_outcome: "completed",
      finance_outcome: "ingested",
    }];
    const { api, rpc } = mockApi(rows);

    await expect(api.claimReceiptCompletions(12)).resolves.toEqual(rows);
    expect(rpc).toHaveBeenCalledWith(FINANCE_CAPTURE_RPC.claimReceiptCompletions, { p_limit: 12 });

    await expect(api.claimReceiptCompletions(0)).rejects.toMatchObject({ kind: "invalid_request" });
    expect(rpc).toHaveBeenCalledOnce();
  });

  it.each([
    { label: "extra fields", row: { receipt_id: RECEIPT_ID, job_id: JOB_ID, lease_token: TOKEN_ID, lease_generation: 1, domain_outcome: "no_op", finance_outcome: "no_movement", facts: {} } },
    { label: "invalid generation", row: { receipt_id: RECEIPT_ID, job_id: JOB_ID, lease_token: TOKEN_ID, lease_generation: 0, domain_outcome: "no_op", finance_outcome: "no_movement" } },
    { label: "unresolved domain", row: { receipt_id: RECEIPT_ID, job_id: JOB_ID, lease_token: TOKEN_ID, lease_generation: 1, domain_outcome: "pending", finance_outcome: "ingested" } },
    { label: "unaccepted finance", row: { receipt_id: RECEIPT_ID, job_id: JOB_ID, lease_token: TOKEN_ID, lease_generation: 1, domain_outcome: "completed", finance_outcome: "needs_review" } },
  ])("rejects receipt-completion claims with $label", async ({ row }) => {
    const { api } = mockApi([row]);
    await expect(api.claimReceiptCompletions()).rejects.toMatchObject({ kind: "invalid_response" });
  });

  it("returns a structured materialization conflict with durable exception IDs", async () => {
    const result = {
      status: "conflict",
      outcome: "conflict",
      event_ids: [],
      transaction_ids: [],
      exception_ids: [EXCEPTION_ID],
      exception_count: 1,
      exception_digest: "c".repeat(64),
      event_results: [{
        event_key: "stripe:acct_synthetic:test:balance_transaction:txn_synthetic",
        status: "conflict",
        event_id: null,
        transaction_id: null,
        exception_id: EXCEPTION_ID,
      }],
      safe_code: "capture_evidence_conflict",
    };
    const { api, rpc } = mockApi(result);

    const materialized = await api.materialize(JOB_ID, TOKEN_ID, 3, {
      outcome: "conflict",
      events: [],
      observations: [],
      links: [],
      followups: [],
      safe_code: "capture_evidence_conflict",
      proof: { evidence_complete: true },
    });

    expect(materialized).toEqual(result);
    expect(materialized.status).toBe("conflict");
    expect(materialized.exception_ids).toEqual([EXCEPTION_ID]);
    expect(rpc).toHaveBeenCalledWith(FINANCE_CAPTURE_RPC.materialize, expect.objectContaining({
      p_job_id: JOB_ID,
      p_lease_token: TOKEN_ID,
      p_lease_generation: 3,
      p_result: expect.objectContaining({
        outcome: "conflict",
        events: [],
        observations: [],
        links: [],
        followups: [],
        safe_code: "capture_evidence_conflict",
        proof: { evidence_complete: true },
      }),
    }));
  });

  it("rejects a conflict transport payload that omits the durable exception", async () => {
    const { api } = mockApi({
      status: "conflict", outcome: "conflict", event_ids: [], transaction_ids: [], exception_ids: [],
      exception_count: 0, exception_digest: null, event_results: [], safe_code: "capture_conflict",
    });

    await expect(api.materialize(JOB_ID, TOKEN_ID, 3, {
      outcome: "conflict", events: [], observations: [], links: [], followups: [],
      safe_code: "capture_conflict", proof: {},
    })).rejects.toMatchObject({ kind: "invalid_response" });
  });

  it("checkpoints domain completion with finance pending and keeps the receipt incomplete", async () => {
    const result = {
      status: "incomplete",
      receipt_id: RECEIPT_ID,
      job_id: JOB_ID,
      domain_outcome: "completed",
      finance_outcome: "pending",
      exception_ids: [],
    };
    const { api, rpc } = mockApi(result);

    await expect(api.finishWebhook({
      receipt_id: RECEIPT_ID,
      lease_token: TOKEN_ID,
      lease_generation: 3,
      domain_outcome: "completed",
      finance_outcome: "pending",
    })).resolves.toEqual(result);

    expect(rpc).toHaveBeenCalledWith(FINANCE_CAPTURE_RPC.finishWebhook, {
      p_receipt_id: RECEIPT_ID,
      p_lease_token: TOKEN_ID,
      p_lease_generation: 3,
      p_domain_outcome: "completed",
      p_finance_outcome: "pending",
      p_safe_code: null,
    });
  });

  it("rejects a completed receipt DTO that does not match the fenced request", async () => {
    const { api } = mockApi({
      status: "complete", receipt_id: RECEIPT_ID, job_id: JOB_ID,
      domain_outcome: "no_op", finance_outcome: "no_movement", exception_ids: [],
    });

    await expect(api.finishWebhook({
      receipt_id: RECEIPT_ID,
      lease_token: TOKEN_ID,
      lease_generation: 3,
      domain_outcome: "completed",
      finance_outcome: "ingested",
    })).rejects.toMatchObject({ kind: "invalid_response" });
  });

  it("keeps stale failure fencing false instead of turning it into an accepted result", async () => {
    const { api, rpc } = mockApi(false);
    const recorded = await api.fail({
      target_id: JOB_ID,
      target_kind: "job",
      lease_token: TOKEN_ID,
      lease_generation: 3,
      safe_code: "capture_provider_read_failed",
      retryable: true,
    });

    expect(recorded).toBe(false);
    expect(rpc).toHaveBeenCalledWith(FINANCE_CAPTURE_RPC.fail, {
      p_target_id: JOB_ID,
      p_target_kind: "job",
      p_lease_token: TOKEN_ID,
      p_lease_generation: 3,
      p_safe_code: "capture_provider_read_failed",
      p_retryable: true,
    });
  });
});
