import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  requireAccount: vi.fn(),
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
  createVideoThumbnailUpload: vi.fn(),
  getVideoThumbnailUpload: vi.fn(),
  retireAndRemove: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/auth", () => ({ requireAccount: mocks.requireAccount }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/video-thumbnail-storage", () => ({
  createVideoThumbnailUpload: mocks.createVideoThumbnailUpload,
  getVideoThumbnailUpload: mocks.getVideoThumbnailUpload,
  retireAndRemoveVideoThumbnailUpload: mocks.retireAndRemove,
}));
vi.mock("@/lib/video-thumbnail-cleanup", () => ({ removeLibraryVideoThumbnail: vi.fn() }));
vi.mock("@/lib/stream", () => ({ deleteVideo: vi.fn(), isStreamConfigured: vi.fn() }));

import { prepareLibraryVideoThumbnail, setLibraryVideoThumbnail } from "./actions";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const OWNER = "22222222-2222-4222-8222-222222222222";
const VIDEO = "33333333-3333-4333-8333-333333333333";
const UPLOAD = "44444444-4444-4444-8444-444444444444";
const OLD_PATH = `${OWNER}/library/${VIDEO}/55555555-5555-4555-8555-555555555555.jpg`;
const NEW_PATH = `${OWNER}/library/${VIDEO}/${UPLOAD}.webp`;

let videoReads: unknown[];
let rpcCalls: unknown[][];

function adminClient() {
  return {
    from(table: string) {
      if (table === "videos") {
        return {
          select: () => {
            const query = {
              eq: () => query,
              maybeSingle: async () => ({ data: videoReads.shift() ?? null, error: null }),
            };
            return query;
          },
        };
      }
      if (table === "video_thumbnail_uploads") {
        const query = {
          eq: () => query,
          maybeSingle: async () => ({ data: null, error: null }),
        };
        return { select: () => query };
      }
      throw new Error(`Unexpected table ${table}`);
    },
    rpc: async (...args: unknown[]) => {
      rpcCalls.push(args);
      return { data: OLD_PATH, error: null };
    },
  };
}

describe("Library thumbnail edits preserve Admin capability and canonical ownership", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    videoReads = [];
    rpcCalls = [];
    mocks.requireAccount.mockResolvedValue({ profile: { id: ADMIN, role: "admin" } });
    mocks.createAdminClient.mockReturnValue(adminClient());
    mocks.createClient.mockResolvedValue({});
    mocks.createVideoThumbnailUpload.mockResolvedValue({ id: UPLOAD, path: NEW_PATH, token: "synthetic-token" });
    mocks.getVideoThumbnailUpload.mockResolvedValue({
      id: UPLOAD,
      owner_id: OWNER,
      scope: "library",
      library_video_id: VIDEO,
      community_post_id: null,
      community_video_uid: null,
      path: NEW_PATH,
      state: "verified",
      content_type: "image/webp",
      expected_size: 1024,
    });
  });

  it("lets Admin prepare an existing other-coach video using the stored owner binding", async () => {
    videoReads = [{ id: VIDEO, coach_id: OWNER }];

    await expect(prepareLibraryVideoThumbnail(VIDEO, "edit", {
      name: "poster.webp",
      contentType: "image/webp",
      size: 1024,
    })).resolves.toEqual({ id: UPLOAD, path: NEW_PATH, token: "synthetic-token" });

    expect(mocks.createVideoThumbnailUpload).toHaveBeenCalledWith({
      ownerId: OWNER,
      scope: { kind: "library", ownerId: OWNER, videoId: VIDEO },
      descriptor: { contentType: "image/webp", size: 1024 },
    });
  });

  it("uses the canonical owner in the atomic replace RPC when Admin edits another coach's video", async () => {
    videoReads = [
      { id: VIDEO, coach_id: OWNER, thumbnail_path: OLD_PATH },
      { thumbnail_path: NEW_PATH },
    ];

    await expect(setLibraryVideoThumbnail(VIDEO, UPLOAD)).resolves.toEqual({});

    expect(mocks.getVideoThumbnailUpload).toHaveBeenCalledWith(OWNER, UPLOAD);
    expect(rpcCalls[0]).toEqual([
      "set_library_video_thumbnail",
      { target_owner_id: OWNER, target_video_id: VIDEO, target_upload_id: UPLOAD },
    ]);
  });

  it("keeps another coach's video unavailable to a non-admin uploader", async () => {
    mocks.requireAccount.mockResolvedValue({ profile: { id: ADMIN, role: "coach" } });
    videoReads = [{ id: VIDEO, coach_id: OWNER }];

    await expect(prepareLibraryVideoThumbnail(VIDEO, "edit", {
      name: "poster.webp",
      contentType: "image/webp",
      size: 1024,
    })).resolves.toHaveProperty("error");
    expect(mocks.createVideoThumbnailUpload).not.toHaveBeenCalled();
  });
});
