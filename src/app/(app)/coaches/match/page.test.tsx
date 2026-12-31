import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { requireAccount } from "@/lib/auth";
import { emptyDraft } from "@/lib/coach-draft";
import { type MatchAnswers } from "@/lib/match-questions";
import { computeMatch } from "@/lib/matching";
import { createClient } from "@/lib/supabase/server";
import MatchPage from "./page";

vi.mock("@/lib/auth", () => ({ requireAccount: vi.fn() }));
vi.mock("@/lib/coach-profile-server", () => ({ PHOTO_BUCKET: "unused" }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/matching-server", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/matching-server")>(),
  loadCoachIdentities: async () => new Map(),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error("redirect " + url); },
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("./actions", () => ({ saveMatchAnswers: vi.fn(), deleteMatchAnswers: vi.fn() }));

const answers: MatchAnswers = {
  motivation: "encouraging", accountability: "weekly", experience: "beginner",
  goals: ["strength"], relationship: "mentor", love_primary: "encouragement",
  schedule: ["evening"], time_zone: "America/New_York",
};
const coach = emptyDraft();
coach.formats = ["online"];
coach.specialties = ["Strength"];
coach.populations = [{ label: "Strength training", note: "" }];
coach.style.motivation = { primary: "encouraging", secondary: "calm" };
coach.style.accountability = { primary: "weekly", secondary: "several" };
coach.style.relationship = { primary: "mentor", secondary: "educator" };
coach.loveLanguages = { primary: "encouragement", secondary: "milestones" };
coach.experienceYears = 8;
coach.acceptingClients = true;
coach.availability.timeZone = "America/New_York";
coach.availability.schedule = [{ days: "Mon to Thu", hours: "5:00 to 8:00 PM" }];

const ids = ["Zoe", "Ana", "Hidden", "Passed", "NutritionOnly"];
const rows = (names: string[]) => names.map((coach_id) => ({ coach_id }));

function client(quiz: MatchAnswers | null, failedTable?: string) {
  const tables: Record<string, unknown> = {
    member_match_preferences: quiz && { answers: quiz, completed_at: "2026-12-10" },
    profiles: ids.map((id) => ({ id, display_name: "Coach " + id })),
    coach_profiles_public: ids.map((coach_id) => ({ coach_id, data: coach })),
    coach_members: rows(["Zoe"]), coach_passes: rows(["Passed"]), coach_blocks: rows(["Hidden"]),
    match_settings: null,
  };
  const from = vi.fn((name: string) => {
    const result = name === failedTable ? { error: "failed", data: null } : { error: null, data: tables[name] ?? [] };
    return {
      ...result, select() { return this; }, eq() { return this; }, not() { return this; },
      maybeSingle: async () => result,
    };
  });
  const rpc = vi.fn(async (name: string) => ({
    data: name === "list_trainer_profiles" ? rows(ids.slice(0, 4))
      : name === "list_nutrition_education_profiles" ? rows(["NutritionOnly"]) : [],
  }));
  vi.mocked(createClient).mockResolvedValue({ from, rpc } as never);
  return { from, rpc };
}

async function render(edit?: string) {
  return renderToStaticMarkup(await MatchPage({ searchParams: Promise.resolve({ edit }) }));
}

describe("member coach match results", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireAccount).mockResolvedValue({
      profile: { id: "member", display_name: "Pat", role: "member", goals: ["build_muscle"] },
    } as never);
  });

  it("explains the separate quiz when onboarding goals exist but no quiz has been saved", async () => {
    const { rpc } = client(null);
    const html = await render();
    expect(html).toContain("This quiz is separate from your intake");
    expect(html).not.toMatch(/\d+% match/);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("uses the real score, puts joined coaches first, and excludes blocked, passed and nutrition-only profiles", async () => {
    const { from } = client(answers);
    const html = await render();
    const match = computeMatch(answers, coach);
    if (!match.eligible || match.total === null) throw new Error("Expected a score for this fixture");
    expect(html).toContain(`${match.total}% match`);
    expect(html).toContain('href="/coaches/Zoe#match"');
    expect(html).toContain("Coach Ana");
    expect(html.indexOf("Coach Zoe")).toBeLessThan(html.indexOf("Coach Ana"));
    expect(html).not.toMatch(/Coach Hidden|Coach Passed|Coach NutritionOnly/);
    expect(from.mock.calls.filter(([table]) => table === "member_match_preferences")).toHaveLength(1);
    expect(from).not.toHaveBeenCalledWith("member_intakes");
  });

  it("does not invent scores for sparse answers or skipped questions", async () => {
    client({ experience: "beginner" });
    const html = await render();
    expect(html).toContain("More details needed");
    expect(html).not.toMatch(/\d+% match/);
    client({});
    expect(await render()).toContain("No coach percentages are available yet");
  });

  it("shows the quiz on edit and an error if saved answers or blocked coaches could not load", async () => {
    client(answers);
    expect(await render("1")).toContain("Find your coach match");
    client(answers, "member_match_preferences");
    expect(await render()).toContain("load your saved quiz");
    client(answers, "coach_blocks");
    const html = await render();
    expect(html).toContain("load your coach matches");
    expect(html).not.toContain("Coach Hidden");
  });

  it("keeps non-members out of the personal quiz", async () => {
    vi.mocked(requireAccount).mockResolvedValue({ profile: { role: "coach" } } as never);
    await expect(render()).rejects.toThrow("redirect /coaches/sample");
    expect(createClient).not.toHaveBeenCalled();
  });
});
