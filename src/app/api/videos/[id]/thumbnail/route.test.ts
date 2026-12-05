import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentAccount: vi.fn(),
  getPlatformEntitlement: vi.fn(),
  getThumbnailUrl: vi.fn(),
  isStreamConfigured: vi.fn(),
  getActiveVideoThumbnailUrl: vi.fn(),
  visibleVideo: vi.fn(),
  storedVideo: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentAccount: mocks.getCurrentAccount }));
vi.mock("@/lib/platform-membership-server", () => ({
  getPlatformEntitlement: mocks.getPlatformEntitlement,
}));
vi.mock("@/lib/stream", () => ({
  getThumbnailUrl: mocks.getThumbnailUrl,
  isStreamConfigured: mocks.isStreamConfigured,
}));
vi.mock("@/lib/video-thumbnail-read", () => ({
  getActiveVideoThumbnailUrl: mocks.getActiveVideoThumbnailUrl,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: mocks.visibleVideo }) }),
    }),
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ single: mocks.storedVideo }) }),
    }),
  }),
}));

import { GET } from "./route";

const OWNER = "11111111-1111-4111-8111-111111111111";
const VIDEO = "22222222-2222-4222-8222-222222222222";
const VIDEO_ROW = {
  id: VIDEO,
  coach_id: OWNER,
  cloudflare_uid: "provider-uid",
  status: "ready",
  paid_program_exclusive: false,
  thumbnail_path: `${OWNER}/library/${VIDEO}/33333333-3333-4333-8333-333333333333.webp`,
};

function request(automatic = false) {
  const url = new URL(`http://localhost/api/videos/${VIDEO}/thumbnail`);
  if (automatic) url.searchParams.set("automatic", "1");
  return new NextRequest(url);
}

describe("private video thumbnail route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCurrentAccount.mockResolvedValue({ profile: { id: OWNER, role: "coach" } });
    mocks.getPlatformEntitlement.mockResolvedValue({ ok: true, entitlement: true });
    mocks.visibleVideo.mockResolvedValue({ data: { id: VIDEO, status: "ready" }, error: null });
    mocks.storedVideo.mockResolvedValue({ data: VIDEO_ROW, error: null });
    mocks.getActiveVideoThumbnailUrl.mockResolvedValue("https://storage.example/signed/custom.webp");
    mocks.getThumbnailUrl.mockResolvedValue("https://stream.example/signed/automatic.jpg");
    mocks.isStreamConfigured.mockReturnValue(true);
  });

  it("signs a custom image only for the exact row owner and video after RLS succeeds", async () => {
    const response = await GET(request(), { params: Promise.resolve({ id: VIDEO }) });

    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("https://storage.example/signed/custom.webp");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(mocks.getActiveVideoThumbnailUrl).toHaveBeenCalledWith({
      scope: { kind: "library", ownerId: OWNER, videoId: VIDEO },
      path: VIDEO_ROW.thumbnail_path,
    });
    expect(mocks.getThumbnailUrl).not.toHaveBeenCalled();
  });

  it("denies paid Program exclusive videos before either custom or automatic poster signing", async () => {
    mocks.storedVideo.mockResolvedValue({
      data: { ...VIDEO_ROW, paid_program_exclusive: true },
      error: null,
    });

    const response = await GET(request(), { params: Promise.resolve({ id: VIDEO }) });

    expect(response.status).toBe(404);
    expect(mocks.getActiveVideoThumbnailUrl).not.toHaveBeenCalled();
    expect(mocks.getThumbnailUrl).not.toHaveBeenCalled();
  });

  it("supports a no-store automatic fallback after a custom poster error", async () => {
    const response = await GET(request(true), { params: Promise.resolve({ id: VIDEO }) });

    expect(response.headers.get("Location")).toBe("https://stream.example/signed/automatic.jpg");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(mocks.getActiveVideoThumbnailUrl).not.toHaveBeenCalled();
    expect(mocks.getThumbnailUrl).toHaveBeenCalledWith("provider-uid");
  });

  it("does not read provider or custom identifiers when row security denies the video", async () => {
    mocks.visibleVideo.mockResolvedValue({ data: null, error: null });

    const response = await GET(request(), { params: Promise.resolve({ id: VIDEO }) });

    expect(response.status).toBe(404);
    expect(mocks.storedVideo).not.toHaveBeenCalled();
    expect(mocks.getActiveVideoThumbnailUrl).not.toHaveBeenCalled();
  });
});
