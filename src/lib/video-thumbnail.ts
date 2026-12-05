import "server-only";
import sharp from "sharp";
import {
  isVideoThumbnailMimeType,
  VIDEO_THUMBNAIL_MAX_BYTES,
  VIDEO_THUMBNAIL_TYPES,
} from "./video-thumbnail-shared";

export const VIDEO_THUMBNAIL_MAX_PIXELS = 20_000_000;

export async function isValidVideoThumbnail(
  bytes: Buffer,
  contentType: unknown,
  expectedSize: number,
) {
  if (
    !isVideoThumbnailMimeType(contentType) ||
    !bytes.length ||
    bytes.length !== expectedSize ||
    bytes.length > VIDEO_THUMBNAIL_MAX_BYTES
  ) {
    return false;
  }

  try {
    const image = sharp(bytes, {
      failOn: "warning",
      limitInputPixels: VIDEO_THUMBNAIL_MAX_PIXELS,
      sequentialRead: true,
    });
    const metadata = await image.metadata();
    const expectedFormat = VIDEO_THUMBNAIL_TYPES[contentType].format;
    if (
      metadata.format !== expectedFormat ||
      !metadata.width ||
      !metadata.height ||
      metadata.width * metadata.height > VIDEO_THUMBNAIL_MAX_PIXELS ||
      (metadata.pages ?? 1) !== 1
    ) {
      return false;
    }

    // Force a complete decode; headers and a forged storage Content-Type are not proof of an image.
    await image.stats();
    return true;
  } catch {
    return false;
  }
}
