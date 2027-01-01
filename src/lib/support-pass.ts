import "server-only";
import { createPrivateKey, createPublicKey, randomUUID, sign, type KeyObject } from "node:crypto";
import { isProfessionalTier, platformPlan } from "@/lib/platform-memberships";
import type { readRegistrationSession } from "@/lib/registration-session";

export type SupportSession = Awaited<ReturnType<typeof readRegistrationSession>>;
type SupportPerson = { id: string; name: string; email: string; role: string };

// The owner view substitutes another person's id and email. Never sign that identity.
export function supportIdentity(session: SupportSession) {
  if (!session || session.support) return null;
  const { user, access } = session;
  if (access.state === "closed" || access.state === "verify" ||
      !("email_confirmed_at" in user) || !user.email_confirmed_at || !user.email?.trim()) return null;

  const role = access.state === "admin" ? "Admin"
    : isProfessionalTier(access.plan) ? platformPlan(access.plan).label : "Member";
  return { id: user.id, email: user.email, role };
}

// A malformed JWK can appear in parser errors. Treat all configuration failures alike.
export function supportSigningKey(): KeyObject | null {
  if (process.env.SUPPORT_CHAT_ENABLED !== "true") return null;
  const raw = process.env.SUPPORT_CHAT_SIGNING_KEY;
  if (!raw) return null;
  try {
    const jwk = JSON.parse(raw);
    if (jwk.kty !== "OKP" || jwk.crv !== "Ed25519" || typeof jwk.d !== "string" ||
        !/^[\w-]{43}$/.test(jwk.d)) return null;
    const key = createPrivateKey({ key: jwk, format: "jwk" });
    if (key.asymmetricKeyType !== "ed25519" ||
        createPublicKey(key).export({ format: "jwk" }).x !== jwk.x) return null;
    return key;
  } catch {
    return null;
  }
}

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

// The portal must consume each jti only once, even within the 60-second window.
export function makeSupportPass(person: SupportPerson, key: KeyObject, now = Date.now()): string {
  if (key.type !== "private" || key.asymmetricKeyType !== "ed25519") {
    throw new Error("Support signing key is invalid.");
  }
  const iat = Math.floor(now / 1000);
  const header = part({ alg: "EdDSA", typ: "JWT" });
  const payload = part({
    iss: "gymx2", aud: "support-portal", jti: randomUUID(), iat, exp: iat + 60,
    sub: person.id, name: person.name, email: person.email, role: person.role,
  });
  const text = `${header}.${payload}`;
  return `${text}.${sign(null, Buffer.from(text), key).toString("base64url")}`;
}
