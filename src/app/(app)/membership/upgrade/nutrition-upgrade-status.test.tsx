import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CoachActivationState } from "@/lib/coach-registration";
import type { getPlatformBillingState } from "@/lib/platform-membership-server";
import { NutritionUpgradeStatus } from "./nutrition-upgrade-status";

vi.mock("next/link", () => ({
  default: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) =>
    <a href={href} className={className}>{children}</a>,
}));
vi.mock("@/i18n/t", () => ({
  T: ({ children }: { children: ReactNode }) => children,
}));

type BillingResult = Awaited<ReturnType<typeof getPlatformBillingState>>;

function activation(plan: "coach" | "coach_nutritionist") {
  return { plan } as CoachActivationState;
}

function billing(tier: "coach" | "coach_nutritionist" | null): BillingResult {
  return {
    ok: true,
    state: {
      latestSubscription: null,
      activeSubscription: tier ? { tier } : null,
      testEntitlement: null,
      checkoutAttempt: null,
    },
  } as BillingResult;
}

function combinedPastDueBilling(): BillingResult {
  return {
    ok: true,
    state: {
      latestSubscription: { tier: "coach_nutritionist", status: "past_due" },
      activeSubscription: null,
      testEntitlement: null,
      checkoutAttempt: null,
    },
  } as unknown as BillingResult;
}

describe("nutrition upgrade status", () => {
  it("makes the combined upgrade discoverable to an active self-service Coach", () => {
    const markup = renderToStaticMarkup(
      <NutritionUpgradeStatus activation={activation("coach")} billing={billing("coach")} />,
    );

    expect(markup).toContain("Coach membership is active");
    expect(markup).toContain("Nutrition publishing requires the $75/month combined plan");
    expect(markup).toContain('href="/membership/upgrade"');
  });

  it.each(["coach", "coach_nutritionist"] as const)(
    "recognizes a trusted combined subscription for an activation stored as %s",
    (plan) => {
      const markup = renderToStaticMarkup(
        <NutritionUpgradeStatus
          activation={activation(plan)}
          billing={billing("coach_nutritionist")}
        />,
      );

      expect(markup).toContain("combined membership is active");
      expect(markup).toContain("current, approved credential");
      expect(markup).not.toContain('href="/membership/upgrade"');
    },
  );

  it("shows pending confirmation and a safe refresh after returning before paid sync", () => {
    const markup = renderToStaticMarkup(
      <NutritionUpgradeStatus
        activation={activation("coach")}
        billing={billing("coach")}
        upgradeReturned
      />,
    );

    expect(markup).toContain("may still be processing. Wait a moment, then refresh");
    expect(markup).toContain('href="/nutrition?upgrade=returned"');
    expect(markup).toContain("requires the combined membership");
  });

  it("routes a combined member with past-due billing to the existing dashboard notice without claiming grace has ended", () => {
    const markup = renderToStaticMarkup(
      <NutritionUpgradeStatus
        activation={activation("coach_nutritionist")}
        billing={combinedPastDueBilling()}
      />,
    );

    expect(markup).toContain("combined membership needs payment attention");
    expect(markup).toContain('href="/dashboard"');
    expect(markup).not.toContain("publication remains unavailable");
    expect(markup).not.toContain("upgrade is unavailable");
  });
});
