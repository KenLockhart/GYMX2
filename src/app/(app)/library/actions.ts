"use server";

import { revalidatePath } from "next/cache";
import { requireAccount } from "@/lib/auth";
import {
  deleteVideo as deleteStreamVideo,
  isStreamConfigured,
} from "@/lib/stream";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "@/lib/types";
import { videoInUseError } from "@/lib/format";
import {
  DAILY_CONTENT_VIDEO_DELETE_BLOCKED,
  DAILY_FUEL_VIDEO_DELETE_BLOCKED,
} from "@/lib/daily-content";
import { idSchema, videoSchema } from "@/lib/validation";
import {
  createVideoThumbnailUpload,
  getVideoThumbnailUpload,
  retireAndRemoveVideoThumbnailUpload,
} from "@/lib/video-thumbnail-storage";
import { removeLibraryVideoThumbnail } from "@/lib/video-thumbnail-cleanup";
import { validateVideoThumbnailDescriptor } from "@/lib/video-thumbnail-shared";

async function videoInUseMessage(videoId: string) {
  const { count } = await createAdminClient()
    .from("tasks")
    .select("id", { count: "exact", head: true })
    .eq("video_id", videoId);
  return videoInUseError(count ?? 0);
}

export async function deleteVideo(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAccount();
  const videoId = idSchema.safeParse(formData.get("video_id"));
  if (!videoId.success) return { error: "Choose a video." };
  if (!isStreamConfigured())
    return { error: "We couldn't delete that video. Please try again." };

  // Reserve under the same videos-row lock used by Daily Content publication and
  // assignment/bookmark writes before making the provider request.
  const supabase = await createClient();
  const { data: reserved, error: reservationError } = await supabase.rpc(
    "reserve_daily_content_video_delete",
    { target_video_id: videoId.data },
  );
  if (reservationError) {
    if (reservationError.code === "23503") {
      if (/Daily Content|saved by a member/i.test(reservationError.message))
        return { error: DAILY_CONTENT_VIDEO_DELETE_BLOCKED };
      if (/Daily Fuel/i.test(reservationError.message))
        return { error: DAILY_FUEL_VIDEO_DELETE_BLOCKED };
      if (/Task/i.test(reservationError.message))
        return { error: await videoInUseMessage(videoId.data) };
    }
    return { error: "We couldn't delete that video. Please try again." };
  }
  if (reserved !== true)
    return { error: "We couldn't delete that video. Please try again." };

  const { data: stored, error: lookupError } = await createAdminClient()
    .from("videos")
    .select("id, cloudflare_uid, coach_id, thumbnail_path")
    .eq("id", videoId.data)
    .maybeSingle();
  // Without the Cloudflare id, deleting the row would leave the video in Cloudflare for good.
  // Keep the reservation on failure so a later retry can finish safely.
  if (lookupError || !stored?.cloudflare_uid || !stored.coach_id)
    return { error: "We couldn't delete that video. Please try again." };

  try {
    // deleteVideo treats a provider 404 as success so DB deletion can be retried
    // after a previous provider success and later database failure.
    await deleteStreamVideo(stored.cloudflare_uid, stored.coach_id);
  } catch {
    return { error: "We couldn't delete that video. Please try again." };
  }

  const { data: deleted, error } = await supabase
    .from("videos")
    .delete()
    .eq("id", videoId.data)
    .select("id");
  if (error?.code === "23503") {
    if (/Daily Content|saved by a member/i.test(error.message))
      return { error: DAILY_CONTENT_VIDEO_DELETE_BLOCKED };
    if (/Daily Fuel/i.test(error.message))
      return { error: DAILY_FUEL_VIDEO_DELETE_BLOCKED };
    if (/Task/i.test(error.message))
      return { error: await videoInUseMessage(videoId.data) };
  }
  if (error) return { error: "We couldn't delete that video. Please try again." };
  if (!deleted?.length) return { error: "We couldn't find that video." };

  await removeLibraryVideoThumbnail(
    stored.coach_id,
    videoId.data,
    stored.thumbnail_path,
  );

  revalidatePath("/library");
  revalidatePath("/library/saved");
  revalidatePath("/dashboard");
  revalidatePath("/library/daily-content");
  revalidatePath("/admin/daily-content");
  return {};
}

// Title, description, category and who can watch. Row security limits this to the video's coach.
export async function updateVideoDetails(
  videoId: string,
  input: {
    title: string;
    description: string;
    category: string;
    visibility: string;
  },
): Promise<{ error?: string }> {
  await requireAccount();
  const id = idSchema.safeParse(videoId);
  if (!id.success) return { error: "We couldn't find that video." };
  const parsed = videoSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("videos")
    .update(parsed.data)
    .eq("id", id.data)
    .select("id");
  if (error) return { error: "We couldn't save that. Please try again." };
  if (!data?.length) return { error: "Only the video's coach can change it." };
  revalidatePath("/library");
  return {};
}

export async function setVideoVisibility(
  videoId: string,
  visibility: "members" | "private",
): Promise<{ error?: string }> {
  await requireAccount();
  const id = idSchema.safeParse(videoId);
  if (!id.success || (visibility !== "members" && visibility !== "private"))
    return { error: "We couldn't find that video." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("videos")
    .update({ visibility })
    .eq("id", id.data)
    .select("id");
  if (error) return { error: "We couldn't save that. Please try again." };
  if (!data?.length) return { error: "Only the video's coach can change it." };
  revalidatePath("/library");
  return {};
}

export async function prepareLibraryVideoThumbnail(
  videoId: unknown,
  modeInput: unknown,
  descriptorInput: unknown,
): Promise<{ error?: string; id?: string; path?: string; token?: string }> {
  const { profile } = await requireAccount();
  if (profile.role !== "coach" && profile.role !== "admin")
    return { error: "Only video owners can add a thumbnail." };
  if (modeInput !== "create" && modeInput !== "edit")
    return { error: "That thumbnail upload is invalid." };
  const mode = modeInput;
  const id = idSchema.safeParse(videoId);
  if (!id.success) return { error: "Choose a video." };
  const descriptor = validateVideoThumbnailDescriptor(descriptorInput);
  if ("error" in descriptor) {
    return {
      error:
        descriptor.error === "invalid-type"
          ? "Use a PNG, JPG or WebP thumbnail."
          : "Choose a thumbnail under 5 MB.",
    };
  }

  const admin = createAdminClient();
  const { data: video, error } = await admin
    .from("videos")
    .select("id, coach_id")
    .eq("id", id.data)
    .maybeSingle();
  if (error) return { error: "We couldn't start that thumbnail upload." };
  if (
    mode === "create"
      ? video !== null
      : !video || (video.coach_id !== profile.id && profile.role !== "admin")
  )
    return { error: "That video is unavailable for thumbnail changes." };

  const ownerId = video?.coach_id ?? profile.id;

  const created = await createVideoThumbnailUpload({
    ownerId,
    scope: { kind: "library", ownerId, videoId: id.data },
    descriptor,
  });
  return "error" in created ? { error: "We couldn't start that thumbnail upload." } : created;
}

export async function setLibraryVideoThumbnail(
  videoId: unknown,
  uploadId: unknown | null,
): Promise<{ error?: string }> {
  const { profile } = await requireAccount();
  if (profile.role !== "coach" && profile.role !== "admin")
    return { error: "Only the video's owner can change its thumbnail." };
  const id = idSchema.safeParse(videoId);
  if (!id.success) return { error: "Choose a video." };
  const admin = createAdminClient();
  const { data: video, error: readError } = await admin
    .from("videos")
    .select("id, coach_id, thumbnail_path")
    .eq("id", id.data)
    .maybeSingle();
  if (readError || !video || (video.coach_id !== profile.id && profile.role !== "admin"))
    return { error: "That video is unavailable for thumbnail changes." };
  const ownerId = video.coach_id as string;

  let nextUploadId: string | null = null;
  let nextPath: string | null = null;
  if (uploadId !== null) {
    const parsedUploadId = idSchema.safeParse(uploadId);
    if (!parsedUploadId.success) return { error: "Choose a valid thumbnail upload." };
    const upload = await getVideoThumbnailUpload(ownerId, parsedUploadId.data);
    if (
      !upload || upload.scope !== "library" ||
      upload.library_video_id !== id.data || upload.state !== "verified"
    ) {
      return { error: "That thumbnail upload is no longer available." };
    }
    nextUploadId = upload.id;
    nextPath = upload.path;
  }

  const oldPath = video.thumbnail_path as string | null;
  const { data: previousPath, error: updateError } = await admin.rpc(
    "set_library_video_thumbnail",
    {
      target_owner_id: ownerId,
      target_video_id: id.data,
      target_upload_id: nextUploadId,
    },
  );
  const { data: latest, error: latestError } = await admin
    .from("videos")
    .select("thumbnail_path")
    .eq("id", id.data)
    .eq("coach_id", ownerId)
    .maybeSingle();
  if (latestError || !latest) {
    // An ambiguous write must keep both the candidate and previous object intact.
    return { error: "We couldn't save that thumbnail. Please retry." };
  }
  const committedPath = nextPath === null
    ? latest.thumbnail_path === null
    : latest.thumbnail_path === nextPath;
  if (!committedPath) {
    if (nextUploadId && latest.thumbnail_path !== nextPath)
      await retireAndRemoveVideoThumbnailUpload(ownerId, nextUploadId).catch(() => undefined);
    return { error: "We couldn't save that thumbnail. Please retry." };
  }

  const retiredPath = typeof previousPath === "string" ? previousPath : oldPath;
  if (retiredPath && retiredPath !== nextPath) {
    const { data: oldUpload } = await admin
      .from("video_thumbnail_uploads")
      .select("id")
      .eq("owner_id", ownerId)
      .eq("scope", "library")
      .eq("library_video_id", id.data)
      .eq("path", retiredPath)
      .maybeSingle();
    if (oldUpload?.id)
      await retireAndRemoveVideoThumbnailUpload(ownerId, oldUpload.id as string).catch(() => undefined);
  }

  revalidatePath("/library");
  revalidatePath("/library/daily-content");
  revalidatePath("/admin/daily-content");
  revalidatePath("/dashboard");
  revalidatePath("/programs");
  return {};
}
