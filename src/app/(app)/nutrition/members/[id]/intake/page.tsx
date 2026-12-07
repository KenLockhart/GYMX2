import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CoachIntakeSummary } from "@/components/coach-intake-summary";
import { LOCALE_TAG } from "@/i18n/config";
import { getLocale, getT } from "@/i18n/server";
import { T } from "@/i18n/t";
import { requireCoach } from "@/lib/auth";
import { loadNutritionistMemberIntake } from "@/lib/intake-sharing-server";
import { idSchema } from "@/lib/validation";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT()).intake.title };
}

export const dynamic = "force-dynamic";

export default async function NutritionistMemberIntakePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireCoach();
  const { id: rawId } = await params;
  const memberId = idSchema.safeParse(rawId);
  if (!memberId.success) notFound();
  // Not shared with this Nutritionist (or no longer) reads the same as a missing page.
  const intake = await loadNutritionistMemberIntake(memberId.data);
  if (!intake) notFound();
  const t = (await getT()).intake;
  const locale = await getLocale();

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <Link href="/nutrition/members" className="text-link text-sm"><T>Shared intakes</T></Link>
      <header className="space-y-2">
        <h1 className="text-4xl">{intake.memberName} · {t.title}</h1>
        {intake.source === "last_submitted" && (
          <p className="text-sm text-muted">
            <T>This member is updating their answers. You&apos;re seeing the last version they submitted.</T>
          </p>
        )}
      </header>
      {intake.answers ? (
        <CoachIntakeSummary answers={intake.answers} completedAt={intake.completedAt} />
      ) : (
        <p className="rounded-xl border border-border bg-surface p-5 text-muted">{t.noAnswers}</p>
      )}
      {intake.history.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-2xl"><T>Earlier versions</T></h2>
          {intake.history.map((version, index) => (
            <details key={`${version.completedAt ?? "version"}-${index}`}
              className="rounded-2xl border border-border bg-surface p-4">
              <summary className="cursor-pointer font-semibold">
                {version.completedAt
                  ? new Date(version.completedAt).toLocaleDateString(LOCALE_TAG[locale], { dateStyle: "medium" })
                  : <T>Earlier version</T>}
              </summary>
              <div className="mt-4">
                <CoachIntakeSummary answers={version.answers} completedAt={version.completedAt} />
              </div>
            </details>
          ))}
        </section>
      )}
    </div>
  );
}
