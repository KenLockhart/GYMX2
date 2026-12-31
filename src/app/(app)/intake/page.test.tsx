import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { messages } from "@/i18n/messages";
import { requireAccount } from "@/lib/auth";
import { loadMyCoachSharing, loadMyNutritionistSharing } from "@/lib/intake-sharing-server";
import { loadMyIntakeRecord, loadMyPendingIntakeBookings } from "@/lib/member-intake-server";
import IntakePage from "./page";
import SharingPage from "./sharing/page";

vi.mock("@/lib/auth", () => ({ requireAccount: vi.fn() }));
vi.mock("@/lib/member-intake-server", () => ({
  loadMyPendingIntakeBookings: vi.fn(), loadMyIntakeRecord: vi.fn(),
}));
vi.mock("@/lib/intake-sharing-server", () => ({
  loadMyNutritionistSharing: vi.fn(), loadMyCoachSharing: vi.fn(),
}));
vi.mock("@/i18n/server", () => ({ getT: async () => messages.en, getLocale: async () => "en" }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error("redirect " + url); },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("./actions", () => ({ completeMemberIntake: vi.fn(), saveMemberIntakeStep: vi.fn() }));
vi.mock("./sharing/actions", () => ({ setIntakeShare: vi.fn(), setAiAgentAccess: vi.fn() }));

const first = "11111111-1111-4111-8111-111111111111";
const second = "22222222-2222-4222-8222-222222222222";
const booking = {
  coachId: first, bookingId: second, sessionId: second, coachName: "Coach Grey",
  startsAt: "2026-12-01T12:00:00Z", state: "new", source: "session",
} as const;
const draft = {
  status: "draft", currentStep: 8, answers: { age: 32 },
  id: second, completedAt: null, hasSubmittedHistory: false,
} as const;

async function form(query: Record<string, string | string[] | undefined> = {}) {
  return renderToStaticMarkup(await IntakePage({ searchParams: Promise.resolve(query) }));
}
async function sharing() {
  return renderToStaticMarkup(await SharingPage({ searchParams: Promise.resolve({}) }));
}

describe("member intake routing and sharing", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(requireAccount).mockResolvedValue({ profile: { id: "member", role: "member" } } as never);
    vi.mocked(loadMyIntakeRecord).mockResolvedValue(null);
    vi.mocked(loadMyPendingIntakeBookings).mockResolvedValue({ bookings: [], error: false });
    vi.mocked(loadMyCoachSharing).mockResolvedValue({ status: null, grants: [], error: false });
    vi.mocked(loadMyNutritionistSharing).mockResolvedValue({ rows: [], error: false });
  });

  it("shows private preparation and the separate match quiz without a booking or nutritionist", async () => {
    const html = await sharing();
    expect(html).toContain("Coach intake");
    expect(html).toContain('href="/intake?draft=1"');
    expect(html).toContain('href="/coaches/match"');
    expect(html).toContain("Nutritionist intake");
    expect(html).not.toContain("/intake?coach=");
    expect(loadMyIntakeRecord).not.toHaveBeenCalled();
    expect(await form({ draft: "1" })).toContain("Step 1 of 8");
  });

  it("keeps a resumed draft private even when a session has since been booked", async () => {
    vi.mocked(loadMyIntakeRecord).mockResolvedValue(draft);
    vi.mocked(loadMyPendingIntakeBookings).mockResolvedValue({ bookings: [booking], error: false });
    const html = await form({ draft: "1" });
    expect(html).toContain('name="private_draft"');
    expect(html).toContain("Save private draft");
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toContain("Coach Grey");
    expect(await sharing()).toContain(`href="/intake?coach=${first}"`);
    const review = await form({ coach: first });
    expect(review).toContain("Step 1 of 8");
    expect(review).toContain('value="32"');
  });

  it("can reopen a private draft while previously submitted answers remain separate", async () => {
    vi.mocked(loadMyIntakeRecord).mockResolvedValue({ ...draft, hasSubmittedHistory: true });
    vi.mocked(loadMyCoachSharing).mockResolvedValue({ status: "draft", grants: [], error: false });
    expect(await sharing()).toContain("Review private draft");
    expect(await form({ draft: "1" })).toContain("Save private draft");
  });

  it("keeps a named consent review bound to the right coach or nutritionist", async () => {
    vi.mocked(loadMyIntakeRecord).mockResolvedValue(draft);
    vi.mocked(loadMyPendingIntakeBookings).mockResolvedValue({ bookings: [booking], error: false });
    vi.mocked(loadMyNutritionistSharing).mockResolvedValue({ error: false, rows: [{
      coachId: second, coachName: "Nutritionist Green", intakeShared: false, sharedAt: null,
      intakeReady: false, aiAgentAccess: false, memberDataEnabled: false,
    }] });
    const coach = await form({ coach: first, step: "8" });
    expect(coach).toContain("past answers, with Coach Grey");
    expect(coach).toContain('value="finish"');
    const nutrition = await form({ nutritionist: second, step: "8" });
    expect(nutrition).toContain("past answers, with Nutritionist Green");
    expect(nutrition).not.toContain("Coach Grey");
  });

  it("does not replace stale or ambiguous links with the first booking", async () => {
    vi.mocked(loadMyPendingIntakeBookings).mockResolvedValue({ bookings: [booking], error: false });
    for (const query of [
      { coach: second }, { coach: "invalid" }, { coach: [first, second] },
      { coach: first, nutritionist: second }, { nutritionist: second }, { completed: "1", coach: first },
    ]) {
      await expect(form(query)).rejects.toThrow("redirect /intake/sharing");
    }
  });

  it("keeps an existing grant visible and separate from a different pending coach", async () => {
    vi.mocked(loadMyIntakeRecord).mockResolvedValue({ ...draft, status: "completed" });
    vi.mocked(loadMyPendingIntakeBookings).mockResolvedValue({ bookings: [booking], error: false });
    vi.mocked(loadMyCoachSharing).mockResolvedValue({
      status: "completed", error: false,
      grants: [{ coach_id: second, granted_at: booking.startsAt, coach: { display_name: "Coach Blue" } }],
    });
    const html = await sharing();
    expect(html).toContain("Coach Blue");
    expect(html).toContain("Coach Grey");
    expect(html).not.toContain("Prepare private intake");
    expect(await form({ coach: second })).toContain("You shared your intake with Coach Blue");
    expect(await form({ edit: "1" })).not.toContain("Coach Grey");
    await expect(form({ draft: "1" })).rejects.toThrow("redirect /intake/sharing");
  });

  it("does not open a blank form when saved data cannot be loaded", async () => {
    vi.mocked(loadMyIntakeRecord).mockRejectedValue(new Error("unavailable"));
    expect(await form({ draft: "1" })).toContain("Intake not available");
    vi.mocked(loadMyPendingIntakeBookings).mockResolvedValue({ bookings: [], error: true });
    expect(await sharing()).not.toContain("Prepare private intake");
  });

  it("restricts each page to members", async () => {
    vi.mocked(requireAccount).mockResolvedValue({ profile: { role: "coach" } } as never);
    await expect(sharing()).rejects.toThrow("redirect /dashboard");
    await expect(form()).rejects.toThrow("redirect /dashboard");
    expect(loadMyIntakeRecord).not.toHaveBeenCalled();
    expect(loadMyCoachSharing).not.toHaveBeenCalled();
  });
});
