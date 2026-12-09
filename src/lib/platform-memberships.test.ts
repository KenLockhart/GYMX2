import { describe, expect, it } from "vitest";
import {
  PLATFORM_PLANS,
  hasCurrentPaidPlatformMembership,
  platformSyncDecision,
  platformTierForPrice,
  isMemberPlatformTier,
  isPlatformTier,
  isProfessionalTier,
  MEMBER_PLATFORM_PLANS,
  professionalTierCovers,
  tierIncludes,
} from "./platform-memberships";

describe("platform plans", () => {
  it("uses the fixed monthly USD amounts", () => {
    expect(PLATFORM_PLANS.map(({ tier, priceCents }) => [tier, priceCents])).toEqual([
      ["regular", 800],
      ["premium", 2495],
      ["coach", 4000],
      ["nutritionist", 5000],
      ["coach_nutritionist", 7500],
    ]);
  });

  it("grants only the categories included in each tier", () => {
    expect(PLATFORM_PLANS[0].categoryValues).toEqual([
      "ebook",
      "gear",
      "accessories",
      "program",
    ]);
    expect(PLATFORM_PLANS[1].categoryValues.slice(-2)).toEqual([
      "supplements",
      "doctor_network",
    ]);
    expect(tierIncludes("regular", "regular")).toBe(true);
    expect(tierIncludes("regular", "premium")).toBe(false);
    expect(tierIncludes("premium", "regular")).toBe(true);
    expect(tierIncludes(null, "regular")).toBe(false);
  });

  it("gives the Coach membership the Premium entitlements but never the reverse", () => {
    expect(tierIncludes("coach", "regular")).toBe(true);
    expect(tierIncludes("coach", "premium")).toBe(true);
    expect(tierIncludes("coach", "coach")).toBe(true);
    expect(tierIncludes("premium", "coach")).toBe(false);
    expect(tierIncludes("regular", "coach")).toBe(false);
  });

  it("lets the combined professional plan cover both disciplines, never the reverse", () => {
    expect(professionalTierCovers("coach", "coach")).toBe(true);
    expect(professionalTierCovers("coach_nutritionist", "coach")).toBe(true);
    expect(professionalTierCovers("coach_nutritionist", "nutritionist")).toBe(true);
    expect(professionalTierCovers("coach", "nutritionist")).toBe(false);
    expect(professionalTierCovers("coach", "coach_nutritionist")).toBe(false);
    expect(professionalTierCovers("premium", "coach")).toBe(false);
    expect(professionalTierCovers(null, "coach")).toBe(false);
    expect(isProfessionalTier("coach")).toBe(true);
    expect(isProfessionalTier("premium")).toBe(false);
  });

  it("keeps the Coach plan out of the Member plan list", () => {
    expect(MEMBER_PLATFORM_PLANS.map((plan) => plan.tier)).toEqual(["regular", "premium"]);
    expect(isMemberPlatformTier("coach")).toBe(false);
    expect(isMemberPlatformTier("premium")).toBe(true);
    expect(isPlatformTier("coach")).toBe(true);
  });
});

describe("paid membership access", () => {
  const now = new Date("2026-11-17T12:00:00.000Z");

  it("keeps active members until the paid period ends, including scheduled cancellation", () => {
    expect(
      hasCurrentPaidPlatformMembership(
        { status: "active", current_period_end: "2026-11-18T12:00:00.000Z" },
        now,
      ),
    ).toBe(true);
  });

  it.each(["trialing", "past_due", "canceled", "unpaid", "incomplete"])(
    "does not grant access for %s subscriptions",
    (status) => {
      expect(
        hasCurrentPaidPlatformMembership(
          { status, current_period_end: "2026-11-18T12:00:00.000Z" },
          now,
        ),
      ).toBe(false);
    },
  );

  it("fails closed when the paid period is absent, invalid, or over", () => {
    expect(
      hasCurrentPaidPlatformMembership({ status: "active", current_period_end: null }, now),
    ).toBe(false);
    expect(
      hasCurrentPaidPlatformMembership(
        { status: "active", current_period_end: "not-a-date" },
        now,
      ),
    ).toBe(false);
    expect(
      hasCurrentPaidPlatformMembership(
        { status: "active", current_period_end: "2026-11-17T11:59:59.000Z" },
        now,
      ),
    ).toBe(false);
  });
});

describe("trusted Stripe prices", () => {
  const ids = {
    regular: "price_regular",
    premium: "price_premium",
    coach: "price_coach",
    nutritionist: "price_nutritionist",
    coach_nutritionist: "price_combined",
  };
  const price = (overrides: Partial<Parameters<typeof platformTierForPrice>[0]> = {}) => ({
    id: "price_regular",
    active: true,
    currency: "usd",
    unit_amount: 800,
    recurring: { interval: "month", interval_count: 1 },
    ...overrides,
  });

  it("maps only configured price IDs with the trusted amount and monthly USD interval", () => {
    expect(platformTierForPrice(price(), ids)).toBe("regular");
    expect(
      platformTierForPrice(
        price({ id: "price_premium", unit_amount: 2495 }),
        ids,
      ),
    ).toBe("premium");
    expect(platformTierForPrice(price({ unit_amount: 1 }), ids)).toBeNull();
    expect(platformTierForPrice(price({ currency: "eur" }), ids)).toBeNull();
    expect(
      platformTierForPrice(price({ recurring: { interval: "year", interval_count: 1 } }), ids),
    ).toBeNull();
    expect(platformTierForPrice(price({ active: false }), ids)).toBeNull();
    expect(platformTierForPrice(price({ id: "price_from_client" }), ids)).toBeNull();
  });

  it("maps the Nutritionist and combined prices only at their trusted amounts", () => {
    expect(platformTierForPrice(price({ id: "price_nutritionist", unit_amount: 5000 }), ids)).toBe(
      "nutritionist",
    );
    expect(platformTierForPrice(price({ id: "price_combined", unit_amount: 7500 }), ids)).toBe(
      "coach_nutritionist",
    );
    expect(platformTierForPrice(price({ id: "price_nutritionist", unit_amount: 4000 }), ids)).toBeNull();
    expect(platformTierForPrice(price({ id: "price_combined", unit_amount: 5000 }), ids)).toBeNull();
  });

  it("lets each professional plan include Premium but only its own discipline", () => {
    expect(tierIncludes("nutritionist", "premium")).toBe(true);
    expect(tierIncludes("nutritionist", "coach")).toBe(false);
    expect(tierIncludes("coach", "nutritionist")).toBe(false);
    expect(tierIncludes("coach_nutritionist", "coach")).toBe(true);
    expect(tierIncludes("coach_nutritionist", "nutritionist")).toBe(true);
    expect(tierIncludes("premium", "nutritionist")).toBe(false);
  });

  it("maps the Coach price only at the trusted $40 monthly amount", () => {
    expect(platformTierForPrice(price({ id: "price_coach", unit_amount: 4000 }), ids)).toBe("coach");
    expect(platformTierForPrice(price({ id: "price_coach", unit_amount: 2495 }), ids)).toBeNull();
    expect(platformTierForPrice(price({ id: "price_premium", unit_amount: 4000 }), ids)).toBeNull();
    expect(
      platformTierForPrice(price({ id: "price_coach", unit_amount: 4000 }), { ...ids, coach: null }),
    ).toBeNull();
  });
});

describe("Stripe event ordering", () => {
  it("rejects a delayed reconciliation after the subscription row revision changes", () => {
    expect(
      platformSyncDecision(
        { revision: 8 },
        7,
      ),
    ).toBe("conflict");
  });

  it("fences competing webhook snapshots with a revision CAS", () => {
    const staleBaseline = platformSyncDecision({ revision: 5 }, 4);
    const refreshedBaseline = platformSyncDecision({ revision: 5 }, 5);
    expect(staleBaseline).toBe("conflict");
    expect(refreshedBaseline).toBe("apply");
  });

  it("accepts a current Stripe snapshot from an older event when its revision is fresh", () => {
    // Event.created is audit data only. Stripe event deliveries can arrive out of order, but the
    // handler retrieves the current object and must apply that snapshot when its CAS is current.
    expect(platformSyncDecision({ revision: 3 }, 3)).toBe("apply");
    expect(platformSyncDecision(null, null)).toBe("apply");
  });
});
