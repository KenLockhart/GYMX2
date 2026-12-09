import type { Metadata } from "next";
import Link from "next/link";
import { NotificationList } from "@/components/notification-list";
import { getT } from "@/i18n/server";
import { requireAuthenticatedAccount } from "@/lib/auth";
import { loadAuthors } from "@/lib/community-server";
import type { NotificationDTO } from "@/lib/notifications";
import { createClient } from "@/lib/supabase/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT()).notificationsPage.title };
}

export default async function NotificationsPage() {
  const { profile } = await requireAuthenticatedAccount();
  const t = (await getT()).notificationsPage;
  const supabase = await createClient();
  // Row security: only the signed-in person's own notifications.
  const { data } = await supabase
    .from("notifications")
    .select("id, type, actor_id, count, link, read_at, updated_at")
    .eq("recipient_id", profile.id)
    .order("updated_at", { ascending: false })
    .limit(100);
  const rows = (data ?? []) as {
    id: string;
    type: NotificationDTO["type"];
    actor_id: string | null;
    count: number;
    link: string;
    read_at: string | null;
    updated_at: string;
  }[];
  const actors = await loadAuthors(
    rows.flatMap((row) => (row.actor_id ? [row.actor_id] : [])),
  );
  const notifications: NotificationDTO[] = rows.map((row) => ({
    id: row.id,
    type: row.type,
    actorName: (row.actor_id && actors.get(row.actor_id)?.name) || t.someone,
    count: row.count,
    link: row.link,
    read: Boolean(row.read_at),
    updatedAt: row.updated_at,
  }));

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-5xl">{t.title}</h1>
        <p className="mt-2 text-muted">{t.intro}</p>
        <Link href="/profile#notifications" className="mt-2 inline-block text-sm text-link">
          {t.settings}
        </Link>
      </div>
      <NotificationList initial={notifications} />
    </div>
  );
}
