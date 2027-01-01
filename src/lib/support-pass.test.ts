import { generateKeyPairSync, verify } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeSupportPass, supportSigningKey } from "./support-pass";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const person = {
  id: "user-fixture", name: "Prueba Ñ", email: "test@example.invalid", role: "Member",
  extra: "Must never be included",
};

afterEach(() => vi.unstubAllEnvs());

describe("support passes", () => {
  it("signs only the required claims, in seconds, with a fresh ID on every request", () => {
    const now = 1_800_000_000_999;
    const ids = new Set<string>();
    for (let i = 0; i < 2; i++) {
      const parts = makeSupportPass(person, privateKey, now).split(".");
      expect(parts).toHaveLength(3);
      const [header, payload, signature] = parts;
      expect(verify(null, Buffer.from(header + "." + payload), publicKey, Buffer.from(signature, "base64url"))).toBe(true);
      expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual({ alg: "EdDSA", typ: "JWT" });
      const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
      expect(claims).toEqual({
        iss: "gymx2", aud: "support-portal",
        jti: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
        iat: 1_800_000_000, exp: 1_800_000_060,
        sub: person.id, name: person.name, email: person.email, role: person.role,
      });
      ids.add(claims.jti);
    }
    expect(ids.size).toBe(2);
  });

  it("fails closed without surfacing parser diagnostics or key material", () => {
    const other = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;
    const jwk = privateKey.export({ format: "jwk" });
    vi.stubEnv("SUPPORT_CHAT_ENABLED", "true");
    for (const raw of [
      undefined, "", "broken-private-text", "null", "{}",
      JSON.stringify(publicKey.export({ format: "jwk" })),
      JSON.stringify(other.export({ format: "jwk" })),
      JSON.stringify({ ...jwk, x: "wrong-public-part" }),
      JSON.stringify({ ...jwk, d: "broken-private-text" }),
    ]) {
      vi.stubEnv("SUPPORT_CHAT_SIGNING_KEY", raw);
      expect(supportSigningKey()).toBeNull();
    }
    expect(() => makeSupportPass(person, other)).toThrow(/^Support signing key is invalid\.$/);
  });
});
