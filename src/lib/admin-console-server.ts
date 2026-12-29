import "server-only";
import { loadCompletePages } from "@/lib/complete-pages";
import { createClient } from "@/lib/supabase/server";
import { canOpenWorkspace } from "@/lib/registration-access";
import type { AdminUser } from "@/lib/types";

type CountResult = { count: number | null };
type QueueRpcResult = { data: unknown; error: unknown };

// The queue RPCs return total_count on every row; no rows means an empty queue.
export function queueTotal(result: QueueRpcResult): number {
  if (result.error || !Array.isArray(result.data)) return 0;
  const first = result.data[0] as { total_count?: unknown } | undefined;
  const total = Number(first?.total_count ?? 0);
  return Number.isSafeInteger(total) && total > 0 ? total : 0;
}

// How much is waiting in each admin queue. Admins can read every row, so plain counts work.
export async function loadAdminCounts() {
  const supabase = await createClient();
  const count = (q: PromiseLike<CountResult>) =>
    Promise.resolve(q).then((r) => r.count ?? 0);
  const head = { count: "exact" as const, head: true };
  const [
    coachRequests,
    profilesToReview,
    credentialsPending,
    nutritionApplications,
    nutritionTemplates,
    reviewReports,
    coachReports,
    communityReports,
    affiliateApplications,
  ] = await Promise.all([
    loadAdminUsers().then(({ users }) =>
      users.filter((user) => user.coach_requested && user.role === "member").length,
    ),
    count(
      supabase
        .from("coach_profile_drafts")
        .select("coach_id", head)
        .eq("status", "submitted"),
    ),
    count(
      supabase
        .from("coach_credentials")
        .select("id", head)
        .eq("status", "pending"),
    ),
    // Nutritionist applications share the Credentials page; "needs info" waits on the applicant.
    count(
      supabase
        .from("coach_professional_capabilities")
        .select("id", head)
        .eq("capability", "nutrition_education")
        .in("source", ["nutrition_application", "admin_role"])
        .eq("status", "requested"),
    ),
    Promise.resolve(
      supabase.rpc("list_admin_nutrition_plan_template_reviews", {
        p_status: "submitted",
        p_offset: 0,
        p_limit: 1,
      }),
    ).then(queueTotal, () => 0),
    count(
      supabase.from("review_reports").select("id", head).eq("status", "open"),
    ),
    count(
      supabase.from("coach_reports").select("id", head).eq("status", "open"),
    ),
    count(
      supabase.from("content_reports").select("id", head).eq("status", "open"),
    ),
    count(
      supabase
        .from("affiliates")
        .select("user_id", head)
        .eq("status", "pending")
        .is("removed_at", null),
    ),
  ]);
  return {
    coachRequests,
    profilesToReview,
    credentialsPending: credentialsPending + nutritionApplications,
    nutritionTemplates,
    reports: reviewReports + coachReports,
    communityReports,
    affiliateApplications,
  };
}
export type AdminCounts = Awaited<ReturnType<typeof loadAdminCounts>>;

// Sidebar badges, by link.
export function sidebarBadges(counts: AdminCounts): Record<string, number> {
  return {
    "/admin/users": counts.coachRequests,
    "/admin/affiliates": counts.affiliateApplications,
    "/admin/coach-profiles": counts.profilesToReview,
    "/admin/credentials": counts.credentialsPending,
    "/admin/nutrition-templates": counts.nutritionTemplates,
    "/admin/reports": counts.reports,
    "/moderation": counts.communityReports,
  };
}

// Everyone, for the Admin roster. The API returns at most 1,000 rows per request, so the
// list is read in pages with an exact count, and any gap or change while reading is an error.
export async function loadRegistrationRoster(): Promise<{ users: AdminUser[]; error: boolean }> {
  const supabase = await createClient();
  const read = await loadCompletePages<AdminUser>(
    async (from, to) => {
      const { data, error, count } = await supabase
        .rpc("admin_registration_roster_with_owner", undefined, { count: "exact" })
        .order("id")
        .range(from, to);
      return { data: (data ?? null) as AdminUser[] | null, error, count };
    },
    (user) => user.id,
    1_000,
    200_000,
  );
  return { users: read.rows, error: read.error };
}

export async function loadAdminUsers() {
  const { users, error } = await loadRegistrationRoster();
  return { users: users.filter((person) => canOpenWorkspace(person.access_state)), error };
}
