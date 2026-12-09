import { createHmac, timingSafeEqual } from "node:crypto";

// A short-lived, signed, same-browser claim that lets a Coach applicant pay before they can sign in
// (Supabase signs people in only after the email is verified). It holds only the new account id.
// It never grants app access: it only lets the server start or confirm that account's own Coach
// checkout, and payment is always re-checked with Stripe and the database.

export const COACH_REGISTRATION_COOKIE = "gymx2_coach_registration";
export const COACH_REGISTRATION_TTL_SECONDS = 24 * 60 * 60;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Encoded = { v: 1; u: string; x: number };

function mac(payload: string, secret: string) {
  return createHmac("sha256", secret)
    .update(`gymx2:coach-registration:v1:${payload}`)
    .digest();
}

export function createCoachRegistrationToken(
  userId: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
) {
  if (secret.length < 32) throw new Error("Coach registration signing key is unavailable.");
  if (!UUID_PATTERN.test(userId)) throw new Error("Invalid account id.");
  const payload: Encoded = { v: 1, u: userId.toLowerCase(), x: nowSeconds + COACH_REGISTRATION_TTL_SECONDS };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${encoded}.${mac(encoded, secret).toString("base64url")}`;
}

export function verifyCoachRegistrationToken(
  token: string | undefined | null,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): { userId: string; expiresAt: number } | null {
  if (!token || secret.length < 32 || token.length > 512) return null;
  const pieces = token.split(".");
  if (pieces.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(pieces[0]) || !/^[A-Za-z0-9_-]+$/.test(pieces[1]))
    return null;
  const actual = Buffer.from(pieces[1], "base64url");
  const expected = mac(pieces[0], secret);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(pieces[0], "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const claim = payload as Partial<Encoded>;
  if (
    claim?.v !== 1 ||
    typeof claim.u !== "string" ||
    !UUID_PATTERN.test(claim.u) ||
    typeof claim.x !== "number" ||
    !Number.isSafeInteger(claim.x) ||
    claim.x <= nowSeconds ||
    claim.x - nowSeconds > COACH_REGISTRATION_TTL_SECONDS
  )
    return null;
  return { userId: claim.u, expiresAt: claim.x };
}

// A dedicated secret when configured; otherwise the server-only Supabase secret key, with the
// domain label above keeping the two uses apart (the same pattern as the Armory waitlist).
export function coachRegistrationSecret() {
  return (
    process.env.COACH_REGISTRATION_SECRET?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    ""
  );
}
