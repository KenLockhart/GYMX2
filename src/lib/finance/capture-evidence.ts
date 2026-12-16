import { createHash } from "node:crypto";
import type Stripe from "stripe";
import {
  serializeCaptureEventV2,
  type CaptureEventInputV2,
  type CaptureMovementEventType,
  type CaptureProcessorComponentInput,
  type SerializedCaptureEventV2,
} from "./capture-events";
import {
  DEFAULT_CURRENCY_EXPONENTS,
  moneyFromMinorUnits,
  type CurrencyExponentConfig,
  type Money,
} from "./money";
import {
  createCaptureProviderReader,
  type CaptureStripeReadClient,
} from "./capture-provider";

export type CaptureEvidenceOutcome =
  | "ingested"
  | "zero_fact"
  | "no_movement"
  | "needs_evidence"
  | "unsupported"
  | "conflict"
  | "needs_review"
  | "retryable_failure";

export type CaptureEvidenceObservationKind =
  | "invoice_payment"
  | "invoice_discount"
  | "invoice_tax"
  | "invoice_shipping"
  | "payment_lifecycle"
  | "refund_lifecycle"
  | "dispute_lifecycle"
  | "payout_lifecycle"
  | "transfer_lifecycle"
  | "historical_movement"
  | "provider_evidence";

export type CaptureEvidenceProof = Readonly<Record<string, CaptureEvidenceJson>>;

export type CaptureEvidenceJson =
  | string
  | number
  | boolean
  | null
  | readonly CaptureEvidenceJson[]
  | { readonly [key: string]: CaptureEvidenceJson };

export interface CaptureEvidenceEventDescriptor {
  readonly id: string;
  readonly type: string;
  readonly created: number;
  /** Signed webhook delivery scope; it is not the platform cash-book scope. */
  readonly account_id: string | null;
  readonly livemode: boolean;
  readonly object_id: string | null;
  readonly object_kind: string | null;
  /** Parent ApplicationFee ID from the signed FeeRefund object, persisted for recovery. */
  readonly application_fee_id: string | null;
}

export interface CaptureEvidenceSourceInput {
  readonly kind: "source";
  readonly source_kind: string;
  readonly source_id: string;
  readonly facts: Readonly<Record<string, unknown>>;
  readonly account_id: string | null;
  readonly livemode: boolean | null;
  readonly forward_after: string | null;
}

export interface CaptureEvidenceWebhookInput {
  readonly kind: "provider_event";
  readonly event: CaptureEvidenceEventDescriptor;
  /** Original verified Stripe event.data.object, supplied only by the server wrapper. */
  readonly object?: unknown;
  /** Configured platform account used by the injected Stripe client. */
  readonly account_id: string | null;
  readonly livemode: boolean | null;
  readonly forward_after: string | null;
}

export interface CaptureEvidenceFutureWatchInput {
  readonly kind: "future_watch";
  readonly operation_kind: "refund" | "dispute";
  readonly operation_id: string;
  readonly account_id: string | null;
  readonly livemode: boolean | null;
  readonly forward_after: string | null;
}

export type CaptureEvidenceInput =
  | CaptureEvidenceSourceInput
  | CaptureEvidenceWebhookInput
  | CaptureEvidenceFutureWatchInput;

export interface CaptureManagedPayerBindingRequest {
  readonly platform_account_id: string;
  readonly livemode: boolean;
  readonly connected_account_id: string;
  readonly originating_transaction_id: string;
}

export interface CaptureManagedPayerBinding {
  readonly verified: true;
  readonly platform_account_id: string;
  readonly livemode: boolean;
  readonly connected_account_id: string;
  readonly originating_transaction_id: string;
  /** Local public.payout_accounts.coach_id UUID for the verified payer binding. */
  readonly managed_payer_account_id: string;
}

export interface CaptureApplicationFeeContext extends Readonly<Record<string, CaptureEvidenceJson>> {
  readonly book_account_id: string;
  readonly delivery_account_id: string | null;
  readonly application_fee_id: string;
  /** Connected Stripe account receiving the destination transfer. */
  readonly connected_account_id: string;
  readonly originating_transaction_id: string;
  readonly connected_charge_id: string;
  readonly managed_payer_account_id: string;
}

interface CaptureEvidenceLinkFields {
  readonly kind: "source_binding" | "provider_alias" | "contextual_reference";
  readonly left_kind: string;
  readonly left_id: string;
  readonly right_kind: string;
  readonly right_id: string;
  readonly identity_equivalent: boolean;
}

export type CaptureEvidenceLink =
  | (CaptureEvidenceLinkFields & Readonly<Record<string, CaptureEvidenceJson>>)
  | (CaptureEvidenceLinkFields & Readonly<Record<string, CaptureEvidenceJson>> & {
      readonly application_fee_context: CaptureApplicationFeeContext;
    });

export interface CaptureEvidenceObservation extends Readonly<Record<string, CaptureEvidenceJson>> {
  readonly kind: CaptureEvidenceObservationKind;
  readonly provider: "stripe";
  readonly account_id: string;
  readonly livemode: boolean;
  readonly object_kind: string;
  readonly object_id: string;
  readonly occurred_at: string | null;
  readonly status: string | null;
  readonly amount_minor: string | null;
  readonly currency_code: string | null;
  readonly proof: CaptureEvidenceProof;
}

export type CaptureEvidenceFutureFollowupKind = "refund_movement_watch" | "dispute_movement_watch";

export interface CaptureEvidenceFollowup extends Readonly<Record<string, CaptureEvidenceJson>> {
  readonly followup_id: string;
  readonly kind: CaptureEvidenceFutureFollowupKind;
  readonly provider: "stripe";
  readonly account_id: string;
  readonly livemode: boolean;
  readonly operation_kind: "refund" | "dispute";
  readonly operation_id: string;
  readonly next_attempt_at: string;
  readonly terminal: boolean;
  readonly collection_complete: boolean;
  readonly safe_code: string;
  readonly proof: CaptureEvidenceProof;
}

export interface CaptureEvidenceResult {
  readonly outcome: CaptureEvidenceOutcome;
  readonly events: readonly SerializedCaptureEventV2[];
  readonly observations: readonly CaptureEvidenceObservation[];
  readonly links: readonly CaptureEvidenceLink[];
  readonly followups: readonly CaptureEvidenceFollowup[];
  readonly safe_code: string | null;
  readonly proof: CaptureEvidenceProof;
}

export interface CaptureEvidenceDependencies {
  /** A platform-account Stripe client. No connected-account request options are exposed. */
  readonly stripe: CaptureStripeReadClient;
  /** Must verify the persisted managed payer and platform charge relationship. */
  readonly resolveManagedPayerBinding?: (
    request: CaptureManagedPayerBindingRequest,
  ) => Promise<CaptureManagedPayerBinding | null>;
  readonly now?: () => Date;
  readonly currencyExponentConfig?: CurrencyExponentConfig;
  readonly maxCollectionItems?: number;
}

type EvidenceScope = {
  readonly account_id: string;
  readonly livemode: boolean;
  readonly forward_after: Date;
  readonly delivery_account_id: string | null;
};

type MovementFamily = "payment" | "refund" | "dispute" | "transfer" | "payout" | "application_fee";

type EvidenceState = {
  readonly events: Map<string, SerializedCaptureEventV2>;
  readonly observations: CaptureEvidenceObservation[];
  readonly links: CaptureEvidenceLink[];
  readonly followups: CaptureEvidenceFollowup[];
  safe_code: string | null;
  needs_evidence: boolean;
  retryable: boolean;
  unsupported: boolean;
  conflict: boolean;
  historical_only: boolean;
  explicit_no_movement: boolean;
  zero_fact: boolean;
};

const SAFE_ID = /^[A-Za-z0-9_][A-Za-z0-9_.:/-]{0,199}(?![\s\S])/;
const FUTURE_WATCH_DELAY_MS = 15 * 60 * 1000;
const MAX_RESULT_EVENTS = 100;
const MAX_RESULT_OBSERVATIONS = 500;
const MAX_RESULT_LINKS = 500;
const MAX_RESULT_FOLLOWUPS = 100;

function newState(): EvidenceState {
  return {
    events: new Map(),
    observations: [],
    links: [],
    followups: [],
    safe_code: null,
    needs_evidence: false,
    retryable: false,
    unsupported: false,
    conflict: false,
    historical_only: false,
    explicit_no_movement: false,
    zero_fact: false,
  };
}

function validId(value: unknown): value is string {
  return typeof value === "string" && SAFE_ID.test(value);
}

function amountString(value: unknown): string | null {
  return typeof value === "number" && Number.isSafeInteger(value) ? String(value) : null;
}

function currencyCode(value: unknown): string | null {
  return typeof value === "string" && /^[a-zA-Z]{3}(?![\s\S])/.test(value) ? value.toUpperCase() : null;
}

function timestampFromSeconds(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return null;
  const date = new Date(value * 1000);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

const SOURCE_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

function sourceTimestamp(value: unknown): string | null {
  return typeof value === "string" && SOURCE_TIMESTAMP_PATTERN.test(value) && Number.isFinite(Date.parse(value))
    ? value
    : null;
}

function parseCutover(value: string | null): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})(?![\s\S])/.test(value) || !Number.isFinite(Date.parse(value))) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function addMinor(left: number, right: number): number | null {
  const sum = left + right;
  return Number.isSafeInteger(sum) ? sum : null;
}

function absoluteMinor(value: number): number {
  return Math.abs(value);
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function setCode(state: EvidenceState, safeCode: string): void {
  state.safe_code ??= safeCode;
}

function scopeFor(input: CaptureEvidenceInput, state: EvidenceState): EvidenceScope | null {
  const cutover = parseCutover(input.forward_after);
  if (!validId(input.account_id) || typeof input.livemode !== "boolean" || cutover === null) {
    state.needs_evidence = true;
    setCode(state, "verified_capture_scope_missing");
    return null;
  }

  let deliveryAccount: string | null = null;
  if (input.kind === "provider_event") {
    if (
      !validId(input.event.id) || typeof input.event.type !== "string" ||
      typeof input.event.created !== "number" || !Number.isSafeInteger(input.event.created) ||
      input.event.livemode !== input.livemode
    ) {
      state.needs_evidence = true;
      setCode(state, "signed_provider_event_scope_invalid");
      return null;
    }
    deliveryAccount = input.event.account_id;
    const appFeeEvents = new Set([
      "application_fee.created", "application_fee.refunded", "application_fee.refund.updated",
    ]);
    if (deliveryAccount !== null && deliveryAccount !== input.account_id && !appFeeEvents.has(input.event.type)) {
      state.needs_evidence = true;
      setCode(state, "signed_delivery_account_unbound");
      return null;
    }
    if (input.event.application_fee_id !== null && (
      input.event.type !== "application_fee.refund.updated" ||
      input.event.object_kind !== "application_fee_refund" ||
      !/^fee_[A-Za-z0-9]{1,120}$/.test(input.event.application_fee_id)
    )) {
      state.needs_evidence = true;
      setCode(state, "signed_application_fee_reference_invalid");
      return null;
    }
  }
  return {
    account_id: input.account_id,
    livemode: input.livemode,
    forward_after: cutover,
    delivery_account_id: deliveryAccount,
  };
}

function amountMoney(currency: string, amount: number, config: CurrencyExponentConfig): Money {
  return moneyFromMinorUnits(currency, String(amount), config);
}

function addObservation(
  state: EvidenceState,
  scope: EvidenceScope,
  observation: Pick<CaptureEvidenceObservation, "kind" | "object_kind" | "object_id" | "occurred_at" | "status" | "amount_minor" | "currency_code" | "proof">,
): void {
  const candidate: CaptureEvidenceObservation = {
    ...observation,
    provider: "stripe",
    account_id: scope.account_id,
    livemode: scope.livemode,
  };
  if (state.observations.some((item) => JSON.stringify(item) === JSON.stringify(candidate))) return;
  if (state.observations.length >= MAX_RESULT_OBSERVATIONS) {
    state.needs_evidence = true;
    setCode(state, "provider_evidence_result_bounded");
    return;
  }
  state.observations.push(candidate);
}

function addLink(
  state: EvidenceState,
  scope: EvidenceScope,
  link: CaptureEvidenceLinkFields & { readonly application_fee_context?: CaptureApplicationFeeContext },
): void {
  const candidate = {
    ...link,
    provider: "stripe",
    account_id: scope.account_id,
    livemode: scope.livemode,
  } as CaptureEvidenceLink;
  if (state.links.some((item) => JSON.stringify(item) === JSON.stringify(candidate))) return;
  if (state.links.length >= MAX_RESULT_LINKS) {
    state.needs_evidence = true;
    setCode(state, "provider_evidence_result_bounded");
    return;
  }
  state.links.push(candidate);
}

function ensureComplete(state: EvidenceState, complete: boolean, safeCode = "provider_collection_incomplete"): void {
  if (!complete) {
    state.needs_evidence = true;
    setCode(state, safeCode);
  }
}

function addFollowup(
  state: EvidenceState,
  scope: EvidenceScope,
  operationKind: "refund" | "dispute",
  operationId: string,
  status: string | null,
  collectionComplete: boolean,
  movementIds: readonly string[],
  now: Date,
  safeCode: string,
  terminal = false,
): void {
  if (state.followups.length >= MAX_RESULT_FOLLOWUPS) {
    state.needs_evidence = true;
    setCode(state, "provider_evidence_result_bounded");
    return;
  }
  const kind: CaptureEvidenceFutureFollowupKind = operationKind === "refund"
    ? "refund_movement_watch"
    : "dispute_movement_watch";
  const stableIdentity = `${scope.account_id}|${scope.livemode ? "live" : "test"}|${kind}|${operationKind}|${operationId}`;
  const sortedMovementIds = [...new Set(movementIds)].sort();
  const movementDigest = sha256(sortedMovementIds.join("\n"));
  const nextAttempt = new Date(now.getTime() + FUTURE_WATCH_DELAY_MS);
  const candidate: CaptureEvidenceFollowup = {
    followup_id: `watch_${sha256(stableIdentity).slice(0, 40)}`,
      kind,
    provider: "stripe",
    account_id: scope.account_id,
    livemode: scope.livemode,
    operation_kind: operationKind,
    operation_id: operationId,
    next_attempt_at: nextAttempt.toISOString(),
    terminal,
    collection_complete: collectionComplete,
    safe_code: safeCode,
    proof: observationProof({
      provider_object_kind: operationKind,
      provider_object_id: operationId,
      provider_status: status,
      observed_at: now.toISOString(),
      collection_kind: operationKind === "refund" ? "refund_balance_transaction" : "dispute_balance_transactions",
      collection_count: sortedMovementIds.length,
      movement_ids: sortedMovementIds.slice(0, 20),
      movement_ids_digest: movementDigest,
      movement_ids_truncated: sortedMovementIds.length > 20,
    }),
  };
  const priorIndex = state.followups.findIndex((item) => item.followup_id === candidate.followup_id);
  if (priorIndex >= 0) {
    const prior = state.followups[priorIndex];
    if (candidate.terminal && candidate.collection_complete && (!prior.terminal || !prior.collection_complete)) {
      state.followups[priorIndex] = candidate;
    } else if (
      prior.proof.movement_ids_digest !== candidate.proof.movement_ids_digest ||
      prior.proof.provider_status !== candidate.proof.provider_status
    ) {
      state.needs_evidence = true;
      setCode(state, "future_watch_evidence_conflict");
    }
    return;
  }
  state.followups.push(candidate);
}

function result(state: EvidenceState): CaptureEvidenceResult {
  let outcome: CaptureEvidenceOutcome;
  if (state.conflict) outcome = "conflict";
  else if (state.retryable) outcome = "retryable_failure";
  else if (state.needs_evidence) outcome = "needs_evidence";
  else if (state.unsupported) outcome = "unsupported";
  else if (state.zero_fact) outcome = "zero_fact";
  else if (state.events.size > 0) outcome = "ingested";
  else if (state.historical_only) outcome = "needs_review";
  else if (state.explicit_no_movement) outcome = "no_movement";
  else outcome = "needs_evidence";

  const events = [...state.events.values()].sort((left, right) =>
    left.event_key < right.event_key ? -1 : left.event_key > right.event_key ? 1 : 0,
  );
  return {
    outcome,
    events,
    observations: state.observations,
    links: state.links,
    followups: state.followups,
    safe_code: state.safe_code,
    proof: {
      event_count: events.length,
      observation_count: state.observations.length,
      link_count: state.links.length,
      followup_count: state.followups.length,
      collection_complete: !state.needs_evidence && !state.retryable,
    },
  };
}

function refId(value: unknown): string | null {
  if (typeof value === "string") return validId(value) ? value : null;
  if (value && typeof value === "object" && !Array.isArray(value) && "id" in value) {
    const id = (value as { id?: unknown }).id;
    return validId(id) ? id : null;
  }
  return null;
}

function addContextAlias(
  state: EvidenceState,
  scope: EvidenceScope,
  leftKind: string,
  leftId: string,
  rightKind: string,
  rightId: string,
  kind: CaptureEvidenceLinkFields["kind"] = "contextual_reference",
  appFeeContext?: CaptureApplicationFeeContext,
): void {
  addLink(state, scope, {
    kind,
    left_kind: leftKind,
    left_id: leftId,
    right_kind: rightKind,
    right_id: rightId,
    identity_equivalent: kind === "provider_alias",
    ...(appFeeContext ? { application_fee_context: appFeeContext } : {}),
  });
}

const SQL_PROOF_KEYS = new Set([
  "account_id", "amount_minor", "application_fee_id", "balance_transaction_id", "charge_id",
  "collection_count", "collection_kind", "connected_account_id", "connected_charge_id", "currency_code", "dispute_id",
  "event_id", "invoice_id", "managed_payer_account_id", "movement_ids", "movement_ids_digest",
  "movement_ids_truncated", "observed_at", "originating_transaction_id", "provider_object_id",
  "provider_object_kind", "provider_status", "refund_id", "source_candidate", "source_created_at_present",
  "status", "stripe_checkout_session_id", "stripe_invoice_id", "stripe_payment_intent_id", "stripe_transfer_id",
  "transfer_id", "verified", "verification_code",
]);

const SQL_PROOF_KEY_ALIASES: Readonly<Record<string, string>> = {
  balance_transaction_count: "collection_count",
  balance_transaction_type: "provider_status",
  checkout_session_id: "provider_object_id",
  latest_invoice_id: "invoice_id",
  managed_payer_verified: "verified",
  movement_type: "provider_status",
  operation_id: "provider_object_id",
  payment_intent_id: "provider_object_id",
  payment_object_id: "provider_object_id",
  payment_object_kind: "provider_object_kind",
  payout_id: "provider_object_id",
  platform_account_verified: "verified",
  related_object_id: "provider_object_id",
  related_object_kind: "provider_object_kind",
  session_status: "provider_status",
};

function observationProof(details: Readonly<Record<string, CaptureEvidenceJson>>): CaptureEvidenceProof {
  const normalized: Record<string, CaptureEvidenceJson> = {};
  for (const [inputKey, value] of Object.entries(details)) {
    const key = SQL_PROOF_KEY_ALIASES[inputKey] ?? inputKey;
    if (!SQL_PROOF_KEYS.has(key)) continue;
    if (key === "movement_ids") {
      if (!Array.isArray(value)) continue;
      normalized[key] = value.filter((item): item is string => typeof item === "string" && validId(item)).slice(0, 20);
    } else if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      normalized[key] = value;
    }
  }
  return normalized;
}

function normalizedObservationKind(kind: string): CaptureEvidenceObservationKind {
  if (kind === "invoice_payment" || kind === "invoice_discount" || kind === "invoice_tax" || kind === "invoice_shipping") {
    return kind;
  }
  if (kind === "payment_intent") return "payment_lifecycle";
  if (kind === "refund") return "refund_lifecycle";
  if (kind === "dispute") return "dispute_lifecycle";
  if (kind === "payout") return "payout_lifecycle";
  if (kind === "transfer") return "transfer_lifecycle";
  return "provider_evidence";
}

function actualFeeComponents(
  transaction: Stripe.BalanceTransaction,
  currency: string,
  sourceId: string,
  config: CurrencyExponentConfig,
): CaptureProcessorComponentInput[] {
  const details = Array.isArray(transaction.fee_details) ? transaction.fee_details : [];
  const normalizedDetails = details.map((detail) => {
    const detailCurrency = currencyCode(detail.currency);
    const detailAmount = amountString(detail.amount);
    const typeToken = typeof detail.type === "string" && /^[A-Za-z0-9_.:-]{1,50}$/.test(detail.type)
      ? detail.type
      : "unknown_type";
    if (detailCurrency === null || detailAmount === null) return null;
    return {
      typeToken,
      detailCurrency,
      detailAmount,
    };
  });

  if (details.length > 0 && normalizedDetails.every((detail) => detail !== null)) {
    const sortedDetails = (normalizedDetails as NonNullable<(typeof normalizedDetails)[number]>[]).sort((left, right) => {
      const byType = left.typeToken < right.typeToken ? -1 : left.typeToken > right.typeToken ? 1 : 0;
      if (byType !== 0) return byType;
      const byCurrency = left.detailCurrency < right.detailCurrency ? -1 : left.detailCurrency > right.detailCurrency ? 1 : 0;
      if (byCurrency !== 0) return byCurrency;
      const leftAmount = BigInt(left.detailAmount);
      const rightAmount = BigInt(right.detailAmount);
      return leftAmount < rightAmount ? -1 : leftAmount > rightAmount ? 1 : 0;
    });
    return sortedDetails.map((detail, index) => ({
      component_id: `fee:${String(index).padStart(3, "0")}:${detail.typeToken}`,
      kind: "fee",
      amount_minor: moneyFromMinorUnits(detail.detailCurrency, detail.detailAmount, config),
      currency_code: detail.detailCurrency,
      provider_balance_transaction_id: sourceId,
      basis: "actual",
    }));
  }
  const fee = amountString((transaction as Stripe.BalanceTransaction & { fee?: unknown }).fee);
  if (fee === null) {
    return [{
      component_id: "fee:unknown",
      kind: "fee",
      amount_minor: null,
      currency_code: currency,
      provider_balance_transaction_id: sourceId,
      basis: "unknown",
    }];
  }
  return [{
    component_id: "fee:balance_transaction",
    kind: "fee",
    amount_minor: moneyFromMinorUnits(currency, fee, config),
    currency_code: currency,
    provider_balance_transaction_id: sourceId,
    basis: "actual",
  }];
}

function transactionCurrencyIsConsistent(transaction: Stripe.BalanceTransaction): boolean {
  return Number.isSafeInteger(transaction.amount) && Number.isSafeInteger(transaction.net) &&
    Number.isSafeInteger(transaction.fee) && transaction.net === transaction.amount - transaction.fee;
}

function movementType(
  family: MovementFamily,
  transaction: Stripe.BalanceTransaction,
  relatedObject: { readonly kind: string; readonly id: string },
): CaptureMovementEventType | null {
  const amount = transaction.amount;
  const net = transaction.net;
  if (family === "payment") {
    if (["charge", "payment"].includes(transaction.type) && amount > 0) return "processor.payment_received";
    if (amount === 0 && net < 0) return "processor.fee_disbursed";
    if (amount === 0 && net > 0) return "processor.fee_refunded";
  }
  if (family === "refund") {
    if (["refund", "payment_refund", "payment_failure_refund"].includes(transaction.type) && amount < 0) return "processor.refund_disbursed";
    if (amount === 0 && net < 0) return "processor.fee_disbursed";
    if (amount === 0 && net > 0) return "processor.fee_refunded";
  }
  if (family === "dispute") {
    if (amount < 0) return "processor.dispute_withdrawal";
    if (amount > 0) return "processor.dispute_reinstatement";
    if (net < 0) return "processor.fee_disbursed";
    if (net > 0) return "processor.fee_refunded";
  }
  if (family === "transfer") {
    if (relatedObject.kind === "transfer_reversal" && amount > 0) return "processor.transfer_reversed";
    if (["transfer", "transfer_refund"].includes(transaction.type) && amount < 0) return "processor.transfer_sent";
    if (["transfer", "transfer_refund"].includes(transaction.type) && amount > 0) return "processor.transfer_reversed";
  }
  if (family === "payout") {
    if (transaction.type === "payout" && amount < 0) return "processor.bank_payout";
    if (["payout_failure", "payout_cancel"].includes(transaction.type) && amount > 0) return "processor.bank_payout_return";
  }
  if (family === "application_fee") {
    if (transaction.type === "application_fee" && amount > 0) return "processor.application_fee_received";
    if (transaction.type === "application_fee_refund" && amount < 0) return "processor.application_fee_refunded";
  }
  return null;
}

interface EvidenceContext {
  readonly input: CaptureEvidenceInput;
  readonly deps: CaptureEvidenceDependencies;
  readonly reader: ReturnType<typeof createCaptureProviderReader>;
  readonly scope: EvidenceScope;
  readonly state: EvidenceState;
  readonly moneyConfig: CurrencyExponentConfig;
  readonly now: Date;
}

function addSourceBinding(context: EvidenceContext, movementId: string): void {
  if (context.input.kind !== "source") return;
  addLink(context.state, context.scope, {
    kind: "source_binding",
    left_kind: context.input.source_kind,
    left_id: context.input.source_id,
    right_kind: "balance_transaction",
    right_id: movementId,
    identity_equivalent: false,
  });
}

function addBalanceMovement(
  context: EvidenceContext,
  transaction: Stripe.BalanceTransaction,
  family: MovementFamily,
  relatedObject: { readonly kind: string; readonly id: string },
  applicationFeeContext?: CaptureApplicationFeeContext,
): boolean {
  const { state, scope, moneyConfig } = context;
  const id = transaction && validId(transaction.id) ? transaction.id : null;
  const currency = currencyCode(transaction?.currency);
  const occurredAt = timestampFromSeconds(transaction?.created);
  const amount = amountString(transaction?.amount);
  const net = amountString(transaction?.net);
  if (!id || !currency || !occurredAt || amount === null || net === null || !transactionCurrencyIsConsistent(transaction)) {
    state.needs_evidence = true;
    setCode(state, "provider_balance_transaction_invalid");
    return false;
  }

  const eventType = movementType(family, transaction, relatedObject);
  if (!eventType) {
    state.unsupported = true;
    setCode(state, "provider_movement_type_unsupported");
    addObservation(state, scope, {
      kind: "provider_evidence",
      object_kind: "balance_transaction",
      object_id: id,
      occurred_at: occurredAt,
      status: transaction.type,
      amount_minor: amount,
      currency_code: currency,
      proof: observationProof({
        related_object_kind: relatedObject.kind,
        related_object_id: relatedObject.id,
        balance_transaction_type: transaction.type,
      }),
    });
    return false;
  }

  addObservation(state, scope, {
    kind: "provider_evidence",
    object_kind: "balance_transaction",
    object_id: id,
    occurred_at: occurredAt,
    status: transaction.status ?? null,
    amount_minor: amount,
    currency_code: currency,
    proof: observationProof({
      movement_type: transaction.type,
      related_object_kind: relatedObject.kind,
      related_object_id: relatedObject.id,
      net_minor: net,
      fee_minor: amountString(transaction.fee),
    }),
  });
  addContextAlias(
    state,
    scope,
    relatedObject.kind,
    relatedObject.id,
    "balance_transaction",
    id,
    applicationFeeContext ? "source_binding" : "contextual_reference",
    applicationFeeContext,
  );
  addSourceBinding(context, id);

  const movementDate = new Date(occurredAt);
  if (movementDate < scope.forward_after) {
    state.historical_only = true;
    addObservation(state, scope, {
      kind: "historical_movement",
      object_kind: "balance_transaction",
      object_id: id,
      occurred_at: occurredAt,
      status: "pre_cutover",
      amount_minor: amount,
      currency_code: currency,
      proof: observationProof({
        balance_transaction_type: transaction.type,
        related_object_kind: relatedObject.kind,
        related_object_id: relatedObject.id,
      }),
    });
    return false;
  }

  const principalMinor = transaction.amount;
  const netMinor = transaction.net;
  const grossMinor = absoluteMinor(principalMinor !== 0 ? principalMinor : netMinor);
  const principal: CaptureProcessorComponentInput = {
    component_id: "principal:balance_transaction",
    kind: "principal",
    amount_minor: amountMoney(currency, principalMinor, moneyConfig),
    currency_code: currency,
    provider_balance_transaction_id: id,
    basis: "actual",
  };
  const netComponent: CaptureProcessorComponentInput = {
    component_id: "net:balance_transaction",
    kind: "net",
    amount_minor: amountMoney(currency, netMinor, moneyConfig),
    currency_code: currency,
    provider_balance_transaction_id: id,
    basis: "actual",
  };
  const components = [principal, ...actualFeeComponents(transaction, currency, id, moneyConfig), netComponent];
  const input: CaptureEventInputV2 = {
    schema_version: 2,
    event_key: `stripe:${scope.account_id}:${scope.livemode ? "live" : "test"}:balance_transaction:${id}`,
    event_type: eventType,
    occurred_at: occurredAt,
    source: {
      provider: "stripe",
      account_id: scope.account_id,
      livemode: scope.livemode,
      record_kind: "balance_transaction",
      record_id: id,
      references: { balance_transaction_id: id },
    },
    transaction: {
      currency_code: currency,
      gross_amount_minor: amountMoney(currency, grossMinor, moneyConfig),
      processing_fee_minor: null,
      fee_basis: "componentized",
    },
    allocations: [{ allocation_type: "other", amount_minor: amountMoney(currency, grossMinor, moneyConfig) }],
    processor_components: components,
  };

  let serialized: SerializedCaptureEventV2;
  try {
    serialized = serializeCaptureEventV2(input, moneyConfig);
  } catch {
    state.needs_evidence = true;
    setCode(state, "provider_movement_components_invalid");
    return false;
  }

  const prior = state.events.get(serialized.event_key);
  if (prior) {
    if (JSON.stringify(prior) !== JSON.stringify(serialized)) {
      state.conflict = true;
      setCode(state, "canonical_movement_conflict");
      return false;
    }
  } else if (state.events.size >= MAX_RESULT_EVENTS) {
    state.needs_evidence = true;
    setCode(state, "provider_evidence_result_bounded");
    return false;
  } else {
    state.events.set(serialized.event_key, serialized);
  }
  return true;
}

function resolveBalanceTransaction(
  context: EvidenceContext,
  value: string | Stripe.BalanceTransaction | null,
): Promise<Stripe.BalanceTransaction | null> {
  if (value === null) return Promise.resolve(null);
  if (typeof value !== "string") return Promise.resolve(value);
  return context.reader.retrieveBalanceTransaction(value);
}

function isLive(value: { readonly livemode?: unknown }, scope: EvidenceScope): boolean {
  return value.livemode === scope.livemode;
}

function addProviderObjectObservation(
  context: EvidenceContext,
  kind: string,
  id: string,
  occurredAt: string | null,
  status: string | null,
  amount: string | null,
  currency: string | null,
  proof: Readonly<Record<string, CaptureEvidenceJson>> = {},
): void {
  addObservation(context.state, context.scope, {
    kind: normalizedObservationKind(kind),
    object_kind: kind,
    object_id: id,
    occurred_at: occurredAt,
    status,
    amount_minor: amount,
    currency_code: currency,
    proof: observationProof(proof),
  });
}

function collectionObservation(
  context: EvidenceContext,
  kind: string,
  id: string,
  count: number,
  complete: boolean,
): void {
  addProviderObjectObservation(context, kind, id, null, complete ? "complete" : "incomplete", null, null, {
    collection_count: count,
    collection_kind: kind,
    collection_complete: complete,
  });
}

async function getRefundBalanceTransaction(
  context: EvidenceContext,
  refund: Stripe.Refund,
): Promise<Stripe.BalanceTransaction | null> {
  const balanceTransaction = (refund as Stripe.Refund & {
    readonly balance_transaction?: Stripe.Refund["balance_transaction"];
  }).balance_transaction;
  if (balanceTransaction === undefined) return null;
  return resolveBalanceTransaction(context, balanceTransaction);
}

function refundLifecycleProof(
  context: EvidenceContext,
  refund: Stripe.Refund,
  movementIds: readonly string[],
): CaptureEvidenceProof {
  const sortedMovementIds = [...new Set(movementIds)].sort();
  return observationProof({
    provider_object_kind: "refund",
    provider_object_id: refund.id,
    provider_status: typeof refund.status === "string" ? refund.status : null,
    observed_at: context.now.toISOString(),
    collection_kind: "refund_balance_transaction",
    collection_count: sortedMovementIds.length,
    movement_ids: sortedMovementIds.slice(0, 20),
    movement_ids_digest: sha256(sortedMovementIds.join("\n")),
    movement_ids_truncated: sortedMovementIds.length > 20,
  });
}

function observeRefundLifecycle(
  context: EvidenceContext,
  refund: Stripe.Refund,
  movementIds: readonly string[],
): void {
  const status = typeof refund.status === "string" ? refund.status : null;
  addProviderObjectObservation(
    context,
    "refund",
    refund.id,
    timestampFromSeconds(refund.created),
    status,
    amountString(refund.amount),
    currencyCode(refund.currency),
    refundLifecycleProof(context, refund, movementIds),
  );
}

function observeRefundBalanceTransaction(
  context: EvidenceContext,
  refund: Stripe.Refund,
  transaction: Stripe.BalanceTransaction,
): boolean {
  const occurredAt = timestampFromSeconds(transaction.created);
  const amount = amountString(transaction.amount);
  const currency = currencyCode(transaction.currency);
  if (!validId(transaction.id) || !occurredAt || amount === null || !currency) {
    context.state.needs_evidence = true;
    setCode(context.state, "refund_balance_transaction_invalid");
    return false;
  }
  addProviderObjectObservation(
    context,
    "balance_transaction",
    transaction.id,
    occurredAt,
    transaction.status ?? null,
    amount,
    currency,
    {
      balance_transaction_id: transaction.id,
      balance_transaction_type: transaction.type,
      refund_id: refund.id,
    },
  );
  addContextAlias(context.state, context.scope, "refund", refund.id, "balance_transaction", transaction.id, "contextual_reference");
  return true;
}

async function processRefundRecord(context: EvidenceContext, refund: Stripe.Refund): Promise<void> {
  const { state, scope, now } = context;
  if (!validId(refund.id)) {
    state.needs_evidence = true;
    setCode(state, "refund_scope_or_identity_invalid");
    return;
  }

  const chargeId = refId(refund.charge);
  const currency = currencyCode(refund.currency);
  const refundAmount = amountString(refund.amount);
  if (chargeId) addContextAlias(state, scope, "refund", refund.id, "charge", chargeId, "contextual_reference");

  const balanceTransactionReference = (refund as Stripe.Refund & {
    readonly balance_transaction?: Stripe.Refund["balance_transaction"];
  }).balance_transaction;
  const balanceTransactionReferencePresent = balanceTransactionReference !== undefined;
  const balanceTransactionReferenceId = refId(balanceTransactionReference ?? null);
  const failureBalanceTransactionReference = refund.failure_balance_transaction;
  const failureBalanceTransactionId = refId(failureBalanceTransactionReference);

  if (refund.status === "succeeded") {
    const transaction = await getRefundBalanceTransaction(context, refund);
    observeRefundLifecycle(context, refund, transaction?.id ? [transaction.id] : balanceTransactionReferenceId ? [balanceTransactionReferenceId] : []);
    if (!transaction || refundAmount === null || !currency || transaction.amount !== -refund.amount || currencyCode(transaction.currency) !== currency) {
      state.needs_evidence = true;
      setCode(state, "successful_refund_movement_missing");
      if (context.input.kind === "future_watch" && context.input.operation_kind === "refund" && context.input.operation_id === refund.id) {
        addFollowup(state, scope, "refund", refund.id, refund.status, false, [], now, "refund_pending_future_movement", true);
      }
      return;
    }
    addBalanceMovement(context, transaction, "refund", { kind: "refund", id: refund.id });
    if (context.input.kind === "future_watch" && context.input.operation_kind === "refund" && context.input.operation_id === refund.id) {
      addFollowup(state, scope, "refund", refund.id, refund.status, true, [transaction.id], now, "refund_pending_future_movement", true);
    }
    return;
  }

  if (refund.status === "pending" || refund.status === "requires_action") {
    const transaction = await getRefundBalanceTransaction(context, refund);
    const movementIds = transaction?.id
      ? [transaction.id]
      : balanceTransactionReferenceId
        ? [balanceTransactionReferenceId]
        : [];
    observeRefundLifecycle(context, refund, movementIds);
    if (!balanceTransactionReferencePresent) {
      state.needs_evidence = true;
      setCode(state, "refund_balance_transaction_reference_missing");
      addFollowup(state, scope, "refund", refund.id, refund.status, false, movementIds, now, "refund_pending_future_movement");
      return;
    }
    if (transaction) {
      if (refundAmount === null || transaction.amount !== -refund.amount || currencyCode(transaction.currency) !== currency) {
        state.needs_evidence = true;
        setCode(state, "pending_refund_movement_conflict");
        observeRefundBalanceTransaction(context, refund, transaction);
        addFollowup(state, scope, "refund", refund.id, refund.status, false, movementIds, now, "refund_pending_future_movement");
        return;
      }
      observeRefundBalanceTransaction(context, refund, transaction);
      state.needs_evidence = true;
      setCode(state, "pending_refund_balance_transaction_unsettled");
      addFollowup(state, scope, "refund", refund.id, refund.status, true, movementIds, now, "refund_pending_future_movement");
      return;
    }
    if (balanceTransactionReference !== null) {
      state.needs_evidence = true;
      setCode(state, "refund_balance_transaction_unresolved");
      addFollowup(state, scope, "refund", refund.id, refund.status, false, movementIds, now, "refund_pending_future_movement");
      return;
    }
    addFollowup(state, scope, "refund", refund.id, refund.status, true, [], now, "refund_pending_future_movement");
    state.explicit_no_movement = true;
    return;
  }

  if (refund.status === "failed" || refund.status === "canceled") {
    const transaction = await getRefundBalanceTransaction(context, refund);
    const failureTransaction = failureBalanceTransactionReference == null
      ? null
      : await resolveBalanceTransaction(context, failureBalanceTransactionReference);
    const movementIds = [transaction?.id ?? balanceTransactionReferenceId, failureTransaction?.id ?? failureBalanceTransactionId]
      .filter((id): id is string => id !== null && id !== undefined);
    observeRefundLifecycle(context, refund, movementIds);
    if (transaction) observeRefundBalanceTransaction(context, refund, transaction);
    if (failureTransaction) observeRefundBalanceTransaction(context, refund, failureTransaction);
    if (!balanceTransactionReferencePresent || refund.failure_balance_transaction === undefined) {
      state.needs_evidence = true;
      setCode(state, "refund_terminal_movement_references_incomplete");
      return;
    }
    if (balanceTransactionReference !== null || failureBalanceTransactionReference != null) {
      state.needs_evidence = true;
      setCode(state, "terminal_refund_has_unexpected_movement");
      if (context.input.kind === "future_watch" && context.input.operation_kind === "refund" && context.input.operation_id === refund.id) {
        addFollowup(state, scope, "refund", refund.id, refund.status, false, [], now, "refund_pending_future_movement", true);
      }
      return;
    }
    state.explicit_no_movement = true;
    if (context.input.kind === "future_watch" && context.input.operation_kind === "refund" && context.input.operation_id === refund.id) {
      addFollowup(state, scope, "refund", refund.id, refund.status, true, [], now, "refund_pending_future_movement", true);
    }
    return;
  }

  observeRefundLifecycle(context, refund, [balanceTransactionReferenceId, failureBalanceTransactionId]
    .filter((id): id is string => id !== null));
  state.needs_evidence = true;
  setCode(state, "refund_status_unrecognized");
}

async function processRefundCollectionForCharge(context: EvidenceContext, chargeId: string): Promise<void> {
  const refunds = await context.reader.listRefundsForCharge(chargeId);
  ensureComplete(context.state, refunds.complete);
  collectionObservation(context, "refund_collection", chargeId, refunds.items.length, refunds.complete);
  for (const refund of refunds.items) await processRefundRecord(context, refund);
}

function addInvoicePaymentObservation(context: EvidenceContext, invoicePayment: Stripe.InvoicePayment): void {
  const invoiceId = refId(invoicePayment.invoice);
  const paymentId = invoicePayment.payment.type === "payment_intent"
    ? refId(invoicePayment.payment.payment_intent)
    : invoicePayment.payment.type === "charge"
      ? refId(invoicePayment.payment.charge)
      : refId(invoicePayment.payment.payment_record);
  addProviderObjectObservation(
    context,
    "invoice_payment",
    invoicePayment.id,
    timestampFromSeconds(invoicePayment.status_transitions.paid_at ?? invoicePayment.created),
    invoicePayment.status,
    amountString(invoicePayment.amount_paid),
    currencyCode(invoicePayment.currency),
    { invoice_id: invoiceId, payment_object_id: paymentId, payment_object_kind: invoicePayment.payment.type },
  );
  if (invoiceId) addContextAlias(context.state, context.scope, "invoice_payment", invoicePayment.id, "invoice", invoiceId, "contextual_reference");
  if (paymentId) {
    const kind = invoicePayment.payment.type === "payment_intent" ? "payment_intent" :
      invoicePayment.payment.type === "charge" ? "charge" : "payment_record";
    addContextAlias(context.state, context.scope, "invoice_payment", invoicePayment.id, kind, paymentId, "contextual_reference");
  }
}

async function processCharge(context: EvidenceContext, charge: Stripe.Charge, expected: {
  readonly currency?: string | null;
  readonly amount?: number | null;
  readonly payment_intent_id?: string | null;
  readonly invoice_id?: string | null;
  readonly checkout_session_id?: string | null;
} = {}): Promise<void> {
  const { state, scope } = context;
  if (!validId(charge.id) || !isLive(charge, scope)) {
    state.needs_evidence = true;
    setCode(state, "charge_scope_or_identity_invalid");
    return;
  }

  const chargeCurrency = currencyCode(charge.currency);
  const chargeAmount = amountString(charge.amount_captured);
  addProviderObjectObservation(
    context,
    "charge",
    charge.id,
    timestampFromSeconds(charge.created),
    charge.paid ? "paid" : charge.status ?? "unpaid",
    chargeAmount,
    chargeCurrency,
    {
      captured: charge.captured,
      payment_intent_id: refId(charge.payment_intent),
      balance_transaction_id: refId(charge.balance_transaction),
    },
  );
  if (expected.payment_intent_id) addContextAlias(state, scope, "charge", charge.id, "payment_intent", expected.payment_intent_id, "contextual_reference");
  if (expected.invoice_id) addContextAlias(state, scope, "charge", charge.id, "invoice", expected.invoice_id, "contextual_reference");
  if (expected.checkout_session_id) addContextAlias(state, scope, "charge", charge.id, "checkout_session", expected.checkout_session_id, "contextual_reference");

  if (charge.paid && charge.captured) {
    const transaction = await resolveBalanceTransaction(context, charge.balance_transaction);
    if (!transaction) {
      state.needs_evidence = true;
      setCode(state, "captured_charge_movement_missing");
    } else if (
      transactionCurrencyIsConsistent(transaction) === false ||
      transaction.amount !== charge.amount_captured ||
      !chargeCurrency || currencyCode(transaction.currency) !== chargeCurrency ||
      (expected.currency && currencyCode(expected.currency) !== chargeCurrency) ||
      (expected.amount !== undefined && expected.amount !== null && expected.amount !== charge.amount_captured)
    ) {
      state.needs_evidence = true;
      setCode(state, "charge_balance_transaction_mismatch");
    } else {
      addBalanceMovement(context, transaction, "payment", { kind: "charge", id: charge.id });
      addContextAlias(state, scope, "charge", charge.id, "balance_transaction", transaction.id, "contextual_reference");
    }
    await processRefundCollectionForCharge(context, charge.id);
    await processDisputesForCharge(context, charge.id);

    const applicationFeeId = refId(charge.application_fee);
    if (applicationFeeId) await processApplicationFee(context, applicationFeeId);
  } else if (charge.status === "succeeded" || charge.paid) {
    state.needs_evidence = true;
    setCode(state, "charge_cash_state_incomplete");
  }
}

async function processPaymentIntent(context: EvidenceContext, paymentIntentId: string, expected: {
  readonly currency?: string | null;
  readonly amount?: number | null;
  readonly invoice_id?: string | null;
  readonly checkout_session_id?: string | null;
  readonly charge_id?: string | null;
} = {}): Promise<void> {
  const { reader, state, scope } = context;
  const paymentIntent = await reader.retrievePaymentIntent(paymentIntentId);
  if (!validId(paymentIntent.id) || paymentIntent.id !== paymentIntentId || !isLive(paymentIntent, scope)) {
    state.needs_evidence = true;
    setCode(state, "payment_intent_scope_or_identity_invalid");
    return;
  }

  const piCurrency = currencyCode(paymentIntent.currency);
  addProviderObjectObservation(
    context,
    "payment_intent",
    paymentIntent.id,
    timestampFromSeconds(paymentIntent.created),
    paymentIntent.status,
    amountString(paymentIntent.amount_received),
    piCurrency,
    {
      amount_received: amountString(paymentIntent.amount_received),
      amount_capturable: amountString(paymentIntent.amount_capturable),
    },
  );
  if (paymentIntent.capture_method !== "automatic" && paymentIntent.capture_method !== "automatic_async") {
    if (paymentIntent.capture_method === "manual") {
      state.unsupported = true;
      setCode(state, "payment_intent_manual_capture_unsupported");
    } else {
      state.needs_evidence = true;
      setCode(state, "payment_intent_capture_method_unverified");
    }
    return;
  }
  if (expected.invoice_id) addContextAlias(state, scope, "payment_intent", paymentIntent.id, "invoice", expected.invoice_id, "contextual_reference");
  if (expected.checkout_session_id) addContextAlias(state, scope, "payment_intent", paymentIntent.id, "checkout_session", expected.checkout_session_id, "contextual_reference");

  const invoicePayments = await reader.listInvoicePaymentsForPaymentIntent(paymentIntent.id);
  ensureComplete(state, invoicePayments.complete);
  collectionObservation(context, "invoice_payment_collection", paymentIntent.id, invoicePayments.items.length, invoicePayments.complete);
  if (invoicePayments.items.length > 1 || (expected.invoice_id && (
    invoicePayments.items.length !== 1 || refId(invoicePayments.items[0]?.invoice) !== expected.invoice_id
  ))) {
    state.unsupported = true;
    setCode(state, "customer_payment_not_one_to_one");
    return;
  }

  const charges = await reader.listChargesForPaymentIntent(paymentIntent.id);
  ensureComplete(state, charges.complete);
  collectionObservation(context, "charge_collection", paymentIntent.id, charges.items.length, charges.complete);
  for (const charge of charges.items) {
    if (!charge.paid || !charge.captured) {
      addProviderObjectObservation(
        context,
        "charge",
        charge.id,
        timestampFromSeconds(charge.created),
        charge.paid ? "paid_uncaptured" : charge.status ?? "unpaid",
        amountString(charge.amount_captured),
        currencyCode(charge.currency),
        { payment_intent_id: paymentIntent.id, captured: charge.captured, balance_transaction_id: refId(charge.balance_transaction) },
      );
    }
  }
  const captured = charges.items.filter((charge) => charge.paid && charge.captured);
  const capturedIds = new Set(captured.map((charge) => charge.id));
  if (capturedIds.size !== captured.length) {
    state.conflict = true;
    setCode(state, "provider_charge_identity_conflict");
    return;
  }

  if (captured.length > 1) {
    state.unsupported = true;
    setCode(state, "customer_payment_not_one_to_one");
    return;
  }

  if (captured.length === 1) {
    const charge = captured[0];
    if (expected.charge_id && charge.id !== expected.charge_id) {
      state.needs_evidence = true;
      setCode(state, "invoice_payment_charge_binding_invalid");
      return;
    }
    if (
      !piCurrency || currencyCode(charge.currency) !== piCurrency ||
      (expected.currency && currencyCode(expected.currency) !== piCurrency) ||
      (expected.amount !== undefined && expected.amount !== null && charge.amount_captured !== expected.amount) ||
      (paymentIntent.amount_received > 0 && paymentIntent.amount_received !== charge.amount_captured)
    ) {
      state.unsupported = true;
      setCode(state, "customer_payment_currency_or_amount_mismatch");
      return;
    }
    await processCharge(context, charge, {
      currency: expected.currency ?? piCurrency,
      amount: expected.amount ?? paymentIntent.amount_received,
      payment_intent_id: paymentIntent.id,
      invoice_id: expected.invoice_id,
      checkout_session_id: expected.checkout_session_id,
    });
    return;
  }

  if (paymentIntent.status === "canceled" && charges.complete) {
    state.needs_evidence = true;
    setCode(state, "payment_intent_canceled_without_movement");
    return;
  }
  if (paymentIntent.status === "succeeded" || paymentIntent.amount_received > 0) {
    state.needs_evidence = true;
    setCode(state, "successful_payment_intent_movement_missing");
    return;
  }
  state.needs_evidence = true;
  setCode(state, "payment_intent_not_terminal");
}

function sumInvoiceAmounts(
  values: readonly { readonly amount: number }[] | null | undefined,
): number | null | undefined {
  if (values === undefined || values === null) return values;
  let total = 0;
  for (const value of values) {
    if (!Number.isSafeInteger(value.amount)) return undefined;
    const next = addMinor(total, value.amount);
    if (next === null) return undefined;
    total = next;
  }
  return total;
}

function addInvoiceTotalObservations(
  context: EvidenceContext,
  invoice: Stripe.Invoice,
  currency: string | null,
  occurredAt: string | null,
): void {
  const totals = [
    { kind: "invoice_discount" as const, values: invoice.total_discount_amounts, collectionKind: "invoice_discount" },
    { kind: "invoice_tax" as const, values: invoice.total_taxes, collectionKind: "invoice_tax" },
  ];
  for (const total of totals) {
    if (!Array.isArray(total.values)) continue;
    const amount = sumInvoiceAmounts(total.values);
    if (amount === null || amount === undefined || !currency) {
      context.state.needs_evidence = true;
      setCode(context.state, "invoice_totals_incomplete");
      continue;
    }
    addObservation(context.state, context.scope, {
      kind: total.kind,
      object_kind: "invoice",
      object_id: invoice.id,
      occurred_at: occurredAt,
      status: "reported",
      amount_minor: amountString(amount),
      currency_code: currency,
      proof: observationProof({
        invoice_id: invoice.id,
        collection_count: total.values.length,
        collection_kind: total.collectionKind,
      }),
    });
  }
}

async function addZeroPaidInvoice(context: EvidenceContext, invoice: Stripe.Invoice): Promise<void> {
  const { state, scope, moneyConfig } = context;
  const currency = currencyCode(invoice.currency);
  const paidAt = timestampFromSeconds(invoice.status_transitions.paid_at);
  const discountTotal = sumInvoiceAmounts(invoice.total_discount_amounts);
  const taxTotal = sumInvoiceAmounts(invoice.total_taxes);
  if (
    !currency || !paidAt || discountTotal === undefined || taxTotal === undefined ||
    !Array.isArray(invoice.total_discount_amounts) || !Array.isArray(invoice.total_taxes)
  ) {
    state.needs_evidence = true;
    setCode(state, "zero_paid_invoice_details_incomplete");
    return;
  }
  addInvoiceTotalObservations(context, invoice, currency, paidAt);

  if (new Date(paidAt) < scope.forward_after) {
    state.historical_only = true;
    addProviderObjectObservation(context, "historical_zero_paid_invoice", invoice.id, paidAt, "pre_cutover", "0", currency, {
      invoice_id: invoice.id,
    });
    return;
  }

  const input: CaptureEventInputV2 = {
    schema_version: 2,
    event_key: `stripe:${scope.account_id}:${scope.livemode ? "live" : "test"}:zero_payment:${invoice.id}`,
    event_type: "processor.zero_payment",
    occurred_at: paidAt,
    source: {
      provider: "stripe",
      account_id: scope.account_id,
      livemode: scope.livemode,
      record_kind: "invoice",
      record_id: invoice.id,
      references: { invoice_id: invoice.id },
    },
    transaction: {
      invoice_id: invoice.id,
      currency_code: currency,
      gross_amount_minor: amountMoney(currency, 0, moneyConfig),
      ...(typeof discountTotal === "number" ? { discount_amount_minor: amountMoney(currency, discountTotal, moneyConfig) } : {}),
      ...(typeof taxTotal === "number" ? { tax_amount_minor: amountMoney(currency, taxTotal, moneyConfig) } : {}),
      processing_fee_minor: null,
      fee_basis: "unknown",
    },
    allocations: [],
    processor_components: [],
  };

  try {
    const serialized = serializeCaptureEventV2(input, moneyConfig);
    const prior = state.events.get(serialized.event_key);
    if (prior && JSON.stringify(prior) !== JSON.stringify(serialized)) {
      state.conflict = true;
      setCode(state, "zero_paid_invoice_conflict");
    } else {
      state.events.set(serialized.event_key, serialized);
      state.zero_fact = true;
      setCode(state, "zero_paid_invoice_verified");
    }
  } catch {
    state.needs_evidence = true;
    setCode(state, "zero_paid_invoice_serialization_failed");
  }
}

async function processInvoice(context: EvidenceContext, invoiceId: string, allowEmptyLifecycleMovement = false): Promise<void> {
  const { reader, state, scope } = context;
  if (!validId(invoiceId)) {
    state.needs_evidence = true;
    setCode(state, "invoice_reference_invalid");
    return;
  }
  const invoice = await reader.retrieveInvoice(invoiceId);
  if (!validId(invoice.id) || invoice.id !== invoiceId || !isLive(invoice, scope)) {
    state.needs_evidence = true;
    setCode(state, "invoice_scope_or_identity_invalid");
    return;
  }
  const invoiceCurrency = currencyCode(invoice.currency);
  const invoiceAmountPaid = amountString(invoice.amount_paid);
  addInvoiceTotalObservations(
    context,
    invoice,
    invoiceCurrency,
    timestampFromSeconds(invoice.status_transitions.paid_at ?? invoice.created),
  );
  addProviderObjectObservation(
    context,
    "invoice",
    invoice.id,
    timestampFromSeconds(invoice.status_transitions.paid_at ?? invoice.created),
    invoice.status,
    invoiceAmountPaid,
    invoiceCurrency,
    { invoice_id: invoice.id },
  );

  const payments = await reader.listInvoicePayments(invoice.id);
  ensureComplete(state, payments.complete);
  collectionObservation(context, "invoice_payment_collection", invoice.id, payments.items.length, payments.complete);

  const isZeroPaid = invoice.status === "paid" && invoice.amount_paid === 0 && invoice.total === 0;
  if (isZeroPaid) {
    const hasAnyNonzeroPayment = payments.items.some((payment) =>
      payment.status === "paid" && (payment.amount_paid === null || payment.amount_paid !== 0),
    );
    if (hasAnyNonzeroPayment) {
      state.needs_evidence = true;
      setCode(state, "zero_paid_invoice_payment_conflict");
      return;
    }
    if (payments.items.length > 0) {
      state.needs_evidence = true;
      setCode(state, "zero_paid_invoice_has_payment_references");
      return;
    }
    await addZeroPaidInvoice(context, invoice);
    return;
  }

  if (payments.items.length === 0) {
    if (
      allowEmptyLifecycleMovement && payments.complete && invoice.amount_paid === 0 &&
      ["draft", "open", "void", "uncollectible"].includes(invoice.status ?? "")
    ) {
      state.needs_evidence = true;
      setCode(state, "subscription_invoice_without_payment");
      return;
    }
    if (invoice.amount_paid === 0 && (invoice.status === "open" || invoice.status === "draft")) {
      state.needs_evidence = true;
      setCode(state, "invoice_payment_collection_empty");
    } else if (invoice.amount_paid > 0) {
      state.needs_evidence = true;
      setCode(state, "paid_invoice_payment_missing");
    } else {
      state.needs_evidence = true;
      setCode(state, "invoice_payment_state_ambiguous");
    }
    return;
  }

  let paidAmountTotal = 0;
  let paidCount = 0;
  for (const payment of payments.items) {
    addInvoicePaymentObservation(context, payment);
    if (refId(payment.invoice) !== invoice.id || !isLive(payment, scope)) {
      state.needs_evidence = true;
      setCode(state, "invoice_payment_binding_invalid");
      continue;
    }
    if (payment.status !== "paid") continue;
    if (payment.amount_paid === null || !Number.isSafeInteger(payment.amount_paid) || !currencyCode(payment.currency) || payment.currency.toUpperCase() !== invoiceCurrency) {
      state.needs_evidence = true;
      setCode(state, "invoice_payment_amount_or_currency_unknown");
      continue;
    }
    const nextTotal = addMinor(paidAmountTotal, payment.amount_paid);
    if (nextTotal === null) {
      state.needs_evidence = true;
      setCode(state, "invoice_payment_amount_overflow");
      continue;
    }
    paidAmountTotal = nextTotal;
    paidCount += 1;

    if (payment.payment.type === "payment_intent") {
      const paymentIntentId = refId(payment.payment.payment_intent);
      if (!paymentIntentId) {
        state.needs_evidence = true;
        setCode(state, "invoice_payment_intent_missing");
        continue;
      }
      await processPaymentIntent(context, paymentIntentId, {
        currency: invoiceCurrency,
        amount: payment.amount_paid,
        invoice_id: invoice.id,
      });
    } else if (payment.payment.type === "charge") {
      const chargeId = refId(payment.payment.charge);
      if (!chargeId) {
        state.needs_evidence = true;
        setCode(state, "invoice_payment_charge_missing");
        continue;
      }
      const charge = await reader.retrieveCharge(chargeId);
      if (!validId(charge.id) || charge.id !== chargeId || !isLive(charge, scope)) {
        state.needs_evidence = true;
        setCode(state, "invoice_payment_charge_binding_invalid");
        continue;
      }
      const paymentIntentId = refId(charge.payment_intent);
      if (!paymentIntentId) {
        state.needs_evidence = true;
        setCode(state, "invoice_payment_charge_intent_missing");
        continue;
      }
      await processPaymentIntent(context, paymentIntentId, {
        currency: invoiceCurrency,
        amount: payment.amount_paid,
        invoice_id: invoice.id,
        charge_id: charge.id,
      });
    } else {
      state.unsupported = true;
      setCode(state, "invoice_payment_record_unsupported");
    }
  }

  if (paidCount === 0 || (invoice.amount_paid > 0 && paidAmountTotal !== invoice.amount_paid)) {
    state.needs_evidence = true;
    setCode(state, "invoice_paid_amount_not_fully_bound");
  }
}

const TERMINAL_DISPUTE_STATUSES = new Set(["won", "lost", "prevented", "warning_closed"]);

async function processDisputeCollection(context: EvidenceContext, chargeId: string, initial?: Stripe.Dispute): Promise<void> {
  const { reader, state, scope, now } = context;
  const disputes = await reader.listDisputesForCharge(chargeId);
  ensureComplete(state, disputes.complete);
  collectionObservation(context, "dispute_collection", chargeId, disputes.items.length, disputes.complete);

  const disputeIds = new Map<string, Stripe.Dispute>();
  for (const dispute of disputes.items) if (validId(dispute.id)) disputeIds.set(dispute.id, dispute);
  if (initial && validId(initial.id)) disputeIds.set(initial.id, initial);
  if (disputeIds.size === 0) return;

  for (const disputeId of [...disputeIds.keys()].sort()) {
    const dispute = await reader.retrieveDispute(disputeId);
    if (!validId(dispute.id) || dispute.id !== disputeId || !isLive(dispute, scope) || refId(dispute.charge) !== chargeId) {
      state.needs_evidence = true;
      setCode(state, "dispute_binding_invalid");
      continue;
    }
    const status = typeof dispute.status === "string" ? dispute.status : null;
    addContextAlias(state, scope, "dispute", dispute.id, "charge", chargeId, "contextual_reference");

    if (!Array.isArray(dispute.balance_transactions)) {
      state.needs_evidence = true;
      setCode(state, "dispute_balance_collection_missing");
      addProviderObjectObservation(
        context,
        "dispute",
        dispute.id,
        timestampFromSeconds(dispute.created),
        status,
        amountString(dispute.amount),
        currencyCode(dispute.currency),
        {
          provider_object_kind: "dispute",
          provider_object_id: dispute.id,
          provider_status: status,
          observed_at: now.toISOString(),
          collection_kind: "dispute_balance_transactions",
          collection_count: 0,
          movement_ids: [],
          movement_ids_digest: sha256(""),
          movement_ids_truncated: false,
        },
      );
      if (status && !TERMINAL_DISPUTE_STATUSES.has(status)) {
        addFollowup(state, scope, "dispute", dispute.id, status, false, [], now, "dispute_future_movement");
      }
      continue;
    }

    const movementIds: string[] = [];
    let movementEvidenceComplete = disputes.complete;
    for (const reference of dispute.balance_transactions) {
      const transaction = await resolveBalanceTransaction(context, reference);
      if (!transaction) {
        state.needs_evidence = true;
        setCode(state, "dispute_balance_transaction_missing");
        movementEvidenceComplete = false;
        continue;
      }
      if (!validId(transaction.id)) {
        state.needs_evidence = true;
        setCode(state, "dispute_balance_transaction_identity_invalid");
        movementEvidenceComplete = false;
        continue;
      }
      movementIds.push(transaction.id);
      addBalanceMovement(context, transaction, "dispute", { kind: "dispute", id: dispute.id });
      addContextAlias(state, scope, "dispute", dispute.id, "balance_transaction", transaction.id, "contextual_reference");
    }
    const sortedMovementIds = [...new Set(movementIds)].sort();
    addProviderObjectObservation(
      context,
      "dispute",
      dispute.id,
      timestampFromSeconds(dispute.created),
      status,
      amountString(dispute.amount),
      currencyCode(dispute.currency),
      {
        provider_object_kind: "dispute",
        provider_object_id: dispute.id,
        provider_status: status,
        observed_at: now.toISOString(),
        collection_kind: "dispute_balance_transactions",
        collection_count: sortedMovementIds.length,
        movement_ids: sortedMovementIds.slice(0, 20),
        movement_ids_digest: sha256(sortedMovementIds.join("\n")),
        movement_ids_truncated: sortedMovementIds.length > 20,
      },
    );

    if (status && !TERMINAL_DISPUTE_STATUSES.has(status)) {
      addFollowup(state, scope, "dispute", dispute.id, status, movementEvidenceComplete, sortedMovementIds, now, "dispute_future_movement");
      if (movementEvidenceComplete && sortedMovementIds.length === 0) state.explicit_no_movement = true;
    } else if (status && TERMINAL_DISPUTE_STATUSES.has(status)) {
      if (movementEvidenceComplete && sortedMovementIds.length === 0) state.explicit_no_movement = true;
      if (context.input.kind === "future_watch" && context.input.operation_kind === "dispute" && context.input.operation_id === dispute.id) {
        addFollowup(state, scope, "dispute", dispute.id, status, movementEvidenceComplete, sortedMovementIds, now, "dispute_future_movement", true);
      }
    } else if (!status) {
      state.needs_evidence = true;
      setCode(state, "dispute_status_missing");
    }
  }
}

async function processDisputesForCharge(context: EvidenceContext, chargeId: string): Promise<void> {
  await processDisputeCollection(context, chargeId);
}

async function processTransfer(context: EvidenceContext, transferId: string): Promise<void> {
  const { reader, scope, state } = context;
  if (!validId(transferId)) {
    state.needs_evidence = true;
    setCode(state, "transfer_reference_invalid");
    return;
  }
  const transfer = await reader.retrieveTransfer(transferId);
  if (!validId(transfer.id) || transfer.id !== transferId || !isLive(transfer, scope)) {
    state.needs_evidence = true;
    setCode(state, "transfer_scope_or_identity_invalid");
    return;
  }
  const destinationId = refId(transfer.destination);
  addProviderObjectObservation(
    context,
    "transfer",
    transfer.id,
    timestampFromSeconds(transfer.created),
    null,
    amountString(transfer.amount),
    currencyCode(transfer.currency),
    { destination_account_id: destinationId, balance_transaction_id: refId(transfer.balance_transaction) },
  );

  if (transfer.balance_transaction) {
    const transaction = await resolveBalanceTransaction(context, transfer.balance_transaction);
    if (!transaction) {
      state.needs_evidence = true;
      setCode(state, "transfer_balance_transaction_missing");
    } else {
      addBalanceMovement(context, transaction, "transfer", { kind: "transfer", id: transfer.id });
      addContextAlias(state, scope, "transfer", transfer.id, "balance_transaction", transaction.id, "contextual_reference");
    }
  } else {
    state.needs_evidence = true;
    setCode(state, "transfer_balance_transaction_missing");
  }

  const reversals = await reader.listTransferReversals(transfer.id);
  ensureComplete(state, reversals.complete);
  collectionObservation(context, "transfer_reversal_collection", transfer.id, reversals.items.length, reversals.complete);
  for (const reversal of reversals.items) {
    if (!validId(reversal.id)) {
      state.needs_evidence = true;
      setCode(state, "transfer_reversal_identity_invalid");
      continue;
    }
    const transaction = await resolveBalanceTransaction(context, reversal.balance_transaction);
    addProviderObjectObservation(
      context,
      "transfer_reversal",
      reversal.id,
      timestampFromSeconds(reversal.created),
      null,
      amountString(reversal.amount),
      currencyCode(reversal.currency),
      { transfer_id: transfer.id, balance_transaction_id: transaction?.id ?? refId(reversal.balance_transaction) },
    );
    addContextAlias(state, scope, "transfer_reversal", reversal.id, "transfer", transfer.id, "contextual_reference");
    if (!transaction) {
      state.needs_evidence = true;
      setCode(state, "transfer_reversal_balance_transaction_missing");
      continue;
    }
    if (
      amountString(reversal.amount) === null || transaction.amount !== reversal.amount ||
      currencyCode(transaction.currency) !== currencyCode(reversal.currency)
    ) {
      state.needs_evidence = true;
      setCode(state, "transfer_reversal_balance_transaction_mismatch");
      continue;
    }
    addBalanceMovement(context, transaction, "transfer", { kind: "transfer_reversal", id: reversal.id });
    addContextAlias(state, scope, "transfer_reversal", reversal.id, "balance_transaction", transaction.id, "contextual_reference");
  }
}

async function processPayout(context: EvidenceContext, payoutId: string): Promise<void> {
  const { reader, scope, state } = context;
  if (!validId(payoutId)) {
    state.needs_evidence = true;
    setCode(state, "payout_reference_invalid");
    return;
  }
  const payout = await reader.retrievePayout(payoutId);
  if (!validId(payout.id) || payout.id !== payoutId || !isLive(payout, scope)) {
    state.needs_evidence = true;
    setCode(state, "payout_scope_or_identity_invalid");
    return;
  }
  addProviderObjectObservation(
    context,
    "payout",
    payout.id,
    timestampFromSeconds(payout.arrival_date ?? payout.created),
    payout.status,
    amountString(payout.amount),
    currencyCode(payout.currency),
    { balance_transaction_id: refId(payout.balance_transaction), failure_balance_transaction_id: refId(payout.failure_balance_transaction) },
  );

  // This list is the complete payout composition. Those transactions are
  // observations here; previously captured charges/transfers stay canonical.
  const payoutTransactions = await reader.listBalanceTransactionsForPayout(payout.id);
  ensureComplete(state, payoutTransactions.complete);
  collectionObservation(context, "payout_balance_transaction_collection", payout.id, payoutTransactions.items.length, payoutTransactions.complete);
  for (const transaction of payoutTransactions.items) {
    if (!validId(transaction.id)) {
      state.needs_evidence = true;
      setCode(state, "payout_balance_collection_invalid");
      continue;
    }
    addProviderObjectObservation(
      context,
      "payout_balance_transaction",
      transaction.id,
      timestampFromSeconds(transaction.created),
      transaction.status ?? null,
      amountString(transaction.amount),
      currencyCode(transaction.currency),
      { payout_id: payout.id, balance_transaction_type: transaction.type },
    );
    addContextAlias(state, scope, "payout", payout.id, "balance_transaction", transaction.id, "contextual_reference");
  }

  let originalMovementFound = false;
  let returnMovementFound = false;
  if (payout.balance_transaction !== null) {
    const original = await resolveBalanceTransaction(context, payout.balance_transaction);
    if (!original || original.type !== "payout" || original.amount >= 0 || currencyCode(original.currency) !== currencyCode(payout.currency)) {
      state.needs_evidence = true;
      setCode(state, "payout_original_movement_invalid");
    } else {
      originalMovementFound = true;
      addBalanceMovement(context, original, "payout", { kind: "payout", id: payout.id });
      addContextAlias(state, scope, "payout", payout.id, "balance_transaction", original.id, "contextual_reference");
    }
  }
  if (payout.failure_balance_transaction !== null) {
    const returned = await resolveBalanceTransaction(context, payout.failure_balance_transaction);
    if (!returned || !["payout_failure", "payout_cancel"].includes(returned.type) || returned.amount <= 0 || currencyCode(returned.currency) !== currencyCode(payout.currency)) {
      state.needs_evidence = true;
      setCode(state, "payout_return_movement_invalid");
    } else {
      returnMovementFound = true;
      addBalanceMovement(context, returned, "payout", { kind: "payout_return", id: payout.id });
      addContextAlias(state, scope, "payout", payout.id, "balance_transaction", returned.id, "contextual_reference");
    }
  }

  if (payout.status === "paid" && !originalMovementFound) {
    state.needs_evidence = true;
    setCode(state, "paid_payout_movement_missing");
  } else if (payout.status === "failed" && (!originalMovementFound || !returnMovementFound)) {
    state.needs_evidence = true;
    setCode(state, "failed_payout_movements_incomplete");
  } else if (
    payout.status === "canceled" && !originalMovementFound && !returnMovementFound &&
    payout.balance_transaction === null && payout.failure_balance_transaction === null &&
    payoutTransactions.complete && payoutTransactions.items.length === 0
  ) {
    state.needs_evidence = true;
    setCode(state, "canceled_payout_without_balance_movement");
  } else if (!originalMovementFound && !returnMovementFound && payout.status !== "canceled") {
    state.needs_evidence = true;
    setCode(state, "payout_movement_missing");
  }
}

function validManagedPayerBinding(
  binding: CaptureManagedPayerBinding | null,
  request: CaptureManagedPayerBindingRequest,
): binding is CaptureManagedPayerBinding {
  return binding?.verified === true &&
    binding.platform_account_id === request.platform_account_id &&
    binding.livemode === request.livemode &&
    binding.connected_account_id === request.connected_account_id &&
    binding.originating_transaction_id === request.originating_transaction_id &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(binding.managed_payer_account_id);
}

async function processApplicationFee(context: EvidenceContext, applicationFeeId: string): Promise<void> {
  const { reader, scope, state, deps } = context;
  if (!/^fee_[A-Za-z0-9]{1,120}$/.test(applicationFeeId)) {
    state.needs_evidence = true;
    setCode(state, "application_fee_reference_invalid");
    return;
  }

  // This retrieval always uses the injected platform Stripe client. The
  // ApplicationFee.account value is the connected payer, never the book scope.
  const fee = await reader.retrieveApplicationFee(applicationFeeId);
  if (!validId(fee.id) || fee.id !== applicationFeeId || !isLive(fee, scope)) {
    state.needs_evidence = true;
    setCode(state, "application_fee_scope_or_identity_invalid");
    return;
  }
  const connectedAccountId = refId(fee.account);
  const originatingTransactionId = refId(fee.originating_transaction);
  const connectedChargeId = refId(fee.charge);
  const feeCurrency = currencyCode(fee.currency);
  const feeAmount = amountString(fee.amount);
  if (!connectedAccountId || !originatingTransactionId || !connectedChargeId || !feeCurrency || feeAmount === null) {
    state.needs_evidence = true;
    setCode(state, "application_fee_managed_binding_missing");
    return;
  }
  if (
    scope.delivery_account_id !== null && scope.delivery_account_id !== scope.account_id &&
    scope.delivery_account_id !== connectedAccountId
  ) {
    state.needs_evidence = true;
    setCode(state, "application_fee_delivery_account_mismatch");
    return;
  }

  const originCharge = await reader.retrieveCharge(originatingTransactionId);
  if (
    !validId(originCharge.id) || originCharge.id !== originatingTransactionId || !isLive(originCharge, scope) ||
    refId(originCharge.transfer_data?.destination) !== connectedAccountId
  ) {
    state.needs_evidence = true;
    setCode(state, "application_fee_originating_charge_unverified");
    return;
  }

  const bindingRequest: CaptureManagedPayerBindingRequest = {
    platform_account_id: scope.account_id,
    livemode: scope.livemode,
    connected_account_id: connectedAccountId,
    originating_transaction_id: originatingTransactionId,
  };
  if (!deps.resolveManagedPayerBinding) {
    state.needs_evidence = true;
    setCode(state, "application_fee_managed_binding_missing");
    return;
  }
  const binding = await deps.resolveManagedPayerBinding(bindingRequest);
  if (!validManagedPayerBinding(binding, bindingRequest)) {
    state.needs_evidence = true;
    setCode(state, "application_fee_managed_binding_missing");
    return;
  }

  const feeContext: CaptureApplicationFeeContext = {
    book_account_id: scope.account_id,
    delivery_account_id: scope.delivery_account_id,
    application_fee_id: fee.id,
    connected_account_id: connectedAccountId,
    originating_transaction_id: originatingTransactionId,
    connected_charge_id: connectedChargeId,
    managed_payer_account_id: binding.managed_payer_account_id,
  };
  addProviderObjectObservation(
    context,
    "application_fee",
    fee.id,
    timestampFromSeconds(fee.created),
    fee.refunded ? "refunded" : "collected",
    feeAmount,
    feeCurrency,
    {
      connected_account_id: connectedAccountId,
      managed_payer_account_id: binding.managed_payer_account_id,
      originating_transaction_id: originatingTransactionId,
      connected_charge_id: connectedChargeId,
    },
  );
  addContextAlias(state, scope, "application_fee", fee.id, "charge", originatingTransactionId, "contextual_reference");
  addContextAlias(state, scope, "application_fee", fee.id, "charge", connectedChargeId, "contextual_reference");

  if (fee.balance_transaction !== null) {
    const transaction = await resolveBalanceTransaction(context, fee.balance_transaction);
    if (!transaction) {
      state.needs_evidence = true;
      setCode(state, "application_fee_balance_transaction_missing");
    } else if (
      transaction.type !== "application_fee" || transaction.amount !== fee.amount ||
      currencyCode(transaction.currency) !== feeCurrency
    ) {
      state.needs_evidence = true;
      setCode(state, "application_fee_balance_transaction_mismatch");
    } else if (fee.amount === 0 && transaction.net === 0) {
      addProviderObjectObservation(context, "zero_application_fee", fee.id, timestampFromSeconds(fee.created), "zero_amount", "0", feeCurrency, {
        balance_transaction_id: transaction.id,
        originating_transaction_id: originatingTransactionId,
      });
      state.needs_evidence = true;
      setCode(state, "zero_application_fee_without_movement");
    } else {
      addBalanceMovement(
        context,
        transaction,
        "application_fee",
        { kind: "application_fee", id: fee.id },
        feeContext,
      );
    }
  } else if (fee.amount === 0) {
    addProviderObjectObservation(context, "zero_application_fee", fee.id, timestampFromSeconds(fee.created), "zero_amount", "0", feeCurrency, {
      originating_transaction_id: originatingTransactionId,
    });
    state.needs_evidence = true;
    setCode(state, "zero_application_fee_without_movement");
  } else {
    state.needs_evidence = true;
    setCode(state, "application_fee_balance_transaction_missing");
  }

  // Never use amount_refunded as a delta. Each FeeRefund has its own ID and
  // its own platform balance transaction, and the dedicated endpoint is fully paginated.
  const refunds = await reader.listApplicationFeeRefunds(fee.id);
  ensureComplete(state, refunds.complete);
  collectionObservation(context, "application_fee_refund_collection", fee.id, refunds.items.length, refunds.complete);
  const refundIds = new Set<string>();
  for (const refund of refunds.items) {
    if (!validId(refund.id) || refundIds.has(refund.id) || refId(refund.fee) !== fee.id) {
      state.needs_evidence = true;
      setCode(state, "application_fee_refund_binding_invalid");
      continue;
    }
    refundIds.add(refund.id);
    const refundCurrency = currencyCode(refund.currency);
    const refundAmount = amountString(refund.amount);
    const refundTransaction = await resolveBalanceTransaction(context, refund.balance_transaction);
    addProviderObjectObservation(
      context,
      "application_fee_refund",
      refund.id,
      timestampFromSeconds(refund.created),
      null,
      refundAmount,
      refundCurrency,
      {
        application_fee_id: fee.id,
        balance_transaction_id: refundTransaction?.id ?? refId(refund.balance_transaction),
      },
    );
    addContextAlias(state, scope, "application_fee_refund", refund.id, "application_fee", fee.id, "contextual_reference");
    if (!refundTransaction || refundAmount === null || !refundCurrency) {
      state.needs_evidence = true;
      setCode(state, "application_fee_refund_balance_transaction_missing");
      continue;
    }
    if (
      refundTransaction.type !== "application_fee_refund" || refundTransaction.amount !== -refund.amount ||
      currencyCode(refundTransaction.currency) !== refundCurrency || refundCurrency !== feeCurrency
    ) {
      state.needs_evidence = true;
      setCode(state, "application_fee_refund_balance_transaction_mismatch");
      continue;
    }
    if (refund.amount === 0 && refundTransaction.net === 0) {
      state.explicit_no_movement = true;
      continue;
    }
    addBalanceMovement(
      context,
      refundTransaction,
      "application_fee",
      { kind: "application_fee_refund", id: refund.id },
      feeContext,
    );
  }
}

async function processRefundById(context: EvidenceContext, refundId: string, object?: unknown): Promise<void> {
  const refund = await context.reader.retrieveRefund(refundId);
  if (!validId(refund.id) || refund.id !== refundId) {
    context.state.needs_evidence = true;
    setCode(context.state, "refund_scope_or_identity_invalid");
    return;
  }
  await processRefundRecord(context, refund);
  const chargeId = refId(refund.charge);
  if (chargeId) {
    const refunds = await context.reader.listRefundsForCharge(chargeId);
    ensureComplete(context.state, refunds.complete);
    collectionObservation(context, "refund_collection", chargeId, refunds.items.length, refunds.complete);
    const refundIds = new Set(refunds.items.map((item) => item.id));
    if (!refundIds.has(refund.id)) {
      context.state.needs_evidence = true;
      setCode(context.state, "refund_collection_binding_incomplete");
    }
    for (const item of refunds.items) if (item.id !== refund.id) await processRefundRecord(context, item);
  }
  void object;
}

function expandedObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

async function processApplicationFeeRefundEvent(
  context: EvidenceContext,
  refundObject: unknown,
  refundId: string,
  signedApplicationFeeId: string | null,
): Promise<void> {
  const raw = expandedObject(refundObject);
  const objectFeeId = raw ? refId(raw.fee as string | { id: string } | null) : null;
  if (signedApplicationFeeId !== null && !/^fee_[A-Za-z0-9]{1,120}$/.test(signedApplicationFeeId)) {
    context.state.needs_evidence = true;
    setCode(context.state, "application_fee_refund_parent_invalid");
    return;
  }
  if (objectFeeId !== null && signedApplicationFeeId !== null && objectFeeId !== signedApplicationFeeId) {
    context.state.needs_evidence = true;
    setCode(context.state, "application_fee_refund_parent_conflict");
    return;
  }
  const feeId = objectFeeId ?? signedApplicationFeeId;
  if (!feeId || !validId(refundId)) {
    context.state.needs_evidence = true;
    setCode(context.state, "application_fee_refund_parent_missing");
    return;
  }
  await processApplicationFee(context, feeId);
  const listed = context.state.observations.some((item) => item.object_kind === "application_fee_refund" && item.object_id === refundId);
  if (!listed) {
    context.state.needs_evidence = true;
    setCode(context.state, "application_fee_refund_not_in_complete_collection");
  }
}

async function processCheckoutSession(context: EvidenceContext, sessionId: string): Promise<void> {
  const { reader, state, scope } = context;
  if (!validId(sessionId)) {
    state.needs_evidence = true;
    setCode(state, "checkout_session_reference_invalid");
    return;
  }
  const session = await reader.retrieveCheckoutSession(sessionId);
  if (!validId(session.id) || session.id !== sessionId || !isLive(session, scope)) {
    state.needs_evidence = true;
    setCode(state, "checkout_session_scope_or_identity_invalid");
    return;
  }
  const invoiceId = refId(session.invoice);
  const paymentIntentId = refId(session.payment_intent);
  const sessionCurrency = currencyCode(session.currency);
  addProviderObjectObservation(
    context,
    "checkout_session",
    session.id,
    timestampFromSeconds(session.created),
    session.payment_status,
    amountString(session.amount_total),
    sessionCurrency,
    { invoice_id: invoiceId, payment_intent_id: paymentIntentId, session_status: session.status ?? null },
  );

  if (invoiceId) {
    addContextAlias(state, scope, "checkout_session", session.id, "invoice", invoiceId, "contextual_reference");
    await processInvoice(context, invoiceId);
    return;
  }
  if (session.payment_status === "paid" && session.amount_total === 0 && paymentIntentId === null) {
    state.needs_evidence = true;
    setCode(state, "zero_amount_checkout_session_no_movement");
    return;
  }
  if (session.status === "expired" && session.payment_status === "unpaid" && paymentIntentId === null) {
    state.needs_evidence = true;
    setCode(state, "expired_checkout_session_without_payment");
    return;
  }
  if (session.payment_status !== "paid" || !paymentIntentId || !sessionCurrency || !Number.isSafeInteger(session.amount_total)) {
    state.needs_evidence = true;
    setCode(state, "checkout_session_payment_state_incomplete");
    return;
  }
  await processPaymentIntent(context, paymentIntentId, {
    currency: sessionCurrency,
    amount: session.amount_total,
    checkout_session_id: session.id,
  });
}

function sourceFactText(input: CaptureEvidenceSourceInput, key: string): string | null {
  const value = input.facts[key];
  return typeof value === "string" && validId(value) ? value : null;
}

function sourceFactStatus(input: CaptureEvidenceSourceInput): string | null {
  const value = input.facts.status;
  return typeof value === "string" && /^[a-z][a-z0-9_.:-]{0,79}$/.test(value) ? value : null;
}

function bindSource(context: EvidenceContext, providerKind: string, providerId: string): void {
  if (context.input.kind !== "source") return;
  addLink(context.state, context.scope, {
    kind: "source_binding",
    left_kind: context.input.source_kind,
    left_id: context.input.source_id,
    right_kind: providerKind,
    right_id: providerId,
    identity_equivalent: false,
  });
}

function observeSourceCandidate(context: EvidenceContext): void {
  if (context.input.kind !== "source") return;
  const source = context.input;
  const amount = sourceFactText(source, "amount_cents");
  const currency = currencyCode(source.facts.currency_code ?? source.facts.currency);
  const occurredAt = sourceTimestamp(source.facts.created_at);
  const proof: Record<string, string | number | boolean | null> = {
    source_candidate: true,
    stripe_invoice_id: sourceFactText(source, "stripe_invoice_id"),
    stripe_checkout_session_id: sourceFactText(source, "stripe_checkout_session_id"),
    stripe_payment_intent_id: sourceFactText(source, "stripe_payment_intent_id"),
    stripe_transfer_id: sourceFactText(source, "stripe_transfer_id"),
    source_created_at_present: occurredAt !== null,
  };
  addProviderObjectObservation(
    context,
    "source_candidate",
    source.source_id,
    occurredAt,
    sourceFactStatus(source),
    amount,
    currency,
    proof,
  );
}

async function processSourceCandidate(context: EvidenceContext): Promise<void> {
  if (context.input.kind !== "source") return;
  const source = context.input;
  if (!validId(source.source_id) || !/^[a-z][a-z0-9_]{1,63}$/.test(source.source_kind)) {
    context.state.needs_evidence = true;
    setCode(context.state, "source_binding_identity_invalid");
    return;
  }
  observeSourceCandidate(context);

  const invoiceId = sourceFactText(source, "stripe_invoice_id");
  const checkoutSessionId = sourceFactText(source, "stripe_checkout_session_id");
  const paymentIntentId = sourceFactText(source, "stripe_payment_intent_id");
  const transferId = sourceFactText(source, "stripe_transfer_id");
  const unclassifiedReference = source.facts.object_kind === "unclassified_payment_reference" ||
    source.facts.decision_code === "unclassified_payment_reference" ||
    source.facts.decision_code === "payment_reference_unavailable";

  if (source.source_kind === "purchase") {
    if (invoiceId) {
      bindSource(context, "invoice", invoiceId);
      await processInvoice(context, invoiceId);
      if (checkoutSessionId) {
        const session = await context.reader.retrieveCheckoutSession(checkoutSessionId);
        if (!validId(session.id) || session.id !== checkoutSessionId || !isLive(session, context.scope) || refId(session.invoice) !== invoiceId) {
          context.state.needs_evidence = true;
          setCode(context.state, "purchase_invoice_session_binding_invalid");
        } else {
          bindSource(context, "checkout_session", session.id);
          addContextAlias(context.state, context.scope, "checkout_session", session.id, "invoice", invoiceId, "contextual_reference");
        }
      }
      return;
    }
    if (checkoutSessionId) {
      bindSource(context, "checkout_session", checkoutSessionId);
      await processCheckoutSession(context, checkoutSessionId);
      return;
    }
    context.state.needs_evidence = true;
    setCode(context.state, unclassifiedReference ? "purchase_reference_unclassified" : "purchase_provider_binding_missing");
    return;
  }

  if (source.source_kind === "program_payment") {
    const merchantAccountId = sourceFactText(source, "merchant_account_id");
    if (!merchantAccountId || merchantAccountId !== context.scope.account_id || source.facts.livemode !== context.scope.livemode) {
      context.state.needs_evidence = true;
      setCode(context.state, "program_payment_account_binding_missing");
      return;
    }
    if (invoiceId) {
      bindSource(context, "invoice", invoiceId);
      await processInvoice(context, invoiceId);
      if (paymentIntentId && !context.state.links.some((link) =>
        link.left_kind === "payment_intent" && link.left_id === paymentIntentId && link.right_kind === "invoice" && link.right_id === invoiceId
      )) {
        context.state.needs_evidence = true;
        setCode(context.state, "program_payment_invoice_intent_binding_missing");
      }
      return;
    }
    if (paymentIntentId) {
      bindSource(context, "payment_intent", paymentIntentId);
      await processPaymentIntent(context, paymentIntentId, {
        currency: currencyCode(source.facts.currency_code ?? source.facts.currency),
      });
      return;
    }
    context.state.needs_evidence = true;
    setCode(context.state, "program_payment_provider_binding_missing");
    return;
  }

  if (source.source_kind === "apparel_order") {
    if (source.facts.livemode !== context.scope.livemode) {
      context.state.needs_evidence = true;
      setCode(context.state, "apparel_order_mode_binding_missing");
      return;
    }
    if (checkoutSessionId) {
      bindSource(context, "checkout_session", checkoutSessionId);
      await processCheckoutSession(context, checkoutSessionId);
      if (paymentIntentId) {
        const aliases = context.state.links.some((link) =>
          link.left_kind === "payment_intent" && link.left_id === paymentIntentId && link.right_kind === "checkout_session" && link.right_id === checkoutSessionId
        );
        if (!aliases) {
          context.state.needs_evidence = true;
          setCode(context.state, "apparel_checkout_payment_intent_binding_missing");
        }
      }
      return;
    }
    if (paymentIntentId) {
      bindSource(context, "payment_intent", paymentIntentId);
      await processPaymentIntent(context, paymentIntentId, {
        currency: currencyCode(source.facts.currency_code ?? source.facts.currency),
      });
      return;
    }
    context.state.needs_evidence = true;
    setCode(context.state, "apparel_provider_binding_missing");
    return;
  }

  if (source.source_kind === "affiliate_payout" || source.source_kind === "affiliate_payout_attempt") {
    if (!transferId) {
      context.state.needs_evidence = true;
      setCode(context.state, "affiliate_transfer_binding_missing");
      return;
    }
    bindSource(context, "transfer", transferId);
    await processTransfer(context, transferId);
    return;
  }

  if (source.source_kind === "program_hold") {
    const attemptId = sourceFactText(source, "attempt_id");
    const holdSessionId = checkoutSessionId ?? sourceFactText(source, "stripe_session_id");
    addProviderObjectObservation(context, "program_hold", source.source_id, null, "held", null, null, {
      attempt_id: attemptId,
      hold_safe_code_present: sourceFactText(source, "hold_safe_code") !== null,
      event_id_present: sourceFactText(source, "stripe_event_id") !== null,
    });
    if (!sourceFactText(source, "merchant_account_id") || sourceFactText(source, "merchant_account_id") !== context.scope.account_id || source.facts.livemode !== context.scope.livemode) {
      context.state.needs_evidence = true;
      setCode(context.state, "program_hold_account_binding_missing");
      return;
    }
    if (invoiceId) {
      bindSource(context, "invoice", invoiceId);
      await processInvoice(context, invoiceId);
      return;
    }
    if (paymentIntentId) {
      bindSource(context, "payment_intent", paymentIntentId);
      await processPaymentIntent(context, paymentIntentId);
      return;
    }
    if (holdSessionId) {
      bindSource(context, "checkout_session", holdSessionId);
      await processCheckoutSession(context, holdSessionId);
      return;
    }
    context.state.needs_evidence = true;
    setCode(context.state, "program_hold_is_not_cash_proof");
    return;
  }

  if (source.source_kind === "commission" || source.source_kind === "affiliate_payout_claim") {
    // Commission accruals and claim membership are noncash source facts.
    // A linked transfer remains a separate provider movement.
    context.state.explicit_no_movement = true;
    setCode(context.state, "noncash_source_lifecycle_observed");
    return;
  }

  context.state.unsupported = true;
  setCode(context.state, "source_kind_unsupported");
}

function objectHasId(object: unknown): string | null {
  const record = expandedObject(object);
  return record ? refId(record.id as string | { id: string } | null) : null;
}

const SUPPORTED_SUBSCRIPTION_EVENT_TYPES = new Set([
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "customer.subscription.deleted",
]);

async function processSubscriptionLifecycle(
  context: EvidenceContext,
  event: CaptureEvidenceEventDescriptor,
  subscriptionId: string,
): Promise<void> {
  if (!SUPPORTED_SUBSCRIPTION_EVENT_TYPES.has(event.type)) {
    context.state.unsupported = true;
    setCode(context.state, "subscription_event_type_unsupported");
    return;
  }
  const subscription = await context.reader.retrieveSubscription(subscriptionId);
  if (!validId(subscription.id) || subscription.id !== subscriptionId || !isLive(subscription, context.scope)) {
    context.state.needs_evidence = true;
    setCode(context.state, "subscription_scope_or_identity_invalid");
    return;
  }
  if (typeof subscription.status !== "string" || !/^[a-z][a-z0-9_.-]{0,79}$/.test(subscription.status)) {
    context.state.needs_evidence = true;
    setCode(context.state, "subscription_status_missing");
    return;
  }

  const latestInvoiceValue: unknown = subscription.latest_invoice;
  const latestInvoiceId = refId(latestInvoiceValue as string | { id: string } | null);
  if (latestInvoiceValue !== null && latestInvoiceId === null) {
    context.state.needs_evidence = true;
    setCode(context.state, "subscription_latest_invoice_invalid");
    return;
  }

  addProviderObjectObservation(
    context,
    "subscription",
    subscription.id,
    timestampFromSeconds(subscription.created),
    subscription.status,
    null,
    null,
    {
      event_id: event.id,
      invoice_id: latestInvoiceId,
      verified: true,
    },
  );

  if (latestInvoiceId) {
    addContextAlias(context.state, context.scope, "subscription", subscription.id, "invoice", latestInvoiceId, "contextual_reference");
    await processInvoice(context, latestInvoiceId, true);
  } else if (latestInvoiceValue === null) {
    context.state.explicit_no_movement = true;
    setCode(context.state, "subscription_without_latest_invoice");
  }
}

async function processProviderEvent(context: EvidenceContext): Promise<void> {
  if (context.input.kind !== "provider_event") return;
  const { event, object } = context.input;
  const raw = expandedObject(object);
  const objectId = event.object_id ?? objectHasId(object);
  if (!objectId || (raw && raw.id !== undefined && refId(raw.id as string | { id: string } | null) !== objectId)) {
    context.state.needs_evidence = true;
    setCode(context.state, "signed_provider_object_identity_missing");
    return;
  }
  const eventType = event.type;

  if (eventType.startsWith("application_fee.")) {
    if (eventType === "application_fee.refund.updated") {
      if (event.object_kind !== "application_fee_refund") {
        context.state.needs_evidence = true;
        setCode(context.state, "application_fee_refund_object_kind_invalid");
        return;
      }
      await processApplicationFeeRefundEvent(context, object, objectId, event.application_fee_id);
    } else if (eventType === "application_fee.created" || eventType === "application_fee.refunded") {
      if (event.object_kind !== "application_fee") {
        context.state.needs_evidence = true;
        setCode(context.state, "application_fee_object_kind_invalid");
        return;
      }
      await processApplicationFee(context, objectId);
    } else {
      context.state.unsupported = true;
      setCode(context.state, "provider_event_type_unsupported");
      return;
    }
    addContextAlias(context.state, context.scope, "webhook_event", event.id, event.object_kind ?? "unknown", objectId, "contextual_reference");
    return;
  }

  if (event.account_id !== null && event.account_id !== context.scope.account_id) {
    context.state.needs_evidence = true;
    setCode(context.state, "signed_delivery_account_unbound");
    return;
  }

  if (eventType.startsWith("charge.dispute.")) {
    if (event.object_kind !== "dispute") {
      context.state.needs_evidence = true;
      setCode(context.state, "dispute_object_kind_invalid");
      return;
    }
    const dispute = await context.reader.retrieveDispute(objectId);
    const chargeId = refId(dispute.charge);
    if (!chargeId) {
      context.state.needs_evidence = true;
      setCode(context.state, "dispute_charge_binding_missing");
      return;
    }
    await processDisputeCollection(context, chargeId, dispute);
  } else if (eventType.startsWith("application_fee")) {
    context.state.unsupported = true;
    setCode(context.state, "provider_event_type_unsupported");
  } else if (eventType.startsWith("charge.")) {
    if (event.object_kind !== "charge") {
      context.state.needs_evidence = true;
      setCode(context.state, "charge_object_kind_invalid");
      return;
    }
    const charge = await context.reader.retrieveCharge(objectId);
    const paymentIntentId = refId(charge.payment_intent);
    if (paymentIntentId) {
      await processPaymentIntent(context, paymentIntentId, { currency: currencyCode(charge.currency) });
      if (!context.state.observations.some((item) => item.object_kind === "charge" && item.object_id === charge.id)) {
        context.state.needs_evidence = true;
        setCode(context.state, "charge_missing_from_complete_payment_attempts");
      }
    } else {
      context.state.needs_evidence = true;
      setCode(context.state, "charge_payment_intent_binding_missing");
    }
  } else if (eventType.startsWith("payment_intent.")) {
    if (event.object_kind !== "payment_intent") {
      context.state.needs_evidence = true;
      setCode(context.state, "payment_intent_object_kind_invalid");
      return;
    }
    await processPaymentIntent(context, objectId);
  } else if (eventType.startsWith("invoice.")) {
    if (event.object_kind !== "invoice") {
      context.state.needs_evidence = true;
      setCode(context.state, "invoice_object_kind_invalid");
      return;
    }
    await processInvoice(context, objectId);
  } else if (eventType.startsWith("refund.")) {
    if (event.object_kind !== "refund") {
      context.state.needs_evidence = true;
      setCode(context.state, "refund_object_kind_invalid");
      return;
    }
    await processRefundById(context, objectId, object);
  } else if (eventType.startsWith("transfer.")) {
    if (event.object_kind !== "transfer") {
      context.state.needs_evidence = true;
      setCode(context.state, "transfer_object_kind_invalid");
      return;
    }
    await processTransfer(context, objectId);
  } else if (eventType.startsWith("payout.")) {
    if (event.object_kind !== "payout") {
      context.state.needs_evidence = true;
      setCode(context.state, "payout_object_kind_invalid");
      return;
    }
    await processPayout(context, objectId);
  } else if (eventType.startsWith("checkout.session.")) {
    if (event.object_kind !== "checkout.session") {
      context.state.needs_evidence = true;
      setCode(context.state, "checkout_session_object_kind_invalid");
      return;
    }
    await processCheckoutSession(context, objectId);
  } else if (eventType.startsWith("customer.subscription.")) {
    if (event.object_kind !== "subscription") {
      context.state.needs_evidence = true;
      setCode(context.state, "subscription_object_kind_invalid");
      return;
    }
    await processSubscriptionLifecycle(context, event, objectId);
  } else {
    context.state.unsupported = true;
    setCode(context.state, "provider_event_type_unsupported");
    return;
  }
  addContextAlias(context.state, context.scope, "webhook_event", event.id, event.object_kind ?? "unknown", objectId, "contextual_reference");
}

async function processFutureWatch(context: EvidenceContext): Promise<void> {
  if (context.input.kind !== "future_watch") return;
  if (!validId(context.input.operation_id)) {
    context.state.needs_evidence = true;
    setCode(context.state, "future_watch_operation_invalid");
    return;
  }
  if (context.input.operation_kind === "refund") {
    await processRefundById(context, context.input.operation_id);
    return;
  }
  const dispute = await context.reader.retrieveDispute(context.input.operation_id);
  const chargeId = refId(dispute.charge);
  if (!chargeId) {
    context.state.needs_evidence = true;
    setCode(context.state, "future_dispute_charge_binding_missing");
    return;
  }
  await processDisputeCollection(context, chargeId, dispute);
}

/** Read and normalize provider/source evidence using injected, read-only SDK methods. */
export async function readCaptureEvidence(
  input: CaptureEvidenceInput,
  deps: CaptureEvidenceDependencies,
): Promise<CaptureEvidenceResult> {
  const state = newState();
  const scope = scopeFor(input, state);
  if (!scope) return result(state);

  const now = deps.now?.() ?? new Date();
  if (!Number.isFinite(now.getTime())) {
    state.retryable = true;
    setCode(state, "capture_clock_invalid");
    return result(state);
  }
  const context: EvidenceContext = {
    input,
    deps,
    reader: createCaptureProviderReader(deps.stripe, { maxCollectionItems: deps.maxCollectionItems }),
    scope,
    state,
    moneyConfig: deps.currencyExponentConfig ?? DEFAULT_CURRENCY_EXPONENTS,
    now,
  };

  try {
    if (input.kind === "source") await processSourceCandidate(context);
    else if (input.kind === "provider_event") await processProviderEvent(context);
    else await processFutureWatch(context);
  } catch {
    state.retryable = true;
    setCode(state, "provider_read_failed");
  }
  return result(state);
}
