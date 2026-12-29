import type { Locale } from "@/i18n/config";
import type { Email } from "@/lib/email-templates";
import { todayKey } from "@/lib/reminders";

export function nutritionJournalReminderDay(now = new Date()) {
  return todayKey(now);
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function nutritionJournalReminderEmail(input: {
  locale: Locale;
  siteUrl: string;
}): Email {
  const spanish = input.locale === "es";
  const subject = spanish
    ? "Tu diario de alimentación está aquí cuando lo necesites"
    : "Your nutrition journal is here when you need it";
  const message = spanish
    ? "Tu diario de hoy está disponible cuando quieras agregar algo más."
    : "Your journal for today is here whenever you want to add something.";
  const button = spanish ? "Abrir mi diario" : "Open my journal";
  const url = new URL("/nutrition-journal", input.siteUrl).toString();
  const safeMessage = escapeHtml(message);
  const safeButton = escapeHtml(button);
  const safeUrl = escapeHtml(url);
  const html = "<!doctype html><html><body><main><h1>" +
    escapeHtml(subject) + "</h1><p>" + safeMessage +
    "</p><p><a href=\"" + safeUrl + "\">" + safeButton +
    "</a></p></main></body></html>";
  const text = subject + "\n\n" + message + "\n\n" + button + ": " + url;

  return { subject, html, text, locale: input.locale };
}