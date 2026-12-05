import "server-only";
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

export async function getActiveVideoThumbnailUrl(input: {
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
  return signedVideoThumbnailUrl(upload);
}
