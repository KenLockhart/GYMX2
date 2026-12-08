import { getSiteUrl } from "@/lib/supabase/env";

/** GYMX2's own origin for the public agent docs, from NEXT_PUBLIC_SITE_URL. */
export function docsOrigin() {
  try {
    return new URL(getSiteUrl()).origin;
  } catch {
    return "https://gymx2.com";
  }
}
