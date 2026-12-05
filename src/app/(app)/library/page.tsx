import type { Metadata } from "next";
import Link from "next/link";
import { createHash } from "node:crypto";
import { VideoLibrary } from "@/components/video-library";
import { getT } from "@/i18n/server";
import { requireAccount } from "@/lib/auth";
import { getVideoState, isStreamConfigured } from "@/lib/stream";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { Video } from "@/lib/types";
import { type LibraryCard, readCategory } from "@/lib/video-library";
import {
  isExactStoredVideoThumbnail,
  type StoredVideoThumbnailUpload,
} from "@/lib/video-thumbnail-storage";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT()).library.title };
}

type LibraryVideo = Video & {
  category: string;
  visibility: string;
  coach: { display_name: string } | null;
};

// Cloudflare finishes processing in its own time, so unfinished uploads are re-checked when their owner looks.
async function refreshUnfinishedVideos(videos: Video[], creatorId: string) {
  const unfinished = videos.filter(
    (video) =>
      video.coach_id === creatorId &&
      video.status !== "ready" &&
      video.status !== "failed",
  );
  if (unfinished.length === 0 || !isStreamConfigured()) return false;

  const admin = createAdminClient();
  const { data } = await admin
    .from("videos")
    .select("id, cloudflare_uid")
    .in(
      "id",
      unfinished.map((video) => video.id),
    );

  const results = await Promise.allSettled(
    (data ?? []).map(async (video) => {
      const state = await getVideoState(video.cloudflare_uid);
      await admin
        .from("videos")
        .update({
          status: state.status,
          duration_seconds: state.durationSeconds,
        })
        .eq("id", video.id);
    }),
  );
  return results.some((result) => result.status === "fulfilled");
}

async function loadVideos() {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("videos")
    .select(
      "id, coach_id, title, description, status, duration_seconds, created_at, category, visibility, coach:profiles!coach_id(display_name)",
    )
    .order("created_at", { ascending: false });
  const videos = (data ?? []) as unknown as LibraryVideo[];
  const thumbnailByVideo = new Map<string, { hasCustomThumbnail: true; revision: string }>();
  if (videos.length) {
    const { data: storedThumbnails } = await createAdminClient()
      .from("videos")
      .select("id, coach_id, thumbnail_path")
      .in("id", videos.map((video) => video.id));
    const visibleOwners = new Map(videos.map((video) => [video.id, video.coach_id]));
    const candidates = new Map<string, { ownerId: string; path: string }>(
      (storedThumbnails ?? [])
        .filter((row) =>
          visibleOwners.get(row.id) === row.coach_id &&
          typeof row.thumbnail_path === "string",
        )
        .map((row) => [
          row.id as string,
          { ownerId: row.coach_id as string, path: row.thumbnail_path as string },
        ] as const),
    );
    if (candidates.size) {
      const { data: activeUploads, error: uploadError } = await createAdminClient()
        .from("video_thumbnail_uploads")
        .select("id, owner_id, scope, library_video_id, community_post_id, community_video_uid, path, state, content_type, expected_size")
        .eq("scope", "library")
        .eq("state", "active")
        .in("library_video_id", [...candidates.keys()]);
      if (!uploadError) {
        for (const row of (activeUploads ?? []) as unknown as StoredVideoThumbnailUpload[]) {
          const videoId = row.library_video_id;
          const candidate = videoId ? candidates.get(videoId) : undefined;
          if (
            !candidate ||
            row.owner_id !== candidate.ownerId ||
            row.path !== candidate.path ||
            !isExactStoredVideoThumbnail(row)
          ) continue;
          thumbnailByVideo.set(videoId!, {
            hasCustomThumbnail: true,
            // A digest changes the card URL without sending a private storage path to the browser.
            revision: createHash("sha256").update(row.path).digest("hex").slice(0, 16),
          });
        }
      }
    }
  }
  return {
    videos,
    thumbnailByVideo,
    error,
  };
}

export default async function LibraryPage() {
  const { profile } = await requireAccount();
  const isCoach = profile.role === "coach";
  const canUpload = isCoach || profile.role === "admin";
  const t = (await getT()).library;

  let { videos, thumbnailByVideo, error } = await loadVideos();
  if (canUpload && (await refreshUnfinishedVideos(videos, profile.id))) {
    ({ videos, thumbnailByVideo, error } = await loadVideos());
  }
  const cards: LibraryCard[] = videos.map((video) => ({
    id: video.id,
    title: video.title,
    description: video.description,
    category: readCategory(video.category),
    visibility: video.visibility === "private" ? "private" : "members",
    status: video.status,
    durationSeconds: video.duration_seconds,
    createdAt: video.created_at,
    coachId: video.coach_id,
    coachName: video.coach?.display_name ?? "",
    hasCustomThumbnail: thumbnailByVideo.has(video.id),
    thumbnailRevision: thumbnailByVideo.get(video.id)?.revision ?? null,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-5xl">{t.title}</h1>
          <p className="mt-2 max-w-xl text-muted">
            {isCoach
              ? t.introCoach
              : profile.role === "admin"
                ? t.introAdmin
                : t.introMember}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {profile.role === "member" && (
            <Link href="/library/saved" className="btn-secondary">
              {t.savedVideos}
            </Link>
          )}
          {isCoach && (
            <Link href="/library/daily-content" className="btn-secondary">
              {t.dailyContent.open}
            </Link>
          )}
          {canUpload && (
            <Link href="/library/upload" className="btn-primary">
              {t.upload}
            </Link>
          )}
        </div>
      </div>

      {error ? (
        <p role="alert" className="text-danger">
          {t.loadError}
        </p>
      ) : cards.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface p-4 text-muted">
          {isCoach ? (
            t.noneCoach
          ) : profile.role === "member" ? (
            <>
              {t.noneMemberBefore}{" "}
              <Link href="/coaches" className="text-link">
                {t.joinCoach}
              </Link>{" "}
              {t.noneMemberAfter}
            </>
          ) : (
            t.noneOther
          )}
        </p>
      ) : (
        <VideoLibrary
          videos={cards}
          viewer={{ id: profile.id, role: profile.role }}
        />
      )}
    </div>
  );
}
