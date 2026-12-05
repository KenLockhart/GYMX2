import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  requireAccount: vi.fn(),
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  revalidatePath: vi.fn(),
  after: vi.fn(),
  getVideoCreator: vi.fn(),
  getVideoThumbnailUpload: vi.fn(),
  activeVideoThumbnailFor: vi.fn(),
  retireAndRemove: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("@/lib/auth", () => ({ requireAccount: mocks.requireAccount }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock("@/lib/stream", () => ({ getVideoCreator: mocks.getVideoCreator, deleteVideo: vi.fn() }));
vi.mock("@/lib/video-thumbnail-storage", () => ({
  getVideoThumbnailUpload: mocks.getVideoThumbnailUpload,
  activeVideoThumbnailFor: mocks.activeVideoThumbnailFor,
  retireAndRemoveVideoThumbnailUpload: mocks.retireAndRemove,
}));
vi.mock("@/lib/video-thumbnail-cleanup", () => ({ removeCommunityVideoThumbnail: vi.fn() }));

import { createPost } from "./actions";

const OWNER = "11111111-1111-4111-8111-111111111111";
const POST = "22222222-2222-4222-8222-222222222222";
const UPLOAD = "33333333-3333-4333-8333-333333333333";
const OTHER_UPLOAD = "44444444-4444-4444-8444-444444444444";
const UID = "aabbccddeeff00112233445566778899";
const PATH = `${OWNER}/community/${POST}/${UID}/${UPLOAD}.webp`;

let uploadStates: ("verified" | "active")[] = [];
let mediaResult: { data: unknown; error: unknown } = { data: null, error: null };
let activationResult: { data: unknown; error: unknown } = { data: true, error: null };
let compensationResult: { data: unknown; error: unknown } = { data: true, error: null };
let postsInserted: Record<string, unknown>[];
let rpcCalls: { name: string; args: Record<string, unknown> }[];

function userClient() {
  return {
    from(table: string) {
      if (table !== "posts") throw new Error(`Unexpected user table ${table}`);
      return {
        select: () => ({
          eq: () => ({ gte: async () => ({ count: 0, error: null }) }),
        }),
        insert: (row: Record<string, unknown>) => {
          postsInserted.push(row);
          return { select: () => ({ single: async () => ({ data: { id: POST }, error: null }) }) };
        },
      };
    },
  };
}

function adminClient() {
  return {
    from(table: string) {
      if (table === "posts")
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) };
      if (table === "post_media") {
        const query = {
          eq: () => query,
          maybeSingle: async () => mediaResult,
        };
        return {
          select: () => query,
        };
      }
      if (table === "video_thumbnail_uploads") {
        let requestedPath = "";
        const query = {
          eq: (column: string, value: string) => {
            if (column === "path") requestedPath = value;
            return query;
          },
          maybeSingle: async () => ({
            data: { id: requestedPath === PATH ? UPLOAD : OTHER_UPLOAD },
            error: null,
          }),
        };
        return {
          select: () => query,
        };
      }
      throw new Error(`Unexpected admin table ${table}`);
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      return name === "activate_community_video_thumbnail" ? activationResult : compensationResult;
    },
  };
}

function input(uploadId = UPLOAD) {
  return {
    kind: "workout",
    body: "Video post",
    audience: "everyone",
    coachId: null,
    photos: [],
    videoUid: UID,
    videoPostId: POST,
    videoThumbnailUploadId: uploadId,
    progressPhotoId: null,
  };
}

describe("Community thumbnail attachment commit proof", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    uploadStates = ["verified", "active"];
    mediaResult = { data: null, error: null };
    activationResult = { data: true, error: null };
    compensationResult = { data: true, error: null };
    postsInserted = [];
    rpcCalls = [];
    mocks.requireAccount.mockResolvedValue({ profile: { id: OWNER, role: "member", display_name: "Member" } });
    mocks.createClient.mockResolvedValue(userClient());
    mocks.createAdminClient.mockReturnValue(adminClient());
    mocks.getVideoCreator.mockResolvedValue(OWNER);
    mocks.getVideoThumbnailUpload.mockImplementation(async () => ({
      id: UPLOAD,
      owner_id: OWNER,
      scope: "community",
      library_video_id: null,
      community_post_id: POST,
      community_video_uid: UID,
      path: PATH,
      state: uploadStates.shift() ?? "verified",
      content_type: "image/webp",
      expected_size: 1500,
    }));
    mocks.activeVideoThumbnailFor.mockImplementation(async ({ uploadId, path }: { uploadId: string; path: string }) =>
      path && (uploadId === UPLOAD || uploadId === OTHER_UPLOAD) ? { id: uploadId, path, state: "active" } : null,
    );
    mocks.retireAndRemove.mockResolvedValue(true);
  });

  it("uses one atomic server mutation and verifies the exact media reference", async () => {
    uploadStates = ["verified", "active"];
    mediaResult = { data: { post_id: POST, kind: "video", video_uid: UID, thumbnail_path: PATH }, error: null };

    await expect(createPost(input())).resolves.toEqual({ id: POST });
    expect(postsInserted).toEqual([expect.objectContaining({ id: POST, author_id: OWNER })]);
    expect(rpcCalls[0]).toEqual({
      name: "activate_community_video_thumbnail",
      args: {
        target_owner_id: OWNER,
        target_post_id: POST,
        target_video_uid: UID,
        target_upload_id: UPLOAD,
      },
    });
    expect(mocks.retireAndRemove).not.toHaveBeenCalled();
  });

  it("rejects a replay after the exact upload is already active", async () => {
    uploadStates = ["active"];

    await expect(createPost(input())).resolves.toHaveProperty("error");

    expect(postsInserted).toEqual([]);
    expect(rpcCalls).toEqual([]);
    expect(mocks.retireAndRemove).not.toHaveBeenCalled();
  });

  it("rejects a registered thumbnail bound to another post before creating a post", async () => {
    mocks.getVideoThumbnailUpload.mockResolvedValueOnce({
      id: UPLOAD,
      owner_id: OWNER,
      scope: "community",
      library_video_id: null,
      community_post_id: "55555555-5555-4555-8555-555555555555",
      community_video_uid: UID,
      path: PATH,
      state: "verified",
      content_type: "image/webp",
      expected_size: 1500,
    });

    await expect(createPost(input())).resolves.toHaveProperty("error");
    expect(postsInserted).toEqual([]);
    expect(rpcCalls).toEqual([]);
  });

  it("treats a lost RPC response as committed only when the exact active registry path is attached", async () => {
    uploadStates = ["verified", "active"];
    activationResult = { data: null, error: { message: "connection lost" } };
    mediaResult = { data: { post_id: POST, kind: "video", video_uid: UID, thumbnail_path: PATH }, error: null };

    await expect(createPost(input())).resolves.toEqual({ id: POST });
    expect(mocks.activeVideoThumbnailFor).toHaveBeenCalledWith({
      scope: { kind: "community", ownerId: OWNER, postId: POST, videoUid: UID },
      uploadId: UPLOAD,
      path: PATH,
    });
  });

  it("does not compensate or remove an object after an ambiguous write and unreadable reference", async () => {
    uploadStates = ["verified", "verified"];
    activationResult = { data: null, error: { message: "connection lost" } };
    mediaResult = { data: null, error: { message: "read failed" } };

    await expect(createPost(input())).resolves.toHaveProperty("error");
    expect(rpcCalls.map((call) => call.name)).toEqual(["activate_community_video_thumbnail"]);
    expect(mocks.retireAndRemove).not.toHaveBeenCalled();
  });

  it("preserves a concurrent exact active attachment and retires only its losing verified candidate", async () => {
    uploadStates = ["verified", "verified"];
    activationResult = { data: null, error: { code: "23505", message: "already attached" } };
    mediaResult = {
      data: {
        post_id: POST,
        kind: "video",
        video_uid: UID,
        thumbnail_path: `${OWNER}/community/${POST}/${UID}/${OTHER_UPLOAD}.jpg`,
      },
      error: null,
    };

    await expect(createPost(input())).resolves.toEqual({ id: POST });
    expect(mocks.retireAndRemove).toHaveBeenCalledWith(OWNER, UPLOAD);
  });

  it("does not retire an upload when compensating deletion cannot be confirmed", async () => {
    uploadStates = ["verified", "verified"];
    activationResult = { data: null, error: { code: "23514", message: "rejected" } };
    compensationResult = { data: false, error: null };

    await expect(createPost(input())).resolves.toHaveProperty("error");
    expect(rpcCalls.map((call) => call.name)).toEqual([
      "activate_community_video_thumbnail",
      "delete_unattached_community_thumbnail_post",
    ]);
    expect(mocks.retireAndRemove).not.toHaveBeenCalled();
  });
});
