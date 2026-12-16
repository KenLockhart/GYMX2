export type FinanceRpcErrorKind = "database" | "transport" | "invalid_response" | "invalid_request" | "stale_report";

export class FinanceRpcError extends Error {
  readonly kind: FinanceRpcErrorKind;
  readonly functionName?: FinanceRpcName;
  readonly databaseCode?: string;

  constructor(kind: FinanceRpcErrorKind, message: string, functionName?: FinanceRpcName, databaseCode?: string) {
    super(message);
    this.name = "FinanceRpcError";
    this.kind = kind;
    this.functionName = functionName;
    this.databaseCode = databaseCode;
  }
}

export const FINANCE_RPC = {
  recordEvent: "finance_record_event",
  grantRole: "finance_admin_grant_role",
  revokeRole: "finance_admin_revoke_role",
  setRolePermission: "finance_admin_set_role_permission",
  listTransactions: "finance_list_transactions",
  getTransaction: "finance_get_transaction",
  listEvents: "finance_list_events",
  listExceptions: "finance_list_exceptions",
  listAudit: "finance_list_audit",
  captureDetail: "finance_get_capture_detail",
  captureAttention: "finance_list_capture_attention",
  createAccount: "finance_create_account",
  changeAccount: "finance_change_account",
  reviewAccount: "finance_review_account",
  createMapping: "finance_create_mapping",
  reviewMapping: "finance_review_mapping",
  supersedeMapping: "finance_supersede_mapping",
  setFiscalSettings: "finance_set_fiscal_settings",
  createPeriod: "finance_create_period",
  setPeriodStatus: "finance_set_period_status",
  prepareJournal: "finance_prepare_journal",
  addJournalLine: "finance_add_journal_line",
  removeJournalLine: "finance_remove_journal_line",
  reviseJournal: "finance_revise_journal",
  submitJournal: "finance_submit_journal",
  reviewJournal: "finance_review_journal",
  postJournal: "finance_post_journal",
  reverseEntry: "finance_reverse_entry",
  postEvent: "finance_post_event",
  trialBalance: "finance_trial_balance",
  accountLedger: "finance_account_ledger",
} as const;

export type FinanceRpcName = (typeof FINANCE_RPC)[keyof typeof FINANCE_RPC];

export interface FinanceRpcClient {
  rpc(
    functionName: FinanceRpcName,
    args: Readonly<Record<string, unknown>>,
  ): PromiseLike<{ data: unknown; error: unknown }>;
}

export async function callFinanceRpc(
  client: FinanceRpcClient,
  functionName: FinanceRpcName,
  args: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  let response: { data: unknown; error: unknown };
  try {
    response = await client.rpc(functionName, args);
  } catch {
    throw new FinanceRpcError("transport", "Finance database request could not be completed.", functionName);
  }

  if (!response || typeof response !== "object" || !("data" in response) || !("error" in response)) {
    throw new FinanceRpcError("invalid_response", "Finance database returned a malformed response.", functionName);
  }
  if (response.error !== null && response.error !== undefined) {
    const errorValue = response.error;
    const rawCode = errorValue && typeof errorValue === "object"
      ? (errorValue as Record<string, unknown>).code
      : undefined;
    const databaseCode = typeof rawCode === "string" && /^[0-9A-Z]{5}(?![\s\S])/.test(rawCode)
      ? rawCode
      : undefined;
    throw new FinanceRpcError("database", "Finance database rejected the request.", functionName, databaseCode);
  }
  return response.data;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![\s\S])/i;

export function financeUuid(value: unknown, functionName: FinanceRpcName): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new FinanceRpcError("invalid_response", "Finance database returned an invalid identifier.", functionName);
  }
  return value;
}

export function financeInteger(value: unknown, functionName: FinanceRpcName): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new FinanceRpcError("invalid_response", "Finance database returned an invalid integer result.", functionName);
  }
  return value;
}

/** Numeric SQL aggregates can exceed a row's signed-bigint limit. Preserve them
 * as bounded canonical decimal strings; never coerce them to JS number/bigint.
 */
export function financeAggregateMinorUnits(value: unknown, functionName: FinanceRpcName): string {
  if (
    typeof value !== "string" || value.length > 128 ||
    !/^(?:0|-?[1-9][0-9]*)(?![\s\S])/.test(value)
  ) {
    throw new FinanceRpcError("invalid_response", "Finance report returned an invalid aggregate amount string.", functionName);
  }
  return value;
}

export function financeVoid(value: unknown, functionName: FinanceRpcName): void {
  if (value !== null) {
    throw new FinanceRpcError("invalid_response", "Finance database returned an unexpected value.", functionName);
  }
}

export function financeBoolean(value: unknown, functionName: FinanceRpcName): boolean {
  if (typeof value !== "boolean") {
    throw new FinanceRpcError("invalid_response", "Finance database returned an invalid boolean result.", functionName);
  }
  return value;
}

export function financeReason(value: string, functionName: FinanceRpcName): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.trim().length > 500) {
    throw new FinanceRpcError("invalid_request", "A nonblank finance reason of at most 500 characters is required.", functionName);
  }
  return value.trim();
}

export function financeInputUuid(value: string | null, functionName: FinanceRpcName): string | null {
  if (value === null) return null;
  if (!UUID_PATTERN.test(value)) {
    throw new FinanceRpcError("invalid_request", "A valid finance identifier is required.", functionName);
  }
  return value;
}

export type FinanceRecordEventResult =
  | { readonly status: "recorded"; readonly event_id: string; readonly transaction_id: string; readonly exception_id: null }
  | { readonly status: "duplicate"; readonly event_id: string; readonly transaction_id: string; readonly exception_id: null }
  | { readonly status: "failed"; readonly event_id: string | null; readonly transaction_id: string | null; readonly exception_id: string }
  | { readonly status: "conflict"; readonly event_id: string | null; readonly transaction_id: string | null; readonly exception_id: string };

export function financeTransactionId(value: unknown, functionName: FinanceRpcName): string {
  if (typeof value !== "string" || !/^GX-[0-9]{12,19}(?![\s\S])/.test(value)) {
    throw new FinanceRpcError("invalid_response", "Finance database returned an invalid permanent transaction ID.", functionName);
  }
  return value;
}

export function financeInputTransactionId(value: string, functionName: FinanceRpcName): string {
  if (typeof value !== "string" || !/^GX-[0-9]{12,19}(?![\s\S])/.test(value)) {
    throw new FinanceRpcError("invalid_request", "A valid permanent finance transaction ID is required.", functionName);
  }
  return value;
}

function financeNullableUuid(value: unknown, functionName: FinanceRpcName): string | null {
  return value === null ? null : financeUuid(value, functionName);
}

function financeNullableTransactionId(value: unknown, functionName: FinanceRpcName): string | null {
  return value === null ? null : financeTransactionId(value, functionName);
}

export function financeRecordEventResult(value: unknown): FinanceRecordEventResult {
  const functionName = FINANCE_RPC.recordEvent;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new FinanceRpcError("invalid_response", "Finance event RPC returned a malformed result.", functionName);
  }
  const result = value as Record<string, unknown>;
  const keys = Object.keys(result).sort();
  if (keys.join(",") !== ["event_id", "exception_id", "status", "transaction_id"].sort().join(",")) {
    throw new FinanceRpcError("invalid_response", "Finance event RPC returned an unexpected result shape.", functionName);
  }

  if (result.status === "recorded" || result.status === "duplicate") {
    if (result.exception_id !== null) {
      throw new FinanceRpcError("invalid_response", "Successful finance event result included an exception.", functionName);
    }
    const eventId = financeUuid(result.event_id, functionName);
    const transactionId = financeTransactionId(result.transaction_id, functionName);
    return {
      status: result.status,
      event_id: eventId,
      transaction_id: transactionId,
      exception_id: null,
    };
  }

  if (result.status === "failed" || result.status === "conflict") {
    const exceptionId = financeUuid(result.exception_id, functionName);
    const eventId = financeNullableUuid(result.event_id, functionName);
    const transactionId = financeNullableTransactionId(result.transaction_id, functionName);
    return { status: result.status, event_id: eventId, transaction_id: transactionId, exception_id: exceptionId };
  }

  throw new FinanceRpcError("invalid_response", "Finance event RPC returned an unknown status.", functionName);
}

export interface FinanceWorkflowSuccess {
  readonly ok: true;
  readonly entry_id: string;
  readonly status: string;
  readonly revision?: number;
  readonly reviewed_by?: string;
  readonly posting_date?: string;
  readonly period_id?: string;
}

export interface FinanceWorkflowFailure {
  readonly ok: false;
  readonly code: string;
  readonly exception_id: string;
}

export type FinanceWorkflowResult = FinanceWorkflowSuccess | FinanceWorkflowFailure;

export interface FinancePostEventSuccess {
  readonly ok: true;
  readonly entry_id: string;
  readonly entry_number: string;
  readonly source_event_id: string;
  readonly transaction_id: string;
  readonly status: "posted";
  readonly posting_date: string;
  readonly period_id?: string;
  readonly approval_method?: "approved_mappings";
  readonly approved_revision?: number;
  readonly mapping_ids?: readonly string[];
  readonly replayed: boolean;
}

export interface FinancePostEventFailure {
  readonly ok: false;
  readonly code: string;
  readonly exception_id: string;
  readonly details: Readonly<Record<string, unknown>>;
}

export type FinancePostEventResult = FinancePostEventSuccess | FinancePostEventFailure;

function financeObject(value: unknown, functionName: FinanceRpcName, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new FinanceRpcError("invalid_response", `Finance ${label} is malformed.`, functionName);
  }
  return value as Record<string, unknown>;
}

function assertResultKeys(
  result: Record<string, unknown>,
  expected: readonly string[],
  functionName: FinanceRpcName,
): void {
  const actual = Object.keys(result).sort();
  const allowed = [...expected].sort();
  if (actual.length !== allowed.length || actual.some((key, index) => key !== allowed[index])) {
    throw new FinanceRpcError("invalid_response", "Finance RPC returned an unexpected result shape.", functionName);
  }
}

function financeDateString(value: unknown, functionName: FinanceRpcName, label: string): string {
  if (typeof value !== "string" || !/^(\d{4})-(\d{2})-(\d{2})(?![\s\S])/.test(value)) {
    throw new FinanceRpcError("invalid_response", `Finance RPC returned an invalid ${label}.`, functionName);
  }
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new FinanceRpcError("invalid_response", `Finance RPC returned an invalid ${label}.`, functionName);
  }
  return value;
}

export function financePostEventResult(value: unknown): FinancePostEventResult {
  const functionName = FINANCE_RPC.postEvent;
  const result = financeObject(value, functionName, "event posting result");
  if (result.ok === false) {
    assertResultKeys(result, ["ok", "code", "exception_id", "details"], functionName);
    if (typeof result.code !== "string" || !/^[a-z][a-z0-9_.:-]{0,99}(?![\s\S])/.test(result.code)) {
      throw new FinanceRpcError("invalid_response", "Finance event posting failure has no valid code.", functionName);
    }
    return {
      ok: false,
      code: result.code,
      exception_id: financeUuid(result.exception_id, functionName),
      details: financeObject(result.details, functionName, "event posting failure details"),
    };
  }
  if (result.ok !== true || result.status !== "posted" || typeof result.replayed !== "boolean") {
    throw new FinanceRpcError("invalid_response", "Finance event posting result has an unknown status.", functionName);
  }

  const keys = result.replayed
    ? ["ok", "entry_id", "entry_number", "source_event_id", "transaction_id", "status", "posting_date", "replayed"]
    : ["ok", "entry_id", "entry_number", "source_event_id", "transaction_id", "status", "posting_date",
      "period_id", "approval_method", "approved_revision", "mapping_ids", "replayed"];
  assertResultKeys(result, keys, functionName);
  const entryNumber = financeAggregateMinorUnits(result.entry_number, functionName);
  if (BigInt(entryNumber) < BigInt(1) || BigInt(entryNumber) > BigInt("9223372036854775807")) {
    throw new FinanceRpcError("invalid_response", "Finance event posting returned an invalid entry number.", functionName);
  }
  const common: FinancePostEventSuccess = {
    ok: true,
    entry_id: financeUuid(result.entry_id, functionName),
    entry_number: entryNumber,
    source_event_id: financeUuid(result.source_event_id, functionName),
    transaction_id: financeTransactionId(result.transaction_id, functionName),
    status: "posted",
    posting_date: financeDateString(result.posting_date, functionName, "posting date"),
    replayed: result.replayed,
  };
  if (result.replayed) return common;
  if (result.approval_method !== "approved_mappings") {
    throw new FinanceRpcError("invalid_response", "Finance posting did not identify its approved mapping method.", functionName);
  }
  const approvedRevision = financeInteger(result.approved_revision, functionName);
  if (approvedRevision < 1 || !Array.isArray(result.mapping_ids) || result.mapping_ids.length === 0) {
    throw new FinanceRpcError("invalid_response", "Finance posting returned invalid approval metadata.", functionName);
  }
  const mappingIds = result.mapping_ids.map((id) => financeUuid(id, functionName));
  return {
    ...common,
    period_id: financeUuid(result.period_id, functionName),
    approval_method: "approved_mappings",
    approved_revision: approvedRevision,
    mapping_ids: mappingIds,
  };
}

export function financeWorkflowResult(
  value: unknown,
  functionName: FinanceRpcName,
  allowedStatuses: readonly string[],
): FinanceWorkflowResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new FinanceRpcError("invalid_response", "Finance workflow RPC returned a malformed result.", functionName);
  }
  const result = value as Record<string, unknown>;
  if (result.ok === false) {
    if (
      typeof result.code !== "string" || !/^[a-z][a-z0-9_.:-]{0,99}(?![\s\S])/.test(result.code)
    ) {
      throw new FinanceRpcError("invalid_response", "Finance workflow failure has no valid reason code.", functionName);
    }
    return { ok: false, code: result.code, exception_id: financeUuid(result.exception_id, functionName) };
  }
  if (result.ok !== true || typeof result.status !== "string" || !allowedStatuses.includes(result.status)) {
    throw new FinanceRpcError("invalid_response", "Finance workflow RPC returned an unknown status.", functionName);
  }

  const success: FinanceWorkflowSuccess = {
    ok: true,
    entry_id: financeUuid(result.entry_id, functionName),
    status: result.status,
  };
  if (result.revision !== undefined) {
    const revision = financeInteger(result.revision, functionName);
    if (revision < 1) throw new FinanceRpcError("invalid_response", "Finance workflow returned an invalid revision.", functionName);
    (success as { revision?: number }).revision = revision;
  }
  if (result.reviewed_by !== undefined) {
    (success as { reviewed_by?: string }).reviewed_by = financeUuid(result.reviewed_by, functionName);
  }
  if (result.posting_date !== undefined) {
    if (typeof result.posting_date !== "string" || !/^\d{4}-\d{2}-\d{2}(?![\s\S])/.test(result.posting_date)) {
      throw new FinanceRpcError("invalid_response", "Finance workflow returned an invalid posting date.", functionName);
    }
    (success as { posting_date?: string }).posting_date = result.posting_date;
  }
  if (result.period_id !== undefined) {
    (success as { period_id?: string }).period_id = financeUuid(result.period_id, functionName);
  }
  return success;
}
