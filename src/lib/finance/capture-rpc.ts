import "server-only";
import type { SerializedCaptureEventV2 } from "./capture-events";
import type { SerializedFinanceEvent } from "./events";

export type FinanceCaptureSerializedEvent = SerializedFinanceEvent | SerializedCaptureEventV2;

export const FINANCE_CAPTURE_RPC = {
  configuration: "finance_capture_get_configuration",
  beginWebhook: "finance_capture_begin_webhook",
  claimJobs: "finance_capture_claim_jobs",
  claimReceiptCompletions: "finance_capture_claim_receipt_completions",
  renew: "finance_capture_renew",
  materialize: "finance_capture_materialize",
  finishWebhook: "finance_capture_finish_webhook",
  fail: "finance_capture_fail",
  noteDomainResult: "finance_capture_note_domain_result",
} as const;

export type FinanceCaptureRpcName = (typeof FINANCE_CAPTURE_RPC)[keyof typeof FINANCE_CAPTURE_RPC];
export type FinanceCaptureJson =
  | null
  | boolean
  | number
  | string
  | readonly FinanceCaptureJson[]
  | { readonly [key: string]: FinanceCaptureJson };

export interface FinanceCaptureRpcClient {
  rpc(
    functionName: FinanceCaptureRpcName,
    args: Readonly<Record<string, unknown>>,
  ): PromiseLike<{ data: unknown; error: unknown }>;
}

export type FinanceCaptureErrorKind =
  | "invalid_request"
  | "transport"
  | "database"
  | "invalid_response"
  | "durable_failure";

export class FinanceCaptureError extends Error {
  readonly kind: FinanceCaptureErrorKind;
  readonly functionName?: FinanceCaptureRpcName;
  readonly safeCode?: string;
  readonly exceptionId?: string;

  constructor(
    kind: FinanceCaptureErrorKind,
    message: string,
    functionName?: FinanceCaptureRpcName,
    details?: { safeCode?: string; exceptionId?: string },
  ) {
    super(message);
    this.name = "FinanceCaptureError";
    this.kind = kind;
    this.functionName = functionName;
    this.safeCode = details?.safeCode;
    this.exceptionId = details?.exceptionId;
  }
}

export interface FinanceCaptureConfiguration {
  readonly active: boolean;
  readonly processing_enabled: boolean;
  readonly provider: string | null;
  readonly account_id: string | null;
  readonly livemode: boolean | null;
  readonly forward_after: string | null;
  readonly deployment_revision: string | null;
}

export type FinanceCaptureOutcome =
  | "ingested"
  | "zero_fact"
  | "no_movement"
  | "needs_evidence"
  | "unsupported"
  | "conflict"
  | "needs_review"
  | "retryable_failure";

export type FinanceCaptureMaterializationStatus = FinanceCaptureOutcome | "paused" | "stale" | "failed";

export interface FinanceCaptureEventDescriptor {
  readonly id: string;
  readonly type: string;
  readonly created: number;
  readonly account_id: string | null;
  readonly livemode: boolean;
  readonly object_id: string | null;
  readonly object_kind: string | null;
  readonly application_fee_id: string | null;
}

export type FinanceCaptureBeginStatus =
  | "claimed"
  | "duplicate"
  | "busy"
  | "conflict"
  | "inactive"
  | "historical"
  | "paused";

export type FinanceCapturePersistedDomainOutcome =
  | "pending"
  | "completed"
  | "no_op"
  | "retryable_failure"
  | "needs_review";
export type FinanceCapturePersistedFinanceOutcome = FinanceCaptureOutcome | "pending";

export interface FinanceCaptureBeginResult {
  readonly status: FinanceCaptureBeginStatus;
  readonly receipt_id: string | null;
  readonly job_id: string | null;
  readonly lease_token: string | null;
  readonly lease_generation: number | null;
  readonly domain_outcome: FinanceCapturePersistedDomainOutcome;
  readonly finance_outcome: FinanceCapturePersistedFinanceOutcome;
}

export interface FinanceCaptureJob {
  readonly job_id: string;
  readonly source_id: string | null;
  readonly receipt_id: string | null;
  readonly kind: string;
  readonly facts: Readonly<Record<string, FinanceCaptureJson>>;
  readonly lease_token: string;
  readonly lease_generation: number;
}

export interface FinanceCaptureReceiptCompletion {
  readonly receipt_id: string;
  readonly job_id: string;
  readonly lease_token: string;
  readonly lease_generation: number;
  readonly domain_outcome: "completed" | "no_op";
  readonly finance_outcome: "ingested" | "zero_fact" | "no_movement";
}

export interface FinanceCaptureMaterializeInput {
  readonly outcome: FinanceCaptureOutcome;
  readonly events: readonly FinanceCaptureSerializedEvent[];
  readonly observations: readonly FinanceCaptureJson[];
  readonly links: readonly FinanceCaptureJson[];
  readonly followups: readonly FinanceCaptureJson[];
  readonly safe_code: string | null;
  readonly proof: Readonly<Record<string, FinanceCaptureJson>>;
}

export interface FinanceCaptureEventResult {
  readonly event_key: string;
  readonly status: "recorded" | "duplicate" | "failed" | "conflict";
  readonly event_id: string | null;
  readonly transaction_id: string | null;
  readonly exception_id: string | null;
}

export interface FinanceCaptureMaterializeResult {
  readonly status: FinanceCaptureMaterializationStatus;
  readonly outcome: FinanceCaptureOutcome | null;
  readonly event_ids: readonly string[];
  readonly transaction_ids: readonly string[];
  readonly exception_ids: readonly string[];
  readonly exception_count: number;
  readonly exception_digest: string | null;
  readonly event_results: readonly FinanceCaptureEventResult[];
  readonly safe_code: string | null;
}

export type FinanceCaptureDomainStage = "commission.create" | "commission.void" | "refund.record";
export type FinanceCaptureDomainOutcome =
  | "recorded"
  | "ineligible"
  | "no_op"
  | "retryable_failure"
  | "needs_review";

export interface FinanceCaptureDomainEvidence {
  readonly related_source_id?: string;
  readonly provider_operation_id?: string;
  readonly rule_version?: string;
  readonly decision_code?: "eligible" | "ineligible" | "missing_historical_inputs" | "not_applicable";
  readonly replayable?: boolean;
}

export interface RecordFinanceDomainOutcomeInput {
  readonly source_kind: "purchase";
  readonly source_id: string;
  readonly stage: FinanceCaptureDomainStage;
  readonly outcome: FinanceCaptureDomainOutcome;
  readonly safe_code?: FinanceDomainSafeCode | null;
  readonly safe_evidence?: FinanceCaptureDomainEvidence;
}

export type FinanceDomainSafeCode =
  | "affiliate_commissions_recorded"
  | "affiliate_purchase_ineligible"
  | "affiliate_rule_provenance_gap"
  | "affiliate_eligibility_unresolved"
  | "affiliate_commission_rpc_unresolved"
  | "affiliate_commissions_voided"
  | "no_pending_commissions"
  | "commission_void_retryable"
  | "refund_recorded"
  | "refund_already_recorded"
  | "refund_update_retryable"
  | "affiliate_no_member_identity"
  | "affiliate_superseded_by_refund"
  | "affiliate_no_referral"
  | "affiliate_signup_already_recorded"
  | "affiliate_commission_already_void"
  | "affiliate_no_commission_amount"
  | "commission_void_refund_evidence_missing";

export type RecordFinanceDomainOutcomeResult =
  | { readonly status: "recorded"; readonly outcome: FinanceCaptureDomainOutcome }
  | { readonly status: "inactive" };

export interface FinanceCaptureFinishResult {
  readonly status: "complete" | "incomplete" | "stale";
  readonly receipt_id: string;
  readonly job_id: string | null;
  readonly domain_outcome: FinanceCapturePersistedDomainOutcome;
  readonly finance_outcome: FinanceCapturePersistedFinanceOutcome;
  readonly exception_ids: readonly string[];
}
export type FinanceCaptureDomainFinishOutcome = "completed" | "no_op" | "retryable_failure" | "needs_review";
export type FinanceCaptureFinishFinanceOutcome = FinanceCaptureOutcome | "pending";

export interface FinanceCaptureFinishInput {
  readonly receipt_id: string;
  readonly lease_token: string;
  readonly lease_generation: number;
  readonly domain_outcome: FinanceCaptureDomainFinishOutcome;
  readonly finance_outcome: FinanceCaptureFinishFinanceOutcome;
  readonly safe_code?: string | null;
}

export interface FinanceCaptureFailInput {
  readonly target_id: string;
  readonly target_kind: "job" | "receipt";
  readonly lease_token: string;
  readonly lease_generation: number;
  readonly safe_code: string;
  readonly retryable: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROVIDER_ID = /^[A-Za-z][A-Za-z0-9_:-]{0,127}$/;
const SAFE_CODE = /^[a-z][a-z0-9_.:-]{0,99}$/;
const DOMAIN_SAFE_CODES = new Set<FinanceDomainSafeCode>([
  "affiliate_commissions_recorded",
  "affiliate_purchase_ineligible",
  "affiliate_rule_provenance_gap",
  "affiliate_eligibility_unresolved",
  "affiliate_commission_rpc_unresolved",
  "affiliate_commissions_voided",
  "no_pending_commissions",
  "commission_void_retryable",
  "refund_recorded",
  "refund_already_recorded",
  "refund_update_retryable",
  "affiliate_no_member_identity",
  "affiliate_superseded_by_refund",
  "affiliate_no_referral",
  "affiliate_signup_already_recorded",
  "affiliate_commission_already_void",
  "affiliate_no_commission_amount",
  "commission_void_refund_evidence_missing",
]);
const DOMAIN_DECISION_CODES = new Set(["eligible", "ineligible", "missing_historical_inputs", "not_applicable"]);
const CAPTURE_OUTCOMES = new Set<FinanceCaptureOutcome>([
  "ingested", "zero_fact", "no_movement", "needs_evidence", "unsupported", "conflict", "needs_review", "retryable_failure",
]);
const MATERIALIZATION_STATUSES = new Set<FinanceCaptureMaterializationStatus>([
  ...CAPTURE_OUTCOMES, "paused", "stale", "failed",
]);

function invalidRequest(functionName: FinanceCaptureRpcName, message: string): never {
  throw new FinanceCaptureError("invalid_request", message, functionName);
}

function invalidResponse(functionName: FinanceCaptureRpcName, message: string): never {
  throw new FinanceCaptureError("invalid_response", message, functionName);
}

function objectValue(value: unknown, functionName: FinanceCaptureRpcName, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return invalidResponse(functionName, `Finance capture returned an invalid ${label}.`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return invalidResponse(functionName, `Finance capture returned an invalid ${label}.`);
  }
  return value as Record<string, unknown>;
}

function exactKeys(row: Record<string, unknown>, expected: readonly string[], functionName: FinanceCaptureRpcName, label: string): void {
  const actual = Object.keys(row).sort();
  const wanted = [...expected].sort();
  if (actual.length !== wanted.length || actual.some((key, index) => key !== wanted[index])) {
    invalidResponse(functionName, `Finance capture returned an unexpected ${label} shape.`);
  }
}

function stringValue(value: unknown, functionName: FinanceCaptureRpcName, label: string, maxLength = 512): string {
  if (typeof value !== "string" || value.length === 0 || value.length > maxLength || /[\u0000-\u001f\u007f]/.test(value)) {
    return invalidResponse(functionName, `Finance capture returned an invalid ${label}.`);
  }
  return value;
}

function nullableString(value: unknown, functionName: FinanceCaptureRpcName, label: string, maxLength = 512): string | null {
  return value === null ? null : stringValue(value, functionName, label, maxLength);
}

function uuid(value: unknown, functionName: FinanceCaptureRpcName, label: string): string {
  if (typeof value !== "string" || !UUID.test(value)) return invalidResponse(functionName, `Finance capture returned an invalid ${label}.`);
  return value;
}

function nullableUuid(value: unknown, functionName: FinanceCaptureRpcName, label: string): string | null {
  return value === null ? null : uuid(value, functionName, label);
}

function safeCode(value: unknown, functionName: FinanceCaptureRpcName, label: string): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !SAFE_CODE.test(value)) return invalidResponse(functionName, `Finance capture returned an invalid ${label}.`);
  return value;
}

function safeJson(value: unknown, functionName: FinanceCaptureRpcName, depth = 0): FinanceCaptureJson {
  if (depth > 8) return invalidResponse(functionName, "Finance capture JSON exceeded the supported nesting depth.");
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "string") {
    if (value.length > 4096 || /\u0000/.test(value)) return invalidResponse(functionName, "Finance capture JSON contained an oversized string.");
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) return invalidResponse(functionName, "Finance capture JSON contained an unsafe number.");
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length > 500) return invalidResponse(functionName, "Finance capture JSON contained an oversized array.");
    return value.map((entry) => safeJson(entry, functionName, depth + 1));
  }
  const row = objectValue(value, functionName, "JSON object");
  if (Object.keys(row).length > 100) return invalidResponse(functionName, "Finance capture JSON contained too many fields.");
  const safe: Record<string, FinanceCaptureJson> = {};
  for (const [key, entry] of Object.entries(row)) {
    if (key.length > 100 || /[\u0000-\u001f\u007f]/.test(key)) {
      return invalidResponse(functionName, "Finance capture JSON contained an invalid field name.");
    }
    safe[key] = safeJson(entry, functionName, depth + 1);
  }
  return safe;
}

function jsonObject(value: unknown, functionName: FinanceCaptureRpcName, label: string): Readonly<Record<string, FinanceCaptureJson>> {
  const safe = safeJson(value, functionName);
  if (!safe || typeof safe !== "object" || Array.isArray(safe)) return invalidResponse(functionName, `Finance capture returned an invalid ${label}.`);
  return safe as Readonly<Record<string, FinanceCaptureJson>>;
}

export async function callFinanceCaptureRpc(
  client: FinanceCaptureRpcClient,
  functionName: FinanceCaptureRpcName,
  args: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  let response: { data: unknown; error: unknown };
  try {
    response = await client.rpc(functionName, args);
  } catch {
    throw new FinanceCaptureError("transport", "Finance capture request could not be completed.", functionName);
  }
  if (!response || typeof response !== "object" || !("data" in response) || !("error" in response)) {
    throw new FinanceCaptureError("invalid_response", "Finance capture returned a malformed response.", functionName);
  }
  if (response.error !== null && response.error !== undefined) {
    const rawCode = response.error && typeof response.error === "object"
      ? (response.error as Record<string, unknown>).code
      : undefined;
    const databaseCode = typeof rawCode === "string" && /^[0-9A-Z]{5}$/.test(rawCode) ? rawCode : undefined;
    throw new FinanceCaptureError("database", "Finance capture database rejected the request.", functionName, { safeCode: databaseCode });
  }
  return response.data;
}

function parseConfiguration(value: unknown): FinanceCaptureConfiguration {
  const functionName = FINANCE_CAPTURE_RPC.configuration;
  const row = objectValue(value, functionName, "configuration");
  exactKeys(row, ["active", "processing_enabled", "provider", "account_id", "livemode", "forward_after", "deployment_revision"], functionName, "configuration");
  if (typeof row.active !== "boolean" || typeof row.processing_enabled !== "boolean") {
    return invalidResponse(functionName, "Finance capture returned invalid configuration flags.");
  }
  const provider = nullableString(row.provider, functionName, "provider", 64);
  const accountId = nullableString(row.account_id, functionName, "account_id", 128);
  const livemode = row.livemode === null || typeof row.livemode === "boolean"
    ? row.livemode
    : invalidResponse(functionName, "Finance capture returned invalid livemode.");
  const forwardAfter = nullableString(row.forward_after, functionName, "forward_after", 64);
  const deploymentRevision = nullableString(row.deployment_revision, functionName, "deployment_revision", 128);
  if (!row.active && row.processing_enabled) return invalidResponse(functionName, "Inactive finance capture cannot enable processing.");
  if (row.active && (provider !== "stripe" || !accountId || typeof livemode !== "boolean" || !forwardAfter || !deploymentRevision)) {
    return invalidResponse(functionName, "Active finance capture configuration is incomplete.");
  }
  if (forwardAfter !== null && (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(forwardAfter) || Number.isNaN(Date.parse(forwardAfter)))) {
    return invalidResponse(functionName, "Finance capture returned an invalid cutover timestamp.");
  }
  return {
    active: row.active,
    processing_enabled: row.processing_enabled,
    provider,
    account_id: accountId,
    livemode,
    forward_after: forwardAfter,
    deployment_revision: deploymentRevision,
  };
}

function validateEventDescriptor(event: FinanceCaptureEventDescriptor): FinanceCaptureEventDescriptor {
  const functionName = FINANCE_CAPTURE_RPC.beginWebhook;
  if (!/^evt_[A-Za-z0-9]{1,120}$/.test(event.id)) invalidRequest(functionName, "A valid signed provider event ID is required.");
  if (!/^[a-z][a-z0-9_.]{1,120}$/.test(event.type)) invalidRequest(functionName, "A valid signed provider event type is required.");
  if (!Number.isSafeInteger(event.created) || event.created < 0 || typeof event.livemode !== "boolean") {
    invalidRequest(functionName, "Signed provider event metadata is invalid.");
  }
  if (event.account_id !== null && !/^acct_[A-Za-z0-9]{1,120}$/.test(event.account_id)) {
    invalidRequest(functionName, "Signed provider account ID is invalid.");
  }
  for (const [label, value] of [["object_id", event.object_id], ["object_kind", event.object_kind]] as const) {
    if (value !== null && (value.length > 128 || !PROVIDER_ID.test(value))) invalidRequest(functionName, `Signed provider ${label} is invalid.`);
  }
  if (event.application_fee_id !== null && (
    event.type !== "application_fee.refund.updated" || event.object_kind !== "application_fee_refund" ||
    !/^fee_[A-Za-z0-9]{1,120}$/.test(event.application_fee_id)
  )) invalidRequest(functionName, "Signed application fee parent ID is invalid for this event.");
  return event;
}

function parseBeginResult(value: unknown): FinanceCaptureBeginResult {
  const functionName = FINANCE_CAPTURE_RPC.beginWebhook;
  const row = objectValue(value, functionName, "webhook begin result");
  exactKeys(row, [
    "status", "receipt_id", "job_id", "lease_token", "lease_generation", "domain_outcome", "finance_outcome",
  ], functionName, "webhook begin result");
  const statuses: readonly FinanceCaptureBeginStatus[] = ["claimed", "duplicate", "busy", "conflict", "inactive", "historical", "paused"];
  if (typeof row.status !== "string" || !statuses.includes(row.status as FinanceCaptureBeginStatus)) {
    return invalidResponse(functionName, "Finance capture returned an unknown webhook status.");
  }
  const status = row.status as FinanceCaptureBeginStatus;
  const receiptId = nullableUuid(row.receipt_id, functionName, "receipt ID");
  const jobId = nullableUuid(row.job_id, functionName, "job ID");
  const leaseToken = nullableUuid(row.lease_token, functionName, "lease token");
  const leaseGeneration = row.lease_generation === null
    ? null
    : typeof row.lease_generation === "number" && Number.isSafeInteger(row.lease_generation) && row.lease_generation > 0
      ? row.lease_generation
      : invalidResponse(functionName, "Finance capture returned an invalid lease generation.");
  const domainOutcomes: readonly FinanceCapturePersistedDomainOutcome[] = [
    "pending", "completed", "no_op", "retryable_failure", "needs_review",
  ];
  if (typeof row.domain_outcome !== "string" || !domainOutcomes.includes(row.domain_outcome as FinanceCapturePersistedDomainOutcome)) {
    return invalidResponse(functionName, "Finance capture returned an invalid persisted domain outcome.");
  }
  if (typeof row.finance_outcome !== "string" || !["pending", ...CAPTURE_OUTCOMES].includes(row.finance_outcome as FinanceCapturePersistedFinanceOutcome)) {
    return invalidResponse(functionName, "Finance capture returned an invalid persisted finance outcome.");
  }
  if (status === "claimed" && (!receiptId || !jobId || !leaseToken || leaseGeneration === null)) {
    return invalidResponse(functionName, "Claimed webhook receipt is missing its fence.");
  }
  if (status === "paused" && (!receiptId || !jobId || !leaseToken || leaseGeneration === null)) {
    return invalidResponse(functionName, "Paused webhook result is missing its receipt fence.");
  }
  if (status === "inactive" && (receiptId !== null || jobId !== null || leaseToken !== null || leaseGeneration !== null)) {
    return invalidResponse(functionName, "Inactive webhook result must not contain capture identifiers.");
  }
  if (status !== "claimed" && status !== "inactive" && ((leaseToken === null) !== (leaseGeneration === null))) {
    return invalidResponse(functionName, "Finance capture returned an incomplete webhook fence.");
  }
  return {
    status,
    receipt_id: receiptId,
    job_id: jobId,
    lease_token: leaseToken,
    lease_generation: leaseGeneration,
    domain_outcome: row.domain_outcome as FinanceCapturePersistedDomainOutcome,
    finance_outcome: row.finance_outcome as FinanceCapturePersistedFinanceOutcome,
  };
}

function parseJob(value: unknown): FinanceCaptureJob {
  const functionName = FINANCE_CAPTURE_RPC.claimJobs;
  const row = objectValue(value, functionName, "job");
  exactKeys(row, ["job_id", "source_id", "receipt_id", "kind", "facts", "lease_token", "lease_generation"], functionName, "job");
  const generation = row.lease_generation;
  if (typeof generation !== "number" || !Number.isSafeInteger(generation) || generation < 1) {
    return invalidResponse(functionName, "Finance capture returned an invalid job generation.");
  }
  return {
    job_id: uuid(row.job_id, functionName, "job ID"),
    source_id: nullableString(row.source_id, functionName, "source ID", 256),
    receipt_id: nullableUuid(row.receipt_id, functionName, "receipt ID"),
    kind: stringValue(row.kind, functionName, "job kind", 80),
    facts: jsonObject(row.facts, functionName, "source facts"),
    lease_token: uuid(row.lease_token, functionName, "lease token"),
    lease_generation: generation,
  };
}

function parseReceiptCompletion(value: unknown): FinanceCaptureReceiptCompletion {
  const functionName = FINANCE_CAPTURE_RPC.claimReceiptCompletions;
  const row = objectValue(value, functionName, "receipt completion claim");
  exactKeys(row, ["receipt_id", "job_id", "lease_token", "lease_generation", "domain_outcome", "finance_outcome"], functionName, "receipt completion claim");
  if (typeof row.lease_generation !== "number" || !Number.isSafeInteger(row.lease_generation) || row.lease_generation < 1) {
    return invalidResponse(functionName, "Finance capture returned an invalid receipt generation.");
  }
  if (row.domain_outcome !== "completed" && row.domain_outcome !== "no_op") {
    return invalidResponse(functionName, "Finance capture returned an unsupported receipt completion domain outcome.");
  }
  if (row.finance_outcome !== "ingested" && row.finance_outcome !== "zero_fact" && row.finance_outcome !== "no_movement") {
    return invalidResponse(functionName, "Finance capture returned an unsupported receipt completion finance outcome.");
  }
  return {
    receipt_id: uuid(row.receipt_id, functionName, "receipt ID"),
    job_id: uuid(row.job_id, functionName, "job ID"),
    lease_token: uuid(row.lease_token, functionName, "receipt lease token"),
    lease_generation: row.lease_generation,
    domain_outcome: row.domain_outcome,
    finance_outcome: row.finance_outcome,
  };
}

function parseMaterializeResult(value: unknown): FinanceCaptureMaterializeResult {
  const functionName = FINANCE_CAPTURE_RPC.materialize;
  const row = objectValue(value, functionName, "materialization result");
  exactKeys(row, ["status", "outcome", "event_ids", "transaction_ids", "exception_ids", "exception_count", "exception_digest", "event_results", "safe_code"], functionName, "materialization result");
  if (typeof row.status !== "string" || !MATERIALIZATION_STATUSES.has(row.status as FinanceCaptureMaterializationStatus)) {
    return invalidResponse(functionName, "Finance capture returned an unknown materialization status.");
  }
  const status = row.status as FinanceCaptureMaterializationStatus;
  const outcome = row.outcome === null
    ? null
    : typeof row.outcome === "string" && CAPTURE_OUTCOMES.has(row.outcome as FinanceCaptureOutcome)
      ? row.outcome as FinanceCaptureOutcome
      : invalidResponse(functionName, "Finance capture returned an invalid materialization outcome.");
  const parseUuidArray = (value: unknown, label: string): string[] => {
    if (!Array.isArray(value) || value.length > 500) return invalidResponse(functionName, `Finance capture returned invalid ${label}.`);
    return value.map((item) => uuid(item, functionName, label));
  };
  const eventIds = parseUuidArray(row.event_ids, "event IDs");
  const exceptionIds = parseUuidArray(row.exception_ids, "exception IDs");
  if (!Array.isArray(row.transaction_ids) || row.transaction_ids.length > 500) {
    return invalidResponse(functionName, "Finance capture returned invalid transaction IDs.");
  }
  const transactionIds = row.transaction_ids.map((value) => {
    if (typeof value !== "string" || !/^GX-[0-9]{12,19}$/.test(value)) return invalidResponse(functionName, "Finance capture returned an invalid transaction ID.");
    return value;
  });
  if (typeof row.exception_count !== "number" || !Number.isSafeInteger(row.exception_count) || row.exception_count < 0) {
    return invalidResponse(functionName, "Finance capture returned an invalid exception count.");
  }
  const exceptionDigest = nullableString(row.exception_digest, functionName, "exception digest", 64);
  if (exceptionDigest !== null && !/^[0-9a-f]{64}$/.test(exceptionDigest)) {
    return invalidResponse(functionName, "Finance capture returned an invalid exception digest.");
  }
  if (!Array.isArray(row.event_results) || row.event_results.length > 500) {
    return invalidResponse(functionName, "Finance capture returned invalid per-event results.");
  }
  const eventResults = row.event_results.map((value) => {
    const result = objectValue(value, functionName, "per-event result");
    exactKeys(result, ["event_key", "status", "event_id", "transaction_id", "exception_id"], functionName, "per-event result");
    const resultStatus = result.status;
    if (typeof resultStatus !== "string" || !["recorded", "duplicate", "failed", "conflict"].includes(resultStatus)) {
      return invalidResponse(functionName, "Finance capture returned an unknown per-event status.");
    }
    const eventId = nullableUuid(result.event_id, functionName, "event ID");
    const exceptionId = nullableUuid(result.exception_id, functionName, "exception ID");
    const transactionId = result.transaction_id === null
      ? null
      : typeof result.transaction_id === "string" && /^GX-[0-9]{12,19}$/.test(result.transaction_id)
        ? result.transaction_id
        : invalidResponse(functionName, "Finance capture returned an invalid transaction ID.");
    if ((resultStatus === "failed" || resultStatus === "conflict") && exceptionId === null) {
      return invalidResponse(functionName, "Finance capture failure omitted its durable exception ID.");
    }
    return {
      event_key: stringValue(result.event_key, functionName, "event key", 512),
      status: resultStatus as FinanceCaptureEventResult["status"],
      event_id: eventId,
      transaction_id: transactionId,
      exception_id: exceptionId,
    };
  });
  if ((status === "failed" || status === "conflict") && exceptionIds.length === 0) {
    return invalidResponse(functionName, "Finance capture failure omitted its durable exception ID.");
  }
  return {
    status,
    outcome,
    event_ids: eventIds,
    transaction_ids: transactionIds,
    exception_ids: exceptionIds,
    exception_count: row.exception_count,
    exception_digest: exceptionDigest,
    event_results: eventResults,
    safe_code: safeCode(row.safe_code, functionName, "safe code"),
  };
}

function validateDomainInput(input: RecordFinanceDomainOutcomeInput): {
  sourceId: string;
  safeCode: FinanceDomainSafeCode | null;
  evidence: Readonly<Record<string, unknown>>;
} {
  const functionName = FINANCE_CAPTURE_RPC.noteDomainResult;
  if (!UUID.test(input.source_id)) invalidRequest(functionName, "A valid purchase source ID is required.");
  if (input.source_kind !== "purchase" || !["commission.create", "commission.void", "refund.record"].includes(input.stage)) {
    invalidRequest(functionName, "Finance domain source or stage is not supported.");
  }
  if (!["recorded", "ineligible", "no_op", "retryable_failure", "needs_review"].includes(input.outcome)) {
    invalidRequest(functionName, "Finance domain outcome is not supported.");
  }
  const safe = input.safe_code ?? null;
  if (safe !== null && !DOMAIN_SAFE_CODES.has(safe)) invalidRequest(functionName, "Finance domain outcome safe code is not allowlisted.");
  const evidence = input.safe_evidence ?? {};
  const allowed = new Set(["related_source_id", "provider_operation_id", "rule_version", "decision_code", "replayable"]);
  for (const key of Object.keys(evidence)) {
    if (!allowed.has(key)) invalidRequest(functionName, "Finance domain evidence contains an unsupported field.");
  }
  const normalized: Record<string, unknown> = {};
  if (evidence.related_source_id !== undefined) {
    if (!UUID.test(evidence.related_source_id)) invalidRequest(functionName, "Related finance source ID is invalid.");
    normalized.related_source_id = evidence.related_source_id;
  }
  if (evidence.provider_operation_id !== undefined) {
    if (!PROVIDER_ID.test(evidence.provider_operation_id)) invalidRequest(functionName, "Provider operation ID is invalid.");
    normalized.provider_operation_id = evidence.provider_operation_id;
  }
  if (evidence.rule_version !== undefined) {
    if (typeof evidence.rule_version !== "string" || !/^[A-Za-z0-9_.:-]{1,80}$/.test(evidence.rule_version)) {
      invalidRequest(functionName, "Finance rule version is invalid.");
    }
    normalized.rule_version = evidence.rule_version;
  }
  if (evidence.decision_code !== undefined) {
    if (!DOMAIN_DECISION_CODES.has(evidence.decision_code)) invalidRequest(functionName, "Finance domain decision code is invalid.");
    normalized.decision_code = evidence.decision_code;
  }
  if (evidence.replayable !== undefined) {
    if (typeof evidence.replayable !== "boolean") invalidRequest(functionName, "Finance domain replayability flag is invalid.");
    normalized.replayable = evidence.replayable;
  }
  return { sourceId: input.source_id, safeCode: safe, evidence: normalized };
}

function parseDomainResult(value: unknown, expectedOutcome: FinanceCaptureDomainOutcome): RecordFinanceDomainOutcomeResult {
  const functionName = FINANCE_CAPTURE_RPC.noteDomainResult;
  const row = objectValue(value, functionName, "domain outcome result");
  if (row.status === "inactive") {
    exactKeys(row, ["status"], functionName, "inactive domain outcome");
    return { status: "inactive" };
  }
  if (row.status === "recorded") {
    exactKeys(row, ["status", "outcome"], functionName, "recorded domain outcome");
    if (row.outcome !== expectedOutcome) return invalidResponse(functionName, "Finance capture recorded a different domain outcome.");
    return { status: "recorded", outcome: expectedOutcome };
  }
  if (row.status === "failed" || row.status === "conflict") {
    exactKeys(row, ["status", "exception_id", "safe_code"], functionName, "durable domain failure");
    const exceptionId = uuid(row.exception_id, functionName, "exception ID");
    const code = safeCode(row.safe_code, functionName, "safe code");
    throw new FinanceCaptureError(
      "durable_failure",
      "Finance domain outcome could not be recorded.",
      functionName,
      { exceptionId, safeCode: code ?? undefined },
    );
  }
  return invalidResponse(functionName, "Finance capture returned an unknown domain outcome status.");
}

export function createFinanceCaptureRpcApi(createClient: () => FinanceCaptureRpcClient) {
  return {
    async getConfiguration(): Promise<FinanceCaptureConfiguration> {
      const client = createClient();
      return parseConfiguration(await callFinanceCaptureRpc(client, FINANCE_CAPTURE_RPC.configuration, {}));
    },

    async beginWebhook(event: FinanceCaptureEventDescriptor, digest: string): Promise<FinanceCaptureBeginResult> {
      const safeEvent = validateEventDescriptor(event);
      if (!/^[0-9a-f]{64}$/.test(digest)) invalidRequest(FINANCE_CAPTURE_RPC.beginWebhook, "A SHA-256 signed-body digest is required.");
      const client = createClient();
      return parseBeginResult(await callFinanceCaptureRpc(client, FINANCE_CAPTURE_RPC.beginWebhook, {
        p_event: safeEvent,
        p_digest: digest,
      }));
    },

    async claimJobs(limit = 25): Promise<FinanceCaptureJob[]> {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) invalidRequest(FINANCE_CAPTURE_RPC.claimJobs, "Capture job limit must be between 1 and 100.");
      const client = createClient();
      const value = await callFinanceCaptureRpc(client, FINANCE_CAPTURE_RPC.claimJobs, { p_limit: limit });
      if (!Array.isArray(value) || value.length > limit) return invalidResponse(FINANCE_CAPTURE_RPC.claimJobs, "Finance capture returned an invalid job page.");
      return value.map(parseJob);
    },

    async claimReceiptCompletions(limit = 25): Promise<FinanceCaptureReceiptCompletion[]> {
      const functionName = FINANCE_CAPTURE_RPC.claimReceiptCompletions;
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) invalidRequest(functionName, "Receipt completion limit must be between 1 and 100.");
      const client = createClient();
      const value = await callFinanceCaptureRpc(client, functionName, { p_limit: limit });
      if (!Array.isArray(value) || value.length > limit) return invalidResponse(functionName, "Finance capture returned an invalid receipt completion page.");
      return value.map(parseReceiptCompletion);
    },

    async renew(jobId: string, leaseToken: string, leaseGeneration: number): Promise<boolean> {
      const functionName = FINANCE_CAPTURE_RPC.renew;
      if (!UUID.test(jobId) || !UUID.test(leaseToken) || !Number.isSafeInteger(leaseGeneration) || leaseGeneration < 1) {
        invalidRequest(functionName, "A valid fenced capture job is required.");
      }
      const client = createClient();
      const value = await callFinanceCaptureRpc(client, functionName, {
        p_job_id: jobId,
        p_lease_token: leaseToken,
        p_lease_generation: leaseGeneration,
      });
      if (typeof value !== "boolean") return invalidResponse(functionName, "Finance capture returned an invalid renewal result.");
      return value;
    },

    async materialize(
      jobId: string,
      leaseToken: string,
      leaseGeneration: number,
      result: FinanceCaptureMaterializeInput,
    ): Promise<FinanceCaptureMaterializeResult> {
      const functionName = FINANCE_CAPTURE_RPC.materialize;
      if (!UUID.test(jobId) || !UUID.test(leaseToken) || !Number.isSafeInteger(leaseGeneration) || leaseGeneration < 1) {
        invalidRequest(functionName, "A valid fenced capture job is required.");
      }
      if (!CAPTURE_OUTCOMES.has(result.outcome) || result.events.length > 100 || result.observations.length > 500 || result.links.length > 500 || result.followups.length > 500) {
        invalidRequest(functionName, "Finance capture materialization exceeds its bounded contract.");
      }
      const safeCodeValue = result.safe_code;
      if (safeCodeValue !== null && !SAFE_CODE.test(safeCodeValue)) invalidRequest(functionName, "Finance capture materialization safe code is invalid.");
      const pResult = {
        outcome: result.outcome,
        events: safeJson(result.events, functionName),
        observations: safeJson(result.observations, functionName),
        links: safeJson(result.links, functionName),
        followups: safeJson(result.followups, functionName),
        safe_code: safeCodeValue,
        proof: safeJson(result.proof, functionName),
      };
      const client = createClient();
      return parseMaterializeResult(await callFinanceCaptureRpc(client, functionName, {
        p_job_id: jobId,
        p_lease_token: leaseToken,
        p_lease_generation: leaseGeneration,
        p_result: pResult,
      }));
    },

    async finishWebhook(input: FinanceCaptureFinishInput): Promise<FinanceCaptureFinishResult> {
      const functionName = FINANCE_CAPTURE_RPC.finishWebhook;
      if (!UUID.test(input.receipt_id) || !UUID.test(input.lease_token) || !Number.isSafeInteger(input.lease_generation) || input.lease_generation < 1) {
        invalidRequest(functionName, "A valid fenced webhook receipt is required.");
      }
      if (!["completed", "no_op", "retryable_failure", "needs_review"].includes(input.domain_outcome)) {
        invalidRequest(functionName, "Finance webhook domain outcome is invalid.");
      }
      if (!["pending", ...CAPTURE_OUTCOMES].includes(input.finance_outcome)) {
        invalidRequest(functionName, "Finance webhook finance outcome is invalid.");
      }
      const code = input.safe_code ?? null;
      if (code !== null && !SAFE_CODE.test(code)) invalidRequest(functionName, "Finance webhook safe code is invalid.");
      const client = createClient();
      const value = await callFinanceCaptureRpc(client, functionName, {
        p_receipt_id: input.receipt_id,
        p_lease_token: input.lease_token,
        p_lease_generation: input.lease_generation,
        p_domain_outcome: input.domain_outcome,
        p_finance_outcome: input.finance_outcome,
        p_safe_code: code,
      });
      const row = objectValue(value, functionName, "webhook finish result");
      exactKeys(row, ["status", "receipt_id", "job_id", "domain_outcome", "finance_outcome", "exception_ids"], functionName, "webhook finish result");
      if (row.status !== "complete" && row.status !== "incomplete" && row.status !== "stale") {
        return invalidResponse(functionName, "Finance capture returned an unknown receipt finish status.");
      }
      const domainOutcomes: readonly FinanceCapturePersistedDomainOutcome[] = [
        "pending", "completed", "no_op", "retryable_failure", "needs_review",
      ];
      const financeOutcomes: readonly FinanceCapturePersistedFinanceOutcome[] = ["pending", ...CAPTURE_OUTCOMES];
      if (typeof row.domain_outcome !== "string" || !domainOutcomes.includes(row.domain_outcome as FinanceCapturePersistedDomainOutcome)) {
        return invalidResponse(functionName, "Finance capture returned an invalid persisted domain outcome.");
      }
      if (typeof row.finance_outcome !== "string" || !financeOutcomes.includes(row.finance_outcome as FinanceCapturePersistedFinanceOutcome)) {
        return invalidResponse(functionName, "Finance capture returned an invalid persisted finance outcome.");
      }
      if (!Array.isArray(row.exception_ids) || row.exception_ids.length > 100) {
        return invalidResponse(functionName, "Finance capture returned invalid finish exception IDs.");
      }
      const result: FinanceCaptureFinishResult = {
        status: row.status,
        receipt_id: uuid(row.receipt_id, functionName, "receipt ID"),
        job_id: nullableUuid(row.job_id, functionName, "job ID"),
        domain_outcome: row.domain_outcome as FinanceCapturePersistedDomainOutcome,
        finance_outcome: row.finance_outcome as FinanceCapturePersistedFinanceOutcome,
        exception_ids: row.exception_ids.map((value) => uuid(value, functionName, "exception ID")),
      };
      if (result.receipt_id !== input.receipt_id || (result.status === "complete" && (
        result.domain_outcome !== input.domain_outcome || result.finance_outcome !== input.finance_outcome
      ))) return invalidResponse(functionName, "Finance capture completed a different receipt outcome than requested.");
      return result;
    },

    async fail(input: FinanceCaptureFailInput): Promise<boolean> {
      const functionName = FINANCE_CAPTURE_RPC.fail;
      if (!UUID.test(input.target_id) || !UUID.test(input.lease_token) || !Number.isSafeInteger(input.lease_generation) || input.lease_generation < 1) {
        invalidRequest(functionName, "A valid fenced finance capture target is required.");
      }
      if (input.target_kind !== "job" && input.target_kind !== "receipt") invalidRequest(functionName, "Finance capture target kind is invalid.");
      if (typeof input.retryable !== "boolean") invalidRequest(functionName, "Finance capture retryability must be boolean.");
      if (!SAFE_CODE.test(input.safe_code)) invalidRequest(functionName, "Finance capture failure safe code is invalid.");
      const client = createClient();
      const value = await callFinanceCaptureRpc(client, functionName, {
        p_target_id: input.target_id,
        p_target_kind: input.target_kind,
        p_lease_token: input.lease_token,
        p_lease_generation: input.lease_generation,
        p_safe_code: input.safe_code,
        p_retryable: input.retryable,
      });
      if (typeof value !== "boolean") return invalidResponse(functionName, "Finance capture returned an invalid failure result.");
      return value;
    },

    async noteDomainResult(input: RecordFinanceDomainOutcomeInput): Promise<RecordFinanceDomainOutcomeResult> {
      const { sourceId, safeCode: code, evidence } = validateDomainInput(input);
      const client = createClient();
      const value = await callFinanceCaptureRpc(client, FINANCE_CAPTURE_RPC.noteDomainResult, {
        p_source_kind: "purchase",
        p_source_id: sourceId,
        p_stage: input.stage,
        p_outcome: input.outcome,
        p_safe_code: code,
        p_evidence: evidence,
      });
      return parseDomainResult(value, input.outcome);
    },
  };
}
