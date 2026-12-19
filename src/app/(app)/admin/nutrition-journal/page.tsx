import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth";
import {
  loadNutritionJournalPhotoQuotaSettings,
} from "@/lib/nutrition-journal-photo-server";
import {
  nutritionJournalPhotoCopy,
  nutritionJournalPhotoLocale,
} from "@/lib/nutrition-journal-photo-copy";
import { saveNutritionJournalPhotoQuotaAction } from "./actions";

export async function generateMetadata(): Promise<Metadata> {
  const account = await requireAdmin();
  return { title: nutritionJournalPhotoCopy(account.profile.locale).settingsTitle };
}

export default async function AdminNutritionJournalPhotoLimitsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const account = await requireAdmin();
  const locale = nutritionJournalPhotoLocale(account.profile.locale);
  const copy = nutritionJournalPhotoCopy(locale);
  const { status } = await searchParams;

  let settings;
  try {
    settings = await loadNutritionJournalPhotoQuotaSettings();
  } catch {
    return (
      <div className="mx-auto max-w-3xl space-y-5">
        <header className="space-y-3">
          <p className="text-xs font-bold uppercase tracking-widest text-accent">Admin</p>
          <h1 className="text-4xl sm:text-5xl">{copy.settingsTitle}</h1>
        </header>
        <p role="alert" className="rounded-xl border border-danger/40 bg-danger/10 p-4 text-sm">
          {copy.settingsUnavailable}
        </p>
      </div>
    );
  }

  const statusMessage = status === "saved"
    ? copy.saved
    : status === "invalid" ? copy.limitValidation
      : status === "error" ? copy.saveFailed : null;

  return (
    <div className="mx-auto max-w-3xl space-y-7">
      <header className="space-y-3">
        <p className="text-xs font-bold uppercase tracking-widest text-accent">Admin</p>
        <h1 className="text-4xl sm:text-5xl">{copy.settingsTitle}</h1>
        <p className="max-w-3xl text-muted">{copy.settingsDescription}</p>
      </header>
      {statusMessage && (
        <p role={status === "saved" ? "status" : "alert"} className="rounded-xl border border-border bg-surface p-4 text-sm">
          {statusMessage}
        </p>
      )}
      <form action={saveNutritionJournalPhotoQuotaAction} className="space-y-5 rounded-2xl border border-border bg-surface p-5 sm:p-7">
        <label className="grid gap-2 text-sm font-medium">
          {copy.basicWeekly}
          <input
            name="basic_weekly_limit"
            type="number"
            min={0}
            max={1000}
            step={1}
            required
            defaultValue={settings.basic_weekly_limit}
            className="w-full rounded-lg border border-border bg-background px-3 py-2"
          />
        </label>
        <label className="grid gap-2 text-sm font-medium">
          {copy.premiumDaily}
          <input
            name="premium_daily_limit"
            type="number"
            min={0}
            max={1000}
            step={1}
            required
            defaultValue={settings.premium_daily_limit}
            className="w-full rounded-lg border border-border bg-background px-3 py-2"
          />
        </label>
        <button type="submit" className="btn-primary">{copy.save}</button>
      </form>
    </div>
  );
}
