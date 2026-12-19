import sharp from "sharp";
import { nutritionJournalPhotoCopy, nutritionJournalPhotoLocale } from "@/lib/nutrition-journal-photo-copy";

export const NUTRITION_JOURNAL_PHOTO_MAX_UPLOAD_BYTES = 3_500_000;
export const NUTRITION_JOURNAL_PHOTO_MAX_OUTPUT_BYTES = 2_500_000;
export const NUTRITION_JOURNAL_PHOTO_MAX_PIXELS = 20_000_000;
export const NUTRITION_JOURNAL_PHOTO_MAX_EDGE = 1600;

export type NutritionJournalPhotoGuess = {
  name: string;
  portion: string;
};

export class NutritionJournalPhotoError extends Error {
  constructor(readonly code: "invalid_image" | "invalid_guess" | "provider_unavailable") {
    super(code);
  }
}

const SUPPORTED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const SAFE_GUESS_TEXT = /^[\p{L}\p{N}][\p{L}\p{N} ,()/'’+-]*$/u;
const SAFE_PORTION_TEXT = /^[\p{L}\p{N}][\p{L}\p{N} ,.()/'’+-]*$/u;

export async function sanitizeNutritionJournalPhoto(
  input: Uint8Array,
  declaredMimeType: string,
): Promise<Buffer> {
  if (
    input.byteLength === 0 ||
    input.byteLength > NUTRITION_JOURNAL_PHOTO_MAX_UPLOAD_BYTES ||
    !SUPPORTED_MIME_TYPES.has(declaredMimeType)
  ) {
    throw new NutritionJournalPhotoError("invalid_image");
  }

  try {
    const source = sharp(input, {
      failOn: "warning",
      limitInputPixels: NUTRITION_JOURNAL_PHOTO_MAX_PIXELS,
    });
    const metadata = await source.metadata();
    const declaredFormat = declaredMimeType === "image/jpeg"
      ? "jpeg"
      : declaredMimeType === "image/png" ? "png" : "webp";
    if (
      metadata.format !== declaredFormat ||
      !metadata.width || !metadata.height ||
      metadata.width * metadata.height > NUTRITION_JOURNAL_PHOTO_MAX_PIXELS ||
      (metadata.pages ?? 1) !== 1
    ) {
      throw new NutritionJournalPhotoError("invalid_image");
    }

    const output = await sharp(input, {
      failOn: "warning",
      limitInputPixels: NUTRITION_JOURNAL_PHOTO_MAX_PIXELS,
    })
      .rotate()
      .resize({
        width: NUTRITION_JOURNAL_PHOTO_MAX_EDGE,
        height: NUTRITION_JOURNAL_PHOTO_MAX_EDGE,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: 78, progressive: true })
      .toBuffer();

    if (!output.byteLength || output.byteLength > NUTRITION_JOURNAL_PHOTO_MAX_OUTPUT_BYTES) {
      throw new NutritionJournalPhotoError("invalid_image");
    }
    return output;
  } catch (error) {
    if (error instanceof NutritionJournalPhotoError) throw error;
    throw new NutritionJournalPhotoError("invalid_image");
  }
}

function safeGuessText(value: unknown, maxLength: number, allowDecimals = false): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.normalize("NFC").replace(/[\u0000-\u001f\u007f]/g, "").trim();
  const allowedText = allowDecimals ? SAFE_PORTION_TEXT : SAFE_GUESS_TEXT;
  if (
    !cleaned || cleaned.length > maxLength ||
    !allowedText.test(cleaned) ||
    (allowDecimals && cleaned.replace(/\d+\.\d+/g, "").includes(".")) ||
    cleaned.split(/\s+/).length > 8
  ) return null;
  return cleaned;
}

export function parseNutritionJournalPhotoGuesses(value: unknown): NutritionJournalPhotoGuess[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new NutritionJournalPhotoError("invalid_guess");
  }
  const payload = value as Record<string, unknown>;
  if (Object.keys(payload).length !== 1 || !Array.isArray(payload.foods) || payload.foods.length < 1 || payload.foods.length > 8) {
    throw new NutritionJournalPhotoError("invalid_guess");
  }

  const guesses = payload.foods.map((entry): NutritionJournalPhotoGuess => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new NutritionJournalPhotoError("invalid_guess");
    }
    const fields = entry as Record<string, unknown>;
    const name = safeGuessText(fields.name, 80);
    const portion = safeGuessText(fields.portion, 40, true);
    if (Object.keys(fields).length !== 2 || !name || !portion) {
      throw new NutritionJournalPhotoError("invalid_guess");
    }
    return { name, portion };
  });
  return guesses;
}

export function formatNutritionJournalPhotoDescription(
  guesses: readonly NutritionJournalPhotoGuess[],
  locale: unknown = "en",
): string {
  if (!guesses.length) throw new NutritionJournalPhotoError("invalid_guess");
  const language = nutritionJournalPhotoLocale(locale);
  const approximate = language === "es" ? "aproximadamente" : "about";
  return `${nutritionJournalPhotoCopy(language).estimatePrefix} ${guesses
    .map(({ name, portion }) => `${name} (${approximate} ${portion})`)
    .join("; ")}`;
}

export function isNutritionJournalPhotoRequestId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function parseNutritionJournalPhotoQuotaLimit(value: unknown): number | null {
  if (typeof value !== "string" || !/^\d{1,4}$/.test(value.trim())) return null;
  const limit = Number(value);
  return Number.isSafeInteger(limit) && limit >= 0 && limit <= 1000 ? limit : null;
}
