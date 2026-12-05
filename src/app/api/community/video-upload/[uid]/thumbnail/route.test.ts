import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentAccount: vi.fn(),
  getPlatformEntitlement: vi.fn(),
  getVideoCreator: vi.fn(),
  createVideoThumbnailUpload: vi.fn(),
  createAdminClient: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentAccount: mocks.getCurrentAccount }));
vi.mock("@/lib/platform-membership-server", () => ({
  getPlatformEntitlement: mocks.getPlatformEntitlement,
}));
vi.mock("@/lib/stream", () => ({ getVideoCreator: mocks.getVideoCreator }));
vi.mock("@/lib/video-thumbnail-storage", () => ({
  createVideoThumbnailUpload: mocks.createVideoThumbnailUpload,
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));

import { POST } from "./route";

const OWNER = "11111111-1111-4111-8111-111111111111";
const POST_ID = "22222222-2222-4222-8222-222222222222";
const VIDEO_UID = "aabbccddeeff00112233445566778899";

function request(body: unknown) {
  return new NextRequest(`http://localhost/api/community/video-upload/${VIDEO_UID}/thumbnail`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("Community video thumbnail upload permission and binding", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCurrentAccount.mockResolvedValue({ profile: { id: OWNER, role: "member" } });
    mocks.getPlatformEntitlement.mockResolvedValue({ ok: true, entitlement: true });
    mocks.getVideoCreator.mockResolvedValue(OWNER);
    mocks.createAdminClient.mockReturnValue({
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
    });
    mocks.createVideoThumbnailUpload.mockResolvedValue({
      id: "33333333-3333-4333-8333-333333333333",
      path: `${OWNER}/community/${POST_ID}/${VIDEO_UID}/33333333-3333-4333-8333-333333333333.webp`,
      token: "synthetic-upload-token",
    });
  });

  it("registers an optional upload only for the signed-in member's exact provider video and post", async () => {
    const response = await POST(request({
      postId: POST_ID,
      name: "poster.webp",
      contentType: "image/webp",
      size: 2048,
    }), { params: Promise.resolve({ uid: VIDEO_UID }) });

    expect(response.status).toBe(200);
    expect(mocks.getVideoCreator).toHaveBeenCalledWith(VIDEO_UID);
    expect(mocks.createVideoThumbnailUpload).toHaveBeenCalledWith({
      ownerId: OWNER,
      scope: { kind: "community", ownerId: OWNER, postId: POST_ID, videoUid: VIDEO_UID },
      descriptor: { contentType: "image/webp", size: 2048 },
    });
  });

  it("keeps the existing platform membership gate for Community video uploaders", async () => {
    mocks.getPlatformEntitlement.mockResolvedValue({ ok: true, entitlement: null });

    const response = await POST(request({
      postId: POST_ID,
      name: "poster.webp",
      contentType: "image/webp",
      size: 2048,
    }), { params: Promise.resolve({ uid: VIDEO_UID }) });

    expect(response.status).toBe(402);
    expect(mocks.getVideoCreator).not.toHaveBeenCalled();
    expect(mocks.createVideoThumbnailUpload).not.toHaveBeenCalled();
  });

  it("rejects another person's provider UID and invalid image descriptors", async () => {
    mocks.getVideoCreator.mockResolvedValue("44444444-4444-4444-8444-444444444444");
    const foreign = await POST(request({
      postId: POST_ID, name: "poster.webp", contentType: "image/webp", size: 2048,
    }), { params: Promise.resolve({ uid: VIDEO_UID }) });
    expect(foreign.status).toBe(403);
    expect(mocks.createVideoThumbnailUpload).not.toHaveBeenCalled();

    mocks.getVideoCreator.mockResolvedValue(OWNER);
    const svg = await POST(request({
      postId: POST_ID, name: "poster.svg", contentType: "image/svg+xml", size: 2048,
    }), { params: Promise.resolve({ uid: VIDEO_UID }) });
    expect(svg.status).toBe(400);
    expect(mocks.createVideoThumbnailUpload).not.toHaveBeenCalled();
  });
});
