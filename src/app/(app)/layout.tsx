import { AppHeader } from "@/components/app-header";
import { MainContainer } from "@/components/main-container";
import { I18nProvider } from "@/i18n/client";
import { getLocale, getT } from "@/i18n/server";
import { loadAdminCounts, sidebarBadges } from "@/lib/admin-console-server";
import { requireAuthenticatedAccount } from "@/lib/auth";
import {
  allDestinations,
  initials,
  menuGroups,
  messagesHref,
  type NavGroup,
  type NavItem,
  primaryNav,
  type Role,
} from "@/lib/nav";
import { createClient } from "@/lib/supabase/server";
import { loadMyAiAgentStatus } from "@/lib/ai-agents-server";
import { canAuthorPrivateNutritionContent } from "@/lib/nutrition-authoring-server";
import {
  loadNutritionistWorkspaceIdentity,
  loadNutritionistWorkspacePhoto,
} from "@/lib/nutritionist-workspace-server";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { profile } = await requireAuthenticatedAccount();

  // Unread messages are ones the other person sent. Row security limits this to the viewer's conversations.
  let unread = 0;
  const supabase = await createClient();
  // Community notifications: row security limits this to the viewer's own.
  const { count: unreadNotifications } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("recipient_id", profile.id)
    .is("read_at", null);
  // Open reports for reviewers. Row security limits moderators to the shared feed and coaches to
  // their own community, and hides reports about the viewer's own posts.
  let openReports = 0;
  if (["moderator", "coach", "admin"].includes(profile.role)) {
    const { count } = await supabase
      .from("content_reports")
      .select("id", { count: "exact", head: true })
      .eq("status", "open");
    openReports = count ?? 0;
  }
  if (profile.role !== "admin") {
    const { count } = await supabase
      .from("messages")
      .select("id", { count: "exact", head: true })
      .is("read_at", null)
      .neq("sender_id", profile.id);
    unread = count ?? 0;
  }

  const role = profile.role as Role;
  const nutritionAuthor = await canAuthorPrivateNutritionContent(profile.role);
  const [{ nutritionProfile, nutritionistOnly, reviewStatus }, { data: trainerCapabilityRows }, aiAgentStatus] = await Promise.all([
    loadNutritionistWorkspaceIdentity(role, profile.id),
    role === "coach" ? supabase.rpc("list_trainer_profiles") : Promise.resolve({ data: [] }),
    // The AI Agents page is listed for Coaches (programs) and approved Nutritionists (meal plans).
    role === "coach" ? loadMyAiAgentStatus() : Promise.resolve(null),
  ]);
  const aiAgents = Boolean(aiAgentStatus?.approved || aiAgentStatus?.coach);
  const trainerProfiles = trainerCapabilityRows as Array<{ coach_id: string }> | null;
  const trainerProfile = Boolean(
    trainerProfiles?.some((row) => row.coach_id === profile.id),
  );
  const showNutritionistWorkspace = nutritionistOnly;
  const accountPhotoUrl = showNutritionistWorkspace
    ? await loadNutritionistWorkspacePhoto(profile.id)
    : null;
  const locale = await getLocale();
  const t = await getT();
  // Menu names in the person's language. Admins' menus point into the Admin Console, which stays
  // in English, so theirs do too.
  const name = (entry: NavItem): NavItem =>
    role === "admin"
      ? entry
      : {
          ...entry,
          label:
              showNutritionistWorkspace
                ? (t.nav.nutritionistLinks[entry.href] ?? entry.label)
                : entry.href === "/groups" && role === "coach"
              ? t.nav.coachGroups
              : entry.href === "/profile" && role === "coach"
              ? t.nav.coachAccount
              : (t.nav.links[entry.href] ?? entry.label),
        };
  const group = (g: NavGroup): NavGroup => ({
    title: role === "admin" ? g.title : (t.nav.groups[g.title] ?? g.title),
    items: g.items.map(name),
  });
  const adminBadges =
    role === "admin" ? sidebarBadges(await loadAdminCounts()) : undefined;
  return (
    <I18nProvider locale={locale}>
      <div className="flex flex-1 flex-col">
        <AppHeader
          me={profile.id}
          name={profile.display_name}
          initials={initials(profile.display_name)}
          accountPhotoUrl={accountPhotoUrl}
          roleLabel={showNutritionistWorkspace
            ? t.nav.nutritionCoachStatus[reviewStatus ?? "unavailable"]
            : t.common.roles[role] ?? t.common.roles.member}
          primary={primaryNav(role, { trainerProfile, nutritionistOnly: showNutritionistWorkspace }).map(name)}
          groups={menuGroups(role, {
            nutritionProfile,
            trainerProfile,
            nutritionAuthor,
            nutritionistOnly: showNutritionistWorkspace,
            aiAgents,
          }).map(group)}
          destinations={allDestinations(role, {
            nutritionProfile,
            trainerProfile,
            nutritionAuthor,
            nutritionistOnly: showNutritionistWorkspace,
            aiAgents,
          }).map(name)}
          messagesHref={messagesHref(role)}
          messagesLabel={
            role === "admin" ? "Review conversations" : t.nav.links["/messages"]
          }
          unreadMessages={unread}
          unreadNotifications={unreadNotifications ?? 0}
          memberDashboard={profile.role === "member"}
          badges={openReports > 0 ? { "/moderation": openReports } : {}}
        />
        <MainContainer
          adminBadges={adminBadges}
          memberDashboard={profile.role === "member"}
        >
          {children}
        </MainContainer>
      </div>
    </I18nProvider>
  );
}
