import { describe, expect, it, vi } from "vitest";
import {
  canUseNutritionJournalPhotoSuggestion,
  NUTRITION_JOURNAL_PHOTO_CLIENT_MAX_BYTES,
  nutritionJournalPhotoRequestId,
  nutritionJournalPhotoRetryAfterResponse,
  nutritionJournalPhotoResponseIsInProgress,
  nutritionJournalPhotoRetryIdentity,
  reviewableNutritionJournalPhotoSuggestion,
} from "@/lib/nutrition-journal-photo-client";
import { nutritionJournalPhotoCopy } from "@/lib/nutrition-journal-photo-copy";

describe("nutrition journal photo client helpers", () => {
  it("keeps a long provider suggestion intact for review and requires deliberate shortening before use", () => {
    const suggestion = `  ${"A warm meal with rice and vegetables. ".repeat(6)}  `;
    const reviewable = reviewableNutritionJournalPhotoSuggestion(suggestion);

    expect(reviewable).toBe(suggestion.trim());
    expect(reviewable?.length).toBeGreaterThan(120);
    expect(canUseNutritionJournalPhotoSuggestion(reviewable ?? "")).toBe(false);
    expect(canUseNutritionJournalPhotoSuggestion(reviewable?.slice(0, 120) ?? "")).toBe(true);
    expect(reviewableNutritionJournalPhotoSuggestion("  ")).toBeNull();
  });

  it("hashes bounded upload bytes consistently without retaining the bytes", async () => {
    const first = new Blob(["sanitized upload"]);
    const same = new Blob(["sanitized upload"]);
    const different = new Blob(["different upload"]);

    const firstIdentity = await nutritionJournalPhotoRetryIdentity(first);
    await expect(nutritionJournalPhotoRetryIdentity(same)).resolves.toBe(firstIdentity);
    await expect(nutritionJournalPhotoRetryIdentity(different)).resolves.not.toBe(firstIdentity);
    expect(firstIdentity).toMatch(/^[a-f0-9]{64}$/);
  });

  it("does not read an upload over the client size limit to build an identity", async () => {
    const arrayBuffer = vi.fn();
    const oversized = {
      size: NUTRITION_JOURNAL_PHOTO_CLIENT_MAX_BYTES + 1,
      arrayBuffer,
    };

    await expect(nutritionJournalPhotoRetryIdentity(oversized)).resolves.toBeNull();
    expect(arrayBuffer).not.toHaveBeenCalled();
  });

  it("reuses a request only for the same file after ambiguous or localized in-progress responses", () => {
    const retry = { identity: "same-file-digest", requestId: "request-1" };
    const createRequestId = vi.fn(() => "request-2");
    expect(nutritionJournalPhotoRequestId("same-file-digest", retry, createRequestId)).toBe("request-1");
    expect(nutritionJournalPhotoRequestId("different-file-digest", retry, createRequestId)).toBe("request-2");
    expect(createRequestId).toHaveBeenCalledOnce();
    expect(nutritionJournalPhotoRetryAfterResponse("same-file-digest", "request-1", false)).toEqual(retry);

    for (const locale of ["en", "es"] as const) {
      const copy = nutritionJournalPhotoCopy(locale);
      expect(nutritionJournalPhotoResponseIsInProgress(409, copy.inProgress)).toBe(true);
      expect(nutritionJournalPhotoRetryAfterResponse("same-file-digest", "request-1", true, true)).toEqual(retry);
      expect(nutritionJournalPhotoResponseIsInProgress(409, copy.alreadySubmitted)).toBe(false);
      expect(nutritionJournalPhotoRetryAfterResponse("same-file-digest", "request-1", true)).toBeNull();
    }
  });
});
