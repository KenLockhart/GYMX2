import type { Tr } from "@/i18n/phrases";
import { isProgramAccessGrantCurrent } from "@/lib/programs";

// How a member's Program purchases read on screen. Shared by the Programs pages and the
// purchases page so prices and statuses are worded the same everywhere.

export type ProgramPricingMode = "one_time" | "monthly";

export function formatProgramPrice(
  cents: number,
  mode: ProgramPricingMode,
  tr: Tr,
) {
  const amount = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
  }).format(cents / 100);
  return mode === "monthly"
    ? tr("{amount} / month", { amount })
    : tr("{amount} one-time", { amount });
}

export function lessonCount(count: number, tr: Tr) {
  return count === 1 ? tr("1 lesson") : tr("{count} lessons", { count });
}

type PurchaseAttempt = {
  id: string;
  pricing_mode: ProgramPricingMode;
  status: string;
  paid_through: string | null;
  subscription_state: string | null;
  cancel_at_period_end: boolean;
};

type PurchaseGrant = {
  source_attempt_id: string;
  status: string;
  paid_through: string | null;
};

export type ProgramPurchaseStatus =
  | "held"
  | "renews"
  | "ending"
  | "ending_scheduled"
  | "purchased"
  | "past_due"
  | "cancel_scheduled"
  | "pending"
  | "ended";

// A checkout that expired or failed never granted access, so it isn't a purchase. The database
// only marks an attempt failed when no access grant came from it.
const NEVER_PURCHASED = new Set(["expired", "failed"]);

export function programPurchaseRows<A extends PurchaseAttempt>(
  attempts: A[],
  grants: PurchaseGrant[],
  now = Date.now(),
) {
  const grantByAttempt = new Map(grants.map((grant) => [grant.source_attempt_id, grant]));
  return attempts.flatMap((attempt) => {
    const grant = grantByAttempt.get(attempt.id);
    if (!grant && NEVER_PURCHASED.has(attempt.status)) return [];
    const hasSubscription =
      attempt.pricing_mode === "monthly" &&
      Boolean(attempt.subscription_state) &&
      !["canceled", "incomplete_expired"].includes(attempt.subscription_state ?? "");
    const paidUntil = grant?.paid_through ?? attempt.paid_through;
    const accessActive = Boolean(
      grant &&
        isProgramAccessGrantCurrent(
          { source_type: attempt.pricing_mode, status: grant.status, paid_through: paidUntil },
          now,
        ),
    );
    const status: ProgramPurchaseStatus = grant?.status === "held"
      ? "held"
      : accessActive
        ? !paidUntil
          ? "purchased"
          : hasSubscription && attempt.cancel_at_period_end
            ? "ending_scheduled"
            : attempt.subscription_state === "active" || attempt.subscription_state === "trialing"
              ? "renews"
              : "ending"
        : attempt.subscription_state === "past_due"
          ? "past_due"
          : attempt.cancel_at_period_end && hasSubscription
            ? "cancel_scheduled"
            : attempt.status === "creating" || attempt.status === "open" || attempt.status === "unknown"
              ? "pending"
              : "ended";
    return [{ attempt, accessActive, hasSubscription, paidUntil, status }];
  });
}

export function programPurchaseStatus(
  status: ProgramPurchaseStatus,
  paidUntil: string | null,
  tr: Tr,
) {
  switch (status) {
    case "held":
      return tr("Access paused for payment review");
    case "renews":
      return paidUntil ? tr("Renews {date}", { date: paidUntil }) : tr("Purchased");
    case "ending":
      return paidUntil ? tr("Access through {date}", { date: paidUntil }) : tr("Purchased");
    case "ending_scheduled":
      return paidUntil
        ? tr("Cancellation scheduled · access through {date}", { date: paidUntil })
        : tr("Cancellation scheduled");
    case "purchased":
      return tr("Purchased");
    case "past_due":
      return tr("Payment needs attention");
    case "cancel_scheduled":
      return tr("Cancellation scheduled");
    case "pending":
      return tr("Checkout pending");
    default:
      return tr("Ended");
  }
}
