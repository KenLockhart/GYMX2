import type { MetadataRoute } from "next";
import { listPublicCoachPages } from "@/lib/public-coach-pages";
import { getSiteUrl } from "@/lib/supabase/env";

export const dynamic = "force-dynamic";

// Public pages for search engines: the home page, legal pages and coaches' public pages.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const site = getSiteUrl();
  const coaches = await listPublicCoachPages();
  return [
    { url: site, changeFrequency: "weekly", priority: 1 },
    ...["terms", "privacy", "refunds"].map((path) => ({
      url: `${site}/${path}`,
      changeFrequency: "monthly" as const,
      priority: 0.3,
    })),
    ...coaches.map((row) => ({
      url: `${site}/c/${row.public_slug}`,
      lastModified: row.updated_at ? new Date(row.updated_at) : undefined,
      changeFrequency: "weekly" as const,
      priority: 0.8,
    })),
  ];
}
