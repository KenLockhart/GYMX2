import { NextResponse, type NextRequest } from "next/server";
import { getCurrentAccount } from "@/lib/auth";
import { getPlatformEntitlement } from "@/lib/platform-membership-server";
import { getThumbnailUrl, isStreamConfigured } from "@/lib/stream";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { idSchema } from "@/lib/validation";
import { getActiveVideoThumbnailUrl } from "@/lib/video-thumbnail-read";

// Sends the browser to a short-lived thumbnail for a video the viewer may watch. Row security
// decides access first; the Cloudflare id is only read after it says yes.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const notFound = new NextResponse(null, { status: 404 });
  const account = await getCurrentAccount();
  if (!account) return new NextResponse(null, { status: 401 });
  if (account.profile.role === "member") {
    const access = await getPlatformEntitlement(account.profile.id);
    if (!access.ok) return new NextResponse(null, { status: 503 });
    if (!access.entitlement) return new NextResponse(null, { status: 402 });
  }
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return notFound;

  const supabase = await createClient();
  const { data: visibleVideo } = await supabase
    .from("videos")
    .select("id, status")
    .eq("id", id.data)
    .maybeSingle();
  if (!visibleVideo || visibleVideo.status !== "ready") return notFound;

  try {
    const { data } = await createAdminClient()
      .from("videos")
      .select("id, coach_id, cloudflare_uid, status, paid_program_exclusive, thumbnail_path")
      .eq("id", id.data)
      .single();
    if (!data || data.id !== id.data || data.status !== "ready" || data.paid_program_exclusive === true)
      return notFound;
    const customUrl = request.nextUrl.searchParams.get("automatic") === "1"
      ? null
      : await getActiveVideoThumbnailUrl({
          scope: { kind: "library", ownerId: data.coach_id, videoId: data.id },
          path: data.thumbnail_path,
        });
    if (customUrl) {
      return NextResponse.redirect(customUrl, {
        status: 302,
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    if (!isStreamConfigured()) return notFound;
    const url = await getThumbnailUrl(data.cloudflare_uid as string);
    return NextResponse.redirect(url, {
      status: 302,
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    console.error(error);
    return notFound;
  }
}
