export const VIDEO_THUMBNAIL_BUCKET = "video-thumbnails";
export const VIDEO_THUMBNAIL_MAX_BYTES = 5 * 1024 * 1024;

export const VIDEO_THUMBNAIL_TYPES = {
  "image/jpeg": { extension: "jpg", format: "jpeg" },
  "image/png": { extension: "png", format: "png" },
  "image/webp": { extension: "webp", format: "webp" },
} as const;

export type VideoThumbnailMimeType = keyof typeof VIDEO_THUMBNAIL_TYPES;
export type VideoThumbnailScope =
  | { kind: "library"; ownerId: string; videoId: string }
  | {
      kind: "community";
      ownerId: string;
      postId: string;
      videoUid: string;
    };

export function sameVideoThumbnailScope(
  left: VideoThumbnailScope,
  right: VideoThumbnailScope,
) {
  if (left.kind !== right.kind || left.ownerId !== right.ownerId) return false;
  if (left.kind === "library" && right.kind === "library")
    return left.videoId === right.videoId;
  if (left.kind === "community" && right.kind === "community")
    return left.postId === right.postId && left.videoUid === right.videoUid;
  return false;
}

export type VideoThumbnailDescriptor = {
  contentType: VideoThumbnailMimeType;
  size: number;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const COMMUNITY_VIDEO_UID = /^[a-f0-9]{32}$/;

function isUuid(value: string): boolean {
  return UUID.test(value);
}

export function isVideoThumbnailMimeType(
  value: unknown,
): value is VideoThumbnailMimeType {
  return typeof value === "string" && Object.hasOwn(VIDEO_THUMBNAIL_TYPES, value);
}

export function validateVideoThumbnailDescriptor(input: unknown):
  | { error: "invalid-type" | "too-large" }
  | VideoThumbnailDescriptor {
  if (!input || typeof input !== "object") return { error: "invalid-type" };
  const descriptor = input as { contentType?: unknown; size?: unknown; name?: unknown };
  if (!isVideoThumbnailMimeType(descriptor.contentType))
    return { error: "invalid-type" };
  if (
    typeof descriptor.name !== "string" ||
    !hasMatchingExtension(descriptor.name, descriptor.contentType)
  ) {
    return { error: "invalid-type" };
  }
  if (
    typeof descriptor.size !== "number" ||
    !Number.isSafeInteger(descriptor.size) ||
    descriptor.size <= 0 ||
    descriptor.size > VIDEO_THUMBNAIL_MAX_BYTES
  ) {
    return { error: "too-large" };
  }
  return { contentType: descriptor.contentType, size: descriptor.size };
}

function hasMatchingExtension(name: string, contentType: VideoThumbnailMimeType) {
  const extension = name.split(".").pop()?.toLowerCase();
  const accepted = contentType === "image/jpeg" ? ["jpg", "jpeg"] :
    [VIDEO_THUMBNAIL_TYPES[contentType].extension];
  return accepted.includes(extension ?? "");
}

export function makeVideoThumbnailPath(
  scope: VideoThumbnailScope,
  uploadId: string,
  contentType: VideoThumbnailMimeType,
) {
  if (!isUuid(scope.ownerId) || !isUuid(uploadId))
    throw new Error("Invalid thumbnail identity");
  const extension = VIDEO_THUMBNAIL_TYPES[contentType].extension;
  if (scope.kind === "library") {
    if (!isUuid(scope.videoId)) throw new Error("Invalid video identity");
    return `${scope.ownerId}/library/${scope.videoId}/${uploadId}.${extension}`;
  }
  if (!isUuid(scope.postId) || !COMMUNITY_VIDEO_UID.test(scope.videoUid))
    throw new Error("Invalid Community video identity");
  return `${scope.ownerId}/community/${scope.postId}/${scope.videoUid}/${uploadId}.${extension}`;
}

export function isExactVideoThumbnailPath(
  scope: VideoThumbnailScope,
  uploadId: string,
  contentType: unknown,
  path: unknown,
): path is string {
  if (!isVideoThumbnailMimeType(contentType) || typeof path !== "string")
    return false;
  try {
    return path === makeVideoThumbnailPath(scope, uploadId, contentType);
  } catch {
    return false;
  }
}
