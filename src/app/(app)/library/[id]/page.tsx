import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getT } from "@/i18n/server";
import { requireAccount } from "@/lib/auth";
import { loadDailyFuelAssignmentOptions } from "@/lib/member-daily-fuel-data";
import { getPlayerUrl, isStreamConfigured } from "@/lib/stream";
import { getActiveVideoThumbnailUrl } from "@/lib/video-thumbnail-read";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { Video } from "@/lib/types";
import { VideoPlayer } from "@/components/video-player";
import {
  DailyFuelAssignmentForm,
  type DailyFuelAssignmentCopy,
} from "@/components/daily-fuel-assignment-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT()).library.video };
}

type WatchVideo = Pick<Video, "id" | "title" | "description" | "status"> & {
  coach: { display_name: string } | null;
};

async function loadPlayer(videoId: string) {
  if (!isStreamConfigured()) return null;
  try {
    const { data } = await createAdminClient()
      .from("videos")
      .select("id, coach_id, cloudflare_uid, thumbnail_path, paid_program_exclusive")
      .eq("id", videoId)
      .single();
    if (!data) return null;
    const playerUrl = await getPlayerUrl(data.cloudflare_uid);
    let posterUrl: string | null = null;
    if (!data.paid_program_exclusive) {
      try {
        posterUrl = await getActiveVideoThumbnailUrl({
          scope: { kind: "library", ownerId: data.coach_id, videoId: data.id },
          path: data.thumbnail_path,
        });
      } catch {
        // A poster failure must not discard the already-authorized player URL.
      }
    }
    return { playerUrl, posterUrl };
  } catch (error) {
    console.error(error);
    return null;
  }
}

export default async function VideoPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { profile } = await requireAccount();
  const { id } = await params;
  const t = (await getT()).library;

  // Row security answers "may this person watch?". The player link is only made after it says yes.
  const supabase = await createClient();
  const { data } = await supabase
    .from("videos")
    .select(
      "id, title, description, status, coach:profiles!coach_id(display_name)",
    )
    .eq("id", id)
    .maybeSingle();
  const video = data as unknown as WatchVideo | null;
  if (!video) notFound();

  const player =
    video.status === "ready" ? await loadPlayer(video.id) : null;
  const assignmentOptions =
    video.status === "ready" && (profile.role === "coach" || profile.role === "admin")
      ? await loadDailyFuelAssignmentOptions(video.id)
      : null;
  const assignmentCopy = {
    dailyFuelAssignmentTitle: t.dailyFuelAssignmentTitle,
    dailyFuelAssignmentHint: t.dailyFuelAssignmentHint,
    dailyFuelAssigned: t.dailyFuelAssigned,
    dailyFuelNotReady: t.dailyFuelNotReady,
    dailyFuelAssignmentError: t.dailyFuelAssignmentError,
    dailyFuelNoMembers: t.dailyFuelNoMembers,
    dailyFuelMember: t.dailyFuelMember,
    dailyFuelChooseMember: t.dailyFuelChooseMember,
    saving: t.saving,
    dailyFuelAssign: t.dailyFuelAssign,
  } satisfies DailyFuelAssignmentCopy;

  return (
    <div className="space-y-6">
      <Link href="/library" className="text-link text-sm">
        {t.back}
      </Link>

      {player ? (
        <VideoPlayer playerUrl={player.playerUrl} posterUrl={player.posterUrl} title={video.title} />
      ) : (
        <p
          role="status"
          className="rounded-lg border border-border bg-surface p-4 text-muted"
        >
          {video.status === "ready" ? t.cantPlay : t.preparing}
        </p>
      )}

      <div>
        <h1 className="text-4xl">{video.title}</h1>
        {video.coach && (
          <p className="mt-1 text-sm text-muted">{video.coach.display_name}</p>
        )}
        {video.description && (
          <p className="mt-4 max-w-2xl whitespace-pre-line">
            {video.description}
          </p>
        )}
      </div>

      {assignmentOptions?.videoReady && (
        <DailyFuelAssignmentForm
          videoId={video.id}
          members={assignmentOptions.members}
          error={assignmentOptions.error}
          copy={assignmentCopy}
        />
      )}
    </div>
  );
}
