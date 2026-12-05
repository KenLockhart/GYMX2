import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  getCurrentAccount: vi.fn(),
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  getThumbnailUrl: vi.fn(),
  isStreamConfigured: vi.fn(),
  getActiveVideoThumbnailUrl: vi.fn(),
  program: vi.fn(),
  video: vi.fn(),
  programEq: vi.fn(),
  videoEq: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentAccount: mocks.getCurrentAccount }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock("@/lib/stream", () => ({
  getThumbnailUrl: mocks.getThumbnailUrl,
  isStreamConfigured: mocks.isStreamConfigured,
}));
vi.mock("@/lib/video-thumbnail-read", () => ({
  getActiveVideoThumbnailUrl: mocks.getActiveVideoThumbnailUrl,
}));

import { GET } from "./route";

const PROGRAM_ID = "10000000-0000-4000-8000-000000000001";
const VIDEO_ID = "20000000-0000-4000-8000-000000000002";
const FOREIGN_VIDEO_ID = "30000000-0000-4000-8000-000000000003";
const CREATOR_ID = "40000000-0000-4000-8000-000000000004";

function query(maybeSingle: () => Promise<{ data: unknown; error: null }>, eq: ReturnType<typeof vi.fn>) {
  const builder = { eq, maybeSingle };
  eq.mockImplementation(() => builder);
  return { select: vi.fn(() => builder) };
}

function setup(input: {
  account?: { profile: { id: string; role: string } } | null;
  program?: Record<string, unknown> | null;
  video?: Record<string, unknown> | null;
}) {
  vi.clearAllMocks();
  mocks.getCurrentAccount.mockResolvedValue(input.account ?? {
    profile: { id: "member-id", role: "member" },
  });
  mocks.isStreamConfigured.mockReturnValue(true);
  mocks.getThumbnailUrl.mockResolvedValue("https://stream.example.test/signed-thumbnail");
  mocks.getActiveVideoThumbnailUrl.mockResolvedValue(null);
  mocks.program.mockResolvedValue({ data: input.program === undefined ? {
    id: PROGRAM_ID,
    coach_id: CREATOR_ID,
    published: true,
    intro_video_id: VIDEO_ID,
  } : input.program, error: null });
  mocks.video.mockResolvedValue({ data: input.video === undefined ? {
    id: VIDEO_ID,
    coach_id: CREATOR_ID,
    status: "ready",
    paid_program_exclusive: false,
    cloudflare_uid: "stream-video-uid",
    thumbnail_path: "creator/library/intro/opaque.webp",
  } : input.video, error: null });
  mocks.createClient.mockResolvedValue({
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: mocks.programEq,
        maybeSingle: mocks.program,
      })),
    })),
  });
  mocks.programEq.mockImplementation(() => ({ maybeSingle: mocks.program }));
  mocks.createAdminClient.mockReturnValue({
    from: vi.fn(() => query(mocks.video, mocks.videoEq)),
  });
}

function request(search = "") {
  return new NextRequest(
    `http://localhost/api/programs/${PROGRAM_ID}/thumbnail${search}`,
  );
}

describe("Program thumbnail authorization", () => {
  it("resolves only the program's saved intro and returns a private no-store thumbnail redirect", async () => {
    setup({});

    const response = await GET(request(), { params: Promise.resolve({ id: PROGRAM_ID }) });

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://stream.example.test/signed-thumbnail");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.videoEq).toHaveBeenCalledWith("id", VIDEO_ID);
    expect(mocks.videoEq).not.toHaveBeenCalledWith("id", FOREIGN_VIDEO_ID);
    expect(mocks.getThumbnailUrl).toHaveBeenCalledWith("stream-video-uid");
  });

  it("ignores a forged cache version naming another video", async () => {
    setup({});

    const response = await GET(request(`?v=${FOREIGN_VIDEO_ID}`), { params: Promise.resolve({ id: PROGRAM_ID }) });

    expect(response.status).toBe(302);
    expect(mocks.videoEq).toHaveBeenCalledWith("id", VIDEO_ID);
    expect(mocks.videoEq).not.toHaveBeenCalledWith("id", FOREIGN_VIDEO_ID);
    expect(mocks.getThumbnailUrl).toHaveBeenCalledWith("stream-video-uid");
    expect(mocks.getActiveVideoThumbnailUrl).toHaveBeenCalledWith({
      scope: { kind: "library", ownerId: CREATOR_ID, videoId: VIDEO_ID },
      path: "creator/library/intro/opaque.webp",
    });
  });

  it("uses the exact active Library poster for the canonical approved intro", async () => {
    setup({});
    mocks.getActiveVideoThumbnailUrl.mockResolvedValue("https://storage.example.test/custom-poster");

    const response = await GET(request(`?v=${FOREIGN_VIDEO_ID}`), { params: Promise.resolve({ id: PROGRAM_ID }) });

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://storage.example.test/custom-poster");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toBe("Cookie");
    expect(mocks.getActiveVideoThumbnailUrl).toHaveBeenCalledWith({
      scope: { kind: "library", ownerId: CREATOR_ID, videoId: VIDEO_ID },
      path: "creator/library/intro/opaque.webp",
    });
    expect(mocks.getThumbnailUrl).not.toHaveBeenCalled();
  });

  it("falls back to the signed provider thumbnail when private poster signing fails", async () => {
    setup({});
    mocks.getActiveVideoThumbnailUrl.mockRejectedValue(new Error("storage unavailable"));

    const response = await GET(request(), { params: Promise.resolve({ id: PROGRAM_ID }) });

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://stream.example.test/signed-thumbnail");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.getThumbnailUrl).toHaveBeenCalledWith("stream-video-uid");
  });

  it("serves the automatic poster for the same canonical intro when the display flag is set", async () => {
    setup({});

    const response = await GET(
      request(`?v=opaque-revision&automatic=1`),
      { params: Promise.resolve({ id: PROGRAM_ID }) },
    );

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://stream.example.test/signed-thumbnail");
    expect(mocks.getActiveVideoThumbnailUrl).not.toHaveBeenCalled();
    expect(mocks.videoEq).toHaveBeenCalledWith("id", VIDEO_ID);
    expect(mocks.videoEq).not.toHaveBeenCalledWith("id", FOREIGN_VIDEO_ID);
    expect(mocks.getThumbnailUrl).toHaveBeenCalledWith("stream-video-uid");
  });

  it("does not let automatic mode bypass Program visibility authorization", async () => {
    setup({
      program: {
        id: PROGRAM_ID,
        coach_id: CREATOR_ID,
        published: false,
        intro_video_id: VIDEO_ID,
      },
    });

    const response = await GET(
      request("?automatic=1"),
      { params: Promise.resolve({ id: PROGRAM_ID }) },
    );

    expect(response.status).toBe(404);
    expect(mocks.getActiveVideoThumbnailUrl).not.toHaveBeenCalled();
    expect(mocks.getThumbnailUrl).not.toHaveBeenCalled();
  });

  it("uses the same published-program visibility gate and hides unavailable references", async () => {
    setup({
      program: {
        id: PROGRAM_ID,
        coach_id: CREATOR_ID,
        published: false,
        intro_video_id: VIDEO_ID,
      },
    });

    const response = await GET(request(), { params: Promise.resolve({ id: PROGRAM_ID }) });

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.getThumbnailUrl).not.toHaveBeenCalled();
  });

  it("returns the same not-found response when Program RLS hides the row", async () => {
    setup({ program: null });

    const response = await GET(request(), { params: Promise.resolve({ id: PROGRAM_ID }) });

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it("rejects a foreign, processing, or exclusive intro before minting a URL", async () => {
    for (const video of [
      { id: FOREIGN_VIDEO_ID, coach_id: "other-coach", status: "ready", paid_program_exclusive: false, cloudflare_uid: "other" },
      { id: VIDEO_ID, coach_id: CREATOR_ID, status: "processing", paid_program_exclusive: false, cloudflare_uid: "processing" },
      { id: VIDEO_ID, coach_id: CREATOR_ID, status: "ready", paid_program_exclusive: true, cloudflare_uid: "exclusive" },
    ]) {
      setup({ video });

      const response = await GET(request(), { params: Promise.resolve({ id: PROGRAM_ID }) });

      expect(response.status).toBe(404);
      expect(mocks.getThumbnailUrl).not.toHaveBeenCalled();
    }
  });
});
