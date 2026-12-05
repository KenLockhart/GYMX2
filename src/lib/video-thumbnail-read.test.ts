import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockCreateAdminClient, mockRows, mockFilters } = vi.hoisted(() => ({
  mockCreateAdminClient: vi.fn(),
  mockRows: new Map<string, unknown[]>(),
  mockFilters: new Map<string, Array<["eq" | "in", string, unknown]>>(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: mockCreateAdminClient,
}));

import {
  getActiveLibraryThumbnailRevisions,
  programArtworkRevision,
} from "./video-thumbnail-read";
import { makeVideoThumbnailPath } from "./video-thumbnail-shared";

const ownerId = "11111111-1111-4111-8111-111111111111";
const videoId = "22222222-2222-4222-8222-222222222222";
const uploadId = "33333333-3333-4333-8333-333333333333";
const path = makeVideoThumbnailPath(
  { kind: "library", ownerId, videoId },
  uploadId,
  "image/webp",
);

function upload(overrides: Record<string, unknown> = {}) {
  return {
    id: uploadId,
    owner_id: ownerId,
    scope: "library",
    library_video_id: videoId,
    community_post_id: null,
    community_video_uid: null,
    path,
    state: "active",
    content_type: "image/webp",
    expected_size: 2048,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockRows.clear();
  mockFilters.clear();
  mockCreateAdminClient.mockReturnValue({
    from: (table: string) => {
      const filters: Array<["eq" | "in", string, unknown]> = [];
      mockFilters.set(table, filters);
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.eq = (column: string, value: unknown) => {
        filters.push(["eq", column, value]);
        return builder;
      };
      builder.in = (column: string, value: unknown[]) => {
        filters.push(["in", column, value]);
        return builder;
      };
      builder.then = (
        resolve: (value: { data: unknown[]; error: null }) => unknown,
        reject?: (reason: unknown) => unknown,
      ) => {
        const data = (mockRows.get(table) ?? []).filter((row) => filters.every(([kind, column, value]) => {
          const rowValue = (row as Record<string, unknown>)[column];
          return kind === "eq"
            ? rowValue === value
            : Array.isArray(value) && value.includes(rowValue);
        }));
        return Promise.resolve({ data, error: null }).then(resolve, reject);
      };
      return builder;
    },
  });
});

describe("active Library thumbnail revisions", () => {
  it("returns only a digest for the active exact owner/video path", async () => {
    mockRows.set("videos", [{ id: videoId, coach_id: ownerId, thumbnail_path: path }]);
    mockRows.set("video_thumbnail_uploads", [upload()]);

    const result = await getActiveLibraryThumbnailRevisions([{ ownerId, videoId }]);

    expect(mockFilters.get("video_thumbnail_uploads")).toContainEqual(["eq", "state", "active"]);
    expect(result.get(videoId)).toBe(
      createHash("sha256").update(path).digest("hex").slice(0, 16),
    );
    expect(JSON.stringify([...result])).not.toContain(path);
  });

  it.each([
    ["foreign owner", { owner_id: "44444444-4444-4444-8444-444444444444" }],
    ["foreign video", { library_video_id: "55555555-5555-4555-8555-555555555555" }],
    ["retired upload", { state: "retired" }],
    ["forged path", { path: `${ownerId}/library/${videoId}/other.webp` }],
  ])("returns no revision for a %s registry row", async (_label, overrides) => {
    mockRows.set("videos", [{ id: videoId, coach_id: ownerId, thumbnail_path: path }]);
    mockRows.set("video_thumbnail_uploads", [upload(overrides)]);

    await expect(getActiveLibraryThumbnailRevisions([{ ownerId, videoId }]))
      .resolves.toEqual(new Map());
  });

  it("does not read private video rows that the viewer-scoped query did not return", async () => {
    await expect(getActiveLibraryThumbnailRevisions([])).resolves.toEqual(new Map());
    expect(mockCreateAdminClient).not.toHaveBeenCalled();
  });

  it("changes Program artwork identity when the canonical intro changes without a custom poster", () => {
    expect(programArtworkRevision(videoId, null)).not.toBe(
      programArtworkRevision("55555555-5555-4555-8555-555555555555", null),
    );
    expect(programArtworkRevision(videoId, "custom-revision-a")).not.toBe(
      programArtworkRevision(videoId, "custom-revision-b"),
    );
  });
});
