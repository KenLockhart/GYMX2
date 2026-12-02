export type ProgramPricingMode = "one_time" | "monthly";
export type ProgramAudience = "everyone" | "coach_members" | "selected_members";

export function parseProgramPriceCents(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(normalized)) return null;
  const [whole, fraction = ""] = normalized.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents >= 1000 && cents <= 99_999_999
    ? cents
    : null;
}

export function isProgramPricingMode(value: unknown): value is ProgramPricingMode {
  return value === "one_time" || value === "monthly";
}

export function isProgramAudience(value: unknown): value is ProgramAudience {
  return value === "everyone" || value === "coach_members" || value === "selected_members";
}

// Keep this narrow: links to ordinary instruction resources are valid. This catches
// payment destinations and explicit requests to pay the coach off-platform.
export function containsExternalProgramPaymentRequest(value: string): boolean {
  return /(?:paypal\.me|venmo\.com|cash\.app|zelle\.com|patreon\.com|ko-fi\.com|buymeacoffee\.com|checkout\.stripe\.com|buy\.stripe\.com)/i.test(value)
    || /(?:^|[^\p{L}\p{N}_])(?:pay|send|transfer|collect)(?:\s+(?:me|money|payments?))*\s+(?:outside|directly|off[- ]platform|via)(?:$|[^\p{L}\p{N}_])/iu.test(value)
    || /(?:^|[^\p{L}\p{N}_])(?:venmo|cash\s*app|paypal|zelle)\s*[:@]/iu.test(value);
}
