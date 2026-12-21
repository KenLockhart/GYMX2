import { beforeEach, describe, expect, it, vi } from "vitest";

type TableResult = { data: unknown; error: unknown };
type MockQuery = Promise<TableResult> & {
  select: (...args: unknown[]) => MockQuery;
  eq: (...args: unknown[]) => MockQuery;
  is: (...args: unknown[]) => MockQuery;
  update: (...args: unknown[]) => MockQuery;
  maybeSingle: () => Promise<TableResult>;
};

const mocks = vi.hoisted(() => ({
  finance: vi.fn(),
  rpc: vi.fn(),
  tableQuery: vi.fn(),
  tableResults: {} as Record<string, TableResult[]>,
  eligibility: "eligible" as unknown,
  eligibilityError: null as unknown,
  excludedCustomer: false,
  commissionResult: { data: 2, error: null } as TableResult,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/finance/capture-server", () => ({
  recordFinanceDomainOutcome: mocks.finance,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: mocks.rpc,
    from: (table: string) => mocks.tableQuery(table),
  }),
}));

import {
  attributeSignup,
  recordAffiliateCommissions,
  recoverCommissionVoidForPurchase,
  voidCommissionsForPurchase,
} from "./affiliate-server";

const PURCHASE_ID = "e3000000-0000-4000-8000-000000000003";
const MEMBER_ID = "e2000000-0000-4000-8000-000000000002";
const AFFILIATE_ID = "e1000000-0000-4000-8000-000000000001";

const purchase = {
  id: PURCHASE_ID,
  member_id: MEMBER_ID,
  seller_id: null,
  item_title: "Synthetic ebook",
  amount_cents: 10000,
  shipping_cents: 100,
  fee_cents: 1000,
  created_at: "2026-12-01T00:00:00Z",
  refunded_at: null,
};

const referral = {
  affiliate_id: AFFILIATE_ID,
  expires_at: "2027-12-01T00:00:00Z",
  affiliate: {
    status: "approved",
    removed_at: null,
    sale_percent: null,
    signup_bonus_cents: null,
  },
};

const settings = {
  sale_percent: 10,
  sale_base: "platform_share",
  signup_bonus_cents: 500,
  hold_days: 30,
  attribution_months: 12,
  cookie_days: 30,
  min_payout_cents: 2500,
};

function queryFor(result: TableResult): MockQuery {
  const query = Object.assign(Promise.resolve(result), {
    select: () => query,
    eq: () => query,
    is: () => query,
    update: () => query,
    maybeSingle: async () => result,
  }) as MockQuery;
  return query;
}

function queueTable(table: string, ...results: TableResult[]) {
  mocks.tableResults[table] = results;
}

function queueFreshCommissionCalculation(overrides: {
  purchase?: Record<string, unknown> | null;
  referral?: Record<string, unknown> | null;
  settings?: Record<string, unknown> | null;
} = {}) {
  queueTable("purchases", { data: overrides.purchase === undefined ? purchase : overrides.purchase, error: null });
  if (overrides.referral !== undefined) {
    queueTable("referrals", { data: overrides.referral, error: null });
  } else {
    queueTable("referrals", { data: referral, error: null });
  }
  if (overrides.settings !== undefined) {
    queueTable("affiliate_settings", { data: overrides.settings, error: null });
  } else {
    queueTable("affiliate_settings", { data: settings, error: null });
  }
}

function commissionRow(kind: "sale" | "signup", status: "pending" | "paid" | "void", purchaseId = PURCHASE_ID) {
  return kind === "sale"
    ? {
        kind,
        purchase_id: purchaseId,
        referred_user_id: MEMBER_ID,
        affiliate_id: AFFILIATE_ID,
        status,
        base_cents: 9900,
        rate: "10%",
        amount_cents: 990,
      }
    : {
        kind,
        purchase_id: purchaseId,
        referred_user_id: MEMBER_ID,
        affiliate_id: AFFILIATE_ID,
        status,
        base_cents: 0,
        rate: "$5.00 flat",
        amount_cents: 500,
      };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.tableResults = {};
  mocks.eligibility = "eligible";
  mocks.eligibilityError = null;
  mocks.excludedCustomer = false;
  mocks.commissionResult = { data: 2, error: null };
  mocks.tableQuery.mockImplementation((table: string) => {
    return queryFor(mocks.tableResults[table]?.shift() ?? { data: null, error: null });
  });
  mocks.rpc.mockImplementation((name: string) => {
    if (name === "affiliate_purchase_eligibility") {
      return Promise.resolve({ data: mocks.eligibility, error: mocks.eligibilityError });
    }
    if (name === "record_affiliate_commissions") {
      return Promise.resolve(mocks.commissionResult);
    }
    if (name === "service_is_free_invite_customer_excluded") {
      return Promise.resolve({ data: mocks.excludedCustomer, error: null });
    }
    throw new Error(`Unexpected RPC: ${name}`);
  });
  mocks.finance.mockImplementation(async (input: { outcome: string }) => ({
    status: "recorded",
    outcome: input.outcome,
  }));
});

describe("recordAffiliateCommissions domain outcomes", () => {
  it("records the existing sale and signup calculation and reports an actual insert", async () => {
    queueFreshCommissionCalculation();

    await expect(recordAffiliateCommissions(PURCHASE_ID)).resolves.toMatchObject({
      outcome: "recorded",
      safeCode: "affiliate_commissions_recorded",
      decisionCode: "eligible",
      replayable: false,
      insertedCount: 2,
    });

    const [, args] = mocks.rpc.mock.calls.find(([name]) => name === "record_affiliate_commissions") as [string, {
      target_affiliate_id: string;
      target_rows: Array<Record<string, unknown>>;
    }];
    expect(args.target_affiliate_id).toBe(AFFILIATE_ID);
    expect(args.target_rows.map((row) => row.kind)).toEqual(["sale", "signup"]);
    expect(args.target_rows[0]).toMatchObject({
      purchase_id: PURCHASE_ID,
      base_cents: 9900,
      amount_cents: 990,
    });
    expect(mocks.finance).toHaveBeenCalledWith({
      source_kind: "purchase",
      source_id: PURCHASE_ID,
      stage: "commission.create",
      outcome: "recorded",
      safe_code: "affiliate_commissions_recorded",
      safe_evidence: { decision_code: "eligible", replayable: false },
    });
  });

  it("keeps finance inactive compatible with the existing commission decision", async () => {
    queueFreshCommissionCalculation();
    mocks.finance.mockResolvedValue({ status: "inactive" });

    await expect(recordAffiliateCommissions(PURCHASE_ID)).resolves.toMatchObject({
      outcome: "recorded",
      insertedCount: 2,
    });
    expect(mocks.rpc).toHaveBeenCalledWith("record_affiliate_commissions", expect.anything());
  });

  it("reports a known product exclusion as ineligible", async () => {
    queueTable("purchases", { data: purchase, error: null });
    mocks.eligibility = "excluded_gear";

    await expect(recordAffiliateCommissions(PURCHASE_ID)).resolves.toMatchObject({
      outcome: "ineligible",
      safeCode: "affiliate_purchase_ineligible",
      decisionCode: "ineligible",
    });
    expect(mocks.rpc).toHaveBeenCalledWith("affiliate_purchase_eligibility", { target_purchase_id: PURCHASE_ID });
    expect(mocks.finance).toHaveBeenCalledWith(expect.objectContaining({
      stage: "commission.create",
      outcome: "ineligible",
      safe_code: "affiliate_purchase_ineligible",
    }));
  });

  it("does not attribute or earn a customer referral for a permanently excluded Free Invite customer", async () => {
    queueTable("purchases", { data: purchase, error: null });
    mocks.excludedCustomer = true;

    await expect(recordAffiliateCommissions(PURCHASE_ID)).resolves.toMatchObject({
      outcome: "no_op",
      safeCode: "affiliate_purchase_ineligible",
      decisionCode: "not_applicable",
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "service_is_free_invite_customer_excluded",
      { target_user_id: MEMBER_ID },
    );
    expect(mocks.rpc).not.toHaveBeenCalledWith("record_affiliate_commissions", expect.anything());
    expect(mocks.tableQuery).toHaveBeenCalledTimes(1);
  });

  it("skips referral attribution for an excluded invite customer while allowing the affiliate code lookup", async () => {
    queueTable("affiliates", { data: { user_id: AFFILIATE_ID, code: "invite-code" }, error: null });
    mocks.excludedCustomer = true;

    await expect(attributeSignup(MEMBER_ID, "invite-code")).resolves.toBeUndefined();

    expect(mocks.rpc).toHaveBeenCalledWith(
      "service_is_free_invite_customer_excluded",
      { target_user_id: MEMBER_ID },
    );
    expect(mocks.tableQuery).toHaveBeenCalledTimes(1);
  });

  it("keeps an unknown eligibility result in needs-review instead of ineligible", async () => {
    queueTable("purchases", { data: purchase, error: null });
    mocks.eligibility = "unknown";

    await expect(recordAffiliateCommissions(PURCHASE_ID)).resolves.toMatchObject({
      outcome: "needs_review",
      safeCode: "affiliate_rule_provenance_gap",
      decisionCode: "missing_historical_inputs",
    });
    expect(mocks.rpc).toHaveBeenCalledWith("affiliate_purchase_eligibility", { target_purchase_id: PURCHASE_ID });
    expect(mocks.finance).toHaveBeenCalledWith(expect.objectContaining({
      outcome: "needs_review",
      safe_code: "affiliate_rule_provenance_gap",
    }));
  });

  it("reports missing purchase data as unknown, distinct from a known guest no-op", async () => {
    queueTable("purchases", { data: null, error: null });
    await expect(recordAffiliateCommissions(PURCHASE_ID)).resolves.toMatchObject({
      outcome: "needs_review",
      safeCode: "affiliate_rule_provenance_gap",
    });
    expect(mocks.rpc).not.toHaveBeenCalled();

    vi.resetAllMocks();
    mocks.tableResults = {};
    mocks.tableQuery.mockImplementation((table: string) =>
      queryFor(mocks.tableResults[table]?.shift() ?? { data: null, error: null }),
    );
    mocks.finance.mockImplementation(async (input: { outcome: string }) => ({
      status: "recorded",
      outcome: input.outcome,
    }));
    queueTable("purchases", {
      data: { ...purchase, member_id: null },
      error: null,
    });
    await expect(recordAffiliateCommissions(PURCHASE_ID)).resolves.toMatchObject({
      outcome: "no_op",
      safeCode: "affiliate_no_member_identity",
      decisionCode: "not_applicable",
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("reports a refund as a creation no-op and leaves voiding to the refund stage", async () => {
    queueTable("purchases", {
      data: { ...purchase, refunded_at: "2026-12-02T00:00:00Z" },
      error: null,
    });

    await expect(recordAffiliateCommissions(PURCHASE_ID)).resolves.toMatchObject({
      outcome: "no_op",
      safeCode: "affiliate_superseded_by_refund",
      decisionCode: "not_applicable",
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.finance).toHaveBeenCalledWith(expect.objectContaining({
      stage: "commission.create",
      outcome: "no_op",
      safe_code: "affiliate_superseded_by_refund",
    }));
  });

  it("reports no referral as a bounded no-op, not proof of historical entitlement", async () => {
    queueTable("purchases", { data: purchase, error: null });
    queueTable("referrals", { data: null, error: null });

    await expect(recordAffiliateCommissions(PURCHASE_ID)).resolves.toMatchObject({
      outcome: "no_op",
      safeCode: "affiliate_no_referral",
      decisionCode: "not_applicable",
    });
    expect(mocks.finance).toHaveBeenCalledWith(expect.objectContaining({
      safe_code: "affiliate_no_referral",
      safe_evidence: { decision_code: "not_applicable", replayable: false },
    }));
    expect(mocks.rpc).toHaveBeenCalledWith("affiliate_purchase_eligibility", { target_purchase_id: PURCHASE_ID });
  });

  it("marks a changed affiliate status as provenance review, not historical ineligibility", async () => {
    queueFreshCommissionCalculation({
      referral: {
        ...referral,
        affiliate: { ...referral.affiliate, status: "rejected" },
      },
    });

    await expect(recordAffiliateCommissions(PURCHASE_ID)).resolves.toMatchObject({
      outcome: "needs_review",
      safeCode: "affiliate_rule_provenance_gap",
      decisionCode: "missing_historical_inputs",
    });
    expect(mocks.rpc).not.toHaveBeenCalledWith("record_affiliate_commissions", expect.anything());
  });

  it.each(["pending", "paid"] as const)(
    "verifies persisted %s rows before treating a zero insert count as recorded",
    async (status) => {
      queueFreshCommissionCalculation();
      queueTable("purchases", { data: purchase, error: null }, { data: purchase, error: null });
      queueTable("commissions", {
        data: [commissionRow("sale", status), commissionRow("signup", status)],
        error: null,
      }, { data: commissionRow("signup", status), error: null });
      mocks.commissionResult = { data: 0, error: null };

      await expect(recordAffiliateCommissions(PURCHASE_ID)).resolves.toMatchObject({
        outcome: "recorded",
        safeCode: "affiliate_commissions_recorded",
        decisionCode: "not_applicable",
        replayable: false,
        insertedCount: 0,
      });
      expect(mocks.finance).toHaveBeenCalledWith(expect.objectContaining({
        outcome: "recorded",
        safe_code: "affiliate_commissions_recorded",
        safe_evidence: { decision_code: "not_applicable", replayable: false },
      }));
    },
  );

  it("does not reinterpret a persisted void row as newly earned commission after a zero insert", async () => {
    queueFreshCommissionCalculation();
    queueTable("purchases", { data: purchase, error: null }, { data: purchase, error: null });
    queueTable("commissions", {
      data: [commissionRow("sale", "void"), commissionRow("signup", "void")],
      error: null,
    }, { data: commissionRow("signup", "void"), error: null });
    mocks.commissionResult = { data: 0, error: null };

    await expect(recordAffiliateCommissions(PURCHASE_ID)).resolves.toMatchObject({
      outcome: "no_op",
      safeCode: "affiliate_commission_already_void",
      decisionCode: "not_applicable",
    });
  });

  it("uses the persisted refund marker to resolve a zero-count refund race", async () => {
    queueFreshCommissionCalculation();
    queueTable("purchases", { data: purchase, error: null }, {
      data: { id: PURCHASE_ID, refunded_at: "2026-12-02T00:00:00Z" },
      error: null,
    });
    mocks.commissionResult = { data: 0, error: null };

    await expect(recordAffiliateCommissions(PURCHASE_ID)).resolves.toMatchObject({
      outcome: "no_op",
      safeCode: "affiliate_superseded_by_refund",
      decisionCode: "not_applicable",
    });
    expect(mocks.tableQuery).not.toHaveBeenCalledWith("commissions");
  });

  it("leaves an unexplained zero insert count in needs-review", async () => {
    queueFreshCommissionCalculation();
    queueTable("purchases", { data: purchase, error: null }, { data: purchase, error: null });
    queueTable("commissions", { data: [], error: null }, { data: null, error: null });
    mocks.commissionResult = { data: 0, error: null };

    await expect(recordAffiliateCommissions(PURCHASE_ID)).resolves.toMatchObject({
      outcome: "needs_review",
      safeCode: "affiliate_commission_rpc_unresolved",
      decisionCode: "missing_historical_inputs",
    });
  });

  it("reports an already-used signup slot as a no-op when it is the only candidate", async () => {
    queueFreshCommissionCalculation({
      settings: { ...settings, sale_percent: 0, signup_bonus_cents: 500 },
    });
    queueTable("purchases", { data: purchase, error: null }, { data: purchase, error: null });
    queueTable("commissions", { data: [], error: null }, {
      data: commissionRow("signup", "paid", "previous-purchase"),
      error: null,
    });
    mocks.commissionResult = { data: 0, error: null };

    await expect(recordAffiliateCommissions(PURCHASE_ID)).resolves.toMatchObject({
      outcome: "no_op",
      safeCode: "affiliate_signup_already_recorded",
      decisionCode: "not_applicable",
    });
  });

  it("reports a zero-amount decision without calling the commission RPC", async () => {
    queueFreshCommissionCalculation({
      settings: { ...settings, sale_percent: 0, signup_bonus_cents: 0 },
    });

    await expect(recordAffiliateCommissions(PURCHASE_ID)).resolves.toMatchObject({
      outcome: "no_op",
      safeCode: "affiliate_no_commission_amount",
      decisionCode: "not_applicable",
      replayable: false,
    });
    expect(mocks.rpc).toHaveBeenCalledWith("affiliate_purchase_eligibility", { target_purchase_id: PURCHASE_ID });
  });

  it("keeps an RPC failure unresolved instead of converting it into ineligible", async () => {
    queueFreshCommissionCalculation();
    mocks.commissionResult = { data: null, error: { code: "23514" } };

    await expect(recordAffiliateCommissions(PURCHASE_ID)).resolves.toMatchObject({
      outcome: "needs_review",
      safeCode: "affiliate_commission_rpc_unresolved",
    });
    expect(mocks.finance).toHaveBeenCalledWith(expect.objectContaining({
      outcome: "needs_review",
      safe_code: "affiliate_commission_rpc_unresolved",
    }));
  });

  it("propagates failure to persist the stage result", async () => {
    queueFreshCommissionCalculation();
    mocks.finance.mockRejectedValue(new Error("capture database unavailable"));

    await expect(recordAffiliateCommissions(PURCHASE_ID)).rejects.toThrow(
      "capture database unavailable",
    );
  });
});

describe("voidCommissionsForPurchase", () => {
  it("records successful voiding of pending rows", async () => {
    queueTable("commissions", { data: [{ id: "commission-1" }], error: null });

    await expect(voidCommissionsForPurchase(PURCHASE_ID)).resolves.toMatchObject({
      outcome: "recorded",
      safeCode: "affiliate_commissions_voided",
      affectedCount: 1,
    });
    expect(mocks.finance).toHaveBeenCalledWith(expect.objectContaining({
      stage: "commission.void",
      outcome: "recorded",
      safe_code: "affiliate_commissions_voided",
    }));
  });

  it("reports update errors as replayable failures", async () => {
    queueTable("commissions", { data: null, error: { code: "08006" } });

    await expect(voidCommissionsForPurchase(PURCHASE_ID)).resolves.toMatchObject({
      outcome: "retryable_failure",
      safeCode: "commission_void_retryable",
      replayable: true,
    });
    expect(mocks.finance).toHaveBeenCalledWith(expect.objectContaining({
      stage: "commission.void",
      outcome: "retryable_failure",
      safe_code: "commission_void_retryable",
      safe_evidence: { decision_code: "not_applicable", replayable: true },
    }));
  });

  it("verifies no pending rows remain before reporting the idempotent no-op", async () => {
    queueTable("commissions", { data: [], error: null }, { data: [], error: null });

    await expect(voidCommissionsForPurchase(PURCHASE_ID)).resolves.toMatchObject({
      outcome: "no_op",
      safeCode: "no_pending_commissions",
    });
    expect(mocks.tableQuery).toHaveBeenCalledTimes(2);
  });

  it("leaves a concurrent pending row retryable when the post-update check still sees it", async () => {
    queueTable("commissions", { data: [], error: null }, {
      data: [{ id: "commission-still-pending" }],
      error: null,
    });

    await expect(voidCommissionsForPurchase(PURCHASE_ID)).resolves.toMatchObject({
      outcome: "retryable_failure",
      safeCode: "commission_void_retryable",
      replayable: true,
    });
  });
});

describe("recoverCommissionVoidForPurchase", () => {
  it("rechecks persisted refund state and retries only the DB void", async () => {
    queueTable("purchases", {
      data: { id: PURCHASE_ID, refunded_at: "2026-12-02T00:00:00Z" },
      error: null,
    });
    queueTable("commissions", { data: [{ id: "commission-pending" }], error: null });

    await expect(recoverCommissionVoidForPurchase(PURCHASE_ID)).resolves.toMatchObject({
      outcome: "recorded",
      safeCode: "affiliate_commissions_voided",
    });
    expect(mocks.tableQuery.mock.calls.map(([table]) => table)).toEqual([
      "purchases",
      "commissions",
    ]);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("does not void commissions without persisted refund state", async () => {
    queueTable("purchases", {
      data: { id: PURCHASE_ID, refunded_at: null },
      error: null,
    });

    await expect(recoverCommissionVoidForPurchase(PURCHASE_ID)).resolves.toMatchObject({
      outcome: "needs_review",
      safeCode: "commission_void_refund_evidence_missing",
      replayable: false,
    });
    expect(mocks.tableQuery).toHaveBeenCalledTimes(1);
    expect(mocks.finance).toHaveBeenCalledWith(expect.objectContaining({
      stage: "commission.void",
      outcome: "needs_review",
      safe_code: "commission_void_refund_evidence_missing",
    }));
  });
});
