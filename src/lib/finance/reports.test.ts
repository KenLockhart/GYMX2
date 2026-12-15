import { describe, expect, it, vi } from "vitest";
import { createFinanceReportApi } from "./reports";
import { FINANCE_RPC, type FinanceRpcClient } from "./rpc";

const ACCOUNT_ID = "5f440000-0000-4000-8000-000000000001";
const HISTORY_ID = "5f440000-0000-4000-8000-000000000002";
const LINE_ID = "5f440000-0000-4000-8000-000000000003";
const ENTRY_ID = "5f440000-0000-4000-8000-000000000004";
const EVENT_ID = "5f440000-0000-4000-8000-000000000005";
const ALLOCATION_ID = "5f440000-0000-4000-8000-000000000006";
const MAPPING_ID = "5f440000-0000-4000-8000-000000000007";
const USER_ID = "5f440000-0000-4000-8000-000000000008";
const REPORT_REVISION = "a".repeat(64);

function mockRpcClient(data: unknown) {
  const rpc = vi.fn().mockResolvedValue({ data, error: null });
  return { client: { rpc } as unknown as FinanceRpcClient, rpc };
}

function trialBalanceResponse() {
  const oneJournalDebit = BigInt("9223372036854775807");
  const twoJournalDebitAggregate = (oneJournalDebit + oneJournalDebit).toString();
  return {
    ok: true,
    report: "trial_balance",
    report_status: "preliminary",
    reconciliation_status: "unreconciled",
    from_date: "2026-12-01",
    through_date: "2026-12-31",
    accounts: [
      {
        account_id: ACCOUNT_ID,
        account_history_id: HISTORY_ID,
        account_version: 1,
        account_number: "4000",
        account_name: "Platform revenue",
        account_type: "revenue",
        normal_balance: "credit",
        reporting_category: "revenue",
        classification_history_matches_snapshot: true,
        currency: "USD",
        beginning_balance_minor: "0",
        period_debits_minor: twoJournalDebitAggregate,
        period_credits_minor: "0",
        ending_balance_minor: twoJournalDebitAggregate,
      },
      {
        account_id: ACCOUNT_ID,
        account_history_id: HISTORY_ID,
        account_version: 1,
        account_number: "4000",
        account_name: "Platform revenue",
        account_type: "revenue",
        normal_balance: "credit",
        reporting_category: "revenue",
        classification_history_matches_snapshot: true,
        currency: "JPY",
        beginning_balance_minor: "-10",
        period_debits_minor: "10",
        period_credits_minor: "0",
        ending_balance_minor: "0",
      },
    ],
    currency_totals: [
      {
        currency: "USD",
        beginning_balance_minor: "0",
        period_debits_minor: twoJournalDebitAggregate,
        period_credits_minor: "0",
        ending_balance_minor: twoJournalDebitAggregate,
      },
      {
        currency: "JPY",
        beginning_balance_minor: "-10",
        period_debits_minor: "10",
        period_credits_minor: "0",
        ending_balance_minor: "0",
      },
    ],
  };
}

function accountLedgerResponse() {
  return {
    ok: true,
    report: "account_ledger",
    report_status: "preliminary",
    reconciliation_status: "unreconciled",
    account_id: ACCOUNT_ID,
    from_date: "2026-12-01",
    through_date: "2026-12-31",
    report_revision: REPORT_REVISION,
    beginning_balances: [
      { currency: "USD", balance_minor: "9223372036854775807" },
      { currency: "JPY", balance_minor: "-7" },
    ],
    currency_totals: [
      {
        currency: "USD",
        beginning_minor: "9223372036854775807",
        debits_minor: "18446744073709551614",
        credits_minor: "9223372036854775807",
        ending_minor: "18446744073709551614",
      },
      {
        currency: "JPY",
        beginning_minor: "-7",
        debits_minor: "0",
        credits_minor: "0",
        ending_minor: "-7",
      },
    ],
    rows: [{
      line_id: LINE_ID,
      entry_id: ENTRY_ID,
      entry_number: "9223372036854775807",
      entry_type: "automatic",
      transaction_date: "2026-12-10",
      posting_date: "2026-12-10",
      entry_description: "Automatic finance posting",
      source_event_id: EVENT_ID,
      source_event_type: "payment.succeeded",
      source_provider: "stripe",
      source_account_id: "acct_123",
      source_livemode: false,
      source_record_kind: "charge",
      source_record_id: "ch_123",
      source_references: { charge_id: "ch_123" },
      source_transaction_id: "GX-000000000123",
      policy_version: "policy-1",
      compensation_rule_version: null,
      account_id: ACCOUNT_ID,
      account_history_id: HISTORY_ID,
      account_version: 1,
      account_number: "4000",
      account_name: "Platform revenue",
      account_type: "revenue",
      normal_balance: "credit",
      reporting_category: "revenue",
      classification_history_matches_snapshot: true,
      currency: "USD",
      debit_minor: "9223372036854775807",
      credit_minor: "0",
      running_balance_minor: "18446744073709551614",
      line_number: 1,
      line_description: "Automatic debit for platform_revenue",
      allocation_id: ALLOCATION_ID,
      allocation_type: "platform_revenue",
      allocation_source_reference: null,
      mapping_id: MAPPING_ID,
      mapping_version: 1,
      mapping_policy_version: "policy-1",
      mapping_event_type: "payment.succeeded",
      mapping_compensation_rule_version: null,
      mapping_approved_by: USER_ID,
      mapping_approved_at: "2026-11-01T10:00:00+00:00",
      mapping_effective_from: "2026-11-01T00:00:00+00:00",
      mapping_effective_to: null,
    }],
    total_rows: "9007199254740993",
    limit: 25,
    offset: 10,
  };
}

describe("finance report RPC wrappers", () => {
  it("preserves wide trial-balance aggregates and keeps currencies in separate totals", async () => {
    const { client, rpc } = mockRpcClient(trialBalanceResponse());
    const createSessionClient = vi.fn(async () => client);
    const api = createFinanceReportApi(createSessionClient);

    const report = await api.getFinanceTrialBalance({
      from_date: "2026-12-01",
      through_date: "2026-12-31",
      reason: "CPA monthly review",
    });

    expect(createSessionClient).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith(FINANCE_RPC.trialBalance, {
      p_from_date: "2026-12-01",
      p_through_date: "2026-12-31",
      p_reason: "CPA monthly review",
    });
    expect(report.accounts[0]?.period_debits_minor).toBe("18446744073709551614");
    expect(report.currency_totals).toHaveLength(2);
    expect(report.currency_totals.map(({ currency }) => currency)).toEqual(["USD", "JPY"]);
    expect(report.report_status).toBe("preliminary");
    expect(report.accounts[0]?.classification_history_matches_snapshot).toBe(true);
  });

  it("maps the account-ledger pagination args and preserves wide running-balance strings", async () => {
    const { client, rpc } = mockRpcClient(accountLedgerResponse());
    const createSessionClient = vi.fn(async () => client);
    const api = createFinanceReportApi(createSessionClient);

    const report = await api.getFinanceAccountLedger({
      account_id: ACCOUNT_ID,
      from_date: "2026-12-01",
      through_date: "2026-12-31",
      limit: 25,
      offset: 10,
      report_revision: REPORT_REVISION,
      reason: "CPA account drill-down",
    });

    expect(createSessionClient).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith(FINANCE_RPC.accountLedger, {
      p_account_id: ACCOUNT_ID,
      p_from_date: "2026-12-01",
      p_through_date: "2026-12-31",
      p_limit: 25,
      p_offset: 10,
      p_report_revision: REPORT_REVISION,
      p_reason: "CPA account drill-down",
    });
    expect(report.rows[0]?.running_balance_minor).toBe("18446744073709551614");
    expect(report.rows[0]?.entry_number).toBe("9223372036854775807");
    expect(report.total_rows).toBe("9007199254740993");
    expect(report.rows[0]?.mapping_approved_by).toBe(USER_ID);
    expect(report.reconciliation_status).toBe("unreconciled");
    expect(report.report_revision).toBe(REPORT_REVISION);
    expect(report.beginning_balances).toEqual([
      { currency: "USD", balance_minor: "9223372036854775807" },
      { currency: "JPY", balance_minor: "-7" },
    ]);
    expect(report.currency_totals).toEqual([
      {
        currency: "USD",
        beginning_minor: "9223372036854775807",
        debits_minor: "18446744073709551614",
        credits_minor: "9223372036854775807",
        ending_minor: "18446744073709551614",
      },
      { currency: "JPY", beginning_minor: "-7", debits_minor: "0", credits_minor: "0", ending_minor: "-7" },
    ]);
    expect(report.currency_totals[0]?.debits_minor).not.toBe(report.rows[0]?.debit_minor);
    expect(report.currency_totals[1]?.currency).toBe("JPY"); // opening-only, absent from this page
  });

  it("rejects stale account-ledger revisions safely without leaking database details", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { code: "40001", message: "sensitive conflict detail must stay private" },
    });
    const createSessionClient = vi.fn(async () => ({ rpc } as unknown as FinanceRpcClient));
    const api = createFinanceReportApi(createSessionClient);

    const stale = await api.getFinanceAccountLedger({
      account_id: ACCOUNT_ID,
      from_date: "2026-12-01",
      through_date: "2026-12-31",
      report_revision: REPORT_REVISION,
      reason: "Continue the report page",
    }).catch((error: unknown) => error);

    expect(stale).toMatchObject({
      kind: "stale_report",
      functionName: FINANCE_RPC.accountLedger,
      message: "This account-ledger page is stale. Restart from the first page.",
    });
    expect((stale as Error).message).not.toContain("sensitive conflict detail");
    expect(rpc).toHaveBeenCalledWith(FINANCE_RPC.accountLedger, expect.objectContaining({
      p_report_revision: REPORT_REVISION,
    }));
    expect(createSessionClient).toHaveBeenCalledOnce();
  });

  it("rejects a response revision change instead of mixing report pages", async () => {
    const changed = accountLedgerResponse();
    changed.report_revision = "b".repeat(64);
    const api = createFinanceReportApi(async () => mockRpcClient(changed).client);

    await expect(api.getFinanceAccountLedger({
      account_id: ACCOUNT_ID,
      from_date: "2026-12-01",
      through_date: "2026-12-31",
      limit: 25,
      offset: 10,
      report_revision: REPORT_REVISION,
      reason: "Continue the account ledger",
    })).rejects.toMatchObject({
      kind: "stale_report",
      message: "This account-ledger page is stale. Restart from the first page.",
    });
  });

  it("validates revision tokens before an account-ledger RPC", () => {
    const { client, rpc } = mockRpcClient(accountLedgerResponse());
    const api = createFinanceReportApi(async () => client);

    expect(() => api.getFinanceAccountLedger({
      account_id: ACCOUNT_ID,
      from_date: "2026-12-01",
      through_date: "2026-12-31",
      report_revision: "A".repeat(64),
      reason: "Continue invalid report page",
    })).toThrow(/revision token is invalid/);
    expect(() => api.getFinanceAccountLedger({
      account_id: ACCOUNT_ID,
      from_date: "2026-12-01",
      through_date: "2026-12-31",
      offset: 1,
      reason: "Continue without a revision token",
    })).toThrow(/require the prior report revision/);
    expect(() => api.getFinanceAccountLedger({
      account_id: ACCOUNT_ID,
      from_date: "2026-12-01",
      through_date: "2026-12-31",
      report_revision: "a".repeat(63),
      reason: "Continue invalid report page",
    })).toThrow(/revision token is invalid/);
    expect(() => api.getFinanceAccountLedger({
      account_id: ACCOUNT_ID,
      from_date: "2026-12-01",
      through_date: "2026-12-31",
      report_revision: "a".repeat(65),
      reason: "Continue invalid report page",
    })).toThrow(/revision token is invalid/);
    expect(() => api.getFinanceAccountLedger({
      account_id: ACCOUNT_ID,
      from_date: "2026-12-01",
      through_date: "2026-12-31",
      report_revision: `${"a".repeat(63)}g`,
      reason: "Continue invalid report page",
    })).toThrow(/revision token is invalid/);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects a malformed database revision token", async () => {
    const malformed = accountLedgerResponse();
    malformed.report_revision = "A".repeat(64);
    const api = createFinanceReportApi(async () => mockRpcClient(malformed).client);

    await expect(api.getFinanceAccountLedger({
      account_id: ACCOUNT_ID,
      from_date: "2026-12-01",
      through_date: "2026-12-31",
      reason: "Read account ledger",
    })).rejects.toMatchObject({ kind: "invalid_response" });
  });

  it("keeps serialization failures outside account-ledger stale-page mapping", async () => {
    const client = {
      rpc: vi.fn().mockResolvedValue({
        data: null,
        error: { code: "40001", message: "private unrelated database detail" },
      }),
    } as unknown as FinanceRpcClient;
    const api = createFinanceReportApi(async () => client);

    await expect(api.getFinanceTrialBalance({
      from_date: "2026-12-01",
      through_date: "2026-12-31",
      reason: "Review trial balance",
    })).rejects.toMatchObject({ kind: "database", databaseCode: "40001" });
  });

  it("rejects JSON numeric aggregates, mismatched currency totals, and malformed report classifications", async () => {
    const numeric = trialBalanceResponse();
    numeric.accounts[0]!.period_debits_minor = Number.MAX_SAFE_INTEGER + 1 as unknown as string;
    const numericApi = createFinanceReportApi(async () => mockRpcClient(numeric).client);
    await expect(numericApi.getFinanceTrialBalance({
      from_date: "2026-12-01", through_date: "2026-12-31", reason: "Review numeric amount",
    })).rejects.toMatchObject({ kind: "invalid_response" });

    const mismatched = trialBalanceResponse();
    mismatched.currency_totals[0]!.period_debits_minor = "0";
    const mismatchApi = createFinanceReportApi(async () => mockRpcClient(mismatched).client);
    await expect(mismatchApi.getFinanceTrialBalance({
      from_date: "2026-12-01", through_date: "2026-12-31", reason: "Review totals",
    })).rejects.toMatchObject({ kind: "invalid_response" });

    const unclassified = trialBalanceResponse();
    unclassified.report_status = "final";
    const unclassifiedApi = createFinanceReportApi(async () => mockRpcClient(unclassified).client);
    await expect(unclassifiedApi.getFinanceTrialBalance({
      from_date: "2026-12-01", through_date: "2026-12-31", reason: "Review report status",
    })).rejects.toMatchObject({ kind: "invalid_response" });
  });
});
