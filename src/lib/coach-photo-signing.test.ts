import { beforeEach, describe, expect, it, vi } from "vitest";

const { createSignedUrl, from } = vi.hoisted(() => ({
  createSignedUrl: vi.fn(),
  from: vi.fn(() => ({ createSignedUrl })),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ storage: { from } }),
}));

import { signedCoachPhoto } from "./coach-profile-server";

const COACH_ID = "10000000-0000-4000-8000-000000000001";
const PHOTO_PATH = `${COACH_ID}/20000000-0000-4000-8000-000000000001.webp`;

describe("signedCoachPhoto", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createSignedUrl.mockResolvedValue({
      data: { signedUrl: "https://storage.test/signed-photo" },
    });
  });

  it("signs an owned coach photo from the coach-photos bucket", async () => {
    await expect(signedCoachPhoto(COACH_ID, PHOTO_PATH)).resolves.toBe(
      "https://storage.test/signed-photo",
    );
    expect(from).toHaveBeenCalledExactlyOnceWith("coach-photos");
    expect(createSignedUrl).toHaveBeenCalledExactlyOnceWith(PHOTO_PATH, 3600);
  });

  it("does not request a signed URL for another coach's path", async () => {
    await expect(
      signedCoachPhoto(
        COACH_ID,
        "30000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000001.webp",
      ),
    ).resolves.toBeNull();
    expect(from).not.toHaveBeenCalled();
    expect(createSignedUrl).not.toHaveBeenCalled();
  });
});
