import type { Metadata } from "next";
import { requireAuthenticatedAccount } from "@/lib/auth";
import { loadOwnNutritionJournal } from "@/lib/nutrition-journal-server";
import { journalEditorIdentity } from "@/lib/nutrition-journal";
import { NutritionJournal } from "@/components/nutrition-journal";

export const metadata: Metadata = { title: "Food and Water Journal" };
export const dynamic = "force-dynamic";

export default async function NutritionJournalPage({
  searchParams,
}: {
  searchParams: Promise<{ history?: string }>;
}) {
  const account = await requireAuthenticatedAccount();
  const params = await searchParams;
  const requestedPage = Number.parseInt(params.history ?? "0", 10);
  const journal = await loadOwnNutritionJournal(account.profile.id, requestedPage);
  return <NutritionJournal key={journalEditorIdentity({
    ownerId: account.profile.id,
    today: journal.today,
    dayId: journal.day?.id ?? null,
    revision: journal.day?.revision ?? 0,
    historyPage: journal.history.page,
    hideCalorieAmounts: journal.hideCalorieAmounts,
  })} data={journal} />;
}
