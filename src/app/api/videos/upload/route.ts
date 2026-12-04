import { NextResponse, type NextRequest } from "next/server";
import { getCurrentAccount } from "@/lib/auth";
import { createUpload, deleteVideo, hasSignedUrlProtection, isStreamConfigured } from "@/lib/stream";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { parseUploadMetadata } from "@/lib/tus";
import { idSchema, videoSchema } from "@/lib/validation";

const MAX_FILE_BYTES = 30 * 1024 * 1024 * 1024;

function failure(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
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

  let createdUid: string | null = null;
  try {
    const { location, uid } = await createUpload({
      length,
      title: parsed.data.title,
      creatorId: account.profile.id,
    });
    createdUid = uid;

    if (paidProgramId && !(await hasSignedUrlProtection(uid, account.profile.id))) {
      await deleteVideo(uid, account.profile.id).catch(() => undefined);
      return failure("We couldn't verify private Program playback. Please try again.", 502);
    }

    const { error } = await createAdminClient().from("videos").insert({
      coach_id: account.profile.id,
      cloudflare_uid: uid,
      title: parsed.data.title,
      description: parsed.data.description,
      category: parsed.data.category,
      visibility,
      paid_program_exclusive: Boolean(paidProgramId),
    });
    if (error) {
      // Nothing points at this upload now, so don't leave it behind in Cloudflare.
      await deleteVideo(uid, account.profile.id).catch(() => undefined);
      createdUid = null;
      throw new Error(`The video couldn't be saved (${error.code}).`);
    }

    return new NextResponse(null, {
      status: 201,
      headers: { Location: location, "Tus-Resumable": "1.0.0" },
    });
  } catch {
    if (createdUid) await deleteVideo(createdUid, account.profile.id).catch(() => undefined);
    console.error("Video upload initialization failed.");
    return failure("We couldn't start that upload. Please try again.", 502);
  }
}
