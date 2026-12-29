"use client";

import { createBrowserClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";

// Only used for live updates. It signs in with the same session cookie, so row security still applies.
export function createBrowserSupabase() {
  // Realtime and direct uploads use a separate API. Never carry the owner's
  // personal browser session into those channels while viewing someone else.
  if (typeof document !== "undefined" && document.documentElement.dataset.gymx2Support) {
    return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
  );
}
