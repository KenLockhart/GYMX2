import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { MatchQuiz } from "@/components/match-quiz";
import { MatchSummary } from "@/components/match-summary";
import { requireAccount } from "@/lib/auth";
import { sortCoaches } from "@/lib/discovery";
import { loadDiscoveryCards } from "@/lib/discovery-server";
import { readAnswers } from "@/lib/match-questions";
import { createClient } from "@/lib/supabase/server";
import { T } from "@/i18n/t";
import { getTr } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr())("Find your coach match") };
}

export default async function MatchPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string }>;
}) {
  const { profile } = await requireAccount();
  if (profile.role !== "member") redirect("/coaches/sample");
  const { edit } = await searchParams;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("member_match_preferences")
    .select("answers, completed_at")
    .eq("member_id", profile.id)
    .maybeSingle();
  if (error) {
    return (
      <p role="alert" className="text-danger">
        <T>We couldn&apos;t load your saved quiz. Refresh to try again.</T>
      </p>
    );
  }
  const answers = readAnswers(data?.answers);
  const showResults = Boolean(data?.completed_at) && !edit;
  const cards = showResults && Object.keys(answers).length > 0
    ? await loadDiscoveryCards({
        id: profile.id, role: profile.role, trainerMatches: answers,
      }).catch(() => null)
    : [];
  const ranked = sortCoaches(cards ?? [], "match");
  const connected = ranked.filter((card) => card.joined);
  const top = ranked.filter((card) =>
    !card.joined && card.match?.eligible && card.match.total !== null,
  ).slice(0, 3);
  const results = [...connected, ...top];

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Link href="/coaches" className="text-link text-sm">
        <T>Back to coaches</T>
      </Link>
      {showResults ? (
        <>
          <section className="space-y-4 rounded-3xl border border-border bg-surface p-6">
            <h1 className="text-3xl"><T>Coach match percentages</T></h1>
            {cards === null ? (
              <p role="alert" className="text-danger"><T>We couldn&apos;t load your coach matches. Refresh to try again.</T></p>
            ) : results.length ? (
              <ul className="divide-y divide-border">
                {results.map((card) => (
                  <li key={card.id}>
                    <Link href={`/coaches/${card.id}#match`} className="flex flex-wrap items-center justify-between gap-2 py-3 hover:text-accent">
                      <span className="font-semibold">
                        {card.name}
                        {card.joined && <span className="block text-sm font-normal text-muted"><T>My coach</T></span>}
                      </span>
                      {card.match?.eligible && card.match.total !== null ? (
                        <span className="text-xl font-bold text-accent">
                          <T vars={{ score: card.match.total }}>{"{score}% match"}</T>
                        </span>
                      ) : (
                        <span className="text-sm text-muted">
                          {card.match && !card.match.eligible ? <T>Not a match now</T>
                            : !card.hasProfile ? <T>Coach profile incomplete</T> : <T>More details needed</T>}
                        </span>
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted"><T>No coach percentages are available yet.</T></p>
            )}
            <p className="text-sm text-muted">
              <T>Percentages appear when your quiz and an eligible coach&apos;s profile have enough detail. You can update your answers at any time.</T>
            </p>
            <div className="flex flex-wrap gap-3">
              <Link href="/coaches" className="btn-primary"><T>Browse coaches</T></Link>
              <Link href="/coaches/match?edit=1" className="btn-secondary"><T>Change my answers</T></Link>
            </div>
          </section>
          <MatchSummary answers={answers} />
        </>
      ) : (
        <MatchQuiz
          initial={answers}
          firstName={profile.display_name.split(" ")[0]}
        />
      )}
    </div>
  );
}
