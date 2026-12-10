import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { FinanceAccountType } from "./server";
import {
  FINANCE_RPC,
  FinanceRpcError,
  callFinanceRpc,
  financeAggregateMinorUnits,
  financeInputUuid,
  financeInteger,
  financeReason,
  financeTransactionId,
  financeUuid,
  type FinanceRpcClient,
  type FinanceRpcName,
} from "./rpc";

export type FinanceReportStatus = "preliminary";
export type FinanceReconciliationStatus = "unreconciled";
export type FinanceNormalBalance = "debit" | "credit";
export type FinanceReportAllocationType =
  | "platform_revenue"
  | "professional_compensation"
  | "affiliate_compensation"
  | "vendor_compensation"
  | "tax"
  | "processing_fee"
  | "shipping"
  | "rounding"
  | "other";

export interface FinanceTrialBalanceAccount {
  readonly account_id: string;
  readonly account_history_id: string;
  readonly account_version: number;
  readonly account_number: string;
  readonly account_name: string;
  readonly account_type: FinanceAccountType;
  readonly normal_balance: FinanceNormalBalance;
  readonly reporting_category: string | null;
  readonly classification_history_matches_snapshot: boolean;
  readonly currency: string;
  readonly beginning_balance_minor: string;
  readonly period_debits_minor: string;
  readonly period_credits_minor: string;
  readonly ending_balance_minor: string;
}

export interface FinanceTrialBalanceCurrencyTotal {
  readonly currency: string;
  readonly beginning_balance_minor: string;
  readonly period_debits_minor: string;
  readonly period_credits_minor: string;
  readonly ending_balance_minor: string;
}

export interface FinanceTrialBalance {
  readonly ok: true;
  readonly report: "trial_balance";
  readonly report_status: FinanceReportStatus;
  readonly reconciliation_status: FinanceReconciliationStatus;
  readonly from_date: string;
  readonly through_date: string;
  readonly accounts: readonly FinanceTrialBalanceAccount[];
  readonly currency_totals: readonly FinanceTrialBalanceCurrencyTotal[];
}

export interface FinanceTrialBalanceInput {
  readonly from_date: string;
  readonly through_date: string;
  readonly reason: string;
}

export interface FinanceAccountLedgerInput {
  readonly account_id: string;
  readonly from_date: string;
  readonly through_date: string;
  readonly limit?: number;
  readonly offset?: number;
  readonly report_revision?: string | null;
  readonly reason: string;
}

export interface FinanceAccountLedgerRow {
  readonly line_id: string;
  readonly entry_id: string;
  readonly entry_number: string;
  readonly entry_type: string;
  readonly transaction_date: string;
  readonly posting_date: string;
  readonly entry_description: string | null;
  readonly source_event_id: string | null;
  readonly source_event_type: string | null;
  readonly source_provider: string | null;
  readonly source_account_id: string | null;
  readonly source_livemode: boolean | null;
  readonly source_record_kind: string | null;
  readonly source_record_id: string | null;
  readonly source_references: Readonly<Record<string, string | readonly string[]>> | null;
  readonly source_transaction_id: string | null;
  readonly policy_version: string | null;
  readonly compensation_rule_version: string | null;
  readonly account_id: string;
  readonly account_history_id: string;
  readonly account_version: number;
  readonly account_number: string;
  readonly account_name: string;
  readonly account_type: FinanceAccountType;
  readonly normal_balance: FinanceNormalBalance;
  readonly reporting_category: string | null;
  readonly classification_history_matches_snapshot: boolean;
  readonly currency: string;
  readonly debit_minor: string;
  readonly credit_minor: string;
  readonly running_balance_minor: string;
  readonly line_number: number;
  readonly line_description: string | null;
  readonly allocation_id: string | null;
  readonly allocation_type: FinanceReportAllocationType | null;
  readonly allocation_source_reference: string | null;
  readonly mapping_id: string | null;
  readonly mapping_version: number | null;
  readonly mapping_policy_version: string | null;
  readonly mapping_event_type: string | null;
  readonly mapping_compensation_rule_version: string | null;
  readonly mapping_approved_by: string | null;
  readonly mapping_approved_at: string | null;
  readonly mapping_effective_from: string | null;
  readonly mapping_effective_to: string | null;
}

export interface FinanceAccountLedgerCurrencyTotal {
  readonly currency: string;
  readonly beginning_minor: string;
  readonly debits_minor: string;
  readonly credits_minor: string;
  readonly ending_minor: string;
}

export interface FinanceAccountLedgerBeginningBalance {
  readonly currency: string;
  readonly balance_minor: string;
}

export interface FinanceAccountLedger {
  readonly ok: true;
  readonly report: "account_ledger";
  readonly report_status: FinanceReportStatus;
  readonly reconciliation_status: FinanceReconciliationStatus;
  readonly account_id: string;
  readonly from_date: string;
  readonly through_date: string;
  readonly report_revision: string;
  readonly beginning_balances: readonly FinanceAccountLedgerBeginningBalance[];
  readonly currency_totals: readonly FinanceAccountLedgerCurrencyTotal[];
  readonly rows: readonly FinanceAccountLedgerRow[];
  readonly total_rows: string;
  readonly limit: number;
  readonly offset: number;
}

export interface FinanceReportApi {
  getFinanceTrialBalance(input: FinanceTrialBalanceInput): Promise<FinanceTrialBalance>;
  getFinanceAccountLedger(input: FinanceAccountLedgerInput): Promise<FinanceAccountLedger>;
}

function invalid(functionName: FinanceRpcName, message: string): never {
  throw new FinanceRpcError("invalid_response", message, functionName);
}

function objectValue(value: unknown, functionName: FinanceRpcName, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return invalid(functionName, `Finance ${label} is malformed.`);
  }
  return value as Record<string, unknown>;
}

function exactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
  functionName: FinanceRpcName,
  label: string,
): void {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    return invalid(functionName, `Finance ${label} has an unexpected shape.`);
  }
}

function requiredString(value: Record<string, unknown>, key: string, functionName: FinanceRpcName): string {
  const field = value[key];
  if (typeof field !== "string") return invalid(functionName, `Finance report returned invalid ${key}.`);
  return field;
}

function nullableString(value: Record<string, unknown>, key: string, functionName: FinanceRpcName): string | null {
  const field = value[key];
  if (field === null) return null;
  if (typeof field !== "string") return invalid(functionName, `Finance report returned invalid ${key}.`);
  return field;
}

function nullableUuid(value: Record<string, unknown>, key: string, functionName: FinanceRpcName): string | null {
  const field = nullableString(value, key, functionName);
  return field === null ? null : financeUuid(field, functionName);
}

function nullableBoolean(value: Record<string, unknown>, key: string, functionName: FinanceRpcName): boolean | null {
  const field = value[key];
  if (field === null) return null;
  if (typeof field !== "boolean") return invalid(functionName, `Finance report returned invalid ${key}.`);
  return field;
}

function booleanValue(value: Record<string, unknown>, key: string, functionName: FinanceRpcName): boolean {
  const field = value[key];
  if (typeof field !== "boolean") return invalid(functionName, `Finance report returned invalid ${key}.`);
  return field;
}

function currency(value: Record<string, unknown>, key: string, functionName: FinanceRpcName): string {
  const code = requiredString(value, key, functionName);
  if (!/^[A-Z]{3}(?![\s\S])/.test(code)) return invalid(functionName, `Finance report returned invalid ${key}.`);
  return code;
}

function dateString(value: unknown, functionName: FinanceRpcName, label: string): string {
  if (typeof value !== "string" || !/^(\d{4})-(\d{2})-(\d{2})(?![\s\S])/.test(value)) {
    return invalid(functionName, `Finance report returned invalid ${label}.`);
  }
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return invalid(functionName, `Finance report returned invalid ${label}.`);
  }
  return value;
}

function inputDate(value: string, functionName: FinanceRpcName): string {
  if (typeof value !== "string") {
    throw new FinanceRpcError("invalid_request", "Finance report dates must be calendar dates.", functionName);
  }
  try {
    return dateString(value, functionName, "input date");
  } catch {
    throw new FinanceRpcError("invalid_request", "Finance report dates must be valid ISO calendar dates.", functionName);
  }
}

function validDateRange(fromDate: string, throughDate: string, functionName: FinanceRpcName): void {
  if (throughDate < fromDate) {
    throw new FinanceRpcError("invalid_request", "Finance report end date must not precede its start date.", functionName);
  }
}

function reportRevision(value: unknown, functionName: FinanceRpcName, input = false): string {
  const invalidRevision = (): never => {
    throw new FinanceRpcError(
      input ? "invalid_request" : "invalid_response",
      input ? "Finance report revision token is invalid." : "Finance report returned an invalid revision token.",
      functionName,
    );
  };
  if (typeof value !== "string" || value.length !== 64) return invalidRevision();
  if (!/^[a-f0-9]{64}(?![\s\S])/.test(value)) return invalidRevision();
  return value;
}

function aggregateAmount(
  value: Record<string, unknown>,
  key: string,
  functionName: FinanceRpcName,
  nonnegative = false,
): string {
  const amount = financeAggregateMinorUnits(value[key], functionName);
  if (nonnegative && amount.startsWith("-")) return invalid(functionName, `Finance report returned negative ${key}.`);
  return amount;
}

function accountType(value: Record<string, unknown>, key: string, functionName: FinanceRpcName): FinanceAccountType {
  const field = requiredString(value, key, functionName);
  const allowed: readonly FinanceAccountType[] = [
    "asset", "liability", "equity", "revenue", "contra_revenue", "cost_of_revenue",
    "operating_expense", "other_income", "other_expense",
  ];
  if (!allowed.includes(field as FinanceAccountType)) return invalid(functionName, `Finance report returned invalid ${key}.`);
  return field as FinanceAccountType;
}

function normalBalance(value: Record<string, unknown>, key: string, functionName: FinanceRpcName): FinanceNormalBalance {
  const field = requiredString(value, key, functionName);
  if (field !== "debit" && field !== "credit") return invalid(functionName, `Finance report returned invalid ${key}.`);
  return field;
}

function positiveInteger(value: Record<string, unknown>, key: string, functionName: FinanceRpcName): number {
  const parsed = financeInteger(value[key], functionName);
  if (parsed < 1) return invalid(functionName, `Finance report returned invalid ${key}.`);
  return parsed;
}

function optionalPositiveInteger(value: Record<string, unknown>, key: string, functionName: FinanceRpcName): number | null {
  if (value[key] === null) return null;
  return positiveInteger(value, key, functionName);
}

function parseTrialBalanceAccount(value: unknown): FinanceTrialBalanceAccount {
  const functionName = FINANCE_RPC.trialBalance;
  const row = objectValue(value, functionName, "trial-balance account row");
  exactKeys(row, [
    "account_id", "account_history_id", "account_version", "account_number", "account_name", "account_type",
    "normal_balance", "reporting_category", "classification_history_matches_snapshot", "currency",
    "beginning_balance_minor", "period_debits_minor", "period_credits_minor", "ending_balance_minor",
  ], functionName, "trial-balance account row");
  return {
    account_id: financeUuid(row.account_id, functionName),
    account_history_id: financeUuid(row.account_history_id, functionName),
    account_version: positiveInteger(row, "account_version", functionName),
    account_number: requiredString(row, "account_number", functionName),
    account_name: requiredString(row, "account_name", functionName),
    account_type: accountType(row, "account_type", functionName),
    normal_balance: normalBalance(row, "normal_balance", functionName),
    reporting_category: nullableString(row, "reporting_category", functionName),
    classification_history_matches_snapshot: booleanValue(row, "classification_history_matches_snapshot", functionName),
    currency: currency(row, "currency", functionName),
    beginning_balance_minor: aggregateAmount(row, "beginning_balance_minor", functionName),
    period_debits_minor: aggregateAmount(row, "period_debits_minor", functionName, true),
    period_credits_minor: aggregateAmount(row, "period_credits_minor", functionName, true),
    ending_balance_minor: aggregateAmount(row, "ending_balance_minor", functionName),
  };
}

function parseTrialBalanceTotal(value: unknown): FinanceTrialBalanceCurrencyTotal {
  const functionName = FINANCE_RPC.trialBalance;
  const row = objectValue(value, functionName, "trial-balance currency total");
  exactKeys(row, ["currency", "beginning_balance_minor", "period_debits_minor", "period_credits_minor", "ending_balance_minor"], functionName, "trial-balance currency total");
  return {
    currency: currency(row, "currency", functionName),
    beginning_balance_minor: aggregateAmount(row, "beginning_balance_minor", functionName),
    period_debits_minor: aggregateAmount(row, "period_debits_minor", functionName, true),
    period_credits_minor: aggregateAmount(row, "period_credits_minor", functionName, true),
    ending_balance_minor: aggregateAmount(row, "ending_balance_minor", functionName),
  };
}

function assertTrialBalanceCurrencyTotals(
  accounts: readonly FinanceTrialBalanceAccount[],
  totals: readonly FinanceTrialBalanceCurrencyTotal[],
): void {
  const fields = ["beginning_balance_minor", "period_debits_minor", "period_credits_minor", "ending_balance_minor"] as const;
  const byCurrency = new Map<string, Record<(typeof fields)[number], bigint>>();
  for (const account of accounts) {
    let accumulated = byCurrency.get(account.currency);
    if (!accumulated) {
      accumulated = { beginning_balance_minor: BigInt(0), period_debits_minor: BigInt(0), period_credits_minor: BigInt(0), ending_balance_minor: BigInt(0) };
      byCurrency.set(account.currency, accumulated);
    }
    for (const field of fields) accumulated[field] += BigInt(account[field]);
  }
  if (byCurrency.size !== totals.length) {
    throw new FinanceRpcError("invalid_response", "Trial-balance currency totals do not match account currencies.", FINANCE_RPC.trialBalance);
  }
  const seenCurrencies = new Set<string>();
  for (const total of totals) {
    if (seenCurrencies.has(total.currency)) {
      throw new FinanceRpcError("invalid_response", "Trial-balance currency totals contain a duplicate currency.", FINANCE_RPC.trialBalance);
    }
    seenCurrencies.add(total.currency);
    const accumulated = byCurrency.get(total.currency);
    if (!accumulated || fields.some((field) => accumulated[field] !== BigInt(total[field]))) {
      throw new FinanceRpcError("invalid_response", "Trial-balance currency totals do not reconcile.", FINANCE_RPC.trialBalance);
    }
  }
}

function parseTrialBalance(value: unknown, expectedFromDate: string, expectedThroughDate: string): FinanceTrialBalance {
  const functionName = FINANCE_RPC.trialBalance;
  const report = objectValue(value, functionName, "trial-balance response");
  exactKeys(report, ["ok", "report", "report_status", "reconciliation_status", "from_date", "through_date", "accounts", "currency_totals"], functionName, "trial-balance response");
  if (report.ok !== true || report.report !== "trial_balance" || report.report_status !== "preliminary" || report.reconciliation_status !== "unreconciled") {
    return invalid(functionName, "Trial-balance response returned an unsupported report classification.");
  }
  if (!Array.isArray(report.accounts) || !Array.isArray(report.currency_totals)) {
    return invalid(functionName, "Trial-balance accounts and currency totals must be arrays.");
  }
  const accounts = report.accounts.map(parseTrialBalanceAccount);
  const currencyTotals = report.currency_totals.map(parseTrialBalanceTotal);
  assertTrialBalanceCurrencyTotals(accounts, currencyTotals);
  const fromDate = dateString(report.from_date, functionName, "from_date");
  const throughDate = dateString(report.through_date, functionName, "through_date");
  if (fromDate !== expectedFromDate || throughDate !== expectedThroughDate) {
    return invalid(functionName, "Trial-balance response returned a different date range.");
  }
  return {
    ok: true,
    report: "trial_balance",
    report_status: "preliminary",
    reconciliation_status: "unreconciled",
    from_date: fromDate,
    through_date: throughDate,
    accounts,
    currency_totals: currencyTotals,
  };
}

function parseReferences(value: unknown, functionName: FinanceRpcName): Readonly<Record<string, string | readonly string[]>> | null {
  if (value === null) return null;
  const references = objectValue(value, functionName, "source reference map");
  const allowed = new Set(["charge_id", "payment_intent_id", "invoice_id", "refund_id", "dispute_id", "settlement_id", "balance_transaction_id"]);
  const parsed: Record<string, string | readonly string[]> = {};
  for (const [key, item] of Object.entries(references)) {
    if (!allowed.has(key)) return invalid(functionName, "Finance account-ledger source references contain an unknown key.");
    if (typeof item === "string") parsed[key] = item;
    else if (Array.isArray(item) && item.every((part) => typeof part === "string")) parsed[key] = item as string[];
    else return invalid(functionName, "Finance account-ledger source references are malformed.");
  }
  return parsed;
}

function nullableEventTransactionId(row: Record<string, unknown>, key: string, functionName: FinanceRpcName): string | null {
  const value = nullableString(row, key, functionName);
  return value === null ? null : financeTransactionId(value, functionName);
}

function parseAccountLedgerRow(value: unknown): FinanceAccountLedgerRow {
  const functionName = FINANCE_RPC.accountLedger;
  const row = objectValue(value, functionName, "account-ledger row");
  exactKeys(row, [
    "line_id", "entry_id", "entry_number", "entry_type", "transaction_date", "posting_date", "entry_description",
    "source_event_id", "source_event_type", "source_provider", "source_account_id", "source_livemode",
    "source_record_kind", "source_record_id", "source_references", "source_transaction_id", "policy_version",
    "compensation_rule_version", "account_id", "account_history_id", "account_version", "account_number",
    "account_name", "account_type", "normal_balance", "reporting_category", "classification_history_matches_snapshot",
    "currency", "debit_minor", "credit_minor", "running_balance_minor", "line_number", "line_description",
    "allocation_id", "allocation_type", "allocation_source_reference", "mapping_id", "mapping_version",
    "mapping_policy_version", "mapping_event_type", "mapping_compensation_rule_version", "mapping_approved_by",
    "mapping_approved_at", "mapping_effective_from", "mapping_effective_to",
  ], functionName, "account-ledger row");
  const entryNumber = financeAggregateMinorUnits(row.entry_number, functionName);
  if (BigInt(entryNumber) < BigInt(1) || BigInt(entryNumber) > BigInt("9223372036854775807")) {
    return invalid(functionName, "Finance account-ledger row has an invalid entry number.");
  }
  const allocationType = nullableString(row, "allocation_type", functionName);
  const allowedAllocationTypes: readonly FinanceReportAllocationType[] = [
    "platform_revenue", "professional_compensation", "affiliate_compensation", "vendor_compensation",
    "tax", "processing_fee", "shipping", "rounding", "other",
  ];
  if (allocationType !== null && !allowedAllocationTypes.includes(allocationType as FinanceReportAllocationType)) {
    return invalid(functionName, "Finance account-ledger row has an invalid allocation type.");
  }
  return {
    line_id: financeUuid(row.line_id, functionName),
    entry_id: financeUuid(row.entry_id, functionName),
    entry_number: entryNumber,
    entry_type: requiredString(row, "entry_type", functionName),
    transaction_date: dateString(row.transaction_date, functionName, "transaction_date"),
    posting_date: dateString(row.posting_date, functionName, "posting_date"),
    entry_description: nullableString(row, "entry_description", functionName),
    source_event_id: nullableUuid(row, "source_event_id", functionName),
    source_event_type: nullableString(row, "source_event_type", functionName),
    source_provider: nullableString(row, "source_provider", functionName),
    source_account_id: nullableString(row, "source_account_id", functionName),
    source_livemode: nullableBoolean(row, "source_livemode", functionName),
    source_record_kind: nullableString(row, "source_record_kind", functionName),
    source_record_id: nullableString(row, "source_record_id", functionName),
    source_references: parseReferences(row.source_references, functionName),
    source_transaction_id: nullableEventTransactionId(row, "source_transaction_id", functionName),
    policy_version: nullableString(row, "policy_version", functionName),
    compensation_rule_version: nullableString(row, "compensation_rule_version", functionName),
    account_id: financeUuid(row.account_id, functionName),
    account_history_id: financeUuid(row.account_history_id, functionName),
    account_version: positiveInteger(row, "account_version", functionName),
    account_number: requiredString(row, "account_number", functionName),
    account_name: requiredString(row, "account_name", functionName),
    account_type: accountType(row, "account_type", functionName),
    normal_balance: normalBalance(row, "normal_balance", functionName),
    reporting_category: nullableString(row, "reporting_category", functionName),
    classification_history_matches_snapshot: booleanValue(row, "classification_history_matches_snapshot", functionName),
    currency: currency(row, "currency", functionName),
    debit_minor: aggregateAmount(row, "debit_minor", functionName, true),
    credit_minor: aggregateAmount(row, "credit_minor", functionName, true),
    running_balance_minor: aggregateAmount(row, "running_balance_minor", functionName),
    line_number: positiveInteger(row, "line_number", functionName),
    line_description: nullableString(row, "line_description", functionName),
    allocation_id: nullableUuid(row, "allocation_id", functionName),
    allocation_type: allocationType as FinanceReportAllocationType | null,
    allocation_source_reference: nullableString(row, "allocation_source_reference", functionName),
    mapping_id: nullableUuid(row, "mapping_id", functionName),
    mapping_version: optionalPositiveInteger(row, "mapping_version", functionName),
    mapping_policy_version: nullableString(row, "mapping_policy_version", functionName),
    mapping_event_type: nullableString(row, "mapping_event_type", functionName),
    mapping_compensation_rule_version: nullableString(row, "mapping_compensation_rule_version", functionName),
    mapping_approved_by: nullableUuid(row, "mapping_approved_by", functionName),
    mapping_approved_at: nullableString(row, "mapping_approved_at", functionName),
    mapping_effective_from: nullableString(row, "mapping_effective_from", functionName),
    mapping_effective_to: nullableString(row, "mapping_effective_to", functionName),
  };
}

function parseAccountLedger(
  value: unknown,
  accountId: string,
  fromDate: string,
  throughDate: string,
  limit: number,
  offset: number,
  expectedRevision: string | null,
): FinanceAccountLedger {
  const functionName = FINANCE_RPC.accountLedger;
  const report = objectValue(value, functionName, "account-ledger response");
  exactKeys(report, [
    "ok", "report", "report_status", "reconciliation_status", "account_id", "from_date", "through_date",
    "report_revision", "beginning_balances", "currency_totals", "rows", "total_rows", "limit", "offset",
  ], functionName, "account-ledger response");
  if (report.ok !== true || report.report !== "account_ledger" || report.report_status !== "preliminary" || report.reconciliation_status !== "unreconciled") {
    return invalid(functionName, "Account-ledger response returned an unsupported report classification.");
  }
  const responseAccountId = financeUuid(report.account_id, functionName);
  if (responseAccountId !== accountId) return invalid(functionName, "Account-ledger response returned a different account.");
  const responseFrom = dateString(report.from_date, functionName, "from_date");
  const responseThrough = dateString(report.through_date, functionName, "through_date");
  if (responseFrom !== fromDate || responseThrough !== throughDate) {
    return invalid(functionName, "Account-ledger response returned a different date range.");
  }
  if (!Array.isArray(report.beginning_balances) || !Array.isArray(report.currency_totals) || !Array.isArray(report.rows)) {
    return invalid(functionName, "Account-ledger balances, currency totals, and rows must be arrays.");
  }
  const beginningBalances = report.beginning_balances.map((value) => {
    const row = objectValue(value, functionName, "account-ledger beginning balance");
    exactKeys(row, ["currency", "balance_minor"], functionName, "account-ledger beginning balance");
    return {
      currency: currency(row, "currency", functionName),
      balance_minor: aggregateAmount(row, "balance_minor", functionName),
    };
  });
  const beginningCurrencies = new Set<string>();
  for (const balance of beginningBalances) {
    if (beginningCurrencies.has(balance.currency)) return invalid(functionName, "Account-ledger beginning balances contain a duplicate currency.");
    beginningCurrencies.add(balance.currency);
  }
  const currencyTotals = report.currency_totals.map((value) => {
    const row = objectValue(value, functionName, "account-ledger currency total");
    exactKeys(row, ["currency", "beginning_minor", "debits_minor", "credits_minor", "ending_minor"], functionName, "account-ledger currency total");
    return {
      currency: currency(row, "currency", functionName),
      beginning_minor: aggregateAmount(row, "beginning_minor", functionName),
      debits_minor: aggregateAmount(row, "debits_minor", functionName, true),
      credits_minor: aggregateAmount(row, "credits_minor", functionName, true),
      ending_minor: aggregateAmount(row, "ending_minor", functionName),
    };
  });
  const seenCurrencies = new Set<string>();
  for (const total of currencyTotals) {
    if (seenCurrencies.has(total.currency)) return invalid(functionName, "Account-ledger currency totals contain a duplicate currency.");
    seenCurrencies.add(total.currency);
  }
  const rows = report.rows.map(parseAccountLedgerRow);
  const totalRows = financeAggregateMinorUnits(report.total_rows, functionName);
  if (BigInt(totalRows) < BigInt(0) || BigInt(totalRows) > BigInt("9223372036854775807")) {
    return invalid(functionName, "Account-ledger response returned an invalid row count.");
  }
  const responseLimit = financeInteger(report.limit, functionName);
  const responseOffset = financeInteger(report.offset, functionName);
  if (responseLimit !== limit || responseOffset !== offset) {
    return invalid(functionName, "Account-ledger response returned different pagination values.");
  }
  const responseRevision = reportRevision(report.report_revision, functionName);
  if (expectedRevision !== null && responseRevision !== expectedRevision) {
    throw new FinanceRpcError("stale_report", "This account-ledger page is stale. Restart from the first page.", functionName);
  }
  return {
    ok: true,
    report: "account_ledger",
    report_status: "preliminary",
    reconciliation_status: "unreconciled",
    account_id: responseAccountId,
    from_date: responseFrom,
    through_date: responseThrough,
    report_revision: responseRevision,
    beginning_balances: beginningBalances,
    currency_totals: currencyTotals,
    rows,
    total_rows: totalRows,
    limit: responseLimit,
    offset: responseOffset,
  };
}

function validateLimitOffset(limit: number | undefined, offset: number | undefined): { limit: number; offset: number } {
  const normalizedLimit = limit ?? 50;
  const normalizedOffset = offset ?? 0;
  if (!Number.isSafeInteger(normalizedLimit) || normalizedLimit < 1 || normalizedLimit > 200) {
    throw new FinanceRpcError("invalid_request", "Account-ledger limit must be between 1 and 200.", FINANCE_RPC.accountLedger);
  }
  if (!Number.isSafeInteger(normalizedOffset) || normalizedOffset < 0 || normalizedOffset > 2147483647) {
    throw new FinanceRpcError("invalid_request", "Account-ledger offset must be a non-negative integer.", FINANCE_RPC.accountLedger);
  }
  return { limit: normalizedLimit, offset: normalizedOffset };
}

export function createFinanceReportApi(createSessionClient: () => Promise<FinanceRpcClient>): FinanceReportApi {
  async function read<T>(functionName: FinanceRpcName, args: Readonly<Record<string, unknown>>, parse: (value: unknown) => T): Promise<T> {
    let client: FinanceRpcClient;
    try {
      client = await createSessionClient();
    } catch {
      throw new FinanceRpcError("transport", "Signed-in finance database client is unavailable.", functionName);
    }
    try {
      return parse(await callFinanceRpc(client, functionName, args));
    } catch (error) {
      if (
        functionName === FINANCE_RPC.accountLedger && error instanceof FinanceRpcError &&
        error.databaseCode === "40001"
      ) {
        throw new FinanceRpcError(
          "stale_report",
          "This account-ledger page is stale. Restart from the first page.",
          functionName,
        );
      }
      throw error;
    }
  }

  return {
    getFinanceTrialBalance(input) {
      const functionName = FINANCE_RPC.trialBalance;
      const fromDate = inputDate(input.from_date, functionName);
      const throughDate = inputDate(input.through_date, functionName);
      validDateRange(fromDate, throughDate, functionName);
      return read(functionName, {
        p_from_date: fromDate,
        p_through_date: throughDate,
        p_reason: financeReason(input.reason, functionName),
      }, (value) => parseTrialBalance(value, fromDate, throughDate));
    },
    getFinanceAccountLedger(input) {
      const functionName = FINANCE_RPC.accountLedger;
      const accountId = financeInputUuid(input.account_id, functionName);
      const fromDate = inputDate(input.from_date, functionName);
      const throughDate = inputDate(input.through_date, functionName);
      validDateRange(fromDate, throughDate, functionName);
      const { limit, offset } = validateLimitOffset(input.limit, input.offset);
      const revision = input.report_revision == null
        ? null
        : reportRevision(input.report_revision, functionName, true);
      if (offset > 0 && revision === null) {
        throw new FinanceRpcError("invalid_request", "Continued account-ledger pages require the prior report revision.", functionName);
      }
      const args: Record<string, unknown> = {
        p_account_id: accountId,
        p_from_date: fromDate,
        p_through_date: throughDate,
        p_limit: limit,
        p_offset: offset,
        p_reason: financeReason(input.reason, functionName),
      };
      if (revision !== null) args.p_report_revision = revision;
      return read(functionName, args, (value) => parseAccountLedger(
        value, accountId as string, fromDate, throughDate, limit, offset, revision,
      ));
    },
  };
}

const productionReportApi = createFinanceReportApi(async () => {
  const client = await createClient();
  return client as unknown as FinanceRpcClient;
});

export const getFinanceTrialBalance = productionReportApi.getFinanceTrialBalance;
export const getFinanceAccountLedger = productionReportApi.getFinanceAccountLedger;
