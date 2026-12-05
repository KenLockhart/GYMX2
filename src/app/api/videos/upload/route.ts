import { NextResponse, type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { getCurrentAccount } from "@/lib/auth";
import { createUpload, deleteVideo, hasSignedUrlProtection, isStreamConfigured } from "@/lib/stream";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { parseUploadMetadata } from "@/lib/tus";
import { idSchema, videoSchema } from "@/lib/validation";
import { getVideoThumbnailUpload, retireAndRemoveVideoThumbnailUpload } from "@/lib/video-thumbnail-storage";

const MAX_FILE_BYTES = 30 * 1024 * 1024 * 1024;

function failure(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function uploadStarted(location: string, videoId: string) {
  return new NextResponse(null, {
    status: 201,
    headers: {
      Location: location,
      "Tus-Resumable": "1.0.0",
      "X-GYMX2-Video-Id": videoId,
    },
  });
}

// Starts a resumable upload: the upload library calls this first, then sends the file to Cloudflare.
export async function POST(request: NextRequest) {
  const account = await getCurrentAccount();
  if (!account) return failure("Log in to upload a video.", 401);
  if (account.profile.role !== "coach" && account.profile.role !== "admin")
    return failure("Only coaches and admins can upload videos.", 403);
  if (!isStreamConfigured())
    return failure("Video uploads aren't connected yet.", 503);

  const length = request.headers.get("Upload-Length") ?? "";
  if (
    !/^\d+$/.test(length) ||
    Number(length) === 0 ||
    Number(length) > MAX_FILE_BYTES
  ) {
    return failure("Videos must be under 30 GB.", 400);
  }

  const parsed = videoSchema.safeParse(
    parseUploadMetadata(request.headers.get("Upload-Metadata")),
  );
  if (!parsed.success) return failure(parsed.error.issues[0].message, 400);

  const metadata = parseUploadMetadata(request.headers.get("Upload-Metadata"));
  const parsedVideoId = metadata.video_id === undefined
    ? { success: true as const, data: randomUUID() }
    : idSchema.safeParse(metadata.video_id);
  if (!parsedVideoId.success) return failure("Choose a video.", 400);
  const videoId = parsedVideoId.data;
  const parsedThumbnailUploadId = metadata.thumbnail_upload_id === undefined
    ? null
    : idSchema.safeParse(metadata.thumbnail_upload_id);
  if (parsedThumbnailUploadId && !parsedThumbnailUploadId.success)
    return failure("That thumbnail upload is invalid.", 400);
  const thumbnailUploadId = parsedThumbnailUploadId?.data ?? null;
  if (thumbnailUploadId && metadata.video_id === undefined)
    return failure("That thumbnail upload is invalid.", 400);

  let thumbnailPath: string | null = null;
  if (thumbnailUploadId) {
    const thumbnail = await getVideoThumbnailUpload(account.profile.id, thumbnailUploadId);
    if (
      !thumbnail || thumbnail.scope !== "library" ||
      thumbnail.library_video_id !== videoId || thumbnail.state !== "verified"
    ) return failure("That thumbnail upload is no longer available.", 400);
    thumbnailPath = thumbnail.path;
  }

  const rawProgramId = request.nextUrl.searchParams.get("programId");
  if (rawProgramId !== null && parsed.data.category === "Program Videos") {
    return failure("Program videos can't be uploaded as private lesson videos.", 400);
  }
  let paidProgramId: string | null = null;
  if (rawProgramId !== null) {
    const parsedId = idSchema.safeParse(rawProgramId);
    if (!parsedId.success) return failure("Choose a paid Program you own.", 400);
    const supabase = await createClient();
    const { data: program, error } = await supabase
      .from("programs")
      .select("id, coach_id, platform_owned, pricing_mode")
      .eq("id", parsedId.data)
      .maybeSingle();
    if (error || !program || program.coach_id !== account.profile.id || program.pricing_mode === null ||
      (account.profile.role === "admin" ? !program.platform_owned : program.platform_owned)) {
      return failure("Choose a paid Program you own.", 403);
    }
    paidProgramId = program.id;
  }

  const requestedReturnTo = request.nextUrl.searchParams.get("returnTo");
  const dailyContentUpload =
    (account.profile.role === "coach" && requestedReturnTo === "/library/daily-content") ||
    (account.profile.role === "admin" && requestedReturnTo === "/admin/daily-content");
  const programVideoUpload = parsed.data.category === "Program Videos";
  const visibility = dailyContentUpload || paidProgramId || programVideoUpload
    ? "private"
    : parsed.data.visibility;

  let location: string;
  let uid: string;
  try {
    ({ location, uid } = await createUpload({
      length,
      title: parsed.data.title,
      creatorId: account.profile.id,
    }));
  } catch {
    if (thumbnailUploadId)
      await retireAndRemoveVideoThumbnailUpload(account.profile.id, thumbnailUploadId).catch(() => undefined);
    console.error("Video upload initialization failed.");
    return failure("We couldn't start that upload. Please try again.", 502);
  }

  try {
    if (paidProgramId && !(await hasSignedUrlProtection(uid, account.profile.id))) {
      await deleteVideo(uid, account.profile.id).catch(() => undefined);
      if (thumbnailUploadId)
        await retireAndRemoveVideoThumbnailUpload(account.profile.id, thumbnailUploadId).catch(() => undefined);
      return failure("We couldn't verify private Program playback. Please try again.", 502);
    }

    const admin = createAdminClient();
    const result = thumbnailUploadId
      ? await admin.rpc("create_library_video_upload", {
          target_video_id: videoId,
          target_owner_id: account.profile.id,
          target_cloudflare_uid: uid,
          target_title: parsed.data.title,
          target_description: parsed.data.description,
          target_category: parsed.data.category,
          target_visibility: visibility,
          target_paid_program_exclusive: Boolean(paidProgramId),
          target_thumbnail_upload_id: thumbnailUploadId,
        })
      : await admin.from("videos").insert({
          id: videoId,
          coach_id: account.profile.id,
          cloudflare_uid: uid,
          title: parsed.data.title,
          description: parsed.data.description,
          category: parsed.data.category,
          visibility,
          paid_program_exclusive: Boolean(paidProgramId),
        });

    if (result.error) {
      // If the response was lost after commit, keep the exact persisted row and its thumbnail.
      const { data: persisted, error: lookupError } = await admin
        .from("videos")
        .select("id, coach_id, cloudflare_uid, thumbnail_path")
        .eq("id", videoId)
        .maybeSingle();
      if (lookupError) return failure("We couldn't start that upload. Please try again.", 502);
      if (
        persisted?.coach_id === account.profile.id &&
        persisted.cloudflare_uid === uid &&
        persisted.thumbnail_path === thumbnailPath
      ) {
        return uploadStarted(location, videoId);
      }
      await deleteVideo(uid, account.profile.id).catch(() => undefined);
      if (thumbnailUploadId)
        await retireAndRemoveVideoThumbnailUpload(account.profile.id, thumbnailUploadId).catch(() => undefined);
      return failure("We couldn't start that upload. Please try again.", 502);
    }

    return uploadStarted(location, videoId);
  } catch {
    // A database/provider exception may be ambiguous. Delete the provider object only after a
    // successful read proves no row owns it; staged thumbnail cleanup independently checks refs.
    try {
      const { data: persisted, error: lookupError } = await createAdminClient()
        .from("videos")
        .select("coach_id, cloudflare_uid, thumbnail_path")
        .eq("id", videoId)
        .maybeSingle();
      if (
        !lookupError && persisted?.coach_id === account.profile.id &&
        persisted.cloudflare_uid === uid && persisted.thumbnail_path === thumbnailPath
      ) {
        return uploadStarted(location, videoId);
      }
      if (!lookupError && (!persisted || persisted.coach_id !== account.profile.id || persisted.cloudflare_uid !== uid)) {
        await deleteVideo(uid, account.profile.id).catch(() => undefined);
        if (thumbnailUploadId)
          await retireAndRemoveVideoThumbnailUpload(account.profile.id, thumbnailUploadId).catch(() => undefined);
      }
    } catch {
      // Keep objects when the reference state cannot be proved.
    }
    console.error("Video upload initialization failed.");
    return failure("We couldn't start that upload. Please try again.", 502);
  }
}
