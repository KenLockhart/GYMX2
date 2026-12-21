import type { Metadata } from "next";
import Link from "next/link";
import { CredentialDecision } from "@/components/credential-decision";
import {
  NutritionCapabilityDecision,
  type NutritionCredentialCandidate,
} from "@/components/nutrition-capability-decision";
import { requireAdmin } from "@/lib/auth";
import {
  credentialMismatchReasons,
  displayStatus,
  DISPLAY_LABEL,
  kindLabel,
  PROFESSIONAL_CLASSIFICATIONS,
  type CredentialRowStatus,
} from "@/lib/credentials";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { loadCompletePages } from "@/lib/complete-pages";
import { listFreeInviteRoleAdditions } from "@/lib/free-invites";
import { FreeInviteFitnessAdditionDecision } from "@/components/free-invite-fitness-addition-decision";
import { reviewFreeInviteFitnessAddition } from "./free-invite-role-actions";

export const metadata: Metadata = { title: "Credential verification" };

type Row = {
  id: string;
  coach_id: string;
  kind: string;
  organization: string;
  title: string;
  credential_number: string;
  issued_on: string | null;
  expires_on: string | null;
  professional_classification: string;
  jurisdiction_country: string;
  jurisdiction_region: string | null;
  document_path: string | null;
  status: CredentialRowStatus;
  verification_source: string;
  verified_at: string | null;
  updated_at: string;
  coach: { display_name: string } | null;
};

export default async function CredentialQueuePage() {
  await requireAdmin();
  const supabase = await createClient();
  const roleAdditionResult = await listFreeInviteRoleAdditions();
  const columns =
    "id, coach_id, kind, organization, title, credential_number, issued_on, expires_on, professional_classification, jurisdiction_country, jurisdiction_region, document_path, status, verification_source, verified_at, updated_at, coach:profiles!coach_id(display_name)";
  const [{ data: pendingData, error: pendingError }, { data: recentData, error: recentError }] = await Promise.all([
    supabase
      .from("coach_credentials")
      .select(columns)
      .in("status", ["pending", "info_requested"])
      .order("updated_at"),
    supabase
      .from("coach_credentials")
      .select(columns)
      .in("status", ["verified", "rejected", "revoked"])
      .order("updated_at", { ascending: false })
      .limit(20),
  ]);
  const pending = (pendingData ?? []) as unknown as Row[];
  const recent = (recentData ?? []) as unknown as Row[];
  type ApplicationRow = {
    id: string;
    coach_id: string;
    classification: string;
    jurisdiction_region: string;
    status: "requested" | "needs_info" | "approved" | "rejected" | "revoked";
    review_note: string;
    created_at: string;
    coach: { display_name: string } | null;
  };
  const applicationRead = await loadCompletePages<ApplicationRow>(async (from, to) => {
    const result = await supabase
      .from("coach_professional_capabilities")
      .select("id, coach_id, classification, jurisdiction_region, status, review_note, created_at, coach:profiles!coach_id(display_name)", { count: "exact" })
      .eq("capability", "nutrition_education")
      .in("source", ["nutrition_application", "admin_role"])
      .in("status", ["requested", "needs_info"])
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);
    return {
      data: result.data as unknown as ApplicationRow[] | null,
      count: result.count,
      error: result.error,
    };
  }, (application) => application.id);
  const applicationRows = applicationRead.rows;
  const latestApplications = new Map<string, (typeof applicationRows)[number]>();
  for (const application of applicationRows) {
    const reviewKey = `${application.coach_id}:${application.classification}:${application.jurisdiction_region}`;
    if (!latestApplications.has(reviewKey)) latestApplications.set(reviewKey, application);
  }
  const applications = applicationRead.error ? [] : [...latestApplications.values()];
  const roleAdditions = roleAdditionResult.ok ? roleAdditionResult.data : [];
  const fitnessRoleAdditions = roleAdditions.filter((row) =>
    row.missingCapability === "fitness_training" && row.state === "pending_review",
  );
  const nutritionRoleAdditions = roleAdditions.filter((row) =>
    row.missingCapability === "nutrition_education" && row.state === "pending_review",
  );
  const applicationCoachIds = [...new Set(applications.map((app) => app.coach_id))];
  const { data: candidateData } = applicationCoachIds.length
    ? await supabase
        .from("coach_credentials")
        .select("id, coach_id, title, organization, professional_classification, jurisdiction_region, expires_on, status, document_path")
        .in("coach_id", applicationCoachIds)
    : { data: [] };
  // Every credential of the applicants, so the Admin can see why one can't be chosen.
  const applicantCredentials = (candidateData ?? []) as unknown as (
    NutritionCredentialCandidate & {
      coach_id: string;
      professional_classification: string;
      status: CredentialRowStatus;
      document_path: string | null;
    }
  )[];
  const candidates = applicantCredentials.filter((credential) => credential.status === "verified");
  const currentDate = new Date().toISOString().slice(0, 10);

  const paths = pending.flatMap((row) =>
    row.document_path ? [row.document_path] : [],
  );
  const { data: signed } = paths.length
    ? await createAdminClient()
        .storage.from("credential-docs")
        .createSignedUrls(paths, 60 * 30)
    : { data: [] };
  const docUrl = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));

  // The audit history of every decision (including Admin-only internal notes).
  const historyIds = [...pending, ...recent].map((row) => row.id);
  const { data: events } = historyIds.length
    ? await supabase
        .from("credential_events")
        .select("credential_id, action, note, created_at")
        .in("credential_id", historyIds)
        .order("created_at")
    : { data: [] };
  const history = (credentialId: string) => (
    <ol className="space-y-0.5 text-xs text-muted">
      {(events ?? [])
        .filter((e) => e.credential_id === credentialId)
        .map((e, i) => (
          <li key={i}>
            {new Date(e.created_at as string).toLocaleString("en-US", {
              timeZone: "America/New_York",
            })}
            : {e.action === "note" ? "internal note" : (e.action as string)}
            {e.note ? ` (${e.note as string})` : ""}
          </li>
        ))}
    </ol>
  );

  return (
    <div className="space-y-8">
      <Link href="/admin" className="text-link text-sm">
        Back to Admin
      </Link>
      <div>
        <h1 className="text-5xl">Credential verification</h1>
        <p className="mt-2 max-w-2xl text-muted">
          Check each certificate with the organization that issued it (most have
          an online lookup by name or certificate number), then record where you
          checked. Never verify from the document alone. Documents and numbers
          are private to admins.
        </p>
      </div>

      <section className="space-y-4 rounded-2xl border border-accent/50 bg-accent/5 p-5">
        <div>
          <h2 className="text-3xl">Free plan capability additions ({fitnessRoleAdditions.length + nutritionRoleAdditions.length})</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            These are separate from the free plan. Nutrition additions use the established nutrition credential review below. Fitness additions require an explicit Admin capability decision.
          </p>
        </div>
        {!roleAdditionResult.ok ? (
          <p role="alert" className="rounded-lg border border-danger bg-surface p-4 text-danger">Unable to load additional capability requests. Refresh before reviewing.</p>
        ) : fitnessRoleAdditions.length === 0 && nutritionRoleAdditions.length === 0 ? (
          <p className="rounded-lg border border-border bg-surface p-4 text-muted">No additional capability requests waiting.</p>
        ) : (
          <div className="space-y-4">
            {nutritionRoleAdditions.length > 0 && (
              <p className="rounded-lg border border-border bg-surface p-4 text-sm">
                {nutritionRoleAdditions.length} nutrition capability {nutritionRoleAdditions.length === 1 ? "application is" : "applications are"} waiting in the existing review queue. <Link href="#nutrition-applications" className="text-link">Go to nutrition education applications</Link>.
              </p>
            )}
            {fitnessRoleAdditions.map((addition) => (
              <FreeInviteFitnessAdditionDecision
                key={addition.inviteId}
                inviteId={addition.inviteId}
                userId={addition.userId}
                email={addition.email}
                action={reviewFreeInviteFitnessAddition}
              />
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-3xl">Waiting ({pending.length})</h2>
        {pendingError ? (
          <p role="alert" className="rounded-lg border border-danger bg-surface p-4 text-danger">
            Unable to load the credential queue. Refresh before reviewing.
          </p>
        ) : pending.length === 0 ? (
          <p className="rounded-lg border border-border bg-surface p-4 text-muted">
            Nothing waiting.
          </p>
        ) : (
          <ul className="space-y-4">
            {pending.map((row) => (
              <li
                key={row.id}
                className="space-y-3 rounded-2xl border border-border bg-surface p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-lg font-semibold">
                      {row.title}{" "}
                      <span className="text-muted">· {row.organization}</span>
                    </p>
                    {row.status === "info_requested" && (
                      <p className="text-sm font-semibold text-accent">
                        More information requested: waiting for the coach
                      </p>
                    )}
                    <p className="text-sm text-muted">
                      {kindLabel(row.kind)} for{" "}
                      <Link
                        href={`/admin/coach-profiles/${row.coach_id}`}
                        className="text-link"
                      >
                        {row.coach?.display_name ?? "a coach"}
                      </Link>
                    </p>
                  </div>
                  {row.document_path && docUrl.get(row.document_path) && (
                    <a
                      href={docUrl.get(row.document_path) ?? undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-secondary px-3 py-1.5 text-sm"
                    >
                      Open certificate
                    </a>
                  )}
                </div>
                <dl className="grid gap-2 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-muted">Number</dt>
                    <dd>{row.credential_number || "Not given"}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">Issued</dt>
                    <dd>{row.issued_on ?? "Not given"}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">Expires</dt>
                    <dd>
                      {row.expires_on ?? "Not given"}
                      {row.expires_on &&
                        row.expires_on <
                          new Date().toISOString().slice(0, 10) && (
                          <span className="text-danger"> (expired)</span>
                        )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Qualification classification</dt>
                    <dd>
                      {PROFESSIONAL_CLASSIFICATIONS.find((item) => item.value === row.professional_classification)?.label ?? row.professional_classification}
                      {row.jurisdiction_region ? ` · ${row.jurisdiction_region}, ${row.jurisdiction_country}` : ""}
                    </dd>
                  </div>
                </dl>
                {history(row.id)}
                <CredentialDecision id={row.id} status={row.status} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section id="nutrition-applications" className="space-y-4 scroll-mt-6">
        <div>
          <h2 className="text-3xl">Nutrition education applications ({applications.length})</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Approving a credential alone does not authorize nutrition services. This separate review grants general education publication only, and requires the exact current qualification and state. Individualized coaching and clinical services remain unavailable.
          </p>
        </div>
        {applicationRead.error ? (
          <p role="alert" className="rounded-lg border border-danger bg-surface p-4 text-danger">
            Unable to load the complete nutrition education review queue. Refresh before reviewing applications.
          </p>
        ) : applications.length === 0 ? (
          <p className="rounded-lg border border-border bg-surface p-4 text-muted">No nutrition applications waiting.</p>
        ) : (
          <ul className="space-y-4">
            {applications.map((application) => {
              const qualification = PROFESSIONAL_CLASSIFICATIONS.find((item) => item.value === application.classification)?.label ?? application.classification;
              const matchingCredentials = candidates
                .filter((credential) =>
                  credential.coach_id === application.coach_id &&
                  credential.professional_classification === application.classification &&
                  credential.jurisdiction_region === application.jurisdiction_region &&
                  (!credential.expires_on || credential.expires_on >= currentDate),
                )
                .map(({ id, title, organization, jurisdiction_region, expires_on }) => ({
                  id,
                  title,
                  organization,
                  jurisdiction_region,
                  expires_on,
                }));
              return (
                <li key={application.id} className="space-y-3 rounded-2xl border border-border bg-surface p-5">
                  <div>
                    <h3 className="text-lg font-semibold">{application.coach?.display_name ?? "Professional"}</h3>
                    <p className="text-sm text-muted">{qualification} · {application.jurisdiction_region}, US · general education requested · {application.status === "needs_info" ? "more information requested" : "waiting for review"}</p>
                    {application.review_note && <p className="mt-2 whitespace-pre-line text-sm">Review note: {application.review_note}</p>}
                  </div>
                  <NutritionCapabilityDecision capabilityId={application.id} credentials={matchingCredentials} />
                  {matchingCredentials.length === 0 && (() => {
                    const own = applicantCredentials.filter((credential) => credential.coach_id === application.coach_id);
                    return (
                      <div className="rounded-lg border border-border p-3 text-sm">
                        <p className="font-semibold">Why no credential can be chosen</p>
                        {own.length === 0 ? (
                          <p className="mt-1 text-muted">This person hasn&apos;t added any credentials yet.</p>
                        ) : (
                          <ul className="mt-2 space-y-2">
                            {own.map((credential) => (
                              <li key={credential.id}>
                                <span className="font-medium">{credential.title}</span>
                                {credential.organization && <span className="text-muted"> · {credential.organization}</span>}
                                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted">
                                  {credentialMismatchReasons(
                                    {
                                      status: credential.status,
                                      professionalClassification: credential.professional_classification,
                                      jurisdictionRegion: credential.jurisdiction_region,
                                      expiresOn: credential.expires_on,
                                      hasDocument: Boolean(credential.document_path),
                                    },
                                    { classification: application.classification, jurisdictionRegion: application.jurisdiction_region },
                                    currentDate,
                                  ).map((reason) => <li key={reason}>{reason}</li>)}
                                </ul>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    );
                  })()}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {recentError ? (
        <p role="alert" className="rounded-lg border border-danger bg-surface p-4 text-danger">
          Unable to load recent decisions.
        </p>
      ) : recent.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-3xl">Recently decided</h2>
          <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
            {recent.map((row) => {
              const shown = displayStatus(row.status, row.expires_on);
              return (
                <li key={row.id} className="space-y-2 p-4 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <span className="font-semibold">
                        {row.coach?.display_name}
                      </span>
                      : {row.title} ({row.organization})
                    </span>
                    <span className="text-muted">
                      {shown ? DISPLAY_LABEL[shown] : "Rejected"}
                      {row.verification_source && ` · ${row.verification_source}`}
                    </span>
                  </div>
                  <details>
                    <summary className="cursor-pointer text-xs text-muted">History and actions</summary>
                    <div className="mt-2 space-y-2">
                      {history(row.id)}
                      <CredentialDecision id={row.id} status={row.status} />
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
