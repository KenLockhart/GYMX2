import "server-only";
import { createClient } from "@/lib/supabase/server";
import { listLinkedMemberIdentities } from "@/lib/profile-read-server";
import type { Contact } from "@/lib/messages";
import type { Profile } from "@/lib/types";

// Everyone the viewer can message right now: a member's coaches, or a coach's members.
export async function loadContacts(profile: Pick<Profile, "id" | "role">) {
  if (profile.role === "admin") return { contacts: [] as Contact[], error: null };

  const supabase = await createClient();
  const isCoach = profile.role === "coach";
  if (isCoach) {
    // The scoped reader throws when it fails; report it like the member query so the pages
    // show their "couldn't load" state (or keep past conversations) instead of crashing.
    try {
      const identities = await listLinkedMemberIdentities(supabase);
      const contacts = identities
        .map((person) => ({ ...person, connected: true }))
        .sort((a, b) => a.display_name.localeCompare(b.display_name));
      return { contacts, error: null };
    } catch (error) {
      return { contacts: [] as Contact[], error: error as Error };
    }
  }

  const { data, error } = await supabase
    .from("coach_members")
    .select("person:profiles!coach_id(id, display_name)")
    .eq("member_id", profile.id);

  const contacts = ((data ?? []) as unknown as { person: { id: string; display_name: string } | null }[])
    .flatMap((row) => (row.person ? [{ ...row.person, connected: true }] : []))
    .sort((a, b) => a.display_name.localeCompare(b.display_name));

  return { contacts, error };
}
