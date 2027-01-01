import Link from "next/link";
import { readRegistrationSession } from "@/lib/registration-session";
import { AppHeader } from "@/components/app-header";
import { FloatingHelp } from "@/components/floating-help";
import { SupportContact } from "@/components/support-contact";
import { supportIdentity, supportSigningKey } from "@/lib/support-pass";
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
import { navLabel } from "@/lib/nav-labels";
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
  const session = await readRegistrationSession();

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
  const showHelp = role !== "admin" && session?.access.state !== "admin" &&
    supportIdentity(session) !== null && supportSigningKey() !== null;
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
  const name = (entry: NavItem): NavItem => ({
    ...entry,
    label: navLabel(entry, role, showNutritionistWorkspace, t.nav),
  });
  const group = (g: NavGroup): NavGroup => ({
    title: role === "admin" ? g.title : (t.nav.groups[g.title] ?? g.title),
    items: g.items.map(name),
  });
  // Fail closed when the feature schema is not yet deployed or the role is restricted.
  const sharePlacement = role === "member" || role === "coach"
    ? await supabase.rpc("my_sharing_placements") : null;
  const shareEntry: NavItem[] = !sharePlacement?.error && sharePlacement?.data?.sidebar === true
    ? [{href:"/social-sharing",label:"Spread the excitement",icon:"community"}] : [];
  const sharingGroups: NavGroup[] = shareEntry.length ? [{title:"Social sharing",items:shareEntry}] : [];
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
          groups={[...menuGroups(role, {
            nutritionProfile,
            trainerProfile,
            nutritionAuthor,
            nutritionistOnly: showNutritionistWorkspace,
            aiAgents,
          }), ...sharingGroups].map(group)}
          destinations={[...allDestinations(role, {
            nutritionProfile,
            trainerProfile,
            nutritionAuthor,
            nutritionistOnly: showNutritionistWorkspace,
            aiAgents,
          }), ...shareEntry].map(name)}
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
          {session?.access.state === "retry" && (
            <aside role="status" className="mx-auto my-3 max-w-4xl rounded-xl border border-accent bg-surface p-4 text-sm">
              {locale === "es"
                ? "Tu renovación no se pudo cobrar. Conservas el acceso mientras Stripe vuelve a intentar el pago."
                : "Your renewal payment failed. You still have access while Stripe retries."}
              {!session.support && (
                <Link className="ml-2 text-link" href="/membership">
                  {locale === "es" ? "Gestionar pago" : "Manage billing"}
                </Link>
              )}
            </aside>
          )}
          {children}
        </MainContainer>
        {showHelp && (
          <FloatingHelp>
            <SupportContact session={session} locale={locale} />
          </FloatingHelp>
        )}
      </div>
    </I18nProvider>
  );
}
