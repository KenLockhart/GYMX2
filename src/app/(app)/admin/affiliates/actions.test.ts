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
  getStripe: () => ({ transfers: { create: mocks.transferCreate } }),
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
    rpc: async (name: string, args: { target_commission_ids: string[] }) => {
      if (name !== "affiliate_commission_eligibility")
        throw new Error(`Unexpected RPC: ${name}`);
      return {
        error: null,
        data: args.target_commission_ids.map((commission_id) => ({
          commission_id,
          status: "pending",
          eligibility: mocks.eligibility.get(commission_id) ?? "unknown",
        })),
      };
    },
  }),
}));

vi.mock("@/lib/email", () => ({
  loadRecipient: vi.fn(),
  sendEmail: vi.fn(),
}));
vi.mock("@/lib/email-templates", () => ({
  affiliateDecisionEmail: vi.fn(),
  affiliatePayoutEmail: vi.fn(),
}));
vi.mock("@/i18n/phrases", () => ({ translate: vi.fn() }));
vi.mock("@/lib/supabase/env", () => ({ getSiteUrl: () => "https://example.test" }));

import { payAffiliate } from "./actions";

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

    expect(mocks.transferCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 3000,
        description: "GYMX2 affiliate commissions (1)",
      }),
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
    );
    expect(mocks.updateIds).toEqual(["accessory-commission"]);
  });
});
