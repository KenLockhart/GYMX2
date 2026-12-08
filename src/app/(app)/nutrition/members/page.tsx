import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale } from "@/i18n/server";
import { LOCALE_TAG } from "@/i18n/config";
import { T } from "@/i18n/t";
import { requireCoach } from "@/lib/auth";
import { loadMySharedMemberIntakes } from "@/lib/intake-sharing-server";

export const metadata: Metadata = { title: "Shared intakes" };
export const dynamic = "force-dynamic";

// Members who chose to share their intake with this Nutritionist. Being connected alone
// shows nothing: each member decides, and can stop sharing at any time.
export default async function SharedIntakesPage() {
  await requireCoach();
  const rows = await loadMySharedMemberIntakes();
  if (rows === null) notFound();
  const locale = await getLocale();
  const date = (value: string) =>
    new Date(value).toLocaleDateString(LOCALE_TAG[locale], { dateStyle: "medium" });

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="space-y-2">
        <h1 className="text-4xl"><T>Shared intakes</T></h1>
        <p className="text-muted">
          <T>Members who shared their intake with you. A member can stop sharing at any time, and then they leave this list.</T>
        </p>
      </header>
      {rows.length === 0 ? (
        <p className="rounded-xl border border-border bg-surface p-5 text-muted">
          <T>No member has shared their intake with you yet. Members share it from Intake sharing in their menu.</T>
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-2xl border border-border bg-surface">
          {rows.map((row) => (
            <li key={row.memberId} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div>
                <p className="font-semibold">{row.memberName}</p>
                <p className="text-sm text-muted">
                  <T vars={{ date: date(row.sharedAt) }}>{"Shared on {date}"}</T>
                  {row.intakeSource === "last_submitted" && (
                    <> · <T>Updating their answers</T></>
                  )}
                </p>
              </div>
              <Link href={`/nutrition/members/${row.memberId}/intake`} className="btn-secondary">
                <T>View intake</T>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
