import { NextResponse, type NextRequest } from "next/server";
import { getCurrentAccount } from "@/lib/auth";
import { canPreviewProgramIntro } from "@/lib/programs";
import { getThumbnailUrl, isStreamConfigured } from "@/lib/stream";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { idSchema } from "@/lib/validation";
import { getActiveVideoThumbnailUrl } from "@/lib/video-thumbnail-read";

function notFound() {
  return new NextResponse(null, {
    status: 404,
    headers: { "Cache-Control": "private, no-store" },
  });
}

// Resolve the thumbnail through the program's one canonical intro reference.
// Program RLS is the audience gate; never accept a video ID from the request.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const account = await getCurrentAccount();
  const id = idSchema.safeParse((await params).id);
  if (!account || !id.success) return notFound();

  const { data: program } = await (await createClient())
    .from("programs")
    .select("id, coach_id, published, intro_video_id")
    .eq("id", id.data)
    .maybeSingle();
  if (!program || program.id !== id.data || !program.intro_video_id)
    return notFound();

  const { data: video } = await createAdminClient()
    .from("videos")
    .select("id, coach_id, status, paid_program_exclusive, cloudflare_uid, thumbnail_path")
    .eq("id", program.intro_video_id)
    .eq("coach_id", program.coach_id)
    .eq("status", "ready")
    .eq("paid_program_exclusive", false)
    .maybeSingle();
  if (
    !video ||
    video.id !== program.intro_video_id ||
    video.paid_program_exclusive !== false
  ) return notFound();

  const allowed = canPreviewProgramIntro({
    isOwner: program.coach_id === account.profile.id,
    isPublished: program.published,
    programIsVisible: true,
    creatorId: program.coach_id,
    video: {
      id: video.id,
      creatorId: video.coach_id,
      status: video.status,
    },
  });
  if (!allowed) return notFound();

  if (request.nextUrl.searchParams.get("automatic") !== "1") {
    try {
      const customUrl = await getActiveVideoThumbnailUrl({
        scope: { kind: "library", ownerId: video.coach_id, videoId: video.id },
        path: video.thumbnail_path,
      });
      if (customUrl) {
        return NextResponse.redirect(customUrl, {
          status: 302,
          headers: {
            "Cache-Control": "private, no-store",
            Vary: "Cookie",
          },
        });
      }
    } catch {
      // A missing or unreadable private poster falls through to the provider image.
    }
  }

  if (!isStreamConfigured()) return notFound();
  try {
    const url = await getThumbnailUrl(video.cloudflare_uid);
    return NextResponse.redirect(url, {
      status: 302,
      headers: {
        "Cache-Control": "private, no-store",
        Vary: "Cookie",
      },
    });
  } catch {
    return notFound();
  }
}
