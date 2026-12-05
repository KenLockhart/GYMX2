import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/client";
import { UploadForm } from "./upload-form";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

describe("UploadForm Daily Content mode", () => {
  it("uses a private field and removes the audience selector for manager uploads", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <UploadForm returnTo="/library/daily-content" dailyContentUpload />
      </I18nProvider>,
    );
    expect(html).toContain('name="visibility" value="private"');
    expect(html).not.toContain('<select name="visibility"');
  });

  it("preserves the regular Library visibility control", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="en"><UploadForm /></I18nProvider>,
    );
    expect(html).toContain('name="visibility"');
    expect(html).toContain('value="members" selected=""');
  });

  it("offers a separate optional raster image field for the video poster", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="en"><UploadForm /></I18nProvider>,
    );
    expect(html).toContain('name="thumbnail"');
    expect(html).toContain('accept="image/jpeg,image/png,image/webp"');
    expect(html).not.toMatch(/name="thumbnail"[^>]*required/);
    expect(html).toContain("optional");
  });
});

describe("UploadForm Program Videos mode", () => {
  it("locks the category and visibility to a private Program video upload", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <UploadForm programVideoUpload />
      </I18nProvider>,
    );
    expect(html).toContain('name="category" value="Program Videos"');
    expect(html).toContain('name="visibility" value="private"');
    expect(html).not.toContain('<select name="category"');
    expect(html).not.toContain('<select name="visibility"');
  });
});
