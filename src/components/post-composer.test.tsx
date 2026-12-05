import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/client";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/app/(app)/community/actions", () => ({
  createPost: vi.fn(),
  preparePhotoUploads: vi.fn(),
}));

import { PostComposer } from "./post-composer";

describe("Community video thumbnail control", () => {
  it("offers an optional raster poster picker without requiring a thumbnail", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <PostComposer role="member" communities={[]} />
      </I18nProvider>,
    );

    expect(html).toContain("Add video thumbnail");
    expect(html).toContain('accept="image/jpeg,image/png,image/webp"');
    expect(html).not.toMatch(/name="thumbnail"[^>]*required/);
  });
});
