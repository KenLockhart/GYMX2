import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({
  morning: vi.fn(),
  evening: vi.fn(),
  nutritionJournal: vi.fn(),
}));

vi.mock("@/lib/reminder-jobs", () => ({
  runMorningReminders: mocks.morning,
  runEveningReminders: mocks.evening,
}));
vi.mock("@/lib/nutrition-journal-reminder-server", () => ({
  runNutritionJournalReminders: mocks.nutritionJournal,
}));

function request(url: string, authorization?: string) {
  const headers = new Headers();
  if (authorization !== undefined) headers.set("authorization", authorization);
  return { headers, nextUrl: new URL(url) } as unknown as NextRequest;
}

describe("reminders cron route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CRON_SECRET", "cron-test-only");
    mocks.morning.mockResolvedValue({ sessions: 0 });
    mocks.evening.mockResolvedValue({ streaks: 2, checkins: 1 });
    mocks.nutritionJournal.mockResolvedValue(3);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("keeps the existing evening reminder results when journal delivery fails", async () => {
    mocks.nutritionJournal.mockRejectedValue(new Error("synthetic failure"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await GET(request(
      "https://gymx2.example.test/api/cron/reminders?job=evening",
      "Bearer cron-test-only",
    ));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      streaks: 2,
      checkins: 1,
      nutritionJournal: 0,
    });
    expect(mocks.evening).toHaveBeenCalledOnce();
    expect(mocks.nutritionJournal).toHaveBeenCalledOnce();
  });

  it("runs journal reminders despite existing evening job failure and preserves its 500 response", async () => {
    mocks.evening.mockRejectedValue(new Error("synthetic existing-job failure"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await GET(request(
      "https://gymx2.example.test/api/cron/reminders?job=evening",
      "Bearer cron-test-only",
    ));

    expect(response.status).toBe(500);
    expect(await response.text()).toBe("Reminder run failed");
    expect(mocks.evening).toHaveBeenCalledOnce();
    expect(mocks.nutritionJournal).toHaveBeenCalledOnce();
  });

  it("does not run journal reminders during the morning job", async () => {
    const response = await GET(request(
      "https://gymx2.example.test/api/cron/reminders?job=morning",
      "Bearer cron-test-only",
    ));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sessions: 0 });
    expect(mocks.nutritionJournal).not.toHaveBeenCalled();
  });

  it("rejects requests without the cron bearer", async () => {
    const response = await GET(request(
      "https://gymx2.example.test/api/cron/reminders?job=evening",
    ));

    expect(response.status).toBe(401);
    expect(mocks.evening).not.toHaveBeenCalled();
    expect(mocks.nutritionJournal).not.toHaveBeenCalled();
  });
});