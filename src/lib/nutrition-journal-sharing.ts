import { easternJournalDay } from "@/lib/nutrition-journal";
import type { NutritionJournalSharingLocale } from "@/lib/nutrition-journal-sharing-copy";

export type NutritionJournalShareConsent = "pending" | "yes" | "no" | "revoked";
export type NutritionJournalProfessionalKind = "coach" | "nutritionist" | "joint";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isNutritionJournalShareUuid(value: string): boolean {
  return UUID.test(value);
}

export function currentNutritionJournalWeekStart(now = new Date()): string {
  const today = easternJournalDay(now);
  const date = new Date(`${today}T00:00:00.000Z`);
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - daysSinceMonday);
  return date.toISOString().slice(0, 10);
}

export function isNutritionJournalWeekStart(value: string): boolean {
  if (!ISO_DAY.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value &&
    date.getUTCDay() === 1;
}

export function selectedNutritionJournalWeek(value: unknown, now = new Date()): string {
  void value;
  return currentNutritionJournalWeekStart(now);
}

export function shiftNutritionJournalWeek(weekStart: string, amount: -1 | 1): string {
  if (!isNutritionJournalWeekStart(weekStart)) throw new Error("La semana del diario no es válida.");
  const date = new Date(`${weekStart}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + amount * 7);
  return date.toISOString().slice(0, 10);
}

export function nutritionJournalWeekEnd(weekStart: string): string {
  if (!isNutritionJournalWeekStart(weekStart)) throw new Error("La semana del diario no es válida.");
  const date = new Date(`${weekStart}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 6);
  return date.toISOString().slice(0, 10);
}

export function formatNutritionJournalWeek(
  weekStart: string,
  locale: NutritionJournalSharingLocale = "en",
): string {
  const formatter = new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
  });
  const start = formatter.format(new Date(`${weekStart}T12:00:00.000Z`));
  const end = formatter.format(new Date(`${nutritionJournalWeekEnd(weekStart)}T12:00:00.000Z`));
  return `${start} – ${end}`;
}

export function formatNutritionJournalShareDay(
  day: string,
  locale: NutritionJournalSharingLocale = "en",
): string {
  if (!ISO_DAY.test(day)) return day;
  return new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date(`${day}T12:00:00.000Z`));
}

export function nutritionJournalConsentStatus(value: unknown): NutritionJournalShareConsent {
  return value === "yes" || value === "no" || value === "revoked" ? value : "pending";
}

export function nutritionJournalProfessionalKind(value: unknown): NutritionJournalProfessionalKind {
  return value === "nutritionist" || value === "joint" ? value : "coach";
}
