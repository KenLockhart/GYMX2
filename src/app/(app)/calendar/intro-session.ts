import "server-only";
import type { createClient } from "@/lib/supabase/server";

// A free intro books a calendar session for someone who hasn't joined the coach yet. The session
// editor can only invite joined members, so an intro can't be edited there: the coach cancels it
// and offers a new time instead. Row security shows a coach only their own bookings.
export async function isBookedIntroSession(
  supabase: Awaited<ReturnType<typeof createClient>>,
  sessionId: string,
) {
  const { data, error } = await supabase
    .from("coach_intro_bookings")
    .select("id")
    .eq("session_id", sessionId)
    .eq("status", "booked")
    .limit(1);
  // If the lookup fails, keep offering Edit: the editor then explains any save error itself.
  return !error && (data ?? []).length > 0;
}
