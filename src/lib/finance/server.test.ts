import { describe, expect, it, vi } from "vitest";
import {
  createFinanceServiceApi,
  createFinanceSessionApi,
  type CreateFinanceAccountInput,
  type CreateFinanceMappingInput,
} from "./server";
import { moneyFromMinorUnits } from "./money";
import type { FinanceEventInput } from "./events";
import { FINANCE_RPC, type FinanceRpcClient } from "./rpc";

const ACCOUNT_ID = "3f220000-0000-4000-8000-000000000001";
const MAPPING_ID = "3f220000-0000-4000-8000-000000000002";
const PERIOD_ID = "3f220000-0000-4000-8000-000000000003";
const SOURCE_EVENT_ID = "3f220000-0000-4000-8000-000000000007";
const JOURNAL_ENTRY_ID = "3f220000-0000-4000-8000-000000000008";

function mockRpcClient(data: unknown = ACCOUNT_ID, error: unknown = null) {
  const rpc = vi.fn().mockResolvedValue({ data, error });
  return { client: { rpc } as unknown as FinanceRpcClient, rpc };
}

function accountInput(): CreateFinanceAccountInput {
  return {
    account_number: "1010",
    name: "Operating bank",
    account_type: "asset",
    normal_balance: "debit",
    parent_account_id: null,
    reporting_category: "cash",
    reason: "CPA proposed chart setup",
  };
}

function ingestionEvent(): FinanceEventInput {
  const gross = moneyFromMinorUnits("USD", "100");
  return {
    schema_version: 1,
    event_key: "stripe:acct_123:charge:ch_123",
    event_type: "payment.succeeded",
    occurred_at: "2026-12-10T00:00:00Z",
    source: {
      provider: "stripe", account_id: "acct_123", livemode: false,
      record_kind: "charge", record_id: "ch_123",
    },
    transaction: {
      currency_code: "USD", gross_amount_minor: gross,
      processing_fee_minor: null, fee_basis: "unknown",
    },
    allocations: [{ allocation_type: "platform_revenue", amount_minor: gross }],
  };
}

describe("finance session RPC wrappers", () => {
  it("calls finance_create_account with the verified p_ argument names on the session client", async () => {
    const { client, rpc } = mockRpcClient(ACCOUNT_ID);
    const createSessionClient = vi.fn(async () => client);
    const api = createFinanceSessionApi(createSessionClient);

    await expect(api.createFinanceAccount(accountInput())).resolves.toBe(ACCOUNT_ID);

    expect(createSessionClient).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith(FINANCE_RPC.createAccount, {
      p_account_number: "1010",
      p_name: "Operating bank",
      p_account_type: "asset",
      p_normal_balance: "debit",
      p_parent_account_id: null,
      p_reporting_category: "cash",
      p_reason: "CPA proposed chart setup",
    });
  });

  it("maps account changes, reviews, mappings, and period settings to their SQL contracts", async () => {
    const { client, rpc } = mockRpcClient(2);
    const api = createFinanceSessionApi(async () => client);

    await expect(api.changeFinanceAccount({
      ...accountInput(), account_id: ACCOUNT_ID, is_active: true,
    })).resolves.toBe(2);
    expect(rpc).toHaveBeenLastCalledWith(FINANCE_RPC.changeAccount, {
      p_account_id: ACCOUNT_ID,
      p_account_number: "1010",
      p_name: "Operating bank",
      p_account_type: "asset",
      p_normal_balance: "debit",
      p_parent_account_id: null,
      p_reporting_category: "cash",
      p_is_active: true,
      p_reason: "CPA proposed chart setup",
    });

    rpc.mockResolvedValueOnce({ data: 3, error: null });
    await expect(api.reviewFinanceAccount({ account_id: ACCOUNT_ID, decision: "approve", reason: "CPA reviewed" })).resolves.toBe(3);
    expect(rpc).toHaveBeenLastCalledWith(FINANCE_RPC.reviewAccount, {
      p_account_id: ACCOUNT_ID, p_decision: "approve", p_reason: "CPA reviewed",
    });

    const mapping: CreateFinanceMappingInput = {
      policy_version: "policy-1",
      event_type: "payment.succeeded",
      allocation_type: "platform_revenue",
      mapping_version: 1,
      debit_account_id: ACCOUNT_ID,
      credit_account_id: MAPPING_ID,
      effective_from: "2026-12-01T00:00:00Z",
      effective_to: null,
      compensation_rule_version: null,
      rule_basis: "CPA review pending",
      reason: "CPA approved mapping proposal",
    };
    rpc.mockResolvedValueOnce({ data: MAPPING_ID, error: null });
    await expect(api.createFinanceMapping(mapping)).resolves.toBe(MAPPING_ID);
    expect(rpc).toHaveBeenLastCalledWith(FINANCE_RPC.createMapping, {
      p_policy_version: "policy-1",
      p_event_type: "payment.succeeded",
      p_allocation_type: "platform_revenue",
      p_mapping_version: 1,
      p_debit_account_id: ACCOUNT_ID,
      p_credit_account_id: MAPPING_ID,
      p_effective_from: "2026-12-01T00:00:00Z",
      p_effective_to: null,
      p_compensation_rule_version: null,
      p_rule_basis: "CPA review pending",
      p_reason: "CPA approved mapping proposal",
    });
  });

  it("uses the session factory for mapping review, fiscal settings, and accounting periods", async () => {
    const { client, rpc } = mockRpcClient(MAPPING_ID);
    const createSessionClient = vi.fn(async () => client);
    const api = createFinanceSessionApi(createSessionClient);

    await api.reviewFinanceMapping({ mapping_id: MAPPING_ID, decision: "reject", reason: "CPA requested revision" });
    expect(rpc).toHaveBeenLastCalledWith(FINANCE_RPC.reviewMapping, {
      p_mapping_id: MAPPING_ID, p_decision: "reject", p_reason: "CPA requested revision",
    });

    rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(api.setFinanceFiscalSettings({
      start_month: 1, start_day: 1, reporting_currency: "usd", reason: "Calendar year approved",
    })).resolves.toBeUndefined();
    expect(rpc).toHaveBeenLastCalledWith(FINANCE_RPC.setFiscalSettings, {
      p_start_month: 1, p_start_day: 1, p_reporting_currency: "USD", p_reason: "Calendar year approved",
    });

    rpc.mockResolvedValueOnce({ data: PERIOD_ID, error: null });
    await expect(api.createFinancePeriod({ start: "2026-01-01", end: "2026-12-31", reason: "Initialize calendar period" })).resolves.toBe(PERIOD_ID);
    expect(rpc).toHaveBeenLastCalledWith(FINANCE_RPC.createPeriod, {
      p_start: "2026-01-01", p_end: "2026-12-31", p_reason: "Initialize calendar period",
    });

    rpc.mockResolvedValueOnce({ data: PERIOD_ID, error: null });
    await expect(api.setFinancePeriodStatus({ period_id: PERIOD_ID, status: "closing", reason: "Begin close review" })).resolves.toBe(PERIOD_ID);
    expect(rpc).toHaveBeenLastCalledWith(FINANCE_RPC.setPeriodStatus, {
      p_period_id: PERIOD_ID, p_status: "closing", p_reason: "Begin close review",
    });
    expect(createSessionClient).toHaveBeenCalledTimes(4);
  });

  it("supersedes an approved mapping through the verified session RPC contract", async () => {
    const { client, rpc } = mockRpcClient(MAPPING_ID);
    const createSessionClient = vi.fn(async () => client);
    const api = createFinanceSessionApi(createSessionClient);

    await expect(api.supersedeFinanceMapping({
      old_mapping_id: ACCOUNT_ID,
      new_mapping_id: MAPPING_ID,
      effective_at: "2026-12-10T12:30:00.123456-05:00",
      reason: "Replace the approved mapping from the next effective date",
    })).resolves.toBe(MAPPING_ID);

    expect(createSessionClient).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith(FINANCE_RPC.supersedeMapping, {
      p_old_mapping_id: ACCOUNT_ID,
      p_new_mapping_id: MAPPING_ID,
      p_effective_at: "2026-12-10T12:30:00.123456-05:00",
      p_reason: "Replace the approved mapping from the next effective date",
    });
  });

  it("uses the authenticated session RPC boundary for role administration", async () => {
    const { client, rpc } = mockRpcClient(ACCOUNT_ID);
    const api = createFinanceSessionApi(async () => client);

    await expect(api.grantFinanceRole({ user_id: ACCOUNT_ID, role_key: "auditor", reason: "Assign audit access" })).resolves.toBe(ACCOUNT_ID);
    expect(rpc).toHaveBeenLastCalledWith(FINANCE_RPC.grantRole, {
      p_user_id: ACCOUNT_ID, p_role_key: "auditor", p_reason: "Assign audit access",
    });

    rpc.mockResolvedValueOnce({ data: true, error: null });
    await expect(api.setFinanceRolePermission({
      role_key: "auditor", permission_key: "audit.read", is_allowed: true, reason: "Approve audit access",
    })).resolves.toBe(true);
    expect(rpc).toHaveBeenLastCalledWith(FINANCE_RPC.setRolePermission, {
      p_role_key: "auditor", p_permission_key: "audit.read", p_is_allowed: true, p_reason: "Approve audit access",
    });

    rpc.mockResolvedValueOnce({ data: ACCOUNT_ID, error: null });
    await expect(api.revokeFinanceRole({ user_id: ACCOUNT_ID, role_key: "auditor", reason: "End audit access" })).resolves.toBe(ACCOUNT_ID);
    expect(rpc).toHaveBeenLastCalledWith(FINANCE_RPC.revokeRole, {
      p_user_id: ACCOUNT_ID, p_role_key: "auditor", p_reason: "End audit access",
    });
  });

  it("serializes journal line minor units as strings and maps the stable manual journal RPCs", async () => {
    const { client, rpc } = mockRpcClient(ACCOUNT_ID);
    const api = createFinanceSessionApi(async () => client);

    await expect(api.prepareFinanceJournal({
      transaction_date: "2026-12-10", entry_type: "manual", description: "Correction", reason: "CPA request",
      correction_of_entry_id: null,
    })).resolves.toBe(ACCOUNT_ID);
    expect(rpc).toHaveBeenLastCalledWith(FINANCE_RPC.prepareJournal, {
      p_transaction_date: "2026-12-10", p_entry_type: "manual", p_description: "Correction",
      p_reason: "CPA request", p_correction_of_entry_id: null,
    });

    const debit = moneyFromMinorUnits("USD", "9223372036854775807");
    const zero = moneyFromMinorUnits("USD", "0");
    rpc.mockResolvedValueOnce({ data: MAPPING_ID, error: null });
    await expect(api.addFinanceJournalLine({
      entry_id: ACCOUNT_ID, account_id: MAPPING_ID, currency: "usd", debit, credit: zero,
      line_description: "Exact debit", reason: "Prepare journal line",
    })).resolves.toBe(MAPPING_ID);
    expect(rpc).toHaveBeenLastCalledWith(FINANCE_RPC.addJournalLine, {
      p_entry_id: ACCOUNT_ID, p_account_id: MAPPING_ID, p_currency: "USD",
      p_debit_minor: "9223372036854775807", p_credit_minor: "0",
      p_line_description: "Exact debit", p_reason: "Prepare journal line",
    });
    expect(typeof (rpc.mock.calls.at(-1)?.[1] as Record<string, unknown>).p_debit_minor).toBe("string");

    rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(api.removeFinanceJournalLine({ entry_id: ACCOUNT_ID, line_id: MAPPING_ID, reason: "Remove draft line" })).resolves.toBeUndefined();
    expect(rpc).toHaveBeenLastCalledWith(FINANCE_RPC.removeJournalLine, {
      p_entry_id: ACCOUNT_ID, p_line_id: MAPPING_ID, p_reason: "Remove draft line",
    });
  });

  it("preserves durable journal failure IDs and validates journal success statuses", async () => {
    const exceptionId = "3f220000-0000-4000-8000-000000000006";
    const { client, rpc } = mockRpcClient({
      ok: false, code: "journal_validation_failed", exception_id: exceptionId, details: { reason_code: "unbalanced" },
    });
    const api = createFinanceSessionApi(async () => client);

    await expect(api.submitFinanceJournal({ entry_id: ACCOUNT_ID, reason: "Submit balanced entry" })).resolves.toEqual({
      ok: false, code: "journal_validation_failed", exception_id: exceptionId,
    });

    rpc.mockResolvedValueOnce({ data: {
      ok: true, entry_id: ACCOUNT_ID, status: "posted", posting_date: "2026-12-10", period_id: PERIOD_ID,
    }, error: null });
    await expect(api.postFinanceJournal({
      entry_id: ACCOUNT_ID, posting_date: "2026-12-10", reason: "Post approved entry",
    })).resolves.toEqual({
      ok: true, entry_id: ACCOUNT_ID, status: "posted", posting_date: "2026-12-10", period_id: PERIOD_ID,
    });

    rpc.mockResolvedValueOnce({ data: { ok: false, code: "unbalanced", exception_id: null }, error: null });
    await expect(api.submitFinanceJournal({ entry_id: ACCOUNT_ID, reason: "Submit entry" })).rejects.toMatchObject({ kind: "invalid_response" });
  });

  it("posts an event with the materialized two-argument RPC and validates automatic posting metadata", async () => {
    const success = {
      ok: true,
      entry_id: JOURNAL_ENTRY_ID,
      entry_number: "9223372036854775807",
      source_event_id: SOURCE_EVENT_ID,
      transaction_id: "GX-000000000123",
      status: "posted",
      posting_date: "2026-12-10",
      period_id: PERIOD_ID,
      approval_method: "approved_mappings",
      approved_revision: 1,
      mapping_ids: [MAPPING_ID],
      replayed: false,
    };
    const { client, rpc } = mockRpcClient(success);
    const createSessionClient = vi.fn(async () => client);
    const api = createFinanceSessionApi(createSessionClient);

    await expect(api.postFinanceEvent({ event_id: SOURCE_EVENT_ID, posting_date: "2026-12-10" }))
      .resolves.toEqual(success);
    expect(createSessionClient).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith(FINANCE_RPC.postEvent, {
      p_event_id: SOURCE_EVENT_ID,
      p_posting_date: "2026-12-10",
    });

    const replay = {
      ok: true,
      entry_id: JOURNAL_ENTRY_ID,
      entry_number: "9223372036854775807",
      source_event_id: SOURCE_EVENT_ID,
      transaction_id: "GX-000000000123",
      status: "posted",
      posting_date: "2026-12-10",
      replayed: true,
    };
    rpc.mockResolvedValueOnce({ data: replay, error: null });
    await expect(api.postFinanceEvent({ event_id: SOURCE_EVENT_ID, posting_date: "2026-12-10" }))
      .resolves.toEqual(replay);
  });

  it("returns durable automatic-posting failures and rejects malformed failure results", async () => {
    const exceptionId = "3f220000-0000-4000-8000-000000000009";
    const failure = {
      ok: false,
      code: "mapping_pending_approval",
      exception_id: exceptionId,
      details: { reason_code: "mapping_pending_approval", transaction_id: "GX-000000000123" },
    };
    const { client, rpc } = mockRpcClient(failure);
    const api = createFinanceSessionApi(async () => client);

    await expect(api.postFinanceEvent({ event_id: SOURCE_EVENT_ID, posting_date: "2026-12-10" }))
      .resolves.toEqual(failure);
    rpc.mockResolvedValueOnce({ data: { ...failure, exception_id: null }, error: null });
    await expect(api.postFinanceEvent({ event_id: SOURCE_EVENT_ID, posting_date: "2026-12-10" }))
      .rejects.toMatchObject({ kind: "invalid_response" });
  });

  it("rejects invalid identifiers, empty reasons, and unknown mapping versions before RPC", async () => {
    const { client, rpc } = mockRpcClient();
    const api = createFinanceSessionApi(async () => client);

    expect(() => api.createFinanceAccount({ ...accountInput(), reason: "   " })).toThrow(/nonblank finance reason/);
    expect(() => api.reviewFinanceAccount({ account_id: "not-a-uuid", decision: "approve", reason: "reviewed" })).toThrow(/valid finance identifier/);
    expect(() => api.createFinanceMapping({
      policy_version: "policy-1", event_type: "payment.succeeded", allocation_type: "platform_revenue",
      mapping_version: 0, debit_account_id: ACCOUNT_ID, credit_account_id: MAPPING_ID,
      effective_from: "2026-12-01T00:00:00Z", effective_to: null,
      compensation_rule_version: null, rule_basis: "CPA review", reason: "proposal",
    })).toThrow(/positive integer/);
    expect(() => api.supersedeFinanceMapping({
      old_mapping_id: ACCOUNT_ID, new_mapping_id: MAPPING_ID, effective_at: "2026-12-10T12:30:00Z\n",
      reason: "Supersede mapping",
    })).toThrow(/ISO timestamp/);
    expect(() => api.postFinanceEvent({ event_id: SOURCE_EVENT_ID, posting_date: "2026-02-30" }))
      .toThrow(/calendar date/);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("does not convert database, transport, or malformed responses into successful results", async () => {
    const denied = mockRpcClient(null, { message: "sensitive database details" });
    const api = createFinanceSessionApi(async () => denied.client);
    const databaseError = await api.createFinanceAccount(accountInput()).catch((error: unknown) => error);
    expect(databaseError).toMatchObject({ kind: "database", message: "Finance database rejected the request." });
    expect((databaseError as Error).message).not.toContain("sensitive database details");

    const transport = createFinanceSessionApi(async () => ({
      rpc: async () => { throw new Error("secret transport detail"); },
    }));
    await expect(transport.createFinanceAccount(accountInput())).rejects.toMatchObject({ kind: "transport" });

    const malformed = mockRpcClient({ id: ACCOUNT_ID });
    const malformedApi = createFinanceSessionApi(async () => malformed.client);
    await expect(malformedApi.createFinanceAccount(accountInput())).rejects.toMatchObject({ kind: "invalid_response" });
    expect(malformed.rpc).toHaveBeenCalledOnce();
  });

  it("records ingestion only through its service-client factory and preserves duplicate results", async () => {
    const eventId = "3f220000-0000-4000-8000-000000000004";
    const transactionId = "GX-000000000001";
    const { client, rpc } = mockRpcClient({
      status: "duplicate", event_id: eventId, transaction_id: transactionId, exception_id: null,
    });
    const createServiceClient = vi.fn(() => client);
    const api = createFinanceServiceApi(createServiceClient);

    await expect(api.recordFinancialEvent(ingestionEvent())).resolves.toEqual({
      status: "duplicate", event_id: eventId, transaction_id: transactionId, exception_id: null,
    });
    expect(createServiceClient).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith(FINANCE_RPC.recordEvent, {
      p_event: expect.objectContaining({
        schema_version: 1,
        transaction: expect.objectContaining({ currency_code: "USD", gross_amount_minor: "100" }),
        allocations: [{ allocation_type: "platform_revenue", amount_minor: "100", source_reference: null }],
      }),
    });
  });

  it("returns failed ingestion only with its durable exception ID and rejects malformed statuses", async () => {
    const exceptionId = "3f220000-0000-4000-8000-000000000005";
    const failure = mockRpcClient({
      status: "failed", event_id: null, transaction_id: null, exception_id: exceptionId,
    });
    const api = createFinanceServiceApi(() => failure.client);
    await expect(api.recordFinancialEvent(ingestionEvent())).resolves.toEqual({
      status: "failed", event_id: null, transaction_id: null, exception_id: exceptionId,
    });

    const malformed = mockRpcClient({
      status: "recorded", event_id: null, transaction_id: "not-a-GX-id", exception_id: null,
    });
    const malformedApi = createFinanceServiceApi(() => malformed.client);
    await expect(malformedApi.recordFinancialEvent(ingestionEvent())).rejects.toMatchObject({ kind: "invalid_response" });
  });
});
