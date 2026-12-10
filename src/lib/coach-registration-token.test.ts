import { describe, expect, it } from "vitest";
import {
  COACH_REGISTRATION_TTL_SECONDS,
  createCoachRegistrationToken,
  verifyCoachRegistrationToken,
} from "./coach-registration-token";

const SECRET = "k".repeat(40);
const USER = "f133f673-44c2-46e5-8db7-7e3bc644822d";
const NOW = 1_800_000_000;

describe("Coach registration claim", () => {
  it("round-trips the account id until it expires", () => {
    const token = createCoachRegistrationToken(USER, SECRET, NOW);
    expect(verifyCoachRegistrationToken(token, SECRET, NOW + 60)).toEqual({
      userId: USER,
      expiresAt: NOW + COACH_REGISTRATION_TTL_SECONDS,
    });
    expect(verifyCoachRegistrationToken(token, SECRET, NOW + COACH_REGISTRATION_TTL_SECONDS)).toBeNull();
  });

  it("rejects a different key, a tampered payload or signature, and junk", () => {
    const token = createCoachRegistrationToken(USER, SECRET, NOW);
    expect(verifyCoachRegistrationToken(token, "z".repeat(40), NOW)).toBeNull();
    const [payload, signature] = token.split(".");
    const forged = Buffer.from(
      JSON.stringify({ v: 1, u: "00000000-0000-4000-8000-000000000000", x: NOW + 100 }),
    ).toString("base64url");
    expect(verifyCoachRegistrationToken(`${forged}.${signature}`, SECRET, NOW)).toBeNull();
    expect(verifyCoachRegistrationToken(`${payload}.${signature.slice(0, -2)}AA`, SECRET, NOW)).toBeNull();
    expect(verifyCoachRegistrationToken("not-a-token", SECRET, NOW)).toBeNull();
    expect(verifyCoachRegistrationToken(undefined, SECRET, NOW)).toBeNull();
  });

  it("refuses to sign or verify with a short key, and signs only account ids", () => {
    expect(() => createCoachRegistrationToken(USER, "short", NOW)).toThrow();
    expect(() => createCoachRegistrationToken("../../etc", SECRET, NOW)).toThrow();
    const token = createCoachRegistrationToken(USER, SECRET, NOW);
    expect(verifyCoachRegistrationToken(token, "short", NOW)).toBeNull();
  });
});
