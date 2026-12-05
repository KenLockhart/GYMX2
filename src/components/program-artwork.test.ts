import { describe, expect, it } from "vitest";
import {
  automaticProgramThumbnailSrc,
  programArtworkFallbackAfterError,
} from "./program-artwork";

describe("Program artwork thumbnail fallback", () => {
  it("retries the same authorized intro route in automatic mode", () => {
    const authorizedCustomRoute = "/api/programs/program-1/thumbnail?v=opaque-revision";
    expect(automaticProgramThumbnailSrc(authorizedCustomRoute))
      .toBe("/api/programs/program-1/thumbnail?v=opaque-revision&automatic=1");
    expect(programArtworkFallbackAfterError(authorizedCustomRoute, false))
      .toBe("/api/programs/program-1/thumbnail?v=opaque-revision&automatic=1");
    expect(programArtworkFallbackAfterError(authorizedCustomRoute, true)).toBeNull();
    expect(programArtworkFallbackAfterError(null, false)).toBeNull();
  });
});
