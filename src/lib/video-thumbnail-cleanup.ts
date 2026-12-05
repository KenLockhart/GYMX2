import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { getVideoThumbnailUpload, retireAndRemoveVideoThumbnailUpload } from "./video-thumbnail-storage";

export async function removeLibraryVideoThumbnail(
  ownerId: string,
  videoId: string,
  path: unknown,
) {
  if (typeof path !== "string") return;
  const { data, error } = await createAdminClient()
    .from("video_thumbnail_uploads")
    .select("id")
    .eq("owner_id", ownerId)
    .eq("scope", "library")
    .eq("library_video_id", videoId)
    .eq("path", path)
    .maybeSingle();
  if (error || !data?.id) return;
  const upload = await getVideoThumbnailUpload(ownerId, data.id as string);
  if (!upload || upload.scope !== "library" || upload.library_video_id !== videoId || upload.path !== path)
    return;
  await retireAndRemoveVideoThumbnailUpload(ownerId, upload.id).catch(() => undefined);
}

export async function removeCommunityVideoThumbnail(
  ownerId: string,
  postId: string,
  videoUid: string,
  path: unknown,
) {
  if (typeof path !== "string") return;
  const { data, error } = await createAdminClient()
    .from("video_thumbnail_uploads")
    .select("id")
    .eq("owner_id", ownerId)
    .eq("scope", "community")
    .eq("community_post_id", postId)
    .eq("community_video_uid", videoUid)
    .eq("path", path)
    .maybeSingle();
  if (error || !data?.id) return;
  const upload = await getVideoThumbnailUpload(ownerId, data.id as string);
  if (
    !upload || upload.scope !== "community" || upload.community_post_id !== postId ||
    upload.community_video_uid !== videoUid || upload.path !== path
  ) return;
  await retireAndRemoveVideoThumbnailUpload(ownerId, upload.id).catch(() => undefined);
}
