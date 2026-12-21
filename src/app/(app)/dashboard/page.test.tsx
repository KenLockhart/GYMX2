import { createElement } from "react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockRequireAccount,
  mockHasTrainerCapability,
  mockGetT,
  mockGetLocale,
  mockSyncProgress,
  mockLoadCoachData,
  mockLoadMemberData,
  mockLoadDailyFuel,
  mockLoadMemberIntakeBanner,
  mockCreateClient,
  mockRedirect,
  mockLoadNutritionistWorkspace,
  mockLoadNutritionistIdentity,
} = vi.hoisted(() => ({
  mockRequireAccount: vi.fn(),
  mockHasTrainerCapability: vi.fn(),
  mockGetT: vi.fn(),
  mockGetLocale: vi.fn(),
  mockSyncProgress: vi.fn(),
  mockLoadCoachData: vi.fn(),
  mockLoadMemberData: vi.fn(),
  mockLoadDailyFuel: vi.fn(),
  mockLoadMemberIntakeBanner: vi.fn(),
  mockCreateClient: vi.fn(),
  mockRedirect: vi.fn(),
  mockLoadNutritionistWorkspace: vi.fn(),
  mockLoadNutritionistIdentity: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));
vi.mock("@/i18n/server", () => ({ getT: mockGetT, getLocale: mockGetLocale }));
vi.mock("@/lib/auth", () => ({
  requireAccount: mockRequireAccount,
  hasTrainerCapability: mockHasTrainerCapability,
  getCoachActivation: async () => null,
}));
vi.mock("@/lib/achievements-data", () => ({ syncProgress: mockSyncProgress }));
vi.mock("@/lib/coach-dashboard-data", () => ({ loadCoachDashboardData: mockLoadCoachData }));
vi.mock("@/lib/member-dashboard-data", () => ({ loadMemberDashboardData: mockLoadMemberData }));
vi.mock("@/lib/member-daily-fuel-data", () => ({ loadMemberDailyFuel: mockLoadDailyFuel }));
vi.mock("@/lib/member-intake-server", () => ({ loadMemberIntakeBanner: mockLoadMemberIntakeBanner }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mockCreateClient }));
vi.mock("@/lib/nutritionist-workspace-server", () => ({
  loadNutritionistWorkspaceDashboard: mockLoadNutritionistWorkspace,
  loadNutritionistWorkspaceIdentity: mockLoadNutritionistIdentity,
}));
vi.mock("@/lib/reminders", () => ({ todayKey: () => "2026-11-17" }));
vi.mock("@/components/coach-dashboard", () => ({
  CoachDashboard: () => createElement("div", { "data-testid": "coach-dashboard" }),
}));
vi.mock("@/components/nutritionist-workspace-dashboard", () => ({
  NutritionistWorkspaceDashboard: () => createElement("div", { "data-testid": "nutritionist-workspace-dashboard" }),
}));
vi.mock("@/components/member-dashboard", () => ({
  MemberDashboard: ({ intakeBanner }: { intakeBanner?: ReactNode }) =>
    createElement("div", { "data-testid": "member-dashboard" }, intakeBanner),
}));
vi.mock("@/components/pending-member-intake-banner", () => ({
  PendingMemberIntakeBanner: ({ coaches }: { coaches: { coachName: string; startsAt: string }[] }) =>
    createElement("aside", { "data-testid": "pending-intake-banner" }, coaches[0]?.coachName ?? "no coaches"),
}));

import { en } from "@/i18n/en";
import DashboardPage from "./page";

function profile(role: "member" | "coach" | "moderator" | "admin") {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    role,
    display_name: "Taylor",
    onboarded_at: "2026-11-01T00:00:00.000Z",
    coach_requested: false,
  };
}

type SearchParams = Record<string, string | string[] | undefined>;

async function renderPage(
  role: "member" | "coach" | "moderator" | "admin",
  searchParams: Promise<SearchParams> = Promise.resolve({}),
) {
  mockRequireAccount.mockResolvedValue({ profile: profile(role) });
  return renderToStaticMarkup(
    await DashboardPage({ searchParams }),
  );
}

describe("dashboard role routing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetT.mockResolvedValue(en);
    mockGetLocale.mockResolvedValue("en");
    mockSyncProgress.mockResolvedValue(null);
    mockHasTrainerCapability.mockResolvedValue(true);
    mockLoadNutritionistWorkspace.mockResolvedValue(null);
    mockLoadNutritionistIdentity.mockResolvedValue({
      nutritionProfile: false,
      nutritionistOnly: false,
      workspaceKind: "professional",
      reviewStatus: null,
      error: false,
    });
    mockLoadCoachData.mockResolvedValue({
      photoUrl: null,
      sessions: { items: [], error: false },
      activity: { items: [], error: false },
    });
    mockLoadMemberData.mockResolvedValue({
      photoUrl: null,
      coachSelection: "missing",
      armoryPurchase: "missing",
      sessions: { items: [], error: false },
      tasks: { items: [], error: false },
    });
    mockLoadDailyFuel.mockResolvedValue({
      day: "2026-11-17",
      video: null,
      videoError: false,
      bookmarkError: false,
      affirmed: false,
      affirmationError: false,
    });
    mockLoadMemberIntakeBanner.mockResolvedValue({ coaches: [], error: false });
  });

  it("routes coaches to the existing coach dashboard only", async () => {
    const html = await renderPage(
      "coach",
      Promise.resolve({ view: "nutritionist" }),
    );

    expect(html).toContain('data-testid="coach-dashboard"');
    expect(mockLoadCoachData).toHaveBeenCalledOnce();
    expect(mockLoadMemberData).not.toHaveBeenCalled();
    expect(mockLoadMemberIntakeBanner).not.toHaveBeenCalled();
  });

  it("routes only a classified nutritionist-only account to the new workspace", async () => {
    mockHasTrainerCapability.mockResolvedValue(false);
    mockLoadNutritionistIdentity.mockResolvedValue({
      nutritionProfile: true,
      nutritionistOnly: true,
      workspaceKind: "nutritionist",
      reviewStatus: "pending",
      error: false,
    });
    mockLoadNutritionistWorkspace.mockResolvedValue({ review: { status: "pending" } });

    const html = await renderPage("coach");

    expect(html).toContain('data-testid="nutritionist-workspace-dashboard"');
    expect(mockLoadNutritionistWorkspace).toHaveBeenCalledOnce();
    expect(mockLoadCoachData).not.toHaveBeenCalled();
  });

  it("keeps an unclassified non-trainer coach on the existing professional placeholder", async () => {
    mockHasTrainerCapability.mockResolvedValue(false);
    mockLoadNutritionistWorkspace.mockResolvedValue(null);

    const html = await renderPage("coach");

    expect(html).toContain("Professional dashboard");
    expect(html).not.toContain('data-testid="nutritionist-workspace-dashboard"');
  });

  it("routes members to the member dashboard only", async () => {
    const html = await renderPage("member");

    expect(html).toContain('data-testid="member-dashboard"');
    expect(mockLoadMemberData).toHaveBeenCalledOnce();
    expect(mockLoadDailyFuel).toHaveBeenCalledWith(
      profile("member").id,
      "2026-11-17",
      expect.any(Date),
    );
    expect(mockLoadMemberIntakeBanner).toHaveBeenCalledOnce();
    expect(mockLoadCoachData).not.toHaveBeenCalled();
  });

  it("shows the pending intake banner with sanitized coach data for members", async () => {
    mockLoadMemberIntakeBanner.mockResolvedValue({
      coaches: [{ coachName: "Coach Lee", startsAt: "2026-11-20T14:00:00.000Z" }],
      error: false,
    });

    const html = await renderPage("member");

    expect(html).toContain('data-testid="pending-intake-banner"');
    expect(html).toContain("Coach Lee");
    expect(html).not.toContain("answers");
  });

  it("shows a localized retry alert when the intake lookup fails", async () => {
    mockLoadMemberIntakeBanner.mockResolvedValue({ coaches: [], error: true });

    const html = await renderPage("member");

    expect(html).toContain('role="alert"');
    expect(html).toContain(en.dashboard.dashboardLoadError);
    expect(html).toContain('href="/dashboard"');
    expect(html).not.toContain('data-testid="pending-intake-banner"');
  });

  it("also shows the retry alert if the intake loader throws", async () => {
    mockLoadMemberIntakeBanner.mockRejectedValue(new Error("lookup failed"));

    const html = await renderPage("member");

    expect(html).toContain('role="alert"');
    expect(html).toContain(en.dashboard.dashboardLoadError);
    expect(html).toContain('href="/dashboard"');
  });

  it("defaults a joint account with empty search params to Overview", async () => {
    mockLoadNutritionistIdentity.mockResolvedValue({
      nutritionProfile: true,
      nutritionistOnly: false,
      workspaceKind: "joint",
      reviewStatus: "approved",
      error: false,
    });
    mockRequireAccount.mockResolvedValue({ profile: profile("coach") });

    const html = renderToStaticMarkup(await DashboardPage({ searchParams: Promise.resolve({}) }));

    expect(html).toContain("Professional overview");
    expect(html).toContain('aria-current="page"');
    expect(html).not.toContain('data-testid="coach-dashboard"');
    expect(mockLoadNutritionistWorkspace).not.toHaveBeenCalled();
  });

  it("loads the existing CoachDashboard only in the Coach view when capability is active", async () => {
    mockLoadNutritionistIdentity.mockResolvedValue({
      nutritionProfile: true,
      nutritionistOnly: false,
      workspaceKind: "joint",
      reviewStatus: "approved",
      error: false,
    });

    const html = await renderPage(
      "coach",
      Promise.resolve({ view: "coach" }),
    );

    expect(html).toContain('data-testid="coach-dashboard"');
    expect(mockLoadCoachData).toHaveBeenCalledOnce();
    expect(mockSyncProgress).toHaveBeenCalledOnce();
    expect(mockLoadNutritionistWorkspace).not.toHaveBeenCalled();
  });

  it("shows pending nutrition review without hiding existing private draft routes", async () => {
    mockLoadNutritionistIdentity.mockResolvedValue({
      nutritionProfile: true,
      nutritionistOnly: false,
      workspaceKind: "joint",
      reviewStatus: "pending",
      error: false,
    });

    const html = await renderPage(
      "coach",
      Promise.resolve({ view: "nutritionist" }),
    );

    expect(html).toContain("Waiting for GYMX2 review");
    expect(html).toContain('href="/nutrition-studio"');
    expect(html).toContain('href="/nutrition-meal-plans"');
    expect(html).not.toContain('href="/nutrition-templates"');
    expect(mockLoadNutritionistWorkspace).not.toHaveBeenCalled();
  });

  it("keeps nutrition template links hidden when the approved credential is no longer current", async () => {
    mockLoadNutritionistIdentity.mockResolvedValue({
      nutritionProfile: true,
      nutritionistOnly: false,
      workspaceKind: "joint",
      reviewStatus: "authorization_unavailable",
      error: false,
    });

    const html = await renderPage(
      "coach",
      Promise.resolve({ view: "nutritionist" }),
    );

    expect(html).toContain("Approved qualification needs updating");
    expect(html).not.toContain('href="/nutrition-templates"');
    expect(html).toContain('href="/nutrition-studio"');
  });

  it("shows an unavailable nutrition status when the joint identity loader reports an error", async () => {
    mockLoadNutritionistIdentity.mockResolvedValue({
      nutritionProfile: false,
      nutritionistOnly: false,
      workspaceKind: "joint",
      reviewStatus: null,
      error: true,
    });

    const html = await renderPage(
      "coach",
      Promise.resolve({ view: "nutritionist" }),
    );

    expect(html).toContain("Nutrition education review status is unavailable");
    expect(html).not.toContain('href="/nutrition-templates"');
  });

  it("fails closed when Coach capability lookup rejects", async () => {
    mockLoadNutritionistIdentity.mockResolvedValue({
      nutritionProfile: true,
      nutritionistOnly: false,
      workspaceKind: "joint",
      reviewStatus: "approved",
      error: false,
    });
    mockHasTrainerCapability.mockRejectedValue(new Error("capability lookup failed"));

    const html = await renderPage(
      "coach",
      Promise.resolve({ view: "coach" }),
    );

    expect(html).toContain("Coaching is currently unavailable");
    expect(html).not.toContain('data-testid="coach-dashboard"');
    expect(mockLoadCoachData).not.toHaveBeenCalled();
  });

  it("shows an alert if the Coach dashboard data loader rejects", async () => {
    mockLoadNutritionistIdentity.mockResolvedValue({
      nutritionProfile: true,
      nutritionistOnly: false,
      workspaceKind: "joint",
      reviewStatus: "approved",
      error: false,
    });
    mockLoadCoachData.mockRejectedValue(new Error("dashboard lookup failed"));

    const html = await renderPage(
      "coach",
      Promise.resolve({ view: "coach" }),
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain("Unable to load the Coach dashboard right now.");
  });

  it.each([
    { label: "unrecognized", view: "unexpected" },
    { label: "repeated", view: ["coach", "nutritionist"] },
  ])("falls back to Overview for $label view values", async ({ view }) => {
    mockLoadNutritionistIdentity.mockResolvedValue({
      nutritionProfile: true,
      nutritionistOnly: false,
      workspaceKind: "joint",
      reviewStatus: "approved",
      error: false,
    });

    const html = await renderPage("coach", Promise.resolve({ view }));

    expect(html).toContain("Professional overview");
    expect(html).toContain('aria-current="page"');
    expect(html).not.toContain('data-testid="coach-dashboard"');
  });

  it("defaults to Overview when the searchParams promise rejects", async () => {
    mockLoadNutritionistIdentity.mockResolvedValue({
      nutritionProfile: true,
      nutritionistOnly: false,
      workspaceKind: "joint",
      reviewStatus: "approved",
      error: false,
    });

    const html = await renderPage(
      "coach",
      Promise.reject(new Error("search params failed")),
    );

    expect(html).toContain("Professional overview");
  });

  it("keeps a normal Coach dashboard when joint identity lookup fails", async () => {
    mockLoadNutritionistIdentity.mockRejectedValue(new Error("identity lookup failed"));

    const html = await renderPage("coach");

    expect(html).toContain('data-testid="coach-dashboard"');
    expect(html).not.toContain("Professional overview");
  });

  it.each(["moderator", "admin"] as const)(
    "keeps the existing generic dashboard path for %s",
    async (role) => {
      const html = await renderPage(role);

      expect(html).toContain('href="/profile"');
      expect(mockLoadMemberData).not.toHaveBeenCalled();
      expect(mockLoadDailyFuel).not.toHaveBeenCalled();
      expect(mockLoadMemberIntakeBanner).not.toHaveBeenCalled();
      expect(mockLoadCoachData).not.toHaveBeenCalled();
      if (role === "admin") expect(html).toContain('href="/admin"');
    },
  );
});
