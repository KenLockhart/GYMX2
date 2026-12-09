import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { describeFlags, detectFlags } from "@/lib/message-flags";
import { loadMessagePhotos } from "@/lib/message-photos";
import { createClient } from "@/lib/supabase/server";
import type { Message } from "@/lib/types";
import { idSchema } from "@/lib/validation";

export const metadata: Metadata = { title: "Review conversation" };

// Times are shown in UTC with the zone named, so screenshots shared between admins agree.
function formatUtc(iso: string) {
  return `${new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  })} UTC`;
}

// The API returns at most 1,000 rows, so the newest messages are read first and shown in order.
const MESSAGE_LIMIT = 1000;

export default async function ReviewConversationPage({
  params,
  searchParams,
}: {
  params: Promise<{ coachId: string; memberId: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  await requireAdmin();
  const { coachId, memberId } = await params;
  if (
    !idSchema.safeParse(coachId).success ||
    !idSchema.safeParse(memberId).success
  )
    notFound();
  const query = (await searchParams).q;
  const highlight = typeof query === "string" ? query.trim().toLowerCase() : "";

  const supabase = await createClient();
  const [messageResult, peopleResult, connectionResult] = await Promise.all([
    supabase
      .from("messages")
      .select("id, coach_id, member_id, sender_id, body, read_at, created_at", {
        count: "exact",
      })
      .eq("coach_id", coachId)
      .eq("member_id", memberId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(MESSAGE_LIMIT),
    supabase
      .from("profiles")
      .select("id, display_name")
      .in("id", [coachId, memberId]),
    supabase
      .from("coach_members")
      .select("coach_id")
      .eq("coach_id", coachId)
      .eq("member_id", memberId)
      .maybeSingle(),
  ]);

  const messages = ((messageResult.data ?? []) as Message[]).toReversed();
  const total = Math.max(messageResult.count ?? 0, messages.length);
  if (!messageResult.error && messages.length === 0) notFound();
  const photos = await loadMessagePhotos(messages.map((m) => m.id));
  const names = new Map(
    (peopleResult.data ?? []).map((person) => [
      person.id as string,
      person.display_name as string,
    ]),
  );
  const flaggedCount = messages.filter(
    (message) => detectFlags(message.body).length > 0,
  ).length;
  const coachName = names.get(coachId) ?? "Unknown coach";
  const memberName = names.get(memberId) ?? "Unknown member";

  return (
    <div className="space-y-6">
      <Link
        href={`/admin/messages${highlight ? `?q=${encodeURIComponent(highlight)}` : ""}`}
        className="text-link text-sm"
      >
        Back to conversations
      </Link>
      <div>
        <h1 className="text-4xl">
          {coachName} · {memberName}
        </h1>
        <p className="mt-2 text-sm text-muted">
          Coach: {coachName} · Member: {memberName} ·{" "}
          {connectionResult.data ? "Still connected" : "No longer connected"} ·{" "}
          {total} messages ·{" "}
          {flaggedCount > 0 && (
            <span className="font-semibold text-danger">
              {flaggedCount} flagged ·{" "}
            </span>
          )}
          Read-only
        </p>
      </div>

      {!messageResult.error && total > messages.length && (
        <p role="status" className="text-sm text-muted">
          Showing the newest {messages.length} of {total} messages. Search from
          the conversations list to find older ones.
        </p>
      )}

      {messageResult.error ? (
        <p role="alert" className="text-danger">
          We couldn&apos;t load this conversation. Please refresh and try again.
        </p>
      ) : (
        <ol className="space-y-3 rounded-lg border border-border bg-surface p-4">
          {messages.map((message) => {
            const fromCoach = message.sender_id === coachId;
            const matches =
              highlight && message.body.toLowerCase().includes(highlight);
            const flags = detectFlags(message.body);
            return (
              <li
                key={message.id}
                className={`flex flex-col ${fromCoach ? "items-start" : "items-end"}`}
              >
                <span className="mb-1 text-xs text-muted">
                  {fromCoach
                    ? `${coachName} (coach)`
                    : `${memberName} (member)`}{" "}
                  · {formatUtc(message.created_at)}
                </span>
                <p
                  className={`max-w-[85%] whitespace-pre-line break-words rounded-2xl px-4 py-2 sm:max-w-[70%] ${
                    matches
                      ? "bg-accent text-accent-foreground"
                      : "bg-surface-raised"
                  } ${flags.length ? "ring-2 ring-danger" : ""}`}
                >
                  {message.body || (
                    <span className="italic text-muted">Photo</span>
                  )}
                </p>
                {photos[message.id] && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {photos[message.id].map((url, index) => (
                      <a
                        key={url}
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived storage link */}
                        <img
                          src={url}
                          alt={`Photo ${index + 1}`}
                          className="size-32 rounded object-cover"
                        />
                      </a>
                    ))}
                  </div>
                )}
                {flags.length > 0 && (
                  <span className="mt-1 text-xs font-semibold text-danger">
                    Flagged: {describeFlags(flags)}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
