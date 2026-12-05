"use server";

import { requireAccount } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getVideoThumbnailUpload,
  retireAndRemoveVideoThumbnailUpload,
  verifyVideoThumbnailUpload as verifyStoredVideoThumbnailUpload,
} from "@/lib/video-thumbnail-storage";

export async function finishVideoThumbnailUpload(
  uploadId: unknown,
): Promise<{ error?: string }> {
  const { profile } = await requireAccount();
  if (typeof uploadId !== "string") return { error: "That thumbnail upload is invalid." };
  const { data: reference, error } = await createAdminClient()
    .from("video_thumbnail_uploads")
    .select("owner_id")
    .eq("id", uploadId)
    .maybeSingle();
  if (error || !reference || (reference.owner_id !== profile.id && profile.role !== "admin"))
    return { error: "That thumbnail upload is unavailable." };
  const ownerId = reference.owner_id as string;
  const upload = await getVideoThumbnailUpload(ownerId, uploadId);
  if (!upload) return { error: "That thumbnail upload is unavailable." };
  const result = await verifyStoredVideoThumbnailUpload(ownerId, uploadId);
  return result.error ? { error: "That thumbnail isn't a valid PNG, JPG or WebP image under 5 MB." } : {};
}

export async function cancelVideoThumbnailUpload(
  uploadId: unknown,
): Promise<{ error?: string }> {
  const { profile } = await requireAccount();
  if (typeof uploadId !== "string") return { error: "That thumbnail upload is invalid." };
  const { data: reference, error } = await createAdminClient()
    .from("video_thumbnail_uploads")
    .select("owner_id")
    .eq("id", uploadId)
    .maybeSingle();
  if (error || !reference || (reference.owner_id !== profile.id && profile.role !== "admin"))
    return { error: "That thumbnail upload is unavailable." };
  const ownerId = reference.owner_id as string;
  const upload = await getVideoThumbnailUpload(ownerId, uploadId);
  if (!upload) return {};
  const removed = await retireAndRemoveVideoThumbnailUpload(ownerId, uploadId);
  return removed || upload.state === "retired"
    ? {}
    : { error: "That thumbnail is already attached or couldn't be cleared." };
}
