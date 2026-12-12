import type { ComponentProps, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  CombinedProfessionalDashboard,
  resolveCombinedDashboardView,
} from "./combined-professional-dashboard";

vi.mock("@/i18n/t", () => ({
  T: ({ children }: { children: ReactNode }) => children,
}));

function renderDashboard(
  overrides: Partial<ComponentProps<typeof CombinedProfessionalDashboard>> = {},
) {
  return renderToStaticMarkup(
    <CombinedProfessionalDashboard
      view="overview"
      coachAccess
      nutritionReviewStatus="approved"
      nutritionStatusUnavailable={false}
      coachDashboard={<p data-testid="existing-coach-dashboard">Coach dashboard</p>}
      {...overrides}
    />,
  );
}

describe("combined professional dashboard", () => {
  it.each([
    ["overview", "overview"],
    ["coach", "coach"],
    ["nutritionist", "nutritionist"],
  ] as const)("accepts the %s view", (value, expected) => {
    expect(resolveCombinedDashboardView(value)).toBe(expected);
  });

  it.each([
    { label: "missing", value: undefined },
    { label: "unknown", value: "members" },
    { label: "repeated", value: ["coach", "nutritionist"] },
  ])("defaults an invalid $label view value to Overview", ({ value }) => {
    expect(resolveCombinedDashboardView(value)).toBe("overview");
  });

  it("shows separate Coach and nutrition review status on Overview", () => {
    const html = renderDashboard();

    expect(html).toContain("Professional overview");
    expect(html).toContain("Coach tools are available");
    expect(html).toContain("Approved for general nutrition education");
    expect(html).toContain('href="/profile/coach"');
    expect(html).toContain('href="/profile/coach?tab=credentials"');
  });

  it("keeps private draft routes visible while nutrition review is pending", () => {
    const html = renderDashboard({
      view: "nutritionist",
      nutritionReviewStatus: "pending",
    });

    expect(html).toContain("Waiting for GYMX2 review");
    expect(html).toContain('href="/nutrition-studio"');
    expect(html).toContain('href="/nutrition-meal-plans"');
    expect(html).not.toContain('href="/nutrition-templates"');
  });

  it("shows the approved template route while separating credential and membership status", () => {
    const html = renderDashboard({ view: "nutritionist" });

    expect(html).toContain('href="/nutrition-templates"');
    expect(html).toContain("Nutrition qualification review and membership access are separate.");
    expect(html).toContain("It does not authorize individualized nutrition coaching or clinical nutrition services.");
  });

  it("keeps the Nutrition template route hidden for revoked credentials", () => {
    const html = renderDashboard({
      view: "nutritionist",
      nutritionReviewStatus: "authorization_unavailable",
    });

    expect(html).toContain("Approved qualification needs updating");
    expect(html).not.toContain('href="/nutrition-templates"');
    expect(html).toContain('href="/nutrition-studio"');
  });

  it("does not label a failed nutrition review lookup as rejected", () => {
    const html = renderDashboard({
      view: "nutritionist",
      nutritionReviewStatus: null,
      nutritionStatusUnavailable: true,
    });

    expect(html).toContain("Nutrition education review status is unavailable");
    expect(html).not.toContain("Not approved");
    expect(html).not.toContain('href="/nutrition-templates"');
  });

  it("does not render the CoachDashboard when Coach access is unavailable", () => {
    const html = renderDashboard({ view: "coach", coachAccess: false });

    expect(html).toContain("Coaching is currently unavailable");
    expect(html).not.toContain('data-testid="existing-coach-dashboard"');
  });
});
