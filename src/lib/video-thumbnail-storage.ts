import "server-only";
import { randomUUID } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { isValidVideoThumbnail } from "./video-thumbnail";
import {
  isExactVideoThumbnailPath,
  makeVideoThumbnailPath,
  sameVideoThumbnailScope,
  VIDEO_THUMBNAIL_BUCKET,
  type VideoThumbnailDescriptor,
  type VideoThumbnailMimeType,
  type VideoThumbnailScope,
} from "./video-thumbnail-shared";

export type StoredVideoThumbnailUpload = {
  id: string;
  owner_id: string;
  scope: "library" | "community";
  library_video_id: string | null;
  community_post_id: string | null;
  community_video_uid: string | null;
  path: string;
  state: "pending" | "verified" | "active" | "retired";
  content_type: VideoThumbnailMimeType;
  expected_size: number;
};

export function scopeForThumbnailUpload(upload: StoredVideoThumbnailUpload): VideoThumbnailScope | null {
  if (upload.scope === "library" && upload.library_video_id &&
      !upload.community_post_id && !upload.community_video_uid) {
    return {
      kind: "library",
      ownerId: upload.owner_id,
      videoId: upload.library_video_id,
    };
  }
  if (upload.scope === "community" && !upload.library_video_id &&
      upload.community_post_id && upload.community_video_uid) {
    return {
      kind: "community",
      ownerId: upload.owner_id,
      postId: upload.community_post_id,
      videoUid: upload.community_video_uid,
    };
  }
  return null;
}

export function isExactStoredVideoThumbnail(upload: StoredVideoThumbnailUpload) {
  const scope = scopeForThumbnailUpload(upload);
  return Boolean(scope && isExactVideoThumbnailPath(
    scope,
    upload.id,
    upload.content_type,
    upload.path,
  ));
}

export async function createVideoThumbnailUpload(input: {
  ownerId: string;
  scope: VideoThumbnailScope;
  descriptor: VideoThumbnailDescriptor;
}) {
  if (input.scope.ownerId !== input.ownerId)
    return { error: "invalid-path" as const };
  const id = randomUUID();
  const path = makeVideoThumbnailPath(
    input.scope,
    id,
    input.descriptor.contentType,
  );
  const admin = createAdminClient();
  const { error: insertError } = await admin
    .from("video_thumbnail_uploads")
    .insert({
      id,
      owner_id: input.ownerId,
      scope: input.scope.kind,
      library_video_id: input.scope.kind === "library" ? input.scope.videoId : null,
      community_post_id: input.scope.kind === "community" ? input.scope.postId : null,
      community_video_uid: input.scope.kind === "community" ? input.scope.videoUid : null,
      path,
      state: "pending",
      content_type: input.descriptor.contentType,
      expected_size: input.descriptor.size,
    });
  if (insertError) return { error: "save-failed" as const };

  const { data, error } = await admin.storage
    .from(VIDEO_THUMBNAIL_BUCKET)
    .createSignedUploadUrl(path, { upsert: false });
  if (error || !data) {
    await retireAndRemoveVideoThumbnailUpload(input.ownerId, id).catch(() => undefined);
    return { error: "save-failed" as const };
  }
  return { id, path: data.path, token: data.token };
}

export async function getVideoThumbnailUpload(ownerId: string, uploadId: string) {
  const { data, error } = await createAdminClient()
    .from("video_thumbnail_uploads")
    .select("id, owner_id, scope, library_video_id, community_post_id, community_video_uid, path, state, content_type, expected_size")
    .eq("id", uploadId)
    .eq("owner_id", ownerId)
    .maybeSingle();
  if (error || !data) return null;
  const upload = data as StoredVideoThumbnailUpload;
  return isExactStoredVideoThumbnail(upload) ? upload : null;
}

export async function verifyVideoThumbnailUpload(ownerId: string, uploadId: string) {
  const upload = await getVideoThumbnailUpload(ownerId, uploadId);
  if (!upload || upload.state === "active" || upload.state === "retired")
    return { error: "upload-unavailable" as const };

  const { data, error } = await createAdminClient()
    .storage.from(VIDEO_THUMBNAIL_BUCKET).download(upload.path);
  if (error || !data) return { error: "upload-missing" as const };
  const bytes = Buffer.from(await data.arrayBuffer());
  if (!(await isValidVideoThumbnail(bytes, upload.content_type, upload.expected_size))) {
    await retireAndRemoveVideoThumbnailUpload(ownerId, uploadId).catch(() => undefined);
    return { error: "invalid-image" as const };
  }

  const { data: verified, error: verifyError } = await createAdminClient().rpc(
    "verify_video_thumbnail_upload",
    { target_owner_id: ownerId, target_upload_id: uploadId },
  );
  if (!verifyError && verified === true) return {};
  const latest = await getVideoThumbnailUpload(ownerId, uploadId);
  return latest?.state === "verified" ? {} : { error: "save-failed" as const };
}

export async function noVideoThumbnailReferences(path: string) {
  const admin = createAdminClient();
  const [videos, media] = await Promise.all([
    admin.from("videos").select("id").eq("thumbnail_path", path).limit(1),
    admin.from("post_media").select("id").eq("thumbnail_path", path).limit(1),
  ]);
  if (videos.error || media.error) return false;
  return !(videos.data?.length || media.data?.length);
}

export async function retireAndRemoveVideoThumbnailUpload(
  ownerId: string,
  uploadId: string,
) {
  const upload = await getVideoThumbnailUpload(ownerId, uploadId);
  if (!upload || !isExactStoredVideoThumbnail(upload)) return false;
  if (!(await noVideoThumbnailReferences(upload.path))) return false;

  const { data, error } = await createAdminClient().rpc(
    "retire_video_thumbnail_upload",
    { target_owner_id: ownerId, target_upload_id: uploadId },
  );
  if (error || data !== true) {
    const latest = await getVideoThumbnailUpload(ownerId, uploadId);
    if (latest?.state !== "retired") return false;
  }
  if (!(await noVideoThumbnailReferences(upload.path))) return false;

  const latest = await getVideoThumbnailUpload(ownerId, uploadId);
  if (!latest || latest.state !== "retired" || latest.path !== upload.path)
    return false;
  const { error: removeError } = await createAdminClient()
    .storage.from(VIDEO_THUMBNAIL_BUCKET).remove([upload.path]);
  return !removeError;
}

export async function activeVideoThumbnailFor(input: {
  scope: VideoThumbnailScope;
  uploadId: string;
  path: unknown;
}) {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("video_thumbnail_uploads")
    .select("id, owner_id, scope, library_video_id, community_post_id, community_video_uid, path, state, content_type, expected_size")
    .eq("id", input.uploadId)
    .eq("owner_id", input.scope.ownerId)
    .eq("state", "active")
    .maybeSingle();
  if (error || !data) return null;
  const upload = data as StoredVideoThumbnailUpload;
  const scope = scopeForThumbnailUpload(upload);
  if (!scope || !sameVideoThumbnailScope(scope, input.scope) ||
      upload.path !== input.path || !isExactStoredVideoThumbnail(upload)) return null;
  return upload;
}

export async function signedVideoThumbnailUrl(upload: StoredVideoThumbnailUpload) {
  if (upload.state !== "active" || !isExactStoredVideoThumbnail(upload)) return null;
  const { data, error } = await createAdminClient().storage
    .from(VIDEO_THUMBNAIL_BUCKET)
    .createSignedUrl(upload.path, 60 * 60);
  return error ? null : data?.signedUrl ?? null;
}
