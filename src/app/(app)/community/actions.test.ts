import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  requireAccount: vi.fn(),
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  revalidatePath: vi.fn(),
  after: vi.fn(),
  removeCommunityVideoThumbnail: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("@/lib/auth", () => ({ requireAccount: mocks.requireAccount }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock("@/lib/video-thumbnail-cleanup", () => ({
  removeCommunityVideoThumbnail: mocks.removeCommunityVideoThumbnail,
}));

import { deletePost } from "./actions";

const authorId = "11111111-1111-4111-8111-111111111111";
const postId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const storedUid = "synthetic-video-uid";
const fetchMock = vi.fn<typeof fetch>();
let thumbnailPath: string | null = null;
let retentionReadError: { message: string } | null = null;

function userClient() {
  return {
    from(table: string) {
      if (table === "post_media") {
        return {
          select: () => ({
            eq: () => ({
              eq: async () => ({
                data: [{ path: null, video_uid: storedUid, thumbnail_path: thumbnailPath }],
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "posts") {
        return {
          delete: () => ({
            eq: () => ({
              eq: () => ({
                select: async () => ({ data: [{ id: postId }], error: null }),
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  };
}

describe("community post VOD deletion ownership", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    thumbnailPath = null;
    retentionReadError = null;
    vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "test-account");
    vi.stubEnv("CLOUDFLARE_STREAM_TOKEN", "test-token");
    vi.stubEnv("CLOUDFLARE_STREAM_CUSTOMER_CODE", "test-customer");
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
    mocks.requireAccount.mockResolvedValue({ profile: { id: authorId } });
    mocks.createClient.mockResolvedValue(userClient());
    const videoQuery: Record<string, unknown> = {};
    videoQuery.select = () => videoQuery;
    videoQuery.eq = () => videoQuery;
    videoQuery.maybeSingle = async () => ({ data: null, error: retentionReadError });
    mocks.createAdminClient.mockReturnValue({
      from: (table: string) => {
        if (table !== "videos") throw new Error(`Unexpected admin table ${table}`);
        return videoQuery;
      },
      storage: { from: () => ({ remove: vi.fn() }) },
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("does not delete a foreign provider UID stored on the author's post", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ result: { creator: "22222222-2222-4222-8222-222222222222" } }),
      ),
    );

    await expect(deletePost(postId)).resolves.toEqual({});

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]?.method).not.toBe("DELETE");
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("deletes a post video only when Cloudflare confirms the post author's creator ID", async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ result: { creator: authorId } })),
      )
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));

    await expect(deletePost(postId)).resolves.toEqual({});

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1]?.method).not.toBe("DELETE");
    expect(fetchMock.mock.calls[1][1]?.method).toBe("DELETE");
  });

  it("does not contact Cloudflare when the video retention lookup fails", async () => {
    retentionReadError = { message: "database unavailable" };
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(deletePost(postId)).resolves.toEqual({});

    expect(fetchMock).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("cleans a custom private poster only after the exact author's post is deleted", async () => {
    thumbnailPath = `${authorId}/community/${postId}/${storedUid}/${"33333333-3333-4333-8333-333333333333"}.webp`;
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ result: { creator: "22222222-2222-4222-8222-222222222222" } })),
    );

    await expect(deletePost(postId)).resolves.toEqual({});

    expect(mocks.removeCommunityVideoThumbnail).toHaveBeenCalledWith(
      authorId,
      postId,
      storedUid,
      thumbnailPath,
    );
  });
});
