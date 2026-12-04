import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  getCurrentAccount: vi.fn(),
  createUpload: vi.fn(),
  deleteVideo: vi.fn(),
  hasSignedUrlProtection: vi.fn(),
  isStreamConfigured: vi.fn(),
  insertVideo: vi.fn(),
  from: vi.fn(),
  createClient: vi.fn(),
  programMaybeSingle: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  getCurrentAccount: mocks.getCurrentAccount,
}));

vi.mock("@/lib/stream", () => ({
  createUpload: mocks.createUpload,
  deleteVideo: mocks.deleteVideo,
  hasSignedUrlProtection: mocks.hasSignedUrlProtection,
  isStreamConfigured: mocks.isStreamConfigured,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: mocks.from }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));

import { POST } from "./route";

function encoded(value: string) {
  return Buffer.from(value).toString("base64");
}

function uploadRequest(
  returnTo?: string,
  visibility = "private",
  programId?: string,
  category = "Technique",
) {
  const url = new URL("http://localhost/api/videos/upload");
  if (returnTo !== undefined) url.searchParams.set("returnTo", returnTo);
  if (programId !== undefined) url.searchParams.set("programId", programId);
  return new NextRequest(url, {
    method: "POST",
    headers: {
      "Upload-Length": "1024",
      "Upload-Metadata": [
        `title ${encoded("Intro")}`,
        `description ${encoded("Program introduction")}`,
        `category ${encoded(category)}`,
        `visibility ${encoded(visibility)}`,
      ].join(","),
    },
  });
}

describe("video upload authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isStreamConfigured.mockReturnValue(true);
    mocks.createUpload.mockResolvedValue({
      location: "https://upload.example.test/tus/one-time",
      uid: "stream-video-1",
    });
    mocks.deleteVideo.mockResolvedValue(undefined);
    mocks.hasSignedUrlProtection.mockResolvedValue(true);
    mocks.insertVideo.mockResolvedValue({ error: null });
    mocks.from.mockReturnValue({ insert: mocks.insertVideo });
    mocks.programMaybeSingle.mockResolvedValue({
      data: { id: "11111111-1111-4111-8111-111111111111", coach_id: "coach-id", platform_owned: false, pricing_mode: "one_time" },
      error: null,
    });
    mocks.createClient.mockResolvedValue({
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.programMaybeSingle }) }) }),
    });
  });

  it("lets an admin upload only under the admin's own profile", async () => {
    mocks.getCurrentAccount.mockResolvedValue({
      profile: { id: "admin-id", role: "admin" },
    });

    const response = await POST(uploadRequest());

    expect(response.status).toBe(201);
    expect(mocks.createUpload).toHaveBeenCalledWith(
      expect.objectContaining({ creatorId: "admin-id" }),
    );
    expect(mocks.insertVideo).toHaveBeenCalledWith(
      expect.objectContaining({ coach_id: "admin-id" }),
    );
  });

  it("keeps members from starting a video upload", async () => {
    mocks.getCurrentAccount.mockResolvedValue({
      profile: { id: "member-id", role: "member" },
    });

    const response = await POST(uploadRequest());

    expect(response.status).toBe(403);
    expect(mocks.createUpload).not.toHaveBeenCalled();
    expect(mocks.insertVideo).not.toHaveBeenCalled();
  });

  it("forces Daily Content uploads from a coach to stay private", async () => {
    mocks.getCurrentAccount.mockResolvedValue({
      profile: { id: "coach-id", role: "coach" },
    });

    const response = await POST(uploadRequest("/library/daily-content"));

    expect(response.status).toBe(201);
    expect(mocks.insertVideo).toHaveBeenCalledWith(
      expect.objectContaining({ coach_id: "coach-id", visibility: "private" }),
    );
  });

  it("forces the admin Daily Content fallback upload to stay private", async () => {
    mocks.getCurrentAccount.mockResolvedValue({
      profile: { id: "admin-id", role: "admin" },
    });

    const response = await POST(uploadRequest("/admin/daily-content"));

    expect(response.status).toBe(201);
    expect(mocks.insertVideo).toHaveBeenCalledWith(
      expect.objectContaining({ coach_id: "admin-id", visibility: "private" }),
    );
  });

  it("forces Program Videos uploads to stay private and non-exclusive", async () => {
    mocks.getCurrentAccount.mockResolvedValue({
      profile: { id: "coach-id", role: "coach" },
    });

    const response = await POST(uploadRequest(undefined, "members", undefined, "Program Videos"));

    expect(response.status).toBe(201);
    expect(mocks.insertVideo).toHaveBeenCalledWith(expect.objectContaining({
      coach_id: "coach-id",
      category: "Program Videos",
      visibility: "private",
      paid_program_exclusive: false,
    }));
  });

  it("does not classify a private lesson upload as a Program video", async () => {
    mocks.getCurrentAccount.mockResolvedValue({
      profile: { id: "coach-id", role: "coach" },
    });

    const response = await POST(uploadRequest(
      undefined,
      "private",
      "11111111-1111-4111-8111-111111111111",
      "Program Videos",
    ));

    expect(response.status).toBe(400);
    expect(mocks.createUpload).not.toHaveBeenCalled();
    expect(mocks.insertVideo).not.toHaveBeenCalled();
  });

  it("ignores a tampered or role-mismatched return target", async () => {
    mocks.getCurrentAccount.mockResolvedValue({
      profile: { id: "coach-id", role: "coach" },
    });

    const response = await POST(uploadRequest("https://attacker.example/", "members"));

    expect(response.status).toBe(201);
    expect(response.headers.get("Location")).toBe("https://upload.example.test/tus/one-time");
    expect(mocks.insertVideo).toHaveBeenCalledWith(
      expect.objectContaining({ coach_id: "coach-id", visibility: "members" }),
    );
  });

  it("uses the signed-in uploader as owner when cleaning up a failed row insert", async () => {
    mocks.getCurrentAccount.mockResolvedValue({
      profile: { id: "coach-id", role: "coach" },
    });
    mocks.insertVideo.mockResolvedValueOnce({ error: { code: "23505" } });

    const response = await POST(uploadRequest());

    expect(response.status).toBe(502);
    expect(mocks.deleteVideo).toHaveBeenCalledWith("stream-video-1", "coach-id");
  });

  it("creates a paid Program upload only after confirming its exact owner and private provider flag", async () => {
    mocks.getCurrentAccount.mockResolvedValue({ profile: { id: "coach-id", role: "coach" } });

    const response = await POST(uploadRequest(undefined, "members", "11111111-1111-4111-8111-111111111111"));

    expect(response.status).toBe(201);
    expect(mocks.hasSignedUrlProtection).toHaveBeenCalledWith("stream-video-1", "coach-id");
    expect(mocks.insertVideo).toHaveBeenCalledWith(expect.objectContaining({
      coach_id: "coach-id", visibility: "private", paid_program_exclusive: true,
    }));
  });

  it("rejects a mismatched paid Program owner before contacting Cloudflare", async () => {
    mocks.getCurrentAccount.mockResolvedValue({ profile: { id: "other-coach", role: "coach" } });

    const response = await POST(uploadRequest(undefined, "private", "11111111-1111-4111-8111-111111111111"));

    expect(response.status).toBe(403);
    expect(mocks.createUpload).not.toHaveBeenCalled();
    expect(mocks.hasSignedUrlProtection).not.toHaveBeenCalled();
  });

  it("cleans up and refuses the row when Cloudflare does not confirm signed URL protection", async () => {
    mocks.getCurrentAccount.mockResolvedValue({ profile: { id: "coach-id", role: "coach" } });
    mocks.hasSignedUrlProtection.mockResolvedValue(false);

    const response = await POST(uploadRequest(undefined, "private", "11111111-1111-4111-8111-111111111111"));

    expect(response.status).toBe(502);
    expect(mocks.deleteVideo).toHaveBeenCalledWith("stream-video-1", "coach-id");
    expect(mocks.insertVideo).not.toHaveBeenCalled();
  });
});
