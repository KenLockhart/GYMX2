import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  redirect: vi.fn(),
  requireCoach: vi.fn(),
  requireCoachOnboarding: vi.fn(),
  coachIsOnboarding: false,
  accountLinks: vi.fn(),
  accountsCreate: vi.fn(),
  existing: { stripe_account_id: "acct_existing123" } as { stripe_account_id: string } | null,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/i18n/server", () => ({ getLocale: async () => "en", getTr: async () => (text: string) => text }));
vi.mock("@/lib/auth", () => ({
  requireCoach: mocks.requireCoach,
  requireCoachOnboarding: mocks.requireCoachOnboarding,
}));
vi.mock("@/lib/armory-checkout", () => ({ createArmoryCheckout: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifyOrderShipped: vi.fn() }));
vi.mock("@/lib/refunds", () => ({ refundPurchase: vi.fn() }));
vi.mock("@/lib/supabase/env", () => ({ getSiteUrl: () => "https://gymx2.example.test" }));
vi.mock("@/lib/stripe", () => ({
  isStripeConfigured: () => true,
  getStripe: () => ({
    accounts: { create: mocks.accountsCreate },
    accountLinks: { create: mocks.accountLinks },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: mocks.existing }) }) }),
      insert: async () => ({ error: null }),
    }),
  }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { startPayoutSetup } from "./payments";

function form(returnTo?: string) {
  const data = new FormData();
  if (returnTo) data.set("return_to", returnTo);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.coachIsOnboarding = false;
  const account = {
    profile: { id: "00000000-0000-4000-8000-000000000003", role: "coach" },
    email: "coach@example.test",
  };
  mocks.requireCoach.mockImplementation(async () => {
    if (mocks.coachIsOnboarding) throw new Error("redirect:/join");
    return account;
  });
  mocks.requireCoachOnboarding.mockResolvedValue(account);
  mocks.existing = { stripe_account_id: "acct_existing123" };
  mocks.accountLinks.mockResolvedValue({ url: "https://connect.stripe.example.test/setup" });
  mocks.redirect.mockImplementation((path: string) => { throw new Error(`redirect:${path}`); });
});

describe("Coach payout setup", () => {
  it("lets an onboarding Coach start Stripe setup from the profile", async () => {
    mocks.coachIsOnboarding = true;

    await expect(startPayoutSetup({}, form("profile"))).rejects.toThrow(
      "redirect:https://connect.stripe.example.test/setup",
    );

    expect(mocks.requireCoachOnboarding).toHaveBeenCalledOnce();
    expect(mocks.requireCoach).not.toHaveBeenCalled();
    expect(mocks.accountLinks).toHaveBeenCalledWith(expect.objectContaining({
      account: "acct_existing123",
      return_url: "https://gymx2.example.test/profile/coach?tab=payouts",
      refresh_url: "https://gymx2.example.test/profile/coach?tab=payouts",
    }));
    expect(mocks.redirect).toHaveBeenCalledWith("https://connect.stripe.example.test/setup");
  });

  it("keeps the default and unknown payout origins behind the strict Coach guard", async () => {
    mocks.coachIsOnboarding = true;

    for (const data of [undefined, form(), form("armory"), form("https://evil.example.test")]) {
      await expect(startPayoutSetup({}, data)).rejects.toThrow("redirect:/join");
    }

    expect(mocks.requireCoach).toHaveBeenCalledTimes(4);
    expect(mocks.requireCoachOnboarding).not.toHaveBeenCalled();
    expect(mocks.accountLinks).not.toHaveBeenCalled();
  });

  it("sends a Coach who started from the profile back to the Get paid step", async () => {
    await expect(startPayoutSetup({}, form("profile"))).rejects.toThrow("redirect");
    expect(mocks.accountLinks).toHaveBeenCalledWith(expect.objectContaining({
      account: "acct_existing123",
      return_url: "https://gymx2.example.test/profile/coach?tab=payouts",
      refresh_url: "https://gymx2.example.test/profile/coach?tab=payouts",
    }));
    expect(mocks.redirect).toHaveBeenCalledWith("https://connect.stripe.example.test/setup");
    expect(mocks.accountsCreate).not.toHaveBeenCalled();
  });

  it("returns to the Armory payouts page by default and for unknown values", async () => {
    for (const data of [undefined, form(), form("https://evil.example.test")]) {
      mocks.accountLinks.mockClear();
      await expect(startPayoutSetup({}, data)).rejects.toThrow("redirect");
      expect(mocks.accountLinks).toHaveBeenCalledWith(expect.objectContaining({
        return_url: "https://gymx2.example.test/armory/payouts",
      }));
    }
  });

  it("creates the Coach's Stripe account the first time", async () => {
    mocks.existing = null;
    mocks.accountsCreate.mockResolvedValue({ id: "acct_new456" });
    await expect(startPayoutSetup({}, form("profile"))).rejects.toThrow("redirect");
    expect(mocks.accountsCreate).toHaveBeenCalledWith(expect.objectContaining({
      type: "express",
      metadata: { coach_id: "00000000-0000-4000-8000-000000000003" },
    }));
    expect(mocks.accountLinks).toHaveBeenCalledWith(expect.objectContaining({ account: "acct_new456" }));
  });
});
