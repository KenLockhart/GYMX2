import "server-only";
import {
  DEFAULT_SETTINGS,
  addDays,
  addMonths,
  effectiveRates,
  isValidCode,
  saleCommission,
  type ProgramSettings,
} from "@/lib/affiliates";
import { formatMoney } from "@/lib/armory";
import { recordFinanceDomainOutcome } from "@/lib/finance/capture-server";
import { createAdminClient } from "@/lib/supabase/admin";

// Everything here uses the server key and is called from trusted server code only.

export async function loadProgramSettings(): Promise<ProgramSettings> {
  const { data } = await createAdminClient()
    .from("affiliate_settings")
    .select("*")
    .eq("id", true)
    .maybeSingle();
  if (!data) return DEFAULT_SETTINGS;
  return {
    sale_percent: Number(data.sale_percent),
    sale_base: data.sale_base,
    signup_bonus_cents: data.signup_bonus_cents,
    hold_days: data.hold_days,
    attribution_months: data.attribution_months,
    cookie_days: data.cookie_days,
    min_payout_cents: data.min_payout_cents,
  };
}

// The approved affiliate behind a link code, if any.
export async function findApprovedAffiliate(code: string) {
  if (!isValidCode(code)) return null;
  const { data } = await createAdminClient()
    .from("affiliates")
    .select("user_id, code")
    .eq("code", code)
    .eq("status", "approved")
    .is("removed_at", null)
    .maybeSingle();
  return data as { user_id: string; code: string } | null;
}

export async function recordClick(affiliateId: string) {
  await createAdminClient()
    .from("affiliate_clicks")
    .insert({ affiliate_id: affiliateId });
}

// Links a brand-new account to the affiliate whose link they came through.
export async function attributeSignup(newUserId: string, code: string) {
  const affiliate = await findApprovedAffiliate(code);
  if (!affiliate || affiliate.user_id === newUserId) return;
  const db = createAdminClient();
  const { data: excluded, error: exclusionError } = await db.rpc(
    "service_is_free_invite_customer_excluded",
    { target_user_id: newUserId },
  );
  // The database trigger is the durable enforcement. Skip here as well so a known comp
  // customer never generates a referral attribution attempt.
  if (exclusionError || excluded !== false) return;
  const settings = await loadProgramSettings();
  const { error } = await db
    .from("referrals")
    .insert({
      referred_user_id: newUserId,
      affiliate_id: affiliate.user_id,
      expires_at: addMonths(
        new Date(),
        settings.attribution_months,
      ).toISOString(),
    });
  if (error && error.code !== "23505")
    console.error("Referral not saved", error);
}

type AffiliateDecisionCode =
  | "eligible"
  | "ineligible"
  | "missing_historical_inputs"
  | "not_applicable";

type AffiliateDomainOutcome =
  | "recorded"
  | "ineligible"
  | "no_op"
  | "retryable_failure"
  | "needs_review";

type AffiliateSafeCode =
  | "affiliate_commissions_recorded"
  | "affiliate_purchase_ineligible"
  | "affiliate_rule_provenance_gap"
  | "affiliate_eligibility_unresolved"
  | "affiliate_commission_rpc_unresolved"
  | "affiliate_no_member_identity"
  | "affiliate_superseded_by_refund"
  | "affiliate_no_referral"
  | "affiliate_signup_already_recorded"
  | "affiliate_commission_already_void"
  | "affiliate_no_commission_amount"
  | "affiliate_commissions_voided"
  | "no_pending_commissions"
  | "commission_void_retryable"
  | "commission_void_refund_evidence_missing";

export type AffiliateCommissionResult = {
  outcome: AffiliateDomainOutcome;
  safeCode: AffiliateSafeCode;
  decisionCode: AffiliateDecisionCode;
  replayable: boolean;
  insertedCount?: number;
};

export type AffiliateCommissionVoidResult = {
  outcome: "recorded" | "no_op" | "retryable_failure" | "needs_review";
  safeCode: AffiliateSafeCode;
  decisionCode: AffiliateDecisionCode;
  replayable: boolean;
  affectedCount?: number;
};

type ExistingCommissionEvidence = {
  kind: string;
  purchase_id: string | null;
  referred_user_id: string | null;
  affiliate_id: string;
  status: string;
  base_cents: number;
  rate: string;
  amount_cents: number;
};

type CommissionCandidate = {
  kind: "sale" | "signup";
  purchase_id: string;
  referred_user_id: string;
  description: string;
  base_cents: number;
  rate: string;
  amount_cents: number;
  available_at: string;
};

function affiliateResult(
  outcome: AffiliateDomainOutcome,
  safeCode: AffiliateSafeCode,
  decisionCode: AffiliateDecisionCode,
  replayable = false,
): AffiliateCommissionResult {
  return { outcome, safeCode, decisionCode, replayable };
}

function commissionReview(
  safeCode: AffiliateSafeCode = "affiliate_commission_rpc_unresolved",
) {
  return affiliateResult("needs_review", safeCode, "missing_historical_inputs");
}

async function reportAffiliateResult(
  purchaseId: string,
  stage: "commission.create" | "commission.void",
  result: AffiliateCommissionResult | AffiliateCommissionVoidResult,
) {
  const report = await recordFinanceDomainOutcome({
    source_kind: "purchase",
    source_id: purchaseId,
    stage,
    outcome: result.outcome,
    safe_code: result.safeCode,
    safe_evidence: {
      decision_code: result.decisionCode,
      replayable: result.replayable,
    },
  });
  if (
    report.status !== "inactive" &&
    (report.status !== "recorded" || report.outcome !== result.outcome)
  ) {
    throw new Error("Affiliate finance outcome was not durably recorded");
  }
}

function settingsFromRow(row: {
  sale_percent: number | string;
  sale_base: ProgramSettings["sale_base"];
  signup_bonus_cents: number;
  hold_days: number;
  attribution_months: number;
  cookie_days: number;
  min_payout_cents: number;
}): ProgramSettings {
  return {
    sale_percent: Number(row.sale_percent),
    sale_base: row.sale_base,
    signup_bonus_cents: row.signup_bonus_cents,
    hold_days: row.hold_days,
    attribution_months: row.attribution_months,
    cookie_days: row.cookie_days,
    min_payout_cents: row.min_payout_cents,
  };
}

function matchesCandidate(
  existing: ExistingCommissionEvidence,
  candidate: CommissionCandidate,
  affiliateId: string,
) {
  return (
    existing.kind === candidate.kind &&
    existing.purchase_id === candidate.purchase_id &&
    existing.referred_user_id === candidate.referred_user_id &&
    existing.affiliate_id === affiliateId &&
    existing.base_cents === candidate.base_cents &&
    existing.rate === candidate.rate &&
    existing.amount_cents === candidate.amount_cents &&
    ["pending", "paid", "void"].includes(existing.status)
  );
}

async function resolveZeroCommissionInsert(
  purchaseId: string,
  purchase: { id: string; member_id: string },
  affiliateId: string,
  candidates: CommissionCandidate[],
): Promise<AffiliateCommissionResult> {
  const db = createAdminClient();
  const { data: currentPurchase, error: currentPurchaseError } = await db
    .from("purchases")
    .select("id, refunded_at")
    .eq("id", purchaseId)
    .maybeSingle();
  if (currentPurchaseError || !currentPurchase) return commissionReview();
  if (currentPurchase.refunded_at) {
    return affiliateResult(
      "no_op",
      "affiliate_superseded_by_refund",
      "not_applicable",
    );
  }

  const [purchaseRowsResult, signupResult] = await Promise.all([
    db
      .from("commissions")
      .select(
        "kind, purchase_id, referred_user_id, affiliate_id, status, base_cents, rate, amount_cents",
      )
      .eq("purchase_id", purchase.id),
    db
      .from("commissions")
      .select(
        "kind, purchase_id, referred_user_id, affiliate_id, status, base_cents, rate, amount_cents",
      )
      .eq("kind", "signup")
      .eq("referred_user_id", purchase.member_id)
      .maybeSingle(),
  ]);
  if (purchaseRowsResult.error || signupResult.error) return commissionReview();

  const rows = (purchaseRowsResult.data ?? []) as ExistingCommissionEvidence[];
  const existingSignup = signupResult.data as ExistingCommissionEvidence | null;
  const expectedKinds = new Set(candidates.map((candidate) => candidate.kind));
  if (
    rows.some((row) => !expectedKinds.has(row.kind as CommissionCandidate["kind"])) ||
    rows.some((row, index) => rows.findIndex((other) => other.kind === row.kind) !== index)
  ) {
    return commissionReview();
  }

  let hasActiveCurrentRow = false;
  let hasVoidedCurrentRow = false;
  let signupAlreadyRecorded = false;
  for (const candidate of candidates) {
    const existing =
      candidate.kind === "sale"
        ? rows.find((row) => row.kind === "sale")
        : existingSignup;
    if (!existing) return commissionReview();

    if (candidate.kind === "signup" && existing.purchase_id !== purchase.id) {
      if (!["pending", "paid", "void"].includes(existing.status)) return commissionReview();
      signupAlreadyRecorded = true;
      continue;
    }
    if (!matchesCandidate(existing, candidate, affiliateId)) return commissionReview();
    if (existing.status === "void") hasVoidedCurrentRow = true;
    else hasActiveCurrentRow = true;
  }

  if (hasActiveCurrentRow) {
    return {
      ...affiliateResult("recorded", "affiliate_commissions_recorded", "not_applicable"),
      insertedCount: 0,
    };
  }
  if (hasVoidedCurrentRow) {
    return affiliateResult(
      "no_op",
      "affiliate_commission_already_void",
      "not_applicable",
    );
  }
  if (signupAlreadyRecorded) {
    return affiliateResult(
      "no_op",
      "affiliate_signup_already_recorded",
      "not_applicable",
    );
  }
  return commissionReview();
}

async function calculateAffiliateCommissionResult(
  purchaseId: string,
): Promise<AffiliateCommissionResult> {
  const db = createAdminClient();
  const { data: purchase, error: purchaseError } = await db
    .from("purchases")
    .select(
      "id, member_id, seller_id, item_title, amount_cents, shipping_cents, fee_cents, created_at, refunded_at",
    )
    .eq("id", purchaseId)
    .maybeSingle();
  if (purchaseError) return commissionReview();
  if (!purchase) return commissionReview("affiliate_rule_provenance_gap");
  if (!purchase.member_id) {
    return affiliateResult("no_op", "affiliate_no_member_identity", "not_applicable");
  }
  if (purchase.refunded_at) {
    return affiliateResult("no_op", "affiliate_superseded_by_refund", "not_applicable");
  }

  const { data: excluded, error: exclusionError } = await db.rpc(
    "service_is_free_invite_customer_excluded",
    { target_user_id: purchase.member_id },
  );
  if (exclusionError || typeof excluded !== "boolean") {
    return commissionReview("affiliate_eligibility_unresolved");
  }
  if (excluded) {
    return affiliateResult("no_op", "affiliate_purchase_ineligible", "not_applicable");
  }

  const { data: eligibility, error: eligibilityError } = await db.rpc(
    "affiliate_purchase_eligibility",
    { target_purchase_id: purchaseId },
  );
  if (eligibilityError) {
    return commissionReview("affiliate_eligibility_unresolved");
  }
  if (eligibility === "excluded_gear" || eligibility === "excluded_apparel") {
    return affiliateResult("ineligible", "affiliate_purchase_ineligible", "ineligible");
  }
  if (eligibility !== "eligible") {
    return commissionReview(
      eligibility === "unknown"
        ? "affiliate_rule_provenance_gap"
        : "affiliate_eligibility_unresolved",
    );
  }

  const { data: referral, error: referralError } = await db
    .from("referrals")
    .select(
      "affiliate_id, expires_at, affiliate:affiliates(status, removed_at, sale_percent, signup_bonus_cents)",
    )
    .eq("referred_user_id", purchase.member_id)
    .maybeSingle();
  if (referralError) return commissionReview();
  if (!referral) {
    // The missing row is a business no-op, not proof of historical affiliate entitlement.
    return affiliateResult("no_op", "affiliate_no_referral", "not_applicable");
  }

  const affiliate = (
    referral as unknown as {
      affiliate: {
        status: string;
        removed_at: string | null;
        sale_percent: string | null;
        signup_bonus_cents: number | null;
      } | null;
    }
  ).affiliate;
  if (!affiliate || affiliate.status !== "approved" || affiliate.removed_at) {
    return commissionReview("affiliate_rule_provenance_gap");
  }

  const purchaseAt = Date.parse(purchase.created_at);
  const referralExpiresAt = Date.parse(referral.expires_at);
  if (!Number.isFinite(purchaseAt) || !Number.isFinite(referralExpiresAt)) {
    return commissionReview("affiliate_rule_provenance_gap");
  }
  if (purchaseAt > referralExpiresAt || purchase.seller_id === referral.affiliate_id) {
    return affiliateResult("ineligible", "affiliate_purchase_ineligible", "ineligible");
  }

  const { data: settingsRow, error: settingsError } = await db
    .from("affiliate_settings")
    .select("*")
    .eq("id", true)
    .maybeSingle();
  if (settingsError) return commissionReview();
  const settings = settingsRow ? settingsFromRow(settingsRow) : DEFAULT_SETTINGS;
  const rates = effectiveRates(settings, affiliate);

  const { data: seller, error: sellerError } = purchase.seller_id
    ? await db
        .from("profiles")
        .select("role")
        .eq("id", purchase.seller_id)
        .maybeSingle()
    : { data: null, error: null };
  if (sellerError || (purchase.seller_id && !seller)) return commissionReview();

  const sale = saleCommission(
    {
      amount_cents: purchase.amount_cents,
      shipping_cents: purchase.shipping_cents,
      fee_cents: purchase.fee_cents,
      platformItem: !purchase.seller_id || seller?.role === "admin",
    },
    settings,
    rates.salePercent,
  );
  const availableAt = addDays(new Date(), settings.hold_days).toISOString();
  const candidates: CommissionCandidate[] = [];
  if (sale.amountCents > 0) {
    candidates.push({
      kind: "sale",
      purchase_id: purchase.id,
      referred_user_id: purchase.member_id,
      description: `Sale: ${purchase.item_title}`.slice(0, 200),
      base_cents: sale.baseCents,
      rate: `${rates.salePercent}%`,
      amount_cents: sale.amountCents,
      available_at: availableAt,
    });
  }
  if (rates.signupBonusCents > 0) {
    candidates.push({
      kind: "signup",
      purchase_id: purchase.id,
      referred_user_id: purchase.member_id,
      description: "Sign-up bonus (first purchase)",
      base_cents: 0,
      rate: `${formatMoney(rates.signupBonusCents)} flat`,
      amount_cents: rates.signupBonusCents,
      available_at: availableAt,
    });
  }
  if (candidates.length === 0) {
    return affiliateResult("no_op", "affiliate_no_commission_amount", "not_applicable");
  }

  const { data: insertedCount, error: commissionError } = await db.rpc(
    "record_affiliate_commissions",
    {
      target_affiliate_id: referral.affiliate_id,
      target_rows: candidates,
    },
  );
  if (commissionError) return commissionReview();
  if (
    typeof insertedCount !== "number" ||
    !Number.isInteger(insertedCount) ||
    insertedCount < 0
  ) {
    return commissionReview();
  }
  if (insertedCount > 0) {
    return {
      ...affiliateResult("recorded", "affiliate_commissions_recorded", "eligible"),
      insertedCount,
    };
  }
  return resolveZeroCommissionInsert(
    purchaseId,
    purchase,
    referral.affiliate_id,
    candidates,
  );
}

// Credits the referring affiliate for a new purchase using the existing business rules. This is
// a fresh post-insert decision only; recovery never recalculates from today's affiliate status or rates.
export async function recordAffiliateCommissions(
  purchaseId: string,
): Promise<AffiliateCommissionResult> {
  let result: AffiliateCommissionResult;
  try {
    result = await calculateAffiliateCommissionResult(purchaseId);
  } catch {
    result = commissionReview();
  }
  await reportAffiliateResult(purchaseId, "commission.create", result);
  return result;
}

// A refund cancels commissions on that purchase that haven't been paid yet. The update is safe to
// retry from a persisted full-refund result; it never recalculates rates or changes paid rows.
export async function voidCommissionsForPurchase(
  purchaseId: string,
): Promise<AffiliateCommissionVoidResult> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("commissions")
    .update({ status: "void" })
    .eq("purchase_id", purchaseId)
    .eq("status", "pending")
    .select("id");

  let result: AffiliateCommissionVoidResult;
  if (error) {
    result = {
      outcome: "retryable_failure",
      safeCode: "commission_void_retryable",
      decisionCode: "not_applicable",
      replayable: true,
    };
  } else if ((data ?? []).length > 0) {
    result = {
      outcome: "recorded",
      safeCode: "affiliate_commissions_voided",
      decisionCode: "not_applicable",
      replayable: false,
      affectedCount: data.length,
    };
  } else {
    const { data: remaining, error: verifyError } = await db
      .from("commissions")
      .select("id")
      .eq("purchase_id", purchaseId)
      .eq("status", "pending");
    result = verifyError || (remaining ?? []).length > 0
      ? {
          outcome: "retryable_failure",
          safeCode: "commission_void_retryable",
          decisionCode: "not_applicable",
          replayable: true,
        }
      : {
          outcome: "no_op",
          safeCode: "no_pending_commissions",
          decisionCode: "not_applicable",
          replayable: false,
          affectedCount: 0,
        };
  }

  await reportAffiliateResult(purchaseId, "commission.void", result);
  return result;
}

// Recovery requires the caller's claimed immutable refund evidence and rechecks the persisted
// purchase marker before touching commissions. It never recalculates historical eligibility/rates.
export async function recoverCommissionVoidForPurchase(
  purchaseId: string,
): Promise<AffiliateCommissionVoidResult> {
  const { data: purchase, error } = await createAdminClient()
    .from("purchases")
    .select("id, refunded_at")
    .eq("id", purchaseId)
    .maybeSingle();
  if (error) {
    const result: AffiliateCommissionVoidResult = {
      outcome: "retryable_failure",
      safeCode: "commission_void_retryable",
      decisionCode: "not_applicable",
      replayable: true,
    };
    await reportAffiliateResult(purchaseId, "commission.void", result);
    return result;
  }
  if (!purchase?.refunded_at) {
    const result: AffiliateCommissionVoidResult = {
      outcome: "needs_review",
      safeCode: "commission_void_refund_evidence_missing",
      decisionCode: "missing_historical_inputs",
      replayable: false,
    };
    await reportAffiliateResult(purchaseId, "commission.void", result);
    return result;
  }
  return voidCommissionsForPurchase(purchaseId);
}
