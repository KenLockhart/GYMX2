import { describe, expect, it } from "vitest";
import type { Locale } from "@/i18n/config";
import {
  nutritionJournalReminderDay,
  nutritionJournalReminderEmail,
} from "./nutrition-journal-reminder";
import { nutritionJournalReminderCopy } from "@/app/(app)/nutrition-journal/reminders/copy";

describe("nutrition journal reminder copy", () => {
  it("uses English by default and selects Spanish from the saved locale", () => {
    expect(nutritionJournalReminderCopy(undefined).title).toBe("Daily journal reminder");
    expect(nutritionJournalReminderCopy("es").title).toBe("Recordatorio diario del diario");
  });

  it.each([
    ["en", "Your nutrition journal is here when you need it", "Open my journal"],
    ["es", "Tu diario de alimentación está aquí cuando lo necesites", "Abrir mi diario"],
  ] as const)("builds neutral, private %s email copy", (locale, subject, button) => {
    const email = nutritionJournalReminderEmail({
      locale: locale as Locale,
      siteUrl: "https://gymx2.example.test",
    });

    expect(email.subject).toBe(subject);
    expect(email.text).toContain(button);
    expect(email.text).toContain("https://gymx2.example.test/nutrition-journal");
    expect(email.text.toLowerCase()).not.toMatch(/calorie|caloría|meal|comida|streak|racha/);
    expect(email.html).not.toContain("entry_count");
  });

  it("uses the Eastern date through standard and daylight time", () => {
    expect(nutritionJournalReminderDay(new Date("2026-12-17T04:30:00.000Z"))).toBe("2026-12-16");
    expect(nutritionJournalReminderDay(new Date("2026-07-17T03:30:00.000Z"))).toBe("2026-07-16");
  });
});