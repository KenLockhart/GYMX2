import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  afterCallbacks: [] as Array<() => Promise<void> | void>,
  adminFrom: vi.fn(),
  purchaseUpsert: vi.fn(),
  purchaseSelect: vi.fn(),
  recordAffiliateCommissions: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: mocks.adminFrom }),
}));
vi.mock("@/lib/affiliate-server", () => ({
  recordAffiliateCommissions: mocks.recordAffiliateCommissions,
}));
vi.mock("@/lib/stripe", () => ({ getStripe: vi.fn() }));
vi.mock("@/lib/email", () => ({ loadRecipient: vi.fn(), sendEmail: vi.fn() }));
vi.mock("@/lib/email-templates", () => ({ membershipChangeEmail: vi.fn() }));
vi.mock("@/lib/supabase/env", () => ({ getSiteUrl: () => "https://gymx2.example.test" }));

import { recordMembershipInvoice } from "./membership-server";

const PURCHASE_ID = "e3000000-0000-4000-8000-000000000003";
const MEMBER_ID = "e2000000-0000-4000-8000-000000000002";
const COACH_ID = "e1000000-0000-4000-8000-000000000001";
const PLAN_ID = "e4000000-0000-4000-8000-000000000004";

const invoice = {
  id: "in_synthetic_membership",
  amount_paid: 2900,
  currency: "usd",
  parent: {
    subscription_details: {
      metadata: {
        member_id: MEMBER_ID,
        coach_id: COACH_ID,
        plan_id: PLAN_ID,
      },
    },
  },
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.afterCallbacks = [];
  mocks.after.mockImplementation((callback: () => Promise<void> | void) => {
    mocks.afterCallbacks.push(callback);
  });
  mocks.purchaseSelect.mockResolvedValue({ data: [{ id: PURCHASE_ID }], error: null });
  mocks.purchaseUpsert.mockImplementation(() => ({ select: mocks.purchaseSelect }));
  mocks.recordAffiliateCommissions.mockResolvedValue({
    outcome: "recorded",
    safeCode: "affiliate_commissions_recorded",
    decisionCode: "eligible",
    replayable: false,
    insertedCount: 1,
  });
  mocks.adminFrom.mockImplementation((table: string) => {
    if (table === "coach_plans") {
      const query = {
        select: vi.fn(() => query),
        eq: vi.fn(() => query),
        maybeSingle: vi.fn(async () => ({ data: { name: "Synthetic plan" }, error: null })),
      };
      return query;
    }
    if (table === "purchases") return { upsert: mocks.purchaseUpsert };
    throw new Error(`Unexpected table: ${table}`);
  });
});

describe("recordMembershipInvoice", () => {
  it("schedules the explicit commission stage only after a paid invoice purchase insert", async () => {
    await expect(recordMembershipInvoice(invoice as never)).resolves.toBe(true);

    expect(mocks.purchaseUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "membership",
        member_id: MEMBER_ID,
        seller_id: COACH_ID,
        stripe_session_id: invoice.id,
        amount_cents: 2900,
      }),
      { onConflict: "stripe_session_id", ignoreDuplicates: true },
    );
    expect(mocks.afterCallbacks).toHaveLength(1);
    expect(mocks.recordAffiliateCommissions).not.toHaveBeenCalled();

    await mocks.afterCallbacks[0]?.();
    expect(mocks.recordAffiliateCommissions).toHaveBeenCalledWith(PURCHASE_ID);
  });

  it("does not mistake an idempotent duplicate invoice purchase for commission completion", async () => {
    mocks.purchaseSelect.mockResolvedValueOnce({ data: [], error: null });

    await expect(recordMembershipInvoice(invoice as never)).resolves.toBe(true);

    expect(mocks.afterCallbacks).toHaveLength(0);
    expect(mocks.recordAffiliateCommissions).not.toHaveBeenCalled();
  });

  it("keeps free-trial invoices outside the purchase and commission flow", async () => {
    await expect(recordMembershipInvoice({
      ...invoice,
      amount_paid: 0,
    } as never)).resolves.toBe(true);

    expect(mocks.adminFrom).not.toHaveBeenCalled();
    expect(mocks.afterCallbacks).toHaveLength(0);
  });
});