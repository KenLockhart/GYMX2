import "server-only";
import { createHash } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  isExactStoredVideoThumbnail,
  signedVideoThumbnailUrl,
  type StoredVideoThumbnailUpload,
} from "./video-thumbnail-storage";
import {
  sameVideoThumbnailScope,
  type VideoThumbnailScope,
} from "./video-thumbnail-shared";

// Call only after the viewer-scoped query returned these exact video IDs. This
// exposes an opaque cache revision, never the private storage path.
export async function getActiveLibraryThumbnailRevisions(
  visibleVideos: Array<{ ownerId: string; videoId: string }>,
) {
  const revisions = new Map<string, string>();
  const ownerByVideoId = new Map<string, string>(
    visibleVideos.map(({ ownerId, videoId }) => [videoId, ownerId] as const),
  );
  if (!ownerByVideoId.size) return revisions;

  const admin = createAdminClient();
  const { data: videos, error: videoError } = await admin
    .from("videos")
    .select("id, coach_id, thumbnail_path")
    .in("id", [...ownerByVideoId.keys()]);
  if (videoError) return revisions;

  const candidateByVideoId = new Map<string, { ownerId: string; path: string }>(
    (videos ?? [])
      .filter((video) =>
        ownerByVideoId.get(video.id) === video.coach_id &&
        typeof video.thumbnail_path === "string",
      )
      .map((video) => [
        video.id as string,
        { ownerId: video.coach_id as string, path: video.thumbnail_path as string },
      ] as const),
  );
  if (!candidateByVideoId.size) return revisions;

  const { data: uploads, error: uploadError } = await admin
    .from("video_thumbnail_uploads")
    .select("id, owner_id, scope, library_video_id, community_post_id, community_video_uid, path, state, content_type, expected_size")
    .eq("scope", "library")
    .eq("state", "active")
    .in("library_video_id", [...candidateByVideoId.keys()]);
  if (uploadError) return revisions;

  for (const row of (uploads ?? []) as unknown as StoredVideoThumbnailUpload[]) {
    const videoId = row.library_video_id;
    const candidate = videoId ? candidateByVideoId.get(videoId) : undefined;
    if (
      !candidate ||
      ownerByVideoId.get(videoId!) !== candidate.ownerId ||
      row.owner_id !== candidate.ownerId ||
      row.path !== candidate.path ||
      !isExactStoredVideoThumbnail(row)
    ) continue;
    revisions.set(
      videoId!,
      createHash("sha256").update(row.path).digest("hex").slice(0, 16),
    );
  }
  return revisions;
}

async function getActiveVideoThumbnailUpload(input: {
  scope: VideoThumbnailScope;
  path: unknown;
}) {
  if (typeof input.path !== "string") return null;
  const { data, error } = await createAdminClient()
    .from("video_thumbnail_uploads")
    .select("id, owner_id, scope, library_video_id, community_post_id, community_video_uid, path, state, content_type, expected_size")
    .eq("owner_id", input.scope.ownerId)
    .eq("path", input.path)
    .eq("state", "active")
    .maybeSingle();
  if (error || !data) return null;
  const upload = data as StoredVideoThumbnailUpload;
  const expectedScope = upload.scope === "library"
    ? upload.library_video_id
      ? { kind: "library" as const, ownerId: upload.owner_id, videoId: upload.library_video_id }
      : null
    : upload.community_post_id && upload.community_video_uid
      ? {
          kind: "community" as const,
          ownerId: upload.owner_id,
          postId: upload.community_post_id,
          videoUid: upload.community_video_uid,
        }
      : null;
  if (
    !expectedScope ||
    !sameVideoThumbnailScope(expectedScope, input.scope) ||
    upload.path !== input.path ||
    !isExactStoredVideoThumbnail(upload)
  ) return null;
  return upload;
}

export async function getActiveVideoThumbnailRevision(input: {
  scope: Extract<VideoThumbnailScope, { kind: "library" }>;
  path: unknown;
}) {
  const upload = await getActiveVideoThumbnailUpload(input);
  return upload
    ? createHash("sha256").update(upload.path).digest("hex").slice(0, 16)
    : null;
}

export function programArtworkRevision(
  introVideoId: string | null,
  customThumbnailRevision: string | null,
) {
  if (!introVideoId) return "no-intro";
  return createHash("sha256")
    .update(`${introVideoId}\0${customThumbnailRevision ?? "automatic"}`)
    .digest("hex")
    .slice(0, 16);
}

export async function getActiveVideoThumbnailUrl(input: {
  scope: VideoThumbnailScope;
  path: unknown;
}) {
  const upload = await getActiveVideoThumbnailUpload(input);
  return upload ? signedVideoThumbnailUrl(upload) : null;
}
