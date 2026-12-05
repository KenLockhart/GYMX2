import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { en } from "@/i18n/en";
import { es } from "@/i18n/es";
import { I18nProvider } from "@/i18n/client";
import {
  DAILY_CONTENT_VIDEO_DELETE_BLOCKED,
  DAILY_FUEL_VIDEO_DELETE_BLOCKED,
} from "@/lib/daily-content";

vi.mock("@/app/(app)/library/actions", () => ({
  deleteVideo: vi.fn(),
  prepareLibraryVideoThumbnail: vi.fn(),
  setLibraryVideoThumbnail: vi.fn(),
  setVideoVisibility: vi.fn(),
  updateVideoDetails: vi.fn(),
}));
vi.mock("@/app/(app)/video-thumbnails/actions", () => ({
  cancelVideoThumbnailUpload: vi.fn(),
  finishVideoThumbnailUpload: vi.fn(),
}));

import { VideoLibrary, videoLibraryDeleteErrorMessage } from "./video-library";

const libraryVideo = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  title: "Strength Basics",
  description: "",
  category: "Upper Body" as const,
  visibility: "members" as const,
  status: "ready" as const,
  durationSeconds: 300,
  createdAt: "2026-12-01T00:00:00Z",
  coachId: "22222222-2222-4222-8222-222222222222",
  coachName: "Coach Sage",
};

function renderLibrary(thumbnailRevision: string | null) {
  return renderToStaticMarkup(
    createElement(I18nProvider, {
      locale: "en",
      children: createElement(VideoLibrary, {
        videos: [{ ...libraryVideo, hasCustomThumbnail: Boolean(thumbnailRevision), thumbnailRevision }],
        viewer: { id: "11111111-1111-4111-8111-111111111111", role: "member" },
      }),
    }),
  );
}

describe("video library delete feedback", () => {
  it("maps the exact Daily Content reservation sentinel to localized copy", () => {
    expect(videoLibraryDeleteErrorMessage(
      DAILY_CONTENT_VIDEO_DELETE_BLOCKED,
      en.library,
      "en",
    )).toBe(en.library.dailyContentReferenceError);
    expect(videoLibraryDeleteErrorMessage(
      DAILY_CONTENT_VIDEO_DELETE_BLOCKED,
      es.library,
      "es",
    )).toBe(es.library.dailyContentReferenceError);
  });

  it("keeps the current Daily Fuel assignment message distinct", () => {
    expect(videoLibraryDeleteErrorMessage(
      DAILY_FUEL_VIDEO_DELETE_BLOCKED,
      en.library,
      "en",
    )).toBe(en.library.dailyFuelReferenceError);
  });
});

describe("video library thumbnail refresh", () => {
  it("changes only the opaque card request revision on replace and removal", () => {
    const first = renderLibrary("first-opaque-revision");
    const replacement = renderLibrary("second-opaque-revision");
    const removed = renderLibrary(null);
    const endpoint = `/api/videos/${libraryVideo.id}/thumbnail`;

    expect(first).toContain(`${endpoint}?revision=first-opaque-revision`);
    expect(replacement).toContain(`${endpoint}?revision=second-opaque-revision`);
    expect(removed).toContain(`${endpoint}?revision=automatic`);
    expect(first).not.toContain("video-thumbnails/");
    expect(replacement).not.toContain("video-thumbnails/");
  });
});
