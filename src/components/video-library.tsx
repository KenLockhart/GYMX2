"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  deleteVideo,
  prepareLibraryVideoThumbnail,
  setLibraryVideoThumbnail,
  setVideoVisibility,
  updateVideoDetails,
} from "@/app/(app)/library/actions";
import { cancelVideoThumbnailUpload, finishVideoThumbnailUpload } from "@/app/(app)/video-thumbnails/actions";
import { useLocale, useT } from "@/i18n/client";
import type { Messages } from "@/i18n/messages";
import type { Locale } from "@/i18n/config";
import { translateServerText } from "@/i18n/server-text";
import { createBrowserSupabase } from "@/lib/supabase/client";
import { validateVideoThumbnailDescriptor } from "@/lib/video-thumbnail-shared";
import {
  DAILY_CONTENT_VIDEO_DELETE_BLOCKED,
  DAILY_FUEL_VIDEO_DELETE_BLOCKED,
} from "@/lib/daily-content";
import { formatDuration } from "@/lib/format";
import {
  type LibraryCard,
  libraryRows,
  searchVideos,
  VIDEO_CATEGORIES,
  VIDEO_VISIBILITY,
} from "@/lib/video-library";

// Row titles come from the library's English list; these put them in the viewer's language.
function rowTitle(title: string, t: Messages["library"]) {
  if (title === "Recently added") return t.recentlyAdded;
  if (title === "More videos") return t.moreVideos;
  if (title === "Videos") return t.videos;
  return t.categories[title] ?? title;
}

type Viewer = { id: string; role: string };

export function videoLibraryDeleteErrorMessage(
  error: string,
  copy: Messages["library"],
  locale: Locale,
) {
  if (error === DAILY_CONTENT_VIDEO_DELETE_BLOCKED)
    return copy.dailyContentReferenceError;
  if (error === DAILY_FUEL_VIDEO_DELETE_BLOCKED)
    return copy.dailyFuelReferenceError;
  return translateServerText(error, locale);
}

export function VideoLibrary({
  videos,
  viewer,
}: {
  videos: LibraryCard[];
  viewer: Viewer;
}) {
  const t = useT().library;
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<LibraryCard | null>(null);
  const isCoach = viewer.role === "coach";
  const showCoach = !isCoach && new Set(videos.map((v) => v.coachId)).size > 1;
  const rows = useMemo(
    () => libraryRows(searchVideos(videos, query)),
    [videos, query],
  );
  const found = rows.reduce(
    (n, r) => (r.key === "new" ? n : n + r.videos.length),
    0,
  );

  return (
    <div className="space-y-8">
      {videos.length > 4 && (
        <div className="max-w-md">
          <label htmlFor="video-search" className="sr-only">
            {t.search}
          </label>
          <input
            id="video-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={showCoach ? t.searchWithCoach : t.searchPlain}
            className="field-input"
          />
        </div>
      )}
      {query && (
        <p className="text-sm text-muted" aria-live="polite">
          {t.found(found)}
        </p>
      )}
      {rows.length === 0 && query ? (
        <p className="rounded-2xl border border-border bg-surface p-6 text-center text-muted">
          {t.noMatch(query)}
        </p>
      ) : (
        rows.map((row) => (
          <Row
            key={row.key}
            title={rowTitle(row.title, t)}
            videos={row.videos}
            viewer={viewer}
            showCoach={showCoach}
            onEdit={setEditing}
          />
        ))
      )}
      {editing && (
        <EditDialog video={editing} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}

function Row({
  title,
  videos,
  viewer,
  showCoach,
  onEdit,
}: {
  title: string;
  videos: LibraryCard[];
  viewer: Viewer;
  showCoach: boolean;
  onEdit: (video: LibraryCard) => void;
}) {
  const t = useT().library;
  const track = useRef<HTMLUListElement>(null);
  const scroll = (direction: 1 | -1) =>
    track.current?.scrollBy({
      left: direction * track.current.clientWidth * 0.85,
      behavior: "smooth",
    });
  const headingId = `row-${title.replace(/\W+/g, "-").toLowerCase()}`;

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <h2 id={headingId} className="text-2xl sm:text-3xl">
          {title}{" "}
          <span className="text-base font-normal text-muted">
            ({videos.length})
          </span>
        </h2>
        {videos.length > 3 && (
          <div className="hidden gap-1 sm:flex">
            {([-1, 1] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => scroll(d)}
                aria-label={
                  d < 0 ? t.scrollBack(title) : t.scrollForward(title)
                }
                className="grid size-9 place-items-center rounded-full border border-border text-muted hover:border-accent hover:text-accent"
              >
                {d < 0 ? "‹" : "›"}
              </button>
            ))}
          </div>
        )}
      </div>
      <ul
        ref={track}
        className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto px-4 pb-2 [scrollbar-width:thin] sm:mx-0 sm:scroll-px-0 sm:px-0"
      >
        {videos.map((video) => (
          <li
            key={video.id}
            className="w-[72vw] max-w-72 shrink-0 snap-start sm:w-72"
          >
            <VideoCard
              video={video}
              viewer={viewer}
              showCoach={showCoach}
              onEdit={onEdit}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Thumbnail({ video }: { video: LibraryCard }) {
  const t = useT().library;
  const [failed, setFailed] = useState(false);
  const [automaticFallback, setAutomaticFallback] = useState(false);
  const duration = formatDuration(video.durationSeconds);
  const ready = video.status === "ready";
  const revision = video.thumbnailRevision ?? "automatic";
  const thumbnailQuery = new URLSearchParams({ revision });
  if (automaticFallback) thumbnailQuery.set("automatic", "1");
  return (
    <div className="relative aspect-video overflow-hidden bg-surface-raised">
      {ready && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element -- short-lived, access-checked link
        <img
          src={`/api/videos/${video.id}/thumbnail?${thumbnailQuery.toString()}`}
          alt=""
          loading="lazy"
          // An image that fails before the page is interactive never fires onError, so check on mount.
          ref={(img) => {
            if (img?.complete && img.naturalWidth === 0) setFailed(true);
          }}
          onError={() => {
            if (!automaticFallback) setAutomaticFallback(true);
            else setFailed(true);
          }}
          className="size-full object-cover transition-transform duration-300 group-hover:scale-105 motion-reduce:transition-none"
        />
      ) : (
        <div
          aria-hidden
          className="grid size-full place-items-center"
          style={{
            background:
              "radial-gradient(90% 80% at 80% 10%, rgba(200,241,53,0.18), transparent 60%), linear-gradient(160deg,#20241d,#0d0f0c)",
          }}
        >
          <svg
            viewBox="0 0 24 24"
            className="size-10 text-accent/60"
            fill="currentColor"
          >
            <path d="M8 5.5v13l11-6.5-11-6.5Z" />
          </svg>
        </div>
      )}
      {!ready && (
        <span className="absolute inset-x-0 bottom-0 bg-background/85 px-3 py-1.5 text-xs text-muted">
          {t.status[video.status]}
        </span>
      )}
      {ready && duration && (
        <span className="absolute bottom-2 right-2 rounded bg-background/85 px-1.5 py-0.5 text-xs font-semibold tabular-nums">
          {duration}
        </span>
      )}
      {video.visibility === "private" && (
        <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-background/85 px-2 py-0.5 text-xs">
          <svg
            aria-hidden
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            className="size-3"
          >
            <rect x="5" y="11" width="14" height="9" rx="2" />
            <path d="M8 11V8a4 4 0 0 1 8 0v3" />
          </svg>
          {t.private}
        </span>
      )}
    </div>
  );
}

function VideoCard({
  video,
  viewer,
  showCoach,
  onEdit,
}: {
  video: LibraryCard;
  viewer: Viewer;
  showCoach: boolean;
  onEdit: (video: LibraryCard) => void;
}) {
  const t = useT().library;
  const ready = video.status === "ready";
  const isOwner = video.coachId === viewer.id;
  const canManage = isOwner || viewer.role === "admin";
  const duration = formatDuration(video.durationSeconds);
  const meta = [
    showCoach && video.coachName,
    t.categories[video.category] ?? video.category,
    duration,
  ]
    .filter(Boolean)
    .join(" • ");

  return (
    <article className="group relative flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-surface transition-colors hover:border-accent/60">
      {ready ? (
        <Link href={`/library/${video.id}`} aria-label={t.watch(video.title)}>
          <Thumbnail key={`${video.id}:${video.thumbnailRevision ?? "automatic"}`} video={video} />
        </Link>
      ) : (
        <Thumbnail key={`${video.id}:${video.thumbnailRevision ?? "automatic"}`} video={video} />
      )}
      <div className="flex items-start gap-2 p-3">
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-semibold [font-family:var(--font-inter)] normal-case">
            {ready ? (
              <Link href={`/library/${video.id}`} className="hover:text-accent">
                {video.title}
              </Link>
            ) : (
              video.title
            )}
          </h3>
          <p className="mt-0.5 truncate text-sm text-muted">{meta}</p>
          {isOwner && (
            <p className="mt-1 text-xs text-muted">
              {video.visibility === "private" ? t.onlyYou : t.membersWhoJoinYou}
            </p>
          )}
        </div>
        {canManage && (
          <CardMenu video={video} isOwner={isOwner} canEdit={canManage} onEdit={onEdit} />
        )}
      </div>
    </article>
  );
}

function CardMenu({
  video,
  isOwner,
  canEdit,
  onEdit,
}: {
  video: LibraryCard;
  isOwner: boolean;
  canEdit: boolean;
  onEdit: (video: LibraryCard) => void;
}) {
  const t = useT().library;
  const locale = useLocale();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent) {
        if (e.key === "Escape") {
          setOpen(false);
          button.current?.focus();
        }
      } else if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  function run(task: () => Promise<{ error?: string }>) {
    setOpen(false);
    setError(null);
    start(async () => {
      const result = await task();
      if (result.error) setError(result.error);
      else router.refresh();
    });
  }

  const item =
    "block w-full px-4 py-2.5 text-left text-sm hover:bg-surface-raised";

  return (
    <div ref={box} className="relative shrink-0">
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t.options(video.title)}
        disabled={pending}
        onClick={() => setOpen((v) => !v)}
        className="-mr-1 grid size-8 place-items-center rounded-full text-muted hover:bg-surface-raised hover:text-foreground disabled:opacity-50"
      >
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          fill="currentColor"
          className="size-5"
        >
          <circle cx="12" cy="5" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="12" cy="19" r="1.8" />
        </svg>
      </button>
      {open && (
        <div
          role="menu"
          className="absolute bottom-full right-0 z-20 mb-1 w-52 overflow-hidden rounded-xl border border-border bg-surface py-1 shadow-xl"
        >
          {canEdit && (
            <button
              type="button"
              role="menuitem"
              className={item}
              onClick={() => {
                setOpen(false);
                onEdit(video);
              }}
            >
              {t.editDetails}
            </button>
          )}
          {isOwner && (
            <>
              <button
                type="button"
                role="menuitem"
                className={item}
                onClick={() =>
                  run(() =>
                    setVideoVisibility(
                      video.id,
                      video.visibility === "private" ? "members" : "private",
                    ),
                  )
                }
              >
                {video.visibility === "private"
                  ? t.showToMembers
                  : t.makePrivate}
              </button>
            </>
          )}
          <button
            type="button"
            role="menuitem"
            className={`${item} text-danger`}
            onClick={() => {
              if (!window.confirm(t.confirmDelete(video.title))) return;
              const form = new FormData();
              form.set("video_id", video.id);
              run(() => deleteVideo({}, form));
            }}
          >
            {t.delete}
          </button>
        </div>
      )}
      {error && (
        <p
          role="alert"
          className="absolute right-0 top-full z-10 mt-1 w-56 rounded-lg border border-danger bg-surface p-2 text-xs text-danger"
        >
          {videoLibraryDeleteErrorMessage(error, t, locale)}
        </p>
      )}
    </div>
  );
}

function EditDialog({
  video,
  onClose,
}: {
  video: LibraryCard;
  onClose: () => void;
}) {
  const t = useT().library;
  const locale = useLocale();
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [thumbnailMessage, setThumbnailMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const thumbnailInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  function saveThumbnail() {
    const thumbnail = thumbnailInput.current?.files?.[0];
    if (!thumbnail || thumbnail.size === 0) {
      setError("Choose a thumbnail file first.");
      return;
    }
    const descriptor = validateVideoThumbnailDescriptor({
      name: thumbnail.name,
      contentType: thumbnail.type,
      size: thumbnail.size,
    });
    if ("error" in descriptor) {
      setError(
        descriptor.error === "invalid-type"
          ? "Use a PNG, JPG or WebP thumbnail."
          : "Choose a thumbnail under 5 MB.",
      );
      return;
    }

    setError(null);
    setThumbnailMessage(null);
    start(async () => {
      let uploadId: string | null = null;
      try {
        const prepared = await prepareLibraryVideoThumbnail(video.id, "edit", {
          name: thumbnail.name,
          contentType: thumbnail.type,
          size: thumbnail.size,
        });
        if (!prepared.id || !prepared.path || !prepared.token)
          return setError(prepared.error ?? "We couldn't start that thumbnail upload.");
        uploadId = prepared.id;
        const { error: uploadError } = await createBrowserSupabase()
          .storage.from("video-thumbnails")
          .uploadToSignedUrl(prepared.path, prepared.token, thumbnail, {
            contentType: descriptor.contentType,
          });
        if (uploadError) {
          await cancelVideoThumbnailUpload(uploadId);
          return setError("We couldn't save that thumbnail. Please try again.");
        }
        const verified = await finishVideoThumbnailUpload(uploadId);
        if (verified.error) {
          await cancelVideoThumbnailUpload(uploadId);
          return setError(verified.error);
        }
        const saved = await setLibraryVideoThumbnail(video.id, uploadId);
        if (saved.error) {
          await cancelVideoThumbnailUpload(uploadId);
          return setError(saved.error);
        }
        setThumbnailMessage(t.thumbnailSaved);
        router.refresh();
        dialog.current?.close();
      } catch {
        if (uploadId) await cancelVideoThumbnailUpload(uploadId);
        setError("We couldn't save that thumbnail. Please try again.");
      }
    });
  }

  function removeThumbnail() {
    setError(null);
    setThumbnailMessage(null);
    start(async () => {
      const result = await setLibraryVideoThumbnail(video.id, null);
      if (result.error) return setError(result.error);
      setThumbnailMessage(t.thumbnailRemoved);
      router.refresh();
      dialog.current?.close();
    });
  }

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      aria-labelledby="edit-video-title"
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-2xl border border-border bg-surface p-0 text-foreground backdrop:bg-black/70"
    >
      <form
        className="space-y-4 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          setError(null);
          start(async () => {
            const result = await updateVideoDetails(video.id, {
              title: String(data.get("title") ?? ""),
              description: String(data.get("description") ?? ""),
              category: String(data.get("category") ?? ""),
              visibility: String(data.get("visibility") ?? ""),
            });
            if (result.error) return setError(result.error);
            dialog.current?.close();
            router.refresh();
          });
        }}
      >
        <h2 id="edit-video-title" className="text-3xl">
          {t.editTitle}
        </h2>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">{t.videoTitle}</span>
          <input
            name="title"
            defaultValue={video.title}
            maxLength={120}
            required
            className="field-input"
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">{t.description}</span>
          <textarea
            name="description"
            defaultValue={video.description}
            rows={3}
            maxLength={2000}
            className="field-input"
          />
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">{t.category}</span>
            <select
              name="category"
              defaultValue={video.category}
              className="field-input"
            >
              {VIDEO_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {t.categories[c] ?? c}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">{t.whoCanWatch}</span>
            <select
              name="visibility"
              defaultValue={video.visibility}
              className="field-input"
            >
              {Object.keys(VIDEO_VISIBILITY).map((value) => (
                <option key={value} value={value}>
                  {value === "members" ? t.membersWhoJoinMe : t.onlyMe}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="text-xs text-muted">{t.privateHint}</p>
        <div className="space-y-2 rounded-xl border border-border p-3">
          <div>
            <p className="text-sm font-medium">{t.thumbnailLabel}</p>
            <p className="text-xs text-muted">{t.thumbnailHint}</p>
          </div>
          {video.hasCustomThumbnail && (
            <p className="text-xs text-muted">{t.thumbnailCurrent}</p>
          )}
          <input
            ref={thumbnailInput}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            disabled={pending}
            className="field-input"
          />
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={saveThumbnail} disabled={pending} className="btn-secondary">
              {pending ? t.thumbnailWorking : t.thumbnailSave}
            </button>
            {video.hasCustomThumbnail && (
              <button type="button" onClick={removeThumbnail} disabled={pending} className="btn-secondary">
                {t.thumbnailRemove}
              </button>
            )}
          </div>
          {thumbnailMessage && <p role="status" className="text-sm text-success">{thumbnailMessage}</p>}
        </div>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {translateServerText(error, locale)}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            className="btn-secondary"
          >
            {t.cancel}
          </button>
          <button type="submit" disabled={pending} className="btn-primary">
            {pending ? t.saving : t.save}
          </button>
        </div>
      </form>
    </dialog>
  );
}
