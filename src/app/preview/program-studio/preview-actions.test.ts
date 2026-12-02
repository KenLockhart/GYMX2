import { afterEach, describe, expect, it, vi } from "vitest";
import { PROGRAM_STUDIO_PREVIEW_MESSAGE } from "@/lib/program-studio-preview";
import { previewProgramStudio } from "./preview-actions";

afterEach(() => vi.unstubAllEnvs());

describe("previewProgramStudio", () => {
  it("does nothing and returns a constant neutral message in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL_ENV", "production");
    const formData = new FormData();
    formData.set("title", "Synthetic form input");
    formData.set("email", "private@example.invalid");

    await expect(previewProgramStudio({}, formData)).resolves.toEqual({
      error: PROGRAM_STUDIO_PREVIEW_MESSAGE,
    });
    expect(PROGRAM_STUDIO_PREVIEW_MESSAGE).toBe(
      "Preview only. Nothing was saved.",
    );
  });

  it.each([
    ["development", "production"],
    ["production", "preview"],
  ])("returns preview-only status for NODE_ENV=%s, VERCEL_ENV=%s", async (nodeEnv, vercelEnv) => {
    vi.stubEnv("NODE_ENV", nodeEnv);
    vi.stubEnv("VERCEL_ENV", vercelEnv);

    await expect(previewProgramStudio({}, new FormData())).resolves.toEqual({
      message: PROGRAM_STUDIO_PREVIEW_MESSAGE,
    });
  });
});
