import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  commissionBatch: vi.fn(),
  affiliateStatus: "approved",
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: (name: string, args: unknown) => {
      if (name === "affiliate_purchase_eligibility") {
        return Promise.resolve({ data: "eligible", error: null });
      }
      if (name === "record_affiliate_commissions") {
        return mocks.commissionBatch(name, args);
      }
      throw new Error(`Unexpected RPC: ${name}`);
    },
    from: (table: string) => {
      const query = {
        select: vi.fn(() => query),
        eq: vi.fn(() => query),
        maybeSingle: vi.fn(async () => {
          if (table === "purchases") {
            return {
              data: {
                id: "e3000000-0000-4000-8000-000000000003",
                member_id: "e2000000-0000-4000-8000-000000000002",
                seller_id: null,
                item_title: "Synthetic ebook",
                amount_cents: 10000,
                shipping_cents: 100,
                fee_cents: 1000,
                created_at: "2026-12-01T00:00:00Z",
                refunded_at: null,
              },
              error: null,
            };
          }
          if (table === "referrals") {
            return {
              data: {
                affiliate_id: "e1000000-0000-4000-8000-000000000001",
                expires_at: "2027-12-01T00:00:00Z",
                affiliate: {
                  status: mocks.affiliateStatus,
                  removed_at: null,
                  sale_percent: null,
                  signup_bonus_cents: null,
                },
              },
              error: null,
            };
          }
          if (table === "affiliate_settings") {
            return {
              data: {
                sale_percent: 10,
                sale_base: "platform_share",
                signup_bonus_cents: 500,
                hold_days: 30,
                attribution_months: 12,
                cookie_days: 30,
                min_payout_cents: 2500,
              },
              error: null,
            };
          }
          throw new Error(`Unexpected table: ${table}`);
        }),
      };
      return query;
    },
  }),
}));

import { recordAffiliateCommissions } from "./affiliate-server";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.affiliateStatus = "approved";
  mocks.commissionBatch.mockResolvedValue({ data: 2, error: null });
});

describe("recordAffiliateCommissions", () => {
  it("sends the sale and first-purchase bonus as one database batch", async () => {
    await recordAffiliateCommissions("e3000000-0000-4000-8000-000000000003");

    expect(mocks.commissionBatch).toHaveBeenCalledOnce();
    const [name, args] = mocks.commissionBatch.mock.calls[0] as [
      string,
      { target_affiliate_id: string; target_rows: Record<string, unknown>[] },
    ];
    expect(name).toBe("record_affiliate_commissions");
    expect(args.target_affiliate_id).toBe("e1000000-0000-4000-8000-000000000001");
    expect(args.target_rows.map((row) => row.kind)).toEqual(["sale", "signup"]);
    expect(args.target_rows[0]).toMatchObject({
      purchase_id: "e3000000-0000-4000-8000-000000000003",
      base_cents: 9900,
      amount_cents: 990,
    });
  });

  it("does not submit new commissions for an affiliate that is no longer approved", async () => {
    mocks.affiliateStatus = "rejected";

    await recordAffiliateCommissions("e3000000-0000-4000-8000-000000000003");

    expect(mocks.commissionBatch).not.toHaveBeenCalled();
  });
});
