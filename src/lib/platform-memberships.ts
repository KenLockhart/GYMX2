export const PLATFORM_PLANS = [
  {
    tier: "regular",
    label: "Regular",
    priceCents: 800,
    categoryValues: ["ebook", "gear", "accessories", "program"] as const,
  },
  {
    tier: "premium",
    label: "Premium",
    priceCents: 2495,
    categoryValues: [
      "ebook",
      "gear",
      "accessories",
      "program",
      "supplements",
      "doctor_network",
    ] as const,
  },
  {
    // Professional memberships: paid at professional registration (/join), never offered on the
    // Member plan page. Each includes Premium shopping access, so a professional never needs a
    // second platform subscription. The combined plan is one subscription for both disciplines.
    tier: "coach",
    label: "Coach",
    priceCents: 4000,
    categoryValues: [
      "ebook",
      "gear",
      "accessories",
      "program",
      "supplements",
      "doctor_network",
    ] as const,
  },
  {
    tier: "nutritionist",
    label: "Nutritionist",
    priceCents: 5000,
    categoryValues: [
      "ebook",
      "gear",
      "accessories",
      "program",
      "supplements",
      "doctor_network",
    ] as const,
  },
  {
    tier: "coach_nutritionist",
    label: "Coach + Nutritionist",
    priceCents: 7500,
    categoryValues: [
      "ebook",
      "gear",
      "accessories",
      "program",
      "supplements",
      "doctor_network",
    ] as const,
  },
] as const;

export type PlatformTier = (typeof PLATFORM_PLANS)[number]["tier"];
// Professional plans are paid during professional registration (/join), never on the Member plan
// page.
export const PROFESSIONAL_PLATFORM_TIERS = [
  "coach",
  "nutritionist",
  "coach_nutritionist",
] as const satisfies readonly PlatformTier[];
export type ProfessionalPlatformTier = (typeof PROFESSIONAL_PLATFORM_TIERS)[number];
export type MemberPlatformTier = Exclude<PlatformTier, ProfessionalPlatformTier>;

export function isProfessionalTier(value: unknown): value is ProfessionalPlatformTier {
  return PROFESSIONAL_PLATFORM_TIERS.some((tier) => tier === value);
}

// Mirrors private.professional_tier_covers: the combined plan covers both disciplines.
export function professionalTierCovers(paid: string | null | undefined, plan: string) {
  if (!paid) return false;
  return paid === plan || (paid === "coach_nutritionist" && (plan === "coach" || plan === "nutritionist"));
}

// The plans a Member can choose on /membership.
export const MEMBER_PLATFORM_PLANS = PLATFORM_PLANS.filter(
  (plan): plan is Extract<(typeof PLATFORM_PLANS)[number], { tier: MemberPlatformTier }> =>
    !isProfessionalTier(plan.tier),
);

export function isMemberPlatformTier(value: unknown): value is MemberPlatformTier {
  return value === "regular" || value === "premium";
}

export const PLATFORM_SUBSCRIPTION_STATUSES = [
  "active",
  "canceled",
  "incomplete",
  "incomplete_expired",
  "past_due",
  "paused",
  "trialing",
  "unpaid",
] as const;

export type PlatformSubscriptionStatus =
  (typeof PLATFORM_SUBSCRIPTION_STATUSES)[number];

export type PlatformPriceShape = {
  id: string;
  active: boolean;
  currency: string;
  unit_amount: number | null;
  recurring: { interval: string; interval_count: number } | null;
};

export function isPlatformTier(value: unknown): value is PlatformTier {
  return PLATFORM_PLANS.some((plan) => plan.tier === value);
}

export function platformPlan(tier: PlatformTier) {
  return PLATFORM_PLANS.find((plan) => plan.tier === tier)!;
}

export function tierIncludes(current: PlatformTier | null, required: PlatformTier) {
  if (!current) return false;
  // A professional plan needs that plan (the combined plan covers both disciplines).
  if (isProfessionalTier(required)) return professionalTierCovers(current, required);
  // Every professional plan includes Premium access.
  if (isProfessionalTier(current)) return true;
  return current === "premium" || required === "regular";
}

export function hasCurrentPaidPlatformMembership(
  membership: {
    status: string;
    current_period_end: string | null;
  } | null,
  now = new Date(),
) {
  if (!membership || membership.status !== "active" || !membership.current_period_end)
    return false;
  const periodEnd = Date.parse(membership.current_period_end);
  return Number.isFinite(periodEnd) && periodEnd > now.getTime();
}

export function platformTierForPrice(
  price: PlatformPriceShape,
  configuredPriceIds: Record<PlatformTier, string | null>,
  requireActive = true,
): PlatformTier | null {
  if (
    (requireActive && !price.active) ||
    price.currency !== "usd" ||
    !price.recurring ||
    price.recurring.interval !== "month" ||
    price.recurring.interval_count !== 1
  ) {
    return null;
  }

  const matchingPlan = PLATFORM_PLANS.find(
    (plan) =>
      configuredPriceIds[plan.tier] === price.id &&
      price.unit_amount === plan.priceCents,
  );
  return matchingPlan?.tier ?? null;
}

// Syncs that are not backed by a Stripe event use a revision read before the API call. Webhook
// versions may be equal within one second, so a CAS conflict always requires a fresh Stripe read.
export function platformSyncDecision(
  current: { revision: number } | null,
  expectedRevision: number | null,
): "apply" | "conflict" {
  if (current ? current.revision !== expectedRevision : expectedRevision !== null)
    return "conflict";
  return "apply";
}
