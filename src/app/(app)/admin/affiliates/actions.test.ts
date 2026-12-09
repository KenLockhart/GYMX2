import { beforeEach, describe, expect, it, vi } from "vitest";

const AFFILIATE_ID = "e0000000-0000-4000-8000-000000000002";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  readyRows: [] as { id: string; amount_cents: number }[],
  eligibility: new Map<string, string>(),
  transferCreate: vi.fn(),
  minPayoutCents: 2500,
  refreshPayouts: vi.fn(),
  revalidatePath: vi.fn(),
  after: vi.fn(),
  updateIds: [] as string[],
  authenticatedRemovalRpc: vi.fn(),
  createClient: vi.fn(),
  transferList: vi.fn(),
  payoutRpc: vi.fn(),
  loadRecipient: vi.fn(),
  sendEmail: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({
  requireAdmin: mocks.requireAdmin,
}));
vi.mock("@/lib/affiliate-payouts", () => ({
  refreshAffiliatePayouts: mocks.refreshPayouts,
}));
vi.mock("@/lib/affiliate-server", () => ({
  loadProgramSettings: vi.fn(async () => ({
    min_payout_cents: mocks.minPayoutCents,
  })),
}));
vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({
    transfers: { create: mocks.transferCreate, list: mocks.transferList },
  }),
  isStripeConfigured: () => true,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      let operation = "select";
      let updateIds: string[] = [];
      const query = {
        select: vi.fn(() => query),
        eq: vi.fn(() => query),
        is: vi.fn(() => query),
        lte: vi.fn(() => query),
        order: vi.fn(() => query),
        range: vi.fn(() => query),
        maybeSingle: vi.fn(async () => ({
          data: { stripe_account_id: "acct_synthetic" },
          error: null,
        })),
        insert: vi.fn(() => {
          operation = "insert";
          return query;
        }),
        single: vi.fn(async () => ({ data: { id: "payout_synthetic" }, error: null })),
        update: vi.fn(() => {
          operation = "update";
          return query;
        }),
        in: vi.fn((_column: string, ids: string[]) => {
          updateIds = ids;
          mocks.updateIds = ids;
          return query;
        }),
        then: (
          resolve: (value: unknown) => unknown,
          reject?: (reason: unknown) => unknown,
        ) => {
          const result =
            operation === "update"
              ? { data: updateIds.map((id) => ({ id })), error: null }
              : table === "commissions"
                ? {
                    data: mocks.readyRows,
                    count: mocks.readyRows.length,
                    error: null,
                  }
                : { data: null, error: null };
          return Promise.resolve(result).then(resolve, reject);
        },
      };
      return query;
    },
    rpc: (name: string, args: { target_commission_ids: string[] } | unknown) => {
      if (name === "affiliate_commission_eligibility") {
        const ids = (args as { target_commission_ids: string[] }).target_commission_ids;
        return Promise.resolve({
          error: null,
          data: ids.map((commission_id) => ({
            commission_id,
            status: "pending",
            eligibility: mocks.eligibility.get(commission_id) ?? "unknown",
          })),
        });
      }
      throw new Error(`Unexpected Admin-client RPC: ${name}`);
    },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: mocks.createClient,
}));

vi.mock("@/lib/email", () => ({
  loadRecipient: mocks.loadRecipient,
  sendEmail: mocks.sendEmail,
}));
vi.mock("@/lib/email-templates", () => ({
  affiliateDecisionEmail: vi.fn(),
  affiliatePayoutEmail: vi.fn(),
}));
vi.mock("@/i18n/phrases", () => ({ translate: vi.fn() }));
vi.mock("@/lib/supabase/env", () => ({ getSiteUrl: () => "https://example.test" }));

import { payAffiliate, removeAffiliate } from "./actions";

// An in-memory stand-in for the payout claim RPCs (20261215050000), with the same rules: one
// open attempt per affiliate, a transfer recorded before completion, release only without one.
type Attempt = {
  attempt_id: string;
  amount_cents: number;
  commission_count: number;
  status: "processing" | "paid" | "released";
  stripe_transfer_id: string | null;
  exception_count: number;
};
const payouts = {
  attempts: [] as Attempt[],
  paid: new Set<string>(),
  claimed: new Map<string, string>(),
  failNext: new Set<string>(),
  exceptionsOnComplete: 0,
};
// Stripe transfers that exist, by transfer group. The fake create does not replay idempotency
// keys, so a second create would show up here as a second transfer.
const stripeTransfers: { id: string; transfer_group?: string }[] = [];

function rpcError(message: string, code: string, hint?: string) {
  return { data: null, error: { message, code, hint } };
}

async function fakePayoutRpc(name: string, args: Record<string, unknown>) {
  if (payouts.failNext.delete(name)) return rpcError("Synthetic failure", "XX000");
  const find = () => payouts.attempts.find((row) => row.attempt_id === args.target_attempt_id);
  if (name === "admin_claim_affiliate_payout") {
    const open = payouts.attempts.find((row) => row.status === "processing");
    if (open) return { data: { ...open, resumed: true }, error: null };
    const ids = args.target_commission_ids as string[];
    if (ids.some((id) => payouts.paid.has(id) || payouts.claimed.has(id)))
      return rpcError("Ready commissions changed", "40001", "changed");
    const total = ids.reduce(
      (sum, id) => sum + (mocks.readyRows.find((row) => row.id === id)?.amount_cents ?? 0),
      0,
    );
    if (ids.length === 0 || total <= 0)
      return rpcError("Nothing ready", "P0001", "nothing_ready");
    if (total < mocks.minPayoutCents)
      return rpcError("Below the minimum", "P0001", "below_minimum");
    const attempt: Attempt = {
      attempt_id: `e2000000-0000-4000-8000-00000000000${payouts.attempts.length + 1}`,
      amount_cents: total,
      commission_count: ids.length,
      status: "processing",
      stripe_transfer_id: null,
      exception_count: 0,
    };
    payouts.attempts.push(attempt);
    for (const id of ids) payouts.claimed.set(id, attempt.attempt_id);
    return { data: { ...attempt, resumed: false }, error: null };
  }
  const attempt = find();
  if (!attempt) return rpcError("Payout attempt not found", "22023");
  if (name === "admin_record_affiliate_payout_transfer") {
    if (attempt.stripe_transfer_id && attempt.stripe_transfer_id !== args.target_transfer_id)
      return rpcError("Different transfer", "23514");
    if (attempt.status !== "processing" && !attempt.stripe_transfer_id)
      return rpcError("No longer open", "23514");
    attempt.stripe_transfer_id = args.target_transfer_id as string;
    return { data: { ...attempt }, error: null };
  }
  if (name === "admin_complete_affiliate_payout") {
    if (attempt.status === "paid") return { data: { ...attempt }, error: null };
    if (attempt.status !== "processing" || !attempt.stripe_transfer_id)
      return rpcError("Record the transfer first", "23514");
    const claimedIds = [...payouts.claimed]
      .filter(([, attemptId]) => attemptId === attempt.attempt_id)
      .map(([id]) => id);
    for (const id of claimedIds.slice(payouts.exceptionsOnComplete)) payouts.paid.add(id);
    attempt.exception_count = payouts.exceptionsOnComplete;
    attempt.status = "paid";
    return { data: { ...attempt }, error: null };
  }
  if (name === "admin_release_affiliate_payout") {
    if (attempt.status === "released") return { data: { ...attempt }, error: null };
    if (attempt.status === "paid" || attempt.stripe_transfer_id)
      return rpcError("Cannot release", "23514");
    for (const [id, attemptId] of [...payouts.claimed])
      if (attemptId === attempt.attempt_id) payouts.claimed.delete(id);
    attempt.status = "released";
    return { data: { ...attempt }, error: null };
  }
  throw new Error(`Unexpected payout RPC: ${name}`);
}

function payoutForm() {
  const data = new FormData();
  data.set("user_id", AFFILIATE_ID);
  return data;
}

function setReadyRows(
  rows: { id: string; amount_cents: number; eligibility: string }[],
) {
  mocks.readyRows = rows.map(({ id, amount_cents }) => ({ id, amount_cents }));
  mocks.eligibility = new Map(rows.map(({ id, eligibility }) => [id, eligibility]));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAdmin.mockResolvedValue({
    profile: { id: "e0000000-0000-4000-8000-000000000001", role: "admin" },
  });
  mocks.refreshPayouts.mockResolvedValue(true);
  mocks.transferCreate.mockResolvedValue({ id: "tr_synthetic" });
  mocks.minPayoutCents = 2500;
  mocks.readyRows = [];
  mocks.eligibility.clear();
  mocks.updateIds = [];
  mocks.authenticatedRemovalRpc.mockResolvedValue({
    data: "e1000000-0000-4000-8000-000000000009",
    error: null,
  });
  mocks.createClient.mockResolvedValue({
    rpc: (name: string, args: Record<string, unknown>) =>
      name === "admin_remove_affiliate"
        ? mocks.authenticatedRemovalRpc(name, args)
        : mocks.payoutRpc(name, args),
  });
  payouts.attempts = [];
  payouts.paid.clear();
  payouts.claimed.clear();
  payouts.failNext.clear();
  payouts.exceptionsOnComplete = 0;
  stripeTransfers.length = 0;
  mocks.payoutRpc.mockImplementation(fakePayoutRpc);
  mocks.transferCreate.mockImplementation(async (params: { transfer_group?: string }) => {
    const transfer = {
      id: `tr_synthetic_${stripeTransfers.length + 1}`,
      transfer_group: params.transfer_group,
    };
    stripeTransfers.push(transfer);
    return transfer;
  });
  mocks.transferList.mockImplementation(async ({ transfer_group }: { transfer_group: string }) => ({
    data: stripeTransfers.filter((row) => row.transfer_group === transfer_group),
  }));
});

function payoutCalls(name: string) {
  return mocks.payoutRpc.mock.calls.filter(([called]) => called === name);
}

describe("removeAffiliate", () => {
  it("requires a valid reason and records removal through the Admin RPC", async () => {
    const data = payoutForm();
    data.set("reason", "Repeated policy violations");

    const result = await removeAffiliate({}, data);

    expect(result.message).toContain("earnings, and payout history are preserved");
    expect(mocks.requireAdmin).toHaveBeenCalledOnce();
    expect(mocks.createClient).toHaveBeenCalledOnce();
    expect(mocks.authenticatedRemovalRpc).toHaveBeenCalledWith(
      "admin_remove_affiliate",
      {
        target_user_id: AFFILIATE_ID,
        target_reason: "Repeated policy violations",
      },
    );
  });

  it("does not call the RPC for a missing or short reason", async () => {
    const data = payoutForm();
    data.set("reason", "  no  ");

    const result = await removeAffiliate({}, data);

    expect(result.error).toContain("between 8 and 1,000 characters");
    expect(mocks.authenticatedRemovalRpc).not.toHaveBeenCalled();
  });

  it("does not report success when the RPC fails or returns no audit ID", async () => {
    const data = payoutForm();
    data.set("reason", "Policy violation confirmed");
    mocks.authenticatedRemovalRpc.mockResolvedValueOnce({ data: null, error: null });

    const result = await removeAffiliate({}, data);

    expect(result.error).toContain("couldn't remove");
  });
});

describe("payAffiliate eligibility filter", () => {
  it("does not call Stripe when the ready set contains only Gear or apparel", async () => {
    setReadyRows([
      { id: "gear-commission", amount_cents: 4000, eligibility: "excluded_gear" },
      { id: "apparel-commission", amount_cents: 4000, eligibility: "excluded_apparel" },
    ]);

    const result = await payAffiliate({}, payoutForm());

    expect(result.error).toContain("no eligible commissions");
    expect(mocks.refreshPayouts).not.toHaveBeenCalled();
    expect(mocks.transferCreate).not.toHaveBeenCalled();
  });

  it("does not create a zero-value payout when the configured minimum is zero", async () => {
    mocks.minPayoutCents = 0;
    setReadyRows([
      { id: "gear-commission", amount_cents: 4000, eligibility: "excluded_gear" },
      { id: "apparel-commission", amount_cents: 4000, eligibility: "excluded_apparel" },
    ]);

    const result = await payAffiliate({}, payoutForm());

    expect(result.error).toContain("no eligible commissions");
    expect(mocks.refreshPayouts).not.toHaveBeenCalled();
    expect(mocks.transferCreate).not.toHaveBeenCalled();
  });

  it("does not let an excluded Gear row satisfy the payout minimum", async () => {
    setReadyRows([
      { id: "accessory-commission", amount_cents: 1200, eligibility: "eligible" },
      { id: "gear-commission", amount_cents: 3000, eligibility: "excluded_gear" },
    ]);

    const result = await payAffiliate({}, payoutForm());

    expect(result.error).toContain("Only $12.00 is ready");
    expect(mocks.transferCreate).not.toHaveBeenCalled();
  });

  it("transfers only the eligible rows after the filtered total reaches the minimum", async () => {
    setReadyRows([
      { id: "accessory-commission", amount_cents: 3000, eligibility: "eligible" },
      { id: "gear-commission", amount_cents: 5000, eligibility: "excluded_gear" },
    ]);

    await payAffiliate({}, payoutForm());

    expect(mocks.refreshPayouts).toHaveBeenCalledOnce();
    expect(mocks.transferCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 3000,
        description: "GYMX2 affiliate commissions (1)",
      }),
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
    );
    expect(payoutCalls("admin_claim_affiliate_payout")[0][1]).toEqual({
      target_affiliate_id: AFFILIATE_ID,
      target_commission_ids: ["accessory-commission"],
    });
    expect(mocks.updateIds).toEqual([]);
    expect(payouts.paid).toEqual(new Set(["accessory-commission"]));
  });
});

describe("payAffiliate claims before paying", () => {
  const ready = [
    { id: "membership-commission-1", amount_cents: 1500, eligibility: "eligible" },
    { id: "membership-commission-2", amount_cents: 1500, eligibility: "eligible" },
  ];

  it("claims, transfers with a key from the attempt, records the transfer and completes", async () => {
    setReadyRows(ready);

    const result = await payAffiliate({}, payoutForm());

    expect(result).toEqual({ message: "Paid $30.00." });
    const attemptId = payouts.attempts[0].attempt_id;
    expect(mocks.transferCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 3000,
        transfer_group: `gymx2-affiliate-payout-${attemptId}`,
        metadata: { affiliate_id: AFFILIATE_ID, payout_attempt_id: attemptId },
      }),
      { idempotencyKey: `gymx2-affiliate-payout-${attemptId}` },
    );
    expect(payoutCalls("admin_record_affiliate_payout_transfer")[0][1]).toEqual({
      target_attempt_id: attemptId,
      target_transfer_id: "tr_synthetic_1",
    });
    expect(payouts.attempts[0]).toMatchObject({
      status: "paid",
      stripe_transfer_id: "tr_synthetic_1",
    });
    expect(payouts.paid.size).toBe(2);
  });

  it("finds the sent transfer on retry after recording failed, instead of paying again", async () => {
    setReadyRows(ready);
    payouts.failNext.add("admin_record_affiliate_payout_transfer");

    const first = await payAffiliate({}, payoutForm());

    expect(first.error).toContain("Stripe sent the money (tr_synthetic_1)");
    expect(first.error).toContain("press Pay again");
    expect(payoutCalls("admin_release_affiliate_payout")).toHaveLength(0);
    expect(payouts.attempts[0].status).toBe("processing");
    expect(payouts.paid.size).toBe(0);

    const second = await payAffiliate({}, payoutForm());

    expect(second).toEqual({ message: "Paid $30.00." });
    expect(mocks.transferCreate).toHaveBeenCalledOnce();
    expect(stripeTransfers).toHaveLength(1);
    expect(payouts.attempts).toHaveLength(1);
    expect(payouts.attempts[0]).toMatchObject({
      status: "paid",
      stripe_transfer_id: "tr_synthetic_1",
    });
  });

  it("finishes from the stored transfer id on retry after completion failed", async () => {
    setReadyRows(ready);
    payouts.failNext.add("admin_complete_affiliate_payout");

    const first = await payAffiliate({}, payoutForm());

    expect(first.error).toContain("couldn't mark the commissions paid yet");
    expect(payouts.attempts[0].stripe_transfer_id).toBe("tr_synthetic_1");

    const second = await payAffiliate({}, payoutForm());

    expect(second).toEqual({ message: "Paid $30.00." });
    expect(mocks.transferCreate).toHaveBeenCalledOnce();
    expect(mocks.transferList).not.toHaveBeenCalled();
    expect(payouts.paid.size).toBe(2);
  });

  it("a second click while a payout is open resumes it rather than starting another", async () => {
    setReadyRows(ready);
    payouts.failNext.add("admin_record_affiliate_payout_transfer");
    await payAffiliate({}, payoutForm());
    setReadyRows([
      ...ready,
      { id: "membership-commission-3", amount_cents: 9000, eligibility: "eligible" },
    ]);

    const second = await payAffiliate({}, payoutForm());

    expect(second).toEqual({ message: "Paid $30.00." });
    expect(stripeTransfers).toHaveLength(1);
    expect(payouts.paid.has("membership-commission-3")).toBe(false);
  });

  it("releases the claim when Stripe refuses the transfer", async () => {
    setReadyRows(ready);
    mocks.transferCreate.mockRejectedValueOnce(
      Object.assign(new Error("Insufficient funds"), {
        type: "StripeInvalidRequestError",
        code: "balance_insufficient",
      }),
    );

    const first = await payAffiliate({}, payoutForm());

    expect(first.error).toContain("Stripe balance doesn't have enough");
    expect(payouts.attempts[0].status).toBe("released");
    expect(payouts.claimed.size).toBe(0);

    const second = await payAffiliate({}, payoutForm());

    expect(second).toEqual({ message: "Paid $30.00." });
    expect(payouts.attempts).toHaveLength(2);
    expect(stripeTransfers).toHaveLength(1);
  });

  it("keeps the claim when the Stripe outcome is unknown and retries with the same key", async () => {
    setReadyRows(ready);
    mocks.transferCreate.mockRejectedValueOnce(
      Object.assign(new Error("Socket hang up"), { type: "StripeConnectionError" }),
    );

    const first = await payAffiliate({}, payoutForm());

    expect(first.error).toContain("couldn't confirm whether Stripe sent this payout");
    expect(payoutCalls("admin_release_affiliate_payout")).toHaveLength(0);
    expect(payouts.attempts[0].status).toBe("processing");

    const second = await payAffiliate({}, payoutForm());

    expect(second).toEqual({ message: "Paid $30.00." });
    expect(mocks.transferList).toHaveBeenCalledOnce();
    const keys = mocks.transferCreate.mock.calls.map(([, options]) => options.idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it("keeps the claim when Stripe can't be checked on a resumed payout", async () => {
    setReadyRows(ready);
    payouts.failNext.add("admin_record_affiliate_payout_transfer");
    await payAffiliate({}, payoutForm());
    mocks.transferList.mockRejectedValueOnce(new Error("Stripe is down"));

    const second = await payAffiliate({}, payoutForm());

    expect(second.error).toContain("couldn't check Stripe");
    expect(mocks.transferCreate).toHaveBeenCalledOnce();
    expect(payouts.attempts[0].status).toBe("processing");
  });

  it("releases the claim when the affiliate can't receive payouts", async () => {
    setReadyRows(ready);
    mocks.refreshPayouts.mockResolvedValueOnce(false);

    const result = await payAffiliate({}, payoutForm());

    expect(result.error).toContain("can't receive payouts yet");
    expect(mocks.transferCreate).not.toHaveBeenCalled();
    expect(payouts.attempts[0].status).toBe("released");
  });

  it("reports commissions refunded during the payout instead of marking them paid", async () => {
    setReadyRows(ready);
    payouts.exceptionsOnComplete = 1;

    const result = await payAffiliate({}, payoutForm());

    expect(result.message).toBe(
      "Paid $30.00. 1 commission was refunded during the payout and not marked paid; check it before the next payout.",
    );
    expect(payouts.paid.size).toBe(1);
  });

  it("does not fail the payout when the email can't be sent", async () => {
    setReadyRows(ready);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.loadRecipient.mockRejectedValueOnce(new Error("Email lookup failed"));

    const result = await payAffiliate({}, payoutForm());
    const sendLater = mocks.after.mock.calls[0][0] as () => Promise<void>;

    expect(result).toEqual({ message: "Paid $30.00." });
    await expect(sendLater()).resolves.toBeUndefined();
    expect(errors).toHaveBeenCalledWith(
      "Affiliate payout email failed",
      payouts.attempts[0].attempt_id,
      expect.any(Error),
    );
    errors.mockRestore();
  });
});
