import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireAccount } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { nutritionJournalReminderCopy } from "./copy";
import { saveNutritionJournalReminderPreference } from "./actions";

export async function generateMetadata(): Promise<Metadata> {
  const account = await requireAccount();
  return { title: nutritionJournalReminderCopy(account.profile.locale).title };
}

export const dynamic = "force-dynamic";

export default async function NutritionJournalRemindersPage({
  searchParams,
}: {
  searchParams: Promise<{ updated?: string; error?: string }>;
}) {
  const account = await requireAccount();
  if (account.profile.role !== "member") redirect("/dashboard");

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("nutrition_journal_preferences")
    .select("daily_reminder_enabled")
    .eq("owner_id", account.profile.id)
    .maybeSingle();
  if (error) throw new Error("Could not load journal reminder settings.");

  const params = await searchParams;
  const copy = nutritionJournalReminderCopy(account.profile.locale);
  const enabled = data?.daily_reminder_enabled === true;

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6 px-4 py-8">
      <Link className="text-sm underline" href="/nutrition-journal">
        {copy.back}
      </Link>
      <header className="space-y-2">
        <p className="text-sm font-medium uppercase tracking-wide text-zinc-600 dark:text-zinc-300">
          {copy.eyebrow}
        </p>
        <h1 className="text-3xl font-semibold">{copy.title}</h1>
        <p className="text-zinc-600 dark:text-zinc-300">{copy.description}</p>
      </header>

      <section className="space-y-4 rounded-xl border border-zinc-200 p-5 dark:border-zinc-700">
        <div>
          <h2 className="text-lg font-semibold">{enabled ? copy.enabled : copy.disabled}</h2>
          <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">{copy.privacy}</p>
        </div>

        {params.updated === "enabled" || params.updated === "disabled" ? (
          <p role="status" className="text-sm">{copy.updated}</p>
        ) : null}
        {params.error ? <p role="alert" className="text-sm">{copy.error}</p> : null}

        <form action={saveNutritionJournalReminderPreference}>
          <input type="hidden" name="enabled" value={enabled ? "false" : "true"} />
          <button
            className="rounded-md bg-zinc-900 px-4 py-2 font-medium text-white dark:bg-white dark:text-zinc-950"
            type="submit"
          >
            {enabled ? copy.disable : copy.enable}
          </button>
        </form>
      </section>
    </div>
  );
}