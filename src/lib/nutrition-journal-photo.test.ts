import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { nutritionJournalPhotoCopy } from "@/lib/nutrition-journal-photo-copy";
import {
  formatNutritionJournalPhotoDescription,
  isNutritionJournalPhotoRequestId,
  NUTRITION_JOURNAL_PHOTO_MAX_EDGE,
  NUTRITION_JOURNAL_PHOTO_MAX_OUTPUT_BYTES,
  NUTRITION_JOURNAL_PHOTO_MAX_PIXELS,
  NUTRITION_JOURNAL_PHOTO_MAX_UPLOAD_BYTES,
  NutritionJournalPhotoError,
  parseNutritionJournalPhotoGuesses,
  parseNutritionJournalPhotoQuotaLimit,
  sanitizeNutritionJournalPhoto,
} from "@/lib/nutrition-journal-photo";

describe("nutrition journal photo input and output", () => {
  it("reorients and re-encodes a photo without preserving metadata", async () => {
    const input = await sharp({
      create: { width: 40, height: 20, channels: 3, background: "#6a8" },
    }).withMetadata({ orientation: 6 }).jpeg().toBuffer();

    const output = await sanitizeNutritionJournalPhoto(input, "image/jpeg");
    const metadata = await sharp(output).metadata();
    expect(metadata.format).toBe("jpeg");
    expect(metadata.width).toBe(20);
    expect(metadata.height).toBe(40);
    expect(metadata.orientation).toBeUndefined();
    expect(metadata.exif).toBeUndefined();
    expect(output.byteLength).toBeLessThanOrEqual(NUTRITION_JOURNAL_PHOTO_MAX_OUTPUT_BYTES);
  });

  it("shrinks large decoded dimensions to the configured edge", async () => {
    const input = await sharp({
      create: { width: 1800, height: 900, channels: 3, background: "#c76" },
    }).png().toBuffer();
    const output = await sanitizeNutritionJournalPhoto(input, "image/png");
    const metadata = await sharp(output).metadata();
    expect(metadata.width).toBe(NUTRITION_JOURNAL_PHOTO_MAX_EDGE);
    expect(metadata.height).toBe(800);
  });

  it("rejects unsupported, mismatched, and over-pixel images", async () => {
    const png = await sharp({
      create: { width: 10, height: 10, channels: 3, background: "#abc" },
    }).png().toBuffer();
    await expect(sanitizeNutritionJournalPhoto(png, "image/jpeg"))
      .rejects.toMatchObject({ code: "invalid_image" });
    await expect(sanitizeNutritionJournalPhoto(png, "image/gif"))
      .rejects.toMatchObject({ code: "invalid_image" });

    const tooManyPixels = await sharp({
      create: { width: 5000, height: 5000, channels: 3, background: "#000" },
    }).png().toBuffer();
    expect(tooManyPixels.byteLength).toBeLessThan(NUTRITION_JOURNAL_PHOTO_MAX_UPLOAD_BYTES);
    expect(NUTRITION_JOURNAL_PHOTO_MAX_PIXELS).toBe(20_000_000);
    await expect(sanitizeNutritionJournalPhoto(tooManyPixels, "image/png"))
      .rejects.toMatchObject({ code: "invalid_image" });
  });

  it("accepts only bounded neutral food and portion fields", () => {
    const guesses = parseNutritionJournalPhotoGuesses({
      foods: [{ name: "Arroz", portion: "1 taza" }],
    });
    expect(formatNutritionJournalPhotoDescription(guesses, "es"))
      .toBe("Estimación visual para revisar: Arroz (aproximadamente 1 taza)");
    expect(formatNutritionJournalPhotoDescription(guesses, "en"))
      .toBe("Visual estimate to review: Arroz (about 1 taza)");
    expect(parseNutritionJournalPhotoGuesses({
      foods: [{ name: "Rice", portion: "1.5 cups" }],
    })).toEqual([{ name: "Rice", portion: "1.5 cups" }]);
    expect(() => parseNutritionJournalPhotoGuesses({
      foods: [{ name: "Rice", portion: "1 cup" }], calories: 200,
    })).toThrow(NutritionJournalPhotoError);
    expect(() => parseNutritionJournalPhotoGuesses({
      foods: [{ name: "Rice. Ask your doctor for advice", portion: "1 cup" }],
    })).toThrow(NutritionJournalPhotoError);
    expect(() => parseNutritionJournalPhotoGuesses({ foods: [] }))
      .toThrow(NutritionJournalPhotoError);
  });

  it("validates idempotency keys and adjustable quota values", () => {
    expect(isNutritionJournalPhotoRequestId("c7100000-0000-4000-8000-000000000001")).toBe(true);
    expect(isNutritionJournalPhotoRequestId("same-photo")).toBe(false);
    expect(parseNutritionJournalPhotoQuotaLimit("0")).toBe(0);
    expect(parseNutritionJournalPhotoQuotaLimit("1000")).toBe(1000);
    expect(parseNutritionJournalPhotoQuotaLimit("1001")).toBeNull();
    expect(parseNutritionJournalPhotoQuotaLimit("1.5")).toBeNull();
    expect(parseNutritionJournalPhotoQuotaLimit("-1")).toBeNull();
  });

  it("discloses the configured provider without expanding the documented provider scope", () => {
    expect(nutritionJournalPhotoCopy("en").disclosure)
      .toContain("configured OpenAI or OpenAI-compatible provider");
    expect(nutritionJournalPhotoCopy("es").disclosure)
      .toContain("proveedor configurado, OpenAI o un servicio compatible con OpenAI");
  });
});
