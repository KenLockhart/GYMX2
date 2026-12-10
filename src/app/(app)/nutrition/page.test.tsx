import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const COACH_ID = "11111111-1111-4111-8111-111111111111";
const activation = { plan: "coach" };
const mocks = vi.hoisted(() => ({
  requireCoach: vi.fn(),
  getCoachActivation: vi.fn(),
  getPlatformBillingState: vi.fn(),
  reconcilePlatformMembership: vi.fn(),
  loadOwnCredentials: vi.fn(),
  loadNutritionistWorkspaceIdentity: vi.fn(),
  createClient: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  order: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/link", () => ({
  default: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) =>
    <a href={href} className={className}>{children}</a>,
}));
vi.mock("@/components/nutrition-education-application-form", () => ({
  NutritionEducationApplicationForm: () => <div>Nutrition application form</div>,
}));
vi.mock("@/lib/auth", () => ({
  requireCoach: mocks.requireCoach,
  getCoachActivation: mocks.getCoachActivation,
}));
vi.mock("@/lib/credentials-server", () => ({ loadOwnCredentials: mocks.loadOwnCredentials }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/nutritionist-workspace-server", () => ({
  loadNutritionistWorkspaceIdentity: mocks.loadNutritionistWorkspaceIdentity,
}));
vi.mock("@/lib/platform-membership-server", () => ({
  getPlatformBillingState: mocks.getPlatformBillingState,
  reconcilePlatformMembership: mocks.reconcilePlatformMembership,
}));
vi.mock("@/i18n/t", () => ({ T: ({ children }: { children: ReactNode }) => children }));

import NutritionProfessionalPage from "./page";

function query() {
  const chain = {
    select: mocks.select,
    eq: mocks.eq,
    order: mocks.order,
  };
  mocks.select.mockReturnValue(chain);
  mocks.eq.mockReturnValue(chain);
  mocks.order.mockResolvedValue({ data: [] });
  return chain;
}

function paidBilling(tier: "coach" | "coach_nutritionist") {
  return {
    ok: true,
    state: {
      latestSubscription: null,
      activeSubscription: { tier },
      testEntitlement: null,
      checkoutAttempt: null,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireCoach.mockResolvedValue({ profile: { id: COACH_ID, role: "coach" } });
  mocks.getCoachActivation.mockResolvedValue(activation);
  mocks.getPlatformBillingState.mockResolvedValue(paidBilling("coach"));
  mocks.reconcilePlatformMembership.mockResolvedValue(false);
  mocks.loadOwnCredentials.mockResolvedValue([]);
  mocks.loadNutritionistWorkspaceIdentity.mockResolvedValue({ nutritionistOnly: false });
  mocks.from.mockImplementation(() => query());
  mocks.createClient.mockResolvedValue({ from: mocks.from });
});

describe("nutrition page upgrade return", () => {
  it("uses a return marker only to reconcile the signed-in account and leaves the plan pending", async () => {
    const markup = renderToStaticMarkup(await NutritionProfessionalPage({
      searchParams: Promise.resolve({ upgrade: "returned" }),
    }));

    expect(mocks.reconcilePlatformMembership).toHaveBeenCalledExactlyOnceWith(COACH_ID);
    expect(activation.plan).toBe("coach");
    expect(markup).toContain("membership update may still be processing");
    expect(markup).toContain('href="/nutrition?upgrade=returned"');
    expect(markup).not.toContain("combined membership is active");
  });

  it("shows combined status only when the billing state reports the paid combined tier", async () => {
    mocks.getPlatformBillingState.mockResolvedValue(paidBilling("coach_nutritionist"));

    const markup = renderToStaticMarkup(await NutritionProfessionalPage({
      searchParams: Promise.resolve({ upgrade: "returned" }),
    }));

    expect(mocks.reconcilePlatformMembership).toHaveBeenCalledExactlyOnceWith(COACH_ID);
    expect(mocks.getCoachActivation).toHaveBeenCalledExactlyOnceWith(COACH_ID);
    expect(activation.plan).toBe("coach");
    expect(markup).toContain("combined membership is active");
    expect(markup).toContain("current, approved credential");
  });
});
