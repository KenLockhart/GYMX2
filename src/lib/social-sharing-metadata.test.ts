import { describe, expect, it } from "vitest";
import { buildSocialShareMetadata } from "./social-sharing-metadata";
import { compactShareToken } from "./social-sharing-links";

const uuid = "8fa2c381-eb31-41a6-b7a7-425e1d6b6aa3";
const token = compactShareToken(uuid);
const origin = "https://gymx2.com";
const preview = { title: "Discover GYMX2", description: "Explore the GYMX2 community.", disclosure: "" };

describe("branded sharing metadata", () => {
  it("uses a public wide JPEG and complete metadata for a plain share", () => {
    const meta = buildSocialShareMetadata(preview, token, origin);
    expect(meta.description).toBe(preview.description);
    expect(meta.openGraph).toMatchObject({
      type: "website",
      title: preview.title,
      description: preview.description,
      siteName: "GYMX2",
      images: [{ url: origin + "/share-media/gymx2-community-v1.jpg", width: 1200, height: 630, type: "image/jpeg", alt: expect.any(String) }],
    });
    expect(meta.twitter).toMatchObject({ card: "summary_large_image", description: preview.description });
  });

  it("retains the specific receipt as the canonical share target for legacy and compact URLs", () => {
    const compact = buildSocialShareMetadata(preview, token, origin);
    const legacy = buildSocialShareMetadata(preview, uuid, origin);
    expect(compact.openGraph).toEqual(legacy.openGraph);
    expect(compact.openGraph).toMatchObject({ url: origin + "/s/" + token });
    expect(compact.alternates?.canonical).toBe(origin + "/s/" + token);
    expect(buildSocialShareMetadata(preview, "8fa2c381-eb31-41a6-b7a7-425e1d6b6aa4", origin).openGraph).not.toEqual(compact.openGraph);
  });

  it("keeps commission disclosures visible only on commission-bearing links", () => {
    const disclosure = "I may earn a commission if you sign up or make a qualifying purchase through my link.";
    const meta = buildSocialShareMetadata({ ...preview, disclosure }, token, origin);
    expect(meta.openGraph?.description).toBe(disclosure + " " + preview.description);
    expect(meta.twitter?.description).toBe(disclosure + " " + preview.description);
    expect(buildSocialShareMetadata(preview, token, origin).description).not.toContain("commission");
  });

  it("does not publish promotional metadata for unavailable or invalid receipts", () => {
    expect(buildSocialShareMetadata(null, "invalid", origin)).toEqual({
      title: "Discover GYMX2", robots: { index: false, follow: false },
    });
  });
});
