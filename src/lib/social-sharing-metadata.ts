import type { Metadata } from "next";
import { shareUrl, sharingPreview } from "./social-sharing-links";

type PublicSharePreview = { title: string; description: string; disclosure: string };

/** Metadata is public, but the canonical URL remains unique to the receipt.
 * Never point og:url at the campaign or home page: crawlers may reuse that URL
 * as the click destination, which would lose the original affiliate attribution.
 */
export function buildSocialShareMetadata(share: PublicSharePreview | null, token: string, origin: string): Metadata {
  if (!share) return { title: "Discover GYMX2", robots: { index: false, follow: false } };
  const url = shareUrl(origin, token);
  const description = [share.disclosure, share.description].filter(Boolean).join(" ");
  const image = {
    url: new URL(sharingPreview.path, origin).href,
    width: sharingPreview.width,
    height: sharingPreview.height,
    type: "image/jpeg",
    alt: sharingPreview.alt,
  };
  return {
    title: share.title,
    description,
    robots: { index: false, follow: false },
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      url,
      title: share.title,
      description,
      siteName: "GYMX2",
      images: [image],
    },
    twitter: {
      card: "summary_large_image",
      title: share.title,
      description,
      images: [{ url: image.url, alt: image.alt }],
    },
  };
}
