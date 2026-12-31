import type { Metadata } from "next";
import Link from "next/link";
import { CoachDiscovery } from "@/components/coach-discovery";
import { requireAccount } from "@/lib/auth";
import { loadDiscoveryCards } from "@/lib/discovery-server";
import { loadMyAnswers } from "@/lib/matching-server";
import { T } from "@/i18n/t";
import { getTr } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr())("Coaches") };
}

// Coach discovery, open to everyone signed in. Saving, passing and match scores are for members.
export default async function CoachesPage({
  searchParams,
}: {
  searchParams: Promise<{ profession?: string }>;
}) {
  const tr = await getTr();
  const { profile } = await requireAccount();
  const params = await searchParams;
  const nutritionOnly = params.profession === "nutrition";
  const isMember = profile.role === "member";
  const [loadedCards, answers] = await Promise.all([
    loadDiscoveryCards({ id: profile.id, role: profile.role }).catch(
      () => null,
    ),
    isMember ? loadMyAnswers(profile.id) : Promise.resolve(null),
  ]);
  const cards = loadedCards === null
    ? null
    : nutritionOnly
      ? loadedCards.filter((card) => (card.nutritionEducation?.length ?? 0) > 0)
      : loadedCards;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-5xl">
          <T>Find your coach</T>
        </h1>
        <nav aria-label={tr("Professional type")} className="mt-3 flex flex-wrap gap-2">
          <Link
            href="/coaches"
            aria-current={!nutritionOnly ? "page" : undefined}
            className={`rounded-full border px-3 py-1.5 text-sm ${!nutritionOnly ? "border-accent bg-accent/10 text-accent" : "border-border text-muted"}`}
          >
            <T>All coaches</T>
          </Link>
          <Link
            href="/coaches?profession=nutrition"
            aria-current={nutritionOnly ? "page" : undefined}
            className={`rounded-full border px-3 py-1.5 text-sm ${nutritionOnly ? "border-accent bg-accent/10 text-accent" : "border-border text-muted"}`}
          >
            <T>Nutrition education</T>
          </Link>
        </nav>
        <p className="mt-2 max-w-xl text-muted">
          {isMember
            ? tr(
                "Browse coaches, save the ones you like and open a profile to join. Coaches see your name and bio when you join, but never your email, and never who saved or passed on them.",
              )
            : tr("Browse the coaches on GYMX2 the way members see them.")}
        </p>
        {isMember && (
          <Link
            href="/coaches/match"
            className="mt-4 flex items-center justify-between gap-3 rounded-2xl border border-accent bg-accent/10 px-4 py-4 hover:bg-accent/15"
          >
            <span>
              <span className="block font-display text-2xl font-bold uppercase leading-tight">
                {answers
                  ? tr("View or update your coach match")
                  : tr("Find your coach match")}
              </span>
              <span className="text-sm text-muted">
                {answers
                  ? tr(
                      "Review your quiz and see percentages for eligible coaches.",
                    )
                  : tr(
                      "Take the two-minute quiz to see coach match percentages. Your intake and onboarding goals are separate.",
                    )}
              </span>
            </span>
            <span aria-hidden className="text-2xl text-accent">
              →
            </span>
          </Link>
        )}
        <Link
          href="/coaches/sample"
          className="mt-3 inline-block text-sm text-muted hover:text-accent"
        >
          <T>See a sample profile (Coach Jasmine) →</T>
        </Link>
      </div>

      {cards === null ? (
        <p role="alert" className="text-danger">
          <T>
            We couldn&apos;t load the coaches. Please refresh and try again.
          </T>
        </p>
      ) : cards.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface p-4 text-muted">
          {nutritionOnly ? (
            <>
              <T>No nutrition education coaches are listed yet.</T>{" "}
              <Link href="/coaches" className="text-link">
                <T>See all coaches</T>
              </Link>
            </>
          ) : (
            <T>No coaches have joined GYMX2 yet.</T>
          )}
        </p>
      ) : (
        <CoachDiscovery cards={cards} canSave={isMember} />
      )}
    </div>
  );
}
