import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";

vi.mock("server-only", () => ({}));

import { isValidVideoThumbnail } from "./video-thumbnail";
import { VIDEO_THUMBNAIL_MAX_BYTES } from "./video-thumbnail-shared";

async function image(format: "jpeg" | "png" | "webp") {
  const input = sharp({
    create: {
      width: 4,
      height: 3,
      channels: 3,
      background: { r: 20, g: 120, b: 200 },
    },
  });
  if (format === "jpeg") return input.jpeg().toBuffer();
  if (format === "png") return input.png().toBuffer();
  return input.webp().toBuffer();
}

describe("video thumbnail image validation", () => {
  it.each([
    ["jpeg", "image/jpeg"],
    ["png", "image/png"],
    ["webp", "image/webp"],
  ] as const)("fully decodes a valid %s", async (format, contentType) => {
    const bytes = await image(format);
    await expect(isValidVideoThumbnail(bytes, contentType, bytes.length)).resolves.toBe(true);
  });

  it("rejects forged MIME, truncation, size mismatch, oversized bytes and external URL input", async () => {
    const png = await image("png");
    const urlBytes = Buffer.from("https://images.example.test/x.png");
    await expect(isValidVideoThumbnail(png, "image/jpeg", png.length)).resolves.toBe(false);
    await expect(isValidVideoThumbnail(png.subarray(0, 12), "image/png", 12)).resolves.toBe(false);
    await expect(isValidVideoThumbnail(png, "image/png", png.length + 1)).resolves.toBe(false);
    await expect(
      isValidVideoThumbnail(Buffer.alloc(VIDEO_THUMBNAIL_MAX_BYTES + 1), "image/png", VIDEO_THUMBNAIL_MAX_BYTES + 1),
    ).resolves.toBe(false);
    await expect(isValidVideoThumbnail(urlBytes, "image/png", urlBytes.length))
      .resolves.toBe(false);
  });
});
