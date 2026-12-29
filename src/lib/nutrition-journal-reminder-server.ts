import "server-only";

import { isEmailConfigured, loadRecipient, sendEmail } from "@/lib/email";
import { nutritionJournalReminderDay, nutritionJournalReminderEmail } from "@/lib/nutrition-journal-reminder";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSiteUrl } from "@/lib/supabase/env";

type QueryResult<T> = {
  data: T[] | null;
  error: { message: string } | null;
};

async function rowsInChunks<T>(
  ids: string[],
  load: (ids: string[]) => PromiseLike<QueryResult<T>>,
  description: string,
) {
  const rows: T[] = [];
  for (let start = 0; start < ids.length; start += 200) {
    const { data, error } = await load(ids.slice(start, start + 200));
    if (error) throw new Error(description);
    rows.push(...(data ?? []));
  }
  return rows;
}

async function* optedInMemberPages(db: ReturnType<typeof createAdminClient>) {
  let cursor: string | undefined;
  while (true) {
    const pageResult = cursor
      ? await db.from("nutrition_journal_preferences")
          .select("owner_id")
          .eq("daily_reminder_enabled", true)
          .gt("owner_id", cursor)
          .order("owner_id", { ascending: true })
          .limit(500)
      : await db.from("nutrition_journal_preferences")
          .select("owner_id")
          .eq("daily_reminder_enabled", true)
          .order("owner_id", { ascending: true })
          .limit(500);
    if (pageResult.error) throw new Error("Could not load journal reminder settings.");

    const ids = [...new Set((pageResult.data ?? []).map((row) => row.owner_id as string))];
    if (!ids.length) return;
    yield ids;

    const lastId = ids[ids.length - 1];
    if (!lastId || ids.length < 500) return;
    if (lastId === cursor) throw new Error("Journal reminder pagination did not advance.");
    cursor = lastId;
  }
}

async function sendToMember(
  db: ReturnType<typeof createAdminClient>,
  userId: string,
  today: string,
) {
  try {
    const recipient = await loadRecipient(userId);
    if (!recipient?.wantsUpdates) return 0;

    // The claim rechecks opt-in, email preference, entitlement, account status and entry_count.
    const { data: claimed, error } = await db.rpc("claim_nutrition_journal_reminder", {
      p_user_id: userId,
      p_day: today,
    });
    if (error) {
      console.error("Nutrition journal reminder claim failed.");
      return 0;
    }
    if (claimed !== true) return 0;

    // A committed claim remains if provider delivery fails, matching the existing at-most-once
    // reminder convention. The provider idempotency key also covers uncertain network responses.
    const delivered = await sendEmail(
      recipient.email,
      nutritionJournalReminderEmail({
        locale: recipient.locale,
        siteUrl: getSiteUrl(),
      }),
      { idempotencyKey: "nutrition-journal:" + userId + ":" + today },
    );
    return delivered ? 1 : 0;
  } catch {
    // A single recipient's lookup or delivery must not prevent other reminders from running.
    console.error("Nutrition journal reminder failed for one recipient.");
    return 0;
  }
}

export async function runNutritionJournalReminders(now = new Date()) {
  if (!isEmailConfigured()) return 0;

  const db = createAdminClient();
  const today = nutritionJournalReminderDay(now);
  let sent = 0;

  for await (const optedInIds of optedInMemberPages(db)) {
    const members = await rowsInChunks(
      optedInIds,
      (ids) => db.from("profiles").select("id").in("id", ids).eq("role", "member"),
      "Could not load journal reminder members",
    );
    const memberIds = [...new Set(members.map((row) => row.id as string))];
    if (!memberIds.length) continue;

    const journaledToday = await rowsInChunks(
      memberIds,
      (ids) => db.from("nutrition_journal_days")
        .select("owner_id,entry_count")
        .in("owner_id", ids)
        .eq("entry_date", today)
        .gt("entry_count", 0),
      "Could not check today's journal entries",
    );
    const membersWithEntries = new Set(journaledToday.map((row) => row.owner_id as string));
    const dueIds = memberIds.filter((id) => !membersWithEntries.has(id));

    // Bound concurrency so a large opt-in list stays inside the existing cron's delivery limits.
    for (let start = 0; start < dueIds.length; start += 10) {
      const batch = dueIds.slice(start, start + 10);
      const results = await Promise.all(batch.map((id) => sendToMember(db, id, today)));
      sent += results.reduce<number>((total, value) => total + value, 0);
    }
  }

  return sent;
}
