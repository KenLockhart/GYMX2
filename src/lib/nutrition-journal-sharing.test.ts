import { describe, expect, it } from "vitest";
import {
  currentNutritionJournalWeekStart,
  formatNutritionJournalWeek,
  isNutritionJournalWeekStart,
  selectedNutritionJournalWeek,
} from "./nutrition-journal-sharing";
import { nutritionJournalSharingCopy } from "./nutrition-journal-sharing-copy";

describe("nutrition journal sharing", () => {
  it("uses the Eastern Time Monday boundary for the current week", () => {
    expect(currentNutritionJournalWeekStart(new Date("2026-12-21T04:59:59.000Z")))
      .toBe("2026-12-14");
    expect(currentNutritionJournalWeekStart(new Date("2026-12-21T05:00:00.000Z")))
      .toBe("2026-12-21");
  });

  it("always selects the current week and validates Monday dates", () => {
    const now = new Date("2026-12-23T17:00:00.000Z");
    expect(selectedNutritionJournalWeek("2026-12-14", now)).toBe("2026-12-21");
    expect(isNutritionJournalWeekStart("2026-12-21")).toBe(true);
    expect(isNutritionJournalWeekStart("2026-12-20")).toBe(false);
    expect(formatNutritionJournalWeek("2026-12-21", "en")).toContain("Dec");
  });

  it("discloses the shared fields and the private fields in both locales", () => {
    for (const locale of ["en", "es"] as const) {
      const copy = nutritionJournalSharingCopy(locale);
      expect(copy.timingNotice.length).toBeGreaterThan(20);
      expect(copy.projectionNotice.toLowerCase()).toContain("calor");
      expect(copy.projectionNotice.toLowerCase()).toMatch(locale === "es" ? /foto/ : /photo/);
      expect(copy.projectionNotice.toLowerCase()).toContain("priv");
    }
  });
});
