import { nutritionJournalPhotoCopy } from "@/lib/nutrition-journal-photo-copy";

export const NUTRITION_JOURNAL_PHOTO_CLIENT_MAX_BYTES = 3_500_000;

export type NutritionJournalPhotoRetry = { identity: string; requestId: string };

export function reviewableNutritionJournalPhotoSuggestion(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const suggestion = value.trim();
  return suggestion || null;
}

export function canUseNutritionJournalPhotoSuggestion(value: string): boolean {
  const suggestion = value.trim();
  return suggestion.length > 0 && suggestion.length <= 120;
}

export function nutritionJournalPhotoRequestId(
  identity: string | null,
  previous: NutritionJournalPhotoRetry | null,
  createRequestId: () => string,
): string {
  return identity && previous?.identity === identity ? previous.requestId : createRequestId();
}

export function nutritionJournalPhotoResponseIsInProgress(
  status: number,
  error: unknown,
): boolean {
  return status === 409 && typeof error === "string" && [
    nutritionJournalPhotoCopy("en").inProgress,
    nutritionJournalPhotoCopy("es").inProgress,
  ].some((message) => message === error);
}

export function nutritionJournalPhotoRetryAfterResponse(
  identity: string | null,
  requestId: string,
  responseWasReadable: boolean,
  responseIsInProgress = false,
): NutritionJournalPhotoRetry | null {
  return (!responseWasReadable || responseIsInProgress) && identity ? { identity, requestId } : null;
}

export async function nutritionJournalPhotoRetryIdentity(
  file: Pick<Blob, "size" | "arrayBuffer">,
): Promise<string | null> {
  if (file.size <= 0 || file.size > NUTRITION_JOURNAL_PHOTO_CLIENT_MAX_BYTES) return null;
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  try {
    // Only the bounded upload Blob is read; the byte buffer is local to this call and never stored.
    const digest = await subtle.digest("SHA-256", await file.arrayBuffer());
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}
