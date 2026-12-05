import { describe, expect, it } from "vitest";
import {
  isExactVideoThumbnailPath,
  makeVideoThumbnailPath,
  sameVideoThumbnailScope,
  validateVideoThumbnailDescriptor,
} from "./video-thumbnail-shared";

const OWNER = "00000000-0000-4000-8000-000000000001";
const VIDEO = "10000000-0000-4000-8000-000000000001";
const POST = "20000000-0000-4000-8000-000000000001";
const UPLOAD = "3000000a-0000-4000-8000-000000000001";
const UID = "aabbccddeeff00112233445566778899";

describe("video thumbnail descriptors and exact paths", () => {
  it("accepts only matching PNG, JPEG and WebP descriptors up to five MiB", () => {
    expect(validateVideoThumbnailDescriptor({ name: "thumb.png", contentType: "image/png", size: 10 }))
      .toEqual({ contentType: "image/png", size: 10 });
    expect(validateVideoThumbnailDescriptor({ name: "thumb.jpeg", contentType: "image/jpeg", size: 5 * 1024 * 1024 }))
      .toMatchObject({ contentType: "image/jpeg" });
    expect(validateVideoThumbnailDescriptor({ name: "thumb.svg", contentType: "image/svg+xml", size: 10 }))
      .toEqual({ error: "invalid-type" });
    expect(validateVideoThumbnailDescriptor({ name: "thumb.png", contentType: "image/jpeg", size: 10 }))
      .toEqual({ error: "invalid-type" });
    expect(validateVideoThumbnailDescriptor({ name: "thumb.webp", contentType: "image/webp", size: 5 * 1024 * 1024 + 1 }))
      .toEqual({ error: "too-large" });
  });

  it("binds paths to the owner, exact video or post, Community UID and upload id", () => {
    const library = { kind: "library", ownerId: OWNER, videoId: VIDEO } as const;
    const community = { kind: "community", ownerId: OWNER, postId: POST, videoUid: UID } as const;
    const libraryPath = makeVideoThumbnailPath(library, UPLOAD, "image/webp");
    const communityPath = makeVideoThumbnailPath(community, UPLOAD, "image/png");
    expect(isExactVideoThumbnailPath(library, UPLOAD, "image/webp", libraryPath)).toBe(true);
    expect(isExactVideoThumbnailPath({ ...library, videoId: POST }, UPLOAD, "image/webp", libraryPath)).toBe(false);
    expect(isExactVideoThumbnailPath({ ...library, ownerId: POST }, UPLOAD, "image/webp", libraryPath)).toBe(false);
    expect(isExactVideoThumbnailPath(community, UPLOAD, "image/png", communityPath)).toBe(true);
    expect(isExactVideoThumbnailPath({ ...community, postId: VIDEO }, UPLOAD, "image/png", communityPath)).toBe(false);
    expect(isExactVideoThumbnailPath({ ...community, videoUid: "99887766554433221100ffeeddccbbaa" }, UPLOAD, "image/png", communityPath)).toBe(false);
    expect(isExactVideoThumbnailPath(community, UPLOAD, "image/jpeg", communityPath)).toBe(false);
    expect(UPLOAD.toUpperCase()).not.toBe(UPLOAD);
    expect(isExactVideoThumbnailPath(community, UPLOAD.toUpperCase(), "image/png", communityPath)).toBe(false);
  });

  it("compares bindings by values regardless of object key order", () => {
    expect(sameVideoThumbnailScope(
      { kind: "library", ownerId: OWNER, videoId: VIDEO },
      { videoId: VIDEO, ownerId: OWNER, kind: "library" },
    )).toBe(true);
    expect(sameVideoThumbnailScope(
      { kind: "community", ownerId: OWNER, postId: POST, videoUid: UID },
      { videoUid: UID, postId: POST, ownerId: OWNER, kind: "community" },
    )).toBe(true);
    expect(sameVideoThumbnailScope(
      { kind: "community", ownerId: OWNER, postId: POST, videoUid: UID },
      { videoUid: UID, postId: VIDEO, ownerId: OWNER, kind: "community" },
    )).toBe(false);
  });
});
