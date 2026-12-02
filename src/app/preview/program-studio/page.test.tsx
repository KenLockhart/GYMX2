import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/components/program-studio", () => ({
  ProgramStudioForm: ({
    members,
    introVideos,
    initial,
  }: {
    members: { id: string; displayName: string }[];
    introVideos: { id: string; title: string }[];
    initial: { title: string };
  }) =>
    createElement("section", { "data-preview-form": true }, [
      createElement("h2", { key: "title" }, initial.title),
      ...members.map((member) =>
        createElement("span", { key: member.id }, member.displayName),
      ),
      ...introVideos.map((video) =>
        createElement("span", { key: video.id }, video.title),
      ),
    ]),
}));

import ProgramStudioPreviewPage from "./page";

afterEach(() => vi.unstubAllEnvs());

describe("Program Studio design preview route", () => {
  it("returns not found in a production environment", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL_ENV", "production");

    expect(() => ProgramStudioPreviewPage()).toThrow("NEXT_NOT_FOUND");
  });

  it.each([
    ["development", "production"],
    ["production", "preview"],
  ])("renders only synthetic preview data for NODE_ENV=%s, VERCEL_ENV=%s", (nodeEnv, vercelEnv) => {
    vi.stubEnv("NODE_ENV", nodeEnv);
    vi.stubEnv("VERCEL_ENV", vercelEnv);

    const html = renderToStaticMarkup(ProgramStudioPreviewPage());

    expect(html).toContain("Design preview. Nothing is saved and no payment is taken.");
    expect(html).toContain("Strength Foundations (Design Preview)");
    expect(html).toContain("Avery");
    expect(html).toContain("Kai");
    expect(html).toContain("Jordan");
    expect(html).toContain("Eight-week plan overview (preview)");
    expect(html).not.toContain("<video");
  });
});
