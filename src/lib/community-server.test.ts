import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  getPlayerUrl: vi.fn(),
  getVideoState: vi.fn(),
  getActiveVideoThumbnailUrl: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock("@/lib/stream", () => ({
  getPlayerUrl: mocks.getPlayerUrl,
  getVideoState: mocks.getVideoState,
}));
vi.mock("@/lib/video-thumbnail-read", () => ({
  getActiveVideoThumbnailUrl: mocks.getActiveVideoThumbnailUrl,
}));

import { toPostDTOs, type PostRow } from "./community-server";

const OWNER = "11111111-1111-4111-8111-111111111111";
const VIEWER = "22222222-2222-4222-8222-222222222222";
const POST = "33333333-3333-4333-8333-333333333333";
const VIDEO_UID = "aabbccddeeff00112233445566778899";
const THUMBNAIL_PATH = `${OWNER}/community/${POST}/${VIDEO_UID}/opaque.webp`;

const post: PostRow = {
  id: POST,
  author_id: OWNER,
  kind: "workout",
  body: "Video post",
  audience: "everyone",
  coach_id: null,
  pillar: null,
  like_count: 0,
  comment_count: 0,
  created_at: "2026-12-05T12:00:00.000Z",
  edited_at: null,
};

function queryFor(data: unknown[]) {
  const result = { data, error: null };
  const query: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "order"]) query[method] = () => query;
  query.then = (resolve: (value: typeof result) => unknown, reject?: (reason: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return query;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createClient.mockResolvedValue({
    from: (table: string) => queryFor(table === "post_media" ? [{
      post_id: POST,
      kind: "video",
      path: null,
      video_uid: VIDEO_UID,
      thumbnail_path: THUMBNAIL_PATH,
      position: 0,
      width: null,
      height: null,
    }] : []),
  });
  mocks.createAdminClient.mockReturnValue({
    from: (table: string) => queryFor(table === "profiles" ? [{
      id: OWNER,
      display_name: "Member",
      role: "member",
    }] : []),
    storage: { from: vi.fn(() => ({ createSignedUrls: vi.fn().mockResolvedValue({ data: [] }) })) },
  });
  mocks.getVideoState.mockResolvedValue({ status: "ready" });
  mocks.getPlayerUrl.mockResolvedValue("https://stream.example.test/signed-player");
  mocks.getActiveVideoThumbnailUrl.mockRejectedValue(new Error("private storage unavailable"));
});

describe("Community post video playback", () => {
  it("keeps the authorized signed player when custom thumbnail signing fails", async () => {
    const [dto] = await toPostDTOs([post], VIEWER);

    expect(mocks.getPlayerUrl).toHaveBeenCalledWith(VIDEO_UID);
    expect(mocks.getActiveVideoThumbnailUrl).toHaveBeenCalledWith({
      scope: { kind: "community", ownerId: OWNER, postId: POST, videoUid: VIDEO_UID },
      path: THUMBNAIL_PATH,
    });
    expect(dto.video).toEqual({
      status: "ready",
      url: "https://stream.example.test/signed-player",
      thumbnailUrl: null,
    });
  });
});
