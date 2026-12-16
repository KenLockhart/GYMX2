import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

export type PublicCoachPage = {
  id: string;
  display_name: string;
  bio: string;
  specialties: string[];
  join_mode: string;
  public_slug: string;
  instagram_url: string | null;
  tiktok_url: string | null;
  youtube_url: string | null;
  x_url: string | null;
  website_url: string | null;
  updated_at: string | null;
};

// This service-role RPC applies the same database visibility rule as member discovery.
// An RPC or client failure returns no rows so callers fail closed.
export async function listPublicCoachPages(targetSlug: string | null = null) {
  try {
    const { data, error } = await createAdminClient().rpc(
      "list_public_coach_pages",
      { target_slug: targetSlug },
    );
    if (error || !data) return [] as PublicCoachPage[];
    return data as PublicCoachPage[];
  } catch {
    return [] as PublicCoachPage[];
  }
}

export async function getPublicCoachPage(slug: string) {
  const [coach] = await listPublicCoachPages(slug.toLowerCase());
  return coach ?? null;
}
