import { beforeEach, describe, expect, it, vi } from "vitest";

const USER_ID = "e2000000-0000-4000-8000-000000000002";

const mocks = vi.hoisted(() => ({
  requireAccount: vi.fn(),
  existing: null as { status: string; removed_at: string | null } | null,
  payoutAffiliate: null as {
    status: string;
    removed_at: string | null;
    stripe_account_id: string | null;
    payouts_enabled?: boolean;
  } | null,
  saved: null as { user_id: string } | null,
  updateCalled: false,
  insertCalled: false,
  adminAffiliateUpdateCalled: false,
  commissionRows: [] as { id: string; amount_cents: number }[],
  commissionCount: 0,
  commissionError: null as unknown,
  eligibility: "eligible",
  stripeAccountsCreate: vi.fn(),
  stripeAccountLink: vi.fn(),
  stripeLoginLink: vi.fn(),
  createClient: vi.fn(),
  revalidatePath: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ requireAccount: mocks.requireAccount }));
vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({
    accounts: {
      create: mocks.stripeAccountsCreate,
      createLoginLink: mocks.stripeLoginLink,
    },
    accountLinks: { create: mocks.stripeAccountLink },
  }),
  isStripeConfigured: () => true,
}));
vi.mock("@/lib/supabase/env", () => ({ getSiteUrl: () => "https://example.test" }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      let operation = "select";
      const query: Record<string, unknown> = {};
      query.select = vi.fn(() => query);
      query.eq = vi.fn(() => query);
      query.is = vi.fn(() => query);
      query.update = vi.fn(() => {
        operation = "update";
        mocks.updateCalled = true;
        if (table === "affiliates") mocks.adminAffiliateUpdateCalled = true;
        return query;
      });
      query.insert = vi.fn(() => {
        operation = "insert";
        mocks.insertCalled = true;
        return query;
      });
      query.maybeSingle = vi.fn(async () =>
        operation === "update"
          ? { data: mocks.saved, error: null }
          : table === "affiliates"
            ? { data: mocks.existing, error: null }
            : { data: null, error: null },
      );
      return query;
    },
  }),
}));

import {
  applyToAffiliateProgram,
  openAffiliateStripe,
  startAffiliatePayoutSetup,
} from "./actions";

function serverClient() {
  return {
    from: (table: string) => {
      const query: Record<string, unknown> = {};
      query.select = vi.fn(() => query);
      query.eq = vi.fn(() => query);
      query.order = vi.fn(() => query);
      query.range = vi.fn(() => query);
      query.maybeSingle = vi.fn(async () => ({
        data: table === "affiliates" ? mocks.payoutAffiliate : null,
        error: null,
      }));
      query.then = (
        resolve: (value: unknown) => unknown,
        reject?: (reason: unknown) => unknown,
      ) =>
        Promise.resolve({
          data: mocks.commissionRows,
          error: mocks.commissionError,
          count: mocks.commissionCount,
        }).then(resolve, reject);
      return query;
    },
    rpc: async (name: string, args: { target_commission_ids: string[] }) => {
      if (name !== "affiliate_commission_eligibility") {
        throw new Error(`Unexpected RPC: ${name}`);
      }
      return {
        error: null,
        data: args.target_commission_ids.map((commission_id) => ({
          commission_id,
          status: "pending",
          eligibility: mocks.eligibility,
        })),
      };
    },
  };
}

function application() {
  const formData = new FormData();
  formData.set("code", "my-link");
  formData.set("application", "I will share the program with my community.");
  return formData;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAccount.mockResolvedValue({
    profile: { id: USER_ID, role: "coach" },
  });
  mocks.existing = null;
  mocks.saved = { user_id: USER_ID };
  mocks.updateCalled = false;
  mocks.insertCalled = false;
  mocks.adminAffiliateUpdateCalled = false;
  mocks.payoutAffiliate = null;
  mocks.commissionRows = [];
  mocks.commissionCount = 0;
  mocks.commissionError = null;
  mocks.eligibility = "eligible";
  mocks.stripeAccountsCreate.mockResolvedValue({ id: "acct_synthetic_new" });
  mocks.stripeAccountLink.mockResolvedValue({ url: "https://stripe.test/onboard" });
  mocks.stripeLoginLink.mockResolvedValue({ url: "https://stripe.test/history" });
  mocks.createClient.mockImplementation(async () => serverClient());
});

describe("affiliate reapplication after removal", () => {
  it("blocks a removed affiliate before attempting to change the application", async () => {
    mocks.existing = {
      status: "rejected",
      removed_at: "2026-12-05T12:00:00Z",
    };

    const result = await applyToAffiliateProgram({}, application());

    expect(result.error).toContain("affiliate access was removed");
    expect(mocks.updateCalled).toBe(false);
    expect(mocks.insertCalled).toBe(false);
  });

  it("does not report success if the rejected row was removed before the conditional update", async () => {
    mocks.existing = { status: "rejected", removed_at: null };
    mocks.saved = null;

    const result = await applyToAffiliateProgram({}, application());

    expect(result.error).toContain("application has changed");
    expect(mocks.updateCalled).toBe(true);
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
});

describe("removed affiliate payout maintenance", () => {
  beforeEach(() => {
    mocks.payoutAffiliate = {
      status: "rejected",
      removed_at: "2026-12-05T12:00:00Z",
      stripe_account_id: null,
    };
  });

  it("denies setup without a complete positive eligible unpaid balance", async () => {
    mocks.commissionRows = [{ id: "pending-ineligible", amount_cents: 5000 }];
    mocks.commissionCount = 1;
    mocks.eligibility = "excluded_gear";

    const result = await startAffiliatePayoutSetup();

    expect(result.error).toContain("recorded eligible earnings");
    expect(mocks.stripeAccountsCreate).not.toHaveBeenCalled();
  });

  it("fails closed when the owned commission read is incomplete", async () => {
    mocks.commissionRows = [{ id: "pending-unknown", amount_cents: 5000 }];
    mocks.commissionCount = 2;

    const result = await startAffiliatePayoutSetup();

    expect(result.error).toContain("recorded eligible earnings");
    expect(mocks.stripeAccountsCreate).not.toHaveBeenCalled();
  });

  it("allows setup for a removed affiliate with a complete positive eligible obligation", async () => {
    mocks.commissionRows = [{ id: "pending-owed", amount_cents: 5000 }];
    mocks.commissionCount = 1;

    await startAffiliatePayoutSetup();

    expect(mocks.stripeAccountsCreate).toHaveBeenCalledOnce();
    expect(mocks.adminAffiliateUpdateCalled).toBe(true);
    expect(mocks.stripeAccountLink).toHaveBeenCalledWith(
      expect.objectContaining({ account: "acct_synthetic_new" }),
    );
  });

  it("lets a removed owner refresh an existing account despite stale disabled readiness", async () => {
    mocks.payoutAffiliate = {
      status: "rejected",
      removed_at: "2026-12-05T12:00:00Z",
      stripe_account_id: "acct_synthetic_existing",
      payouts_enabled: false,
    };
    mocks.commissionRows = [{ id: "pending-owed", amount_cents: 5000 }];
    mocks.commissionCount = 1;

    await startAffiliatePayoutSetup();

    expect(mocks.stripeAccountsCreate).not.toHaveBeenCalled();
    expect(mocks.stripeAccountLink).toHaveBeenCalledWith(
      expect.objectContaining({ account: "acct_synthetic_existing" }),
    );
  });

  it("keeps the owner's existing Stripe history link available after removal", async () => {
    mocks.payoutAffiliate = {
      status: "rejected",
      removed_at: "2026-12-05T12:00:00Z",
      stripe_account_id: "acct_synthetic_existing",
    };

    await openAffiliateStripe();

    expect(mocks.stripeLoginLink).toHaveBeenCalledWith("acct_synthetic_existing");
    expect(mocks.redirect).toHaveBeenCalledWith("https://stripe.test/history");
  });
});
