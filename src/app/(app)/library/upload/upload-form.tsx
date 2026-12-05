"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Field } from "@/components/form-parts";
import { prepareLibraryVideoThumbnail } from "@/app/(app)/library/actions";
import { cancelVideoThumbnailUpload, finishVideoThumbnailUpload } from "@/app/(app)/video-thumbnails/actions";
import { useLocale, useT } from "@/i18n/client";
import { translateServerText } from "@/i18n/server-text";
import { VIDEO_CATEGORIES } from "@/lib/video-library";
import { createBrowserSupabase } from "@/lib/supabase/client";
import { validateVideoThumbnailDescriptor } from "@/lib/video-thumbnail-shared";
import { videoSchema } from "@/lib/validation";

// Cloudflare needs chunks in multiples of 256 KiB, and recommends about 50 MB.
const CHUNK_BYTES = 50 * 1024 * 1024;

export function UploadForm({
  returnTo = "/library",
  dailyContentUpload = false,
  paidProgramId = null,
  programVideoUpload = false,
}: {
  returnTo?: string;
  dailyContentUpload?: boolean;
  paidProgramId?: string | null;
  programVideoUpload?: boolean;
}) {
  const t = useT().library;
  const locale = useLocale();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const uploading = progress !== null;

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const file = formData.get("file");
    const thumbnail = formData.get("thumbnail");

    const parsed = videoSchema.safeParse({
      title: formData.get("title"),
      description: formData.get("description"),
      category: programVideoUpload ? "Program Videos" : formData.get("category"),
      visibility: formData.get("visibility"),
    });
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    if (!(file instanceof File) || file.size === 0)
      return setError(t.chooseFile);

    setError(null);
    setProgress(0);

    const videoId = crypto.randomUUID();
    let thumbnailUploadId: string | null = null;
    try {
      if (thumbnail instanceof File && thumbnail.size > 0) {
        const descriptor = validateVideoThumbnailDescriptor({
          name: thumbnail.name,
          contentType: thumbnail.type,
          size: thumbnail.size,
        });
        if ("error" in descriptor) {
          setProgress(null);
          setError(
            descriptor.error === "invalid-type"
              ? "Use a PNG, JPG or WebP thumbnail."
              : "Choose a thumbnail under 5 MB.",
          );
          return;
        }

        const prepared = await prepareLibraryVideoThumbnail(
          videoId,
          "create",
          { name: thumbnail.name, contentType: thumbnail.type, size: thumbnail.size },
        );
        if (!prepared.id || !prepared.path || !prepared.token) {
          setProgress(null);
          setError(prepared.error ?? "We couldn't start that thumbnail upload.");
          return;
        }
        thumbnailUploadId = prepared.id;
        const { error: uploadError } = await createBrowserSupabase()
          .storage.from("video-thumbnails")
          .uploadToSignedUrl(prepared.path, prepared.token, thumbnail, {
            contentType: descriptor.contentType,
          });
        if (uploadError) {
          await cancelVideoThumbnailUpload(thumbnailUploadId);
          setProgress(null);
          setError("We couldn't save that thumbnail. Please try again.");
          return;
        }
        const verified = await finishVideoThumbnailUpload(thumbnailUploadId);
        if (verified.error) {
          await cancelVideoThumbnailUpload(thumbnailUploadId);
          setProgress(null);
          setError(verified.error);
          return;
        }
      }

      const { Upload } = await import("tus-js-client");
      new Upload(file, {
        endpoint: paidProgramId
          ? `/api/videos/upload?programId=${encodeURIComponent(paidProgramId)}`
          : dailyContentUpload
            ? `/api/videos/upload?returnTo=${encodeURIComponent(returnTo)}`
            : "/api/videos/upload",
        chunkSize: CHUNK_BYTES,
        retryDelays: [0, 3000, 5000, 10000, 20000],
        metadata: {
          title: parsed.data.title,
          description: parsed.data.description,
          category: parsed.data.category,
          visibility: parsed.data.visibility,
          video_id: videoId,
          ...(thumbnailUploadId ? { thumbnail_upload_id: thumbnailUploadId } : {}),
        },
        onProgress: (sent, total) =>
          setProgress(Math.round((sent / total) * 100)),
        onError: () => {
          setProgress(null);
          if (thumbnailUploadId) void cancelVideoThumbnailUpload(thumbnailUploadId);
          setError(t.uploadStopped);
        },
        onSuccess: () => {
          router.push(returnTo);
          router.refresh();
        },
      }).start();
    } catch {
      if (thumbnailUploadId) await cancelVideoThumbnailUpload(thumbnailUploadId);
      setProgress(null);
      setError("We couldn't start that thumbnail upload.");
    }
  }

  return (
    <form onSubmit={handleSubmit} className="max-w-xl space-y-4">
      <Field
        label={t.videoTitle}
        name="title"
        maxLength={120}
        required
        disabled={uploading}
      />
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">{t.description}</span>
        <textarea
          name="description"
          rows={3}
          maxLength={2000}
          disabled={uploading}
          className="field-input"
        />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        {programVideoUpload ? (
          <input type="hidden" name="category" value="Program Videos" />
        ) : (
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">{t.category}</span>
            <select
              name="category"
              defaultValue="Other"
              disabled={uploading}
              className="field-input"
            >
              {VIDEO_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {t.categories[category] ?? category}
                </option>
              ))}
            </select>
          </label>
        )}
        {dailyContentUpload || paidProgramId || programVideoUpload ? (
          <input type="hidden" name="visibility" value="private" />
        ) : (
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">{t.whoCanWatch}</span>
            <select
              name="visibility"
              defaultValue="members"
              disabled={uploading}
              className="field-input"
            >
              <option value="members">{t.membersWhoJoinMe}</option>
              <option value="private">{t.onlyMe}</option>
            </select>
          </label>
        )}
      </div>
      <Field
        label={t.file}
        name="file"
        type="file"
        accept="video/*"
        hint={t.fileHint}
        required
        disabled={uploading}
      />
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">
          {t.thumbnailLabel} <span className="text-muted">({t.thumbnailOptional})</span>
        </span>
        <input
          name="thumbnail"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={uploading}
          className="field-input"
        />
        <span className="block text-xs text-muted">{t.thumbnailHint}</span>
      </label>

      {error && (
        <p role="alert" className="text-sm text-danger">
          {translateServerText(error, locale)}
        </p>
      )}
      {uploading && (
        <div className="space-y-1.5" role="status">
          <p className="text-sm">{t.uploadingProgress(progress)}</p>
          <div className="h-2 overflow-hidden rounded bg-surface-raised">
            <div
              className="h-full bg-accent"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      )}

      <button type="submit" disabled={uploading} className="btn-primary">
        {uploading ? t.uploading : t.submit}
      </button>
    </form>
  );
}
