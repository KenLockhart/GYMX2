import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  cancelAllMemberships: vi.fn(),
  cancelAllPlatformMemberships: vi.fn(),
  sendEmail: vi.fn(),
  accountDeletedEmail: vi.fn(() => ({ subject: "Deleted" })),
  deleteUser: vi.fn(async () => ({ error: null })),
  storageRemove: vi.fn<(bucket: string, paths: string[]) => Promise<{ data: never[]; error: null }>>(async () => ({ data: [], error: null })),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock("@/lib/membership-server", () => ({
  cancelAllMemberships: mocks.cancelAllMemberships,
}));
vi.mock("@/lib/platform-membership-server", () => ({
  cancelAllPlatformMemberships: mocks.cancelAllPlatformMemberships,
  isStripeConfigured: () => false,
}));
vi.mock("@/lib/stripe", () => ({
  getStripe: vi.fn(),
  isStripeConfigured: () => false,
}));
vi.mock("@/lib/email", () => ({ sendEmail: mocks.sendEmail }));
vi.mock("@/lib/email-templates", () => ({
  accountDeletedEmail: mocks.accountDeletedEmail,
}));
vi.mock("@/lib/supabase/env", () => ({
  getSiteUrl: () => "http://localhost",
  getSupabaseEnv: () => ({
    url: "http://127.0.0.1:59999",
    publishableKey: "synthetic-key",
  }),
}));
vi.mock("@/lib/stream", async () => {
  const actual = await vi.importActual<typeof import("@/lib/stream")>(
    "@/lib/stream",
  );
  return { ...actual, isStreamConfigured: () => true };
});

import { deleteAccount } from "./account-deletion";

const userId = "11111111-1111-4111-8111-111111111111";
const fetchMock = vi.fn<typeof fetch>();
let videoRows: { cloudflare_uid: string }[] = [];
let postVideoRows: { video_uid: string }[] = [];
let thumbnailRows: Record<string, unknown>[] = [];
let programBillingCount = 0;
let programBillingError: { message: string } | null = null;
let ownedPaidProgramCount = 0;

function adminClient() {
  return {
    storage: {
      from: (bucket: string) => ({
        list: async () => ({ data: [], error: null }),
        remove: async (paths: string[]) => {
          mocks.storageRemove(bucket, paths);
          return { data: [], error: null };
        },
      }),
    },
    from(table: string) {
      return {
        select(selection: string) {
          const query = {
            eq() {
              return query;
            },
            not() {
              return query;
            },
            in() {
              return query;
            },
            order() {
              return query;
            },
            range() {
              return query;
            },
            or() {
              return query;
            },
            maybeSingle: vi.fn(async () => ({ data: null, error: null })),
            then(
              resolve: (value: { data: unknown[]; count: number | null; error: { message: string } | null }) => unknown,
              reject: (reason: unknown) => unknown,
            ) {
              let data: unknown[] = [];
              let count: number | null = null;
              if (table === "videos") data = videoRows;
              if (table === "video_thumbnail_uploads") data = thumbnailRows;
              if (table === "post_media" && selection.startsWith("video_uid"))
                data = postVideoRows;
              if (table === "program_checkout_attempts") count = programBillingCount;
              if (table === "programs") count = ownedPaidProgramCount;
              return Promise.resolve({ data, count, error: programBillingError }).then(resolve, reject);
            },
          };
          return query;
        },
      };
    },
    auth: { admin: { deleteUser: mocks.deleteUser } },
  };
}

describe("account cleanup VOD ownership", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "test-account");
    vi.stubEnv("CLOUDFLARE_STREAM_TOKEN", "test-token");
    vi.stubEnv("CLOUDFLARE_STREAM_CUSTOMER_CODE", "test-customer");
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
    videoRows = [];
    postVideoRows = [];
    thumbnailRows = [];
    programBillingCount = 0;
    programBillingError = null;
    ownedPaidProgramCount = 0;
    mocks.createAdminClient.mockImplementation(adminClient);
    mocks.cancelAllMemberships.mockResolvedValue(undefined);
    mocks.cancelAllPlatformMemberships.mockResolvedValue(undefined);
    mocks.sendEmail.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each(["platform", "coach"])("preserves Auth and files if %s billing cannot be stopped", async (which) => {
    (which === "platform" ? mocks.cancelAllPlatformMemberships : mocks.cancelAllMemberships)
      .mockRejectedValueOnce(new Error("provider unavailable"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await deleteAccount({ id: userId, email: "test@example.test", name: "Test" })).toBe(false);
    expect(mocks.deleteUser).not.toHaveBeenCalled();
    expect(mocks.storageRemove).not.toHaveBeenCalled();
  });

  it("does not delete a foreign UID found in the account's video rows", async () => {
    videoRows = [{ cloudflare_uid: "synthetic-video-uid" }];
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ result: { creator: "22222222-2222-4222-8222-222222222222" } }),
      ),
    );
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(
      deleteAccount({ id: userId, email: "test@example.test", name: "Test" }),
    ).resolves.toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]?.method).not.toBe("DELETE");
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("does not delete a foreign UID forged into the account's post media", async () => {
    postVideoRows = [{ video_uid: "synthetic-forged-post-video-uid" }];
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ result: { creator: "22222222-2222-4222-8222-222222222222" } }),
      ),
    );
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(
      deleteAccount({ id: userId, email: "test@example.test", name: "Test" }),
    ).resolves.toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      "/stream/synthetic-forged-post-video-uid",
    );
    expect(fetchMock.mock.calls[0][1]?.method).not.toBe("DELETE");
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("checks the account being deleted as the expected creator before provider deletion", async () => {
    videoRows = [{ cloudflare_uid: "synthetic-video-uid" }];
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ result: { creator: userId } })),
      )
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));

    await expect(
      deleteAccount({ id: userId, email: "test@example.test", name: "Test" }),
    ).resolves.toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1]?.method).not.toBe("DELETE");
    expect(fetchMock.mock.calls[1][1]?.method).toBe("DELETE");
  });

  it("removes only exact registry-backed thumbnail objects owned by the account after retention checks", async () => {
    const videoId = "22222222-2222-4222-8222-222222222222";
    const uploadId = "33333333-3333-4333-8333-333333333333";
    thumbnailRows = [
      {
        id: uploadId,
        owner_id: userId,
        scope: "library",
        library_video_id: videoId,
        community_post_id: null,
        community_video_uid: null,
        path: `${userId}/library/${videoId}/${uploadId}.jpg`,
        state: "active",
        content_type: "image/jpeg",
        expected_size: 100,
      },
      {
        id: "44444444-4444-4444-8444-444444444444",
        owner_id: userId,
        scope: "library",
        library_video_id: videoId,
        community_post_id: null,
        community_video_uid: null,
        path: `22222222-2222-4222-8222-222222222222/library/${videoId}/${uploadId}.jpg`,
        state: "active",
        content_type: "image/jpeg",
        expected_size: 100,
      },
    ];

    await expect(
      deleteAccount({ id: userId, email: "test@example.test", name: "Test" }),
    ).resolves.toBe(true);

    expect(mocks.storageRemove).toHaveBeenCalledTimes(1);
    expect(mocks.storageRemove).toHaveBeenCalledWith("video-thumbnails", [
      `${userId}/library/${videoId}/${uploadId}.jpg`,
    ]);
  });

  it("stops before any cleanup when the account has Program billing history", async () => {
    programBillingCount = 1;

    await expect(
      deleteAccount({ id: userId, email: "test@example.test", name: "Test" }),
    ).resolves.toBe(false);

    expect(mocks.cancelAllPlatformMemberships).not.toHaveBeenCalled();
    expect(mocks.cancelAllMemberships).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.deleteUser).not.toHaveBeenCalled();
    expect(mocks.storageRemove).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("fails closed before cleanup if Program billing history cannot be checked", async () => {
    programBillingError = { message: "synthetic database failure" };

    await expect(
      deleteAccount({ id: userId, email: "test@example.test", name: "Test" }),
    ).resolves.toBe(false);

    expect(mocks.cancelAllPlatformMemberships).not.toHaveBeenCalled();
    expect(mocks.cancelAllMemberships).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.deleteUser).not.toHaveBeenCalled();
    expect(mocks.storageRemove).not.toHaveBeenCalled();
  });

  it("stops account cleanup when an owned paid Program still contains private content", async () => {
    ownedPaidProgramCount = 1;

    await expect(
      deleteAccount({ id: userId, email: "test@example.test", name: "Test" }),
    ).resolves.toBe(false);

    expect(mocks.cancelAllPlatformMemberships).not.toHaveBeenCalled();
    expect(mocks.cancelAllMemberships).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.deleteUser).not.toHaveBeenCalled();
  });
});
