import { NextResponse, type NextRequest } from "next/server";
import { getCurrentAccount } from "@/lib/auth";
import { getPlatformEntitlement } from "@/lib/platform-membership-server";
import { getVideoCreator } from "@/lib/stream";
import { createVideoThumbnailUpload } from "@/lib/video-thumbnail-storage";
import { validateVideoThumbnailDescriptor } from "@/lib/video-thumbnail-shared";
import { idSchema } from "@/lib/validation";
import { createAdminClient } from "@/lib/supabase/admin";

function failure(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ uid: string }> },
) {
  const account = await getCurrentAccount();
  if (!account) return failure("Log in to upload a video.", 401);
  if (account.profile.role === "member") {
    const access = await getPlatformEntitlement(account.profile.id);
    if (!access.ok) return failure("Membership status is unavailable. Please retry.", 503);
    if (!access.entitlement) return failure("Choose a platform membership to use this feature.", 402);
  }

  const { uid } = await params;
  if (!/^[a-f0-9]{32}$/.test(uid)) return failure("That video upload didn't work.", 400);
  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return failure("Choose a valid thumbnail image.", 400);
  }
  if (!input || typeof input !== "object") return failure("Choose a valid thumbnail image.", 400);
  const body = input as { postId?: unknown; name?: unknown; contentType?: unknown; size?: unknown };
  if (typeof body.postId !== "string" || !idSchema.safeParse(body.postId).success)
    return failure("That video upload didn't work.", 400);
  const descriptor = validateVideoThumbnailDescriptor(body);
  if ("error" in descriptor) return failure("Use a JPG, PNG or WebP thumbnail up to 5 MB.", 400);

  try {
    if ((await getVideoCreator(uid)) !== account.profile.id)
      return failure("That video upload didn't work.", 403);
  } catch {
    return failure("That video upload didn't work.", 502);
  }

  const { data: existingPost, error: postReadError } = await createAdminClient()
    .from("posts")
    .select("id")
    .eq("id", body.postId)
    .maybeSingle();
  if (postReadError) return failure("We couldn't prepare that post. Please try again.", 503);
  if (existingPost) return failure("That post couldn't be created. Please try the video again.", 409);

  const target = await createVideoThumbnailUpload({
    ownerId: account.profile.id,
    scope: {
      kind: "community",
      ownerId: account.profile.id,
      postId: body.postId,
      videoUid: uid,
    },
    descriptor,
  });
  if ("error" in target)
    return failure("We couldn't start the thumbnail upload. Please try again.", 503);
  return NextResponse.json({ uploadId: target.id, path: target.path, token: target.token });
}
