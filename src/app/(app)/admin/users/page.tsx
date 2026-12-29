import type { Metadata } from "next";
import Link from "next/link";
import { AdminMembersRoster } from "@/components/admin-members-roster";
import { loadRegistrationRoster } from "@/lib/admin-console-server";
import { canOpenWorkspace } from "@/lib/registration-access";
import { requireAdmin } from "@/lib/auth";
import {
  ADMIN_ROSTER_COACH_PHOTO_BUCKET,
  ADMIN_ROSTER_PHOTO_URL_TTL_SECONDS,
  ADMIN_ROSTER_PROFILE_PHOTO_BUCKET,
  resolveAdminRosterPhotoUrls,
} from "@/lib/admin-roster-photos";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { AdminUser } from "@/lib/types";
import {
  getProfessionalFilterCounts,
  matchesAdminRosterFilter,
  readCompleteProfessionalCapabilities,
  type AdminProfessionalUser,
} from "@/lib/admin-professional";

export const metadata: Metadata = { title: "Members and roles" };

const FILTERS = [
  { key: "all", label: "Active accounts" },
  { key: "pending", label: "Pending Payment" },
  { key: "verify", label: "Awaiting email verification" },
  { key: "requests", label: "Coach requests" },
  { key: "member", label: "Members" },
  { key: "coach", label: "Coaches" },
  { key: "nutritionist", label: "Nutritionists" },
  { key: "moderator", label: "Moderators" },
  { key: "admin", label: "Admins" },
] as const;
type Filter = (typeof FILTERS)[number]["key"];

// Everyone on GYMX2, with the controls to make someone a coach, moderator or admin.
export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string; q?: string; support?: string }>;
}) {
  const { profile: viewer } = await requireAdmin();
  const params = await searchParams;
  const show: Filter = FILTERS.some((f) => f.key === params.show)
    ? (params.show as Filter)
    : "all";
  const query = (params.q ?? "").trim().slice(0, 100);
  const supabase = await createClient();
  const { users: listed, error } = await loadRegistrationRoster();
  const pending = listed.filter((user) => user.access_state === "pending");
  const verifying = listed.filter((user) => user.access_state === "verify");
  const allActive = listed.filter((user) => canOpenWorkspace(user.access_state));
  const queue = show === "pending" || show === "verify";
  const everyone = allActive.toSorted(
    (a, b) =>
      Number(b.is_owner === true) - Number(a.is_owner === true) ||
      Number(b.coach_requested) - Number(a.coach_requested) ||
      b.created_at.localeCompare(a.created_at),
  );
  const capabilityRead = error
    ? { status: "unavailable" as const, byUser: new Map() }
    : await readCompleteProfessionalCapabilities(async (from, to) => {
        const { data: capabilities, error: capabilityError, count } = await supabase
          .from("coach_professional_capabilities")
          .select(
            "coach_id, capability, classification, status, jurisdiction_country, jurisdiction_region",
            { count: "exact" },
          )
          .order("coach_id")
          .order("capability")
          .order("classification")
          .order("jurisdiction_region")
          .range(from, to);
        return { data: capabilities, error: capabilityError, count };
      });
  const selected = show === "pending" ? pending : show === "verify" ? verifying : everyone;
  const enrich = (user: AdminUser): AdminProfessionalUser => ({
    ...user,
    professionalCapabilityStatus: capabilityRead.status,
    professionalCapabilities: capabilityRead.byUser.get(user.id) ?? [],
  });
  const rosterUsers = selected.map(enrich);
  const professionalCounts = getProfessionalFilterCounts(everyone.map(enrich));
  const isRequest = (u: AdminUser) => u.coach_requested && u.role === "member";
  const counts: Record<Filter, number | null> = {
    all: everyone.length,
    pending: pending.length,
    verify: verifying.length,
    requests: everyone.filter(isRequest).length,
    member: everyone.filter((u) => u.role === "member").length,
    coach: professionalCounts.coach,
    nutritionist: professionalCounts.nutritionist,
    moderator: everyone.filter((u) => u.role === "moderator").length,
    admin: everyone.filter((u) => u.role === "admin").length,
  };
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const users = rosterUsers
    .filter((u) => show === "pending" || show === "verify" || matchesAdminRosterFilter(u, show))
    .filter((u) =>
      words.every((w) =>
        `${u.display_name} ${u.email} ${u.is_owner ? "owner and admin" : ""}`.toLowerCase().includes(w),
      ),
    );
  const photoByUser = new Map<string, string>();
  if (!error && !queue && users.length) {
    const userIds = users.map((user) => user.id);
    const [accountResult, draftResult, publishedResult] = await Promise.allSettled([
      supabase
        .from("profile_photos")
        .select("user_id, photo_path")
        .in("user_id", userIds),
      supabase
        .from("coach_profile_drafts")
        .select("coach_id, photo_path")
        .in("coach_id", userIds),
      supabase
        .from("coach_profiles_public")
        .select("coach_id, photo_path")
        .in("coach_id", userIds),
    ]);
    const accountPhotos =
      accountResult.status === "fulfilled" ? accountResult.value.data ?? [] : [];
    const coachDrafts =
      draftResult.status === "fulfilled" ? draftResult.value.data ?? [] : [];
    const publishedCoaches =
      publishedResult.status === "fulfilled"
        ? publishedResult.value.data ?? []
        : [];

    let adminClient: ReturnType<typeof createAdminClient> | null = null;
    try {
      adminClient = createAdminClient();
    } catch {
      // Private-photo signing is optional; show the existing initials fallback if unavailable.
    }
    const photos = await resolveAdminRosterPhotoUrls({
      userIds,
      accountPhotos,
      coachDrafts,
      publishedCoaches,
      signBatch: async (bucket, paths) => {
        if (!adminClient) return [];
        const storageBucket =
          bucket === ADMIN_ROSTER_PROFILE_PHOTO_BUCKET
            ? ADMIN_ROSTER_PROFILE_PHOTO_BUCKET
            : ADMIN_ROSTER_COACH_PHOTO_BUCKET;
        const { data } = await adminClient.storage
          .from(storageBucket)
          .createSignedUrls([...paths], ADMIN_ROSTER_PHOTO_URL_TTL_SECONDS);
        return (data ?? []).flatMap((photo) =>
          photo.path
            ? [{ path: photo.path, signedUrl: photo.signedUrl }]
            : [],
        );
      },
    });
    for (const [userId, url] of photos) photoByUser.set(userId, url);
  }
  const href = (key: Filter) => {
    const next = new URLSearchParams();
    if (key !== "all") next.set("show", key);
    if (query) next.set("q", query);
    const s = next.toString();
    return `/admin/users${s ? `?${s}` : ""}`;
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-bold uppercase tracking-widest text-accent">
          People
        </p>
        <h1 className="mt-1 text-4xl sm:text-5xl">Members and roles</h1>
        <p className="mt-2 max-w-2xl text-muted">
          {show === "pending"
            ? "These accounts have no current payment or active free invite. They can complete checkout, but cannot use the workspace."
            : show === "verify"
              ? "Billing is confirmed. These accounts need to verify their email before entering GYMX2."
              : "Manage paid members, house accounts, active free invites and administrators. Pending registrations are counted separately."}
        </p>
      </div>

      {params.support === "unavailable" && (
        <p role="alert" className="text-danger">Could not start owner support. Refresh the roster and verify your login.</p>
      )}
      {capabilityRead.status === "unavailable" && !error && !queue && (
        <p role="alert" className="text-danger">
          Professional capability status could not be loaded. Professional filters are unavailable; refresh and try again.
        </p>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <nav
          aria-label="Filter people"
          className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0"
        >
          {FILTERS.map((f) => (
            <Link
              key={f.key}
              href={href(f.key)}
              aria-current={show === f.key ? "page" : undefined}
              className={`shrink-0 rounded-full border px-3 py-1.5 text-sm ${
                show === f.key
                  ? "border-accent bg-accent font-semibold text-accent-foreground"
                  : "border-border text-muted hover:text-foreground"
              }`}
            >
              {f.label} ({counts[f.key] ?? "unknown"})
            </Link>
          ))}
        </nav>
        <form action="/admin/users" className="flex gap-2">
          {show !== "all" && <input type="hidden" name="show" value={show} />}
          <label htmlFor="people-search" className="sr-only">
            Search by name or email
          </label>
          <input
            id="people-search"
            name="q"
            type="search"
            defaultValue={query}
            placeholder="Name or email"
            className="field-input w-full sm:w-56"
          />
          <button type="submit" className="btn-secondary">
            Search
          </button>
        </form>
      </div>

      {error ? (
        <p role="alert" className="text-danger">
          We couldn&apos;t load the user list. Please refresh and try again.
        </p>
      ) : users.length === 0 ? (
        <p className="rounded-2xl border border-border bg-surface p-6 text-center text-muted">
          {capabilityRead.status === "unavailable" &&
          (show === "coach" || show === "nutritionist")
            ? "Professional capability status is unavailable. Refresh to try again."
            : query
            ? `No one matches “${query}”.`
            : show === "requests"
              ? "No coach requests waiting."
              : "No one here yet."}
        </p>
      ) : (
        <AdminMembersRoster
          ownerId={listed.find((u) => u.id === viewer.id && u.role === "admin" && u.is_owner)?.id}
          heading={show === "pending" ? "Pending Payment" : show === "verify" ? "Awaiting email verification" : "Active accounts"}
          users={users.map((user) => ({
            ...user,
            photoUrl: photoByUser.get(user.id) ?? null,
          }))}
        />
      )}
    </div>
  );
}
