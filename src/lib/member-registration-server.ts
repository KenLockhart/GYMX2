import "server-only";

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { isLocale, type Locale } from "@/i18n/config";
import { safeRedirectPath, signUpSchema } from "@/lib/validation";
import {
  confirmPaidRegularMemberCheckout,
  createPlatformCheckoutSession,
  getPlatformBillingState,
  getPlatformEntitlement,
  PlatformMembershipError,
} from "@/lib/platform-membership-server";
import { createAdminClient } from "@/lib/supabase/admin";

export const MEMBER_REGISTRATION_COOKIE = "gymx2_member_registration";
export const MEMBER_REGISTRATION_TTL_SECONDS = 24 * 60 * 60;

const CLAIM_PURPOSE = "member-preverification-registration";
const USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UUID_PATTERN = USER_ID_PATTERN;
const REGISTRATION_MARKER = "gymx2_member_registration_id";

type RegistrationClaim = {
  v: 1;
  p: typeof CLAIM_PURPOSE;
  u: string;
  r: string;
  x: number;
  n: string;
};

type RegistrationApplicant = {
  userId: string;
  email: string;
  registrationId: string;
  next: string;
  locale: Locale;
};

export type MemberRegistrationResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; canResume?: boolean };

export function isMemberAuthEmailDeliveryReady() {
  // Supabase's built-in mailer is supported when no custom hook has been enabled.
  // createUser never sends a verification. Only finishMemberRegistration dispatches
  // it after paid proof. A verified email alone never grants workspace access.
  if (process.env.GYMX2_AUTH_EMAIL_HOOK_READY === undefined) {
    return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SECRET_KEY);
  }
  return process.env.GYMX2_AUTH_EMAIL_HOOK_READY === "true" &&
    Boolean(process.env.SEND_EMAIL_HOOK_SECRET?.trim()) &&
    Boolean(process.env.RESEND_API_KEY?.trim());
}

function signingSecret() {
  return process.env.MEMBER_REGISTRATION_SECRET?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim() || "";
}

function signature(payload: string, secret: string) {
  return createHmac("sha256", secret)
    .update(`gymx2:${CLAIM_PURPOSE}:v1:${payload}`)
    .digest();
}

export function createMemberRegistrationToken(
  userId: string,
  registrationId: string,
  next: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
) {
  if (secret.length < 32) throw new Error("Member registration signing key is unavailable.");
  if (!USER_ID_PATTERN.test(userId) || !UUID_PATTERN.test(registrationId))
    throw new Error("Invalid member registration claim.");
  const claim: RegistrationClaim = {
    v: 1,
    p: CLAIM_PURPOSE,
    u: userId.toLowerCase(),
    r: registrationId.toLowerCase(),
    x: nowSeconds + MEMBER_REGISTRATION_TTL_SECONDS,
    n: safeRedirectPath(next, "/dashboard"),
  };
  const encoded = Buffer.from(JSON.stringify(claim)).toString("base64url");
  return `${encoded}.${signature(encoded, secret).toString("base64url")}`;
}

export function verifyMemberRegistrationToken(
  token: string | undefined | null,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
) {
  if (!token || secret.length < 32 || token.length > 1024) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]+$/.test(parts[1]))
    return null;
  const actual = Buffer.from(parts[1], "base64url");
  const expected = signature(parts[0], secret);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const claim = decoded as Partial<RegistrationClaim>;
  if (
    claim?.v !== 1 || claim.p !== CLAIM_PURPOSE ||
    typeof claim.u !== "string" || !USER_ID_PATTERN.test(claim.u) ||
    typeof claim.r !== "string" || !UUID_PATTERN.test(claim.r) ||
    typeof claim.x !== "number" || !Number.isSafeInteger(claim.x) ||
    claim.x <= nowSeconds || claim.x - nowSeconds > MEMBER_REGISTRATION_TTL_SECONDS ||
    typeof claim.n !== "string" || safeRedirectPath(claim.n, "/dashboard") !== claim.n
  ) return null;
  return {
    userId: claim.u,
    registrationId: claim.r,
    expiresAt: claim.x,
    next: claim.n,
  };
}

function cookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/signup",
    maxAge: MEMBER_REGISTRATION_TTL_SECONDS,
  };
}

async function storeRegistrationCookie(applicant: RegistrationApplicant) {
  const secret = signingSecret();
  const token = createMemberRegistrationToken(
    applicant.userId,
    applicant.registrationId,
    applicant.next,
    secret,
  );
  const store = await cookies();
  store.set(MEMBER_REGISTRATION_COOKIE, token, cookieOptions());
}

async function readApplicantFromCookie(): Promise<RegistrationApplicant | null> {
  const store = await cookies();
  const claim = verifyMemberRegistrationToken(
    store.get(MEMBER_REGISTRATION_COOKIE)?.value,
    signingSecret(),
  );
  if (!claim) return null;

  const db = createAdminClient();
  const [{ data: result, error: userError }, { data: profile, error: profileError }] = await Promise.all([
    db.auth.admin.getUserById(claim.userId),
    db.from("profiles").select("role").eq("id", claim.userId).maybeSingle(),
  ]);
  const user = result?.user;
  if (
    userError || profileError || !user || !profile || profile.role !== "member" ||
    !user.email || user.email_confirmed_at ||
    user.user_metadata?.account_type !== "member" ||
    user.app_metadata?.[REGISTRATION_MARKER] !== claim.registrationId
  ) return null;
  const locale = isLocale(user.user_metadata?.locale) ? user.user_metadata.locale : "en";
  return {
    userId: user.id,
    email: user.email,
    registrationId: claim.registrationId,
    next: claim.next,
    locale,
  };
}

function checkoutError(error: unknown) {
  if (!(error instanceof PlatformMembershipError))
    return "We couldn't start checkout. Your signup is saved in this browser; try again here.";
  switch (error.code) {
    case "not_configured":
    case "price_unavailable":
    case "invalid_price":
      return "Member payments aren't available right now. Try checkout again later in this browser.";
    case "checkout_pending":
      return "A checkout is already open for this signup. Resume it in this browser.";
    case "active_membership":
    case "already_entitled":
      return "This account already has Member access. Sign in or contact support if you need help.";
    default:
      return "We couldn't start checkout. Your signup is saved in this browser; try again here.";
  }
}

async function checkout(applicant: RegistrationApplicant): Promise<MemberRegistrationResult<{ checkoutUrl: string }>> {
  try {
    const checkoutUrl = await createPlatformCheckoutSession(
      { id: applicant.userId, email: applicant.email },
      "regular",
      { memberConsent: true, mediaPlusConsent: false, memberRegistrationReturn: true },
    );
    return { ok: true, data: { checkoutUrl } };
  } catch (error) {
    return { ok: false, error: checkoutError(error), canResume: true };
  }
}

export async function beginMemberRegistration(input: {
  email: string;
  password: string;
  displayName: string;
  locale: string;
  next: string;
  billingConsent: boolean;
}): Promise<MemberRegistrationResult<{ checkoutUrl: string }>> {
  if (!isMemberAuthEmailDeliveryReady())
    return { ok: false, error: "Member email verification is not ready yet. Try again later." };
  if (!input.billingConsent)
    return { ok: false, error: "Confirm the Member monthly payment before continuing." };

  const parsed = signUpSchema.safeParse({
    display_name: input.displayName,
    email: input.email,
    password: input.password,
    account_type: "member",
    coach_requested: false,
  });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check your signup details." };

  const existing = await readApplicantFromCookie().catch(() => null);
  if (existing) {
    if (existing.email.trim().toLowerCase() !== parsed.data.email)
      return { ok: false, error: "A Member signup is already in progress in this browser. Resume or finish that signup first.", canResume: true };
    return checkout(existing);
  }

  const locale = isLocale(input.locale) ? input.locale : "en";
  const next = safeRedirectPath(input.next, "/dashboard");
  const registrationId = randomUUID();
  let createdUserId: string;
  try {
    const db = createAdminClient();
    const { data, error } = await db.auth.admin.createUser({
      email: parsed.data.email,
      password: parsed.data.password,
      email_confirm: false,
      user_metadata: {
        display_name: parsed.data.display_name,
        account_type: "member",
        requested_professional_region: "",
        coach_requested: "false",
        locale,
      },
      app_metadata: { [REGISTRATION_MARKER]: registrationId },
    });
    if (error || !data.user?.id || !data.user.email || data.user.email_confirmed_at)
      return { ok: false, error: "We couldn't start this signup. If you already verified this email, log in. Otherwise, contact support to recover a signup started in another browser." };
    createdUserId = data.user.id;
  } catch {
    return { ok: false, error: "We couldn't start this signup. If you already verified this email, log in. Otherwise, contact support to recover a signup started in another browser." };
  }

  const applicant: RegistrationApplicant = {
    userId: createdUserId,
    email: parsed.data.email,
    registrationId,
    next,
    locale,
  };
  try {
    await storeRegistrationCookie(applicant);
  } catch {
    return { ok: false, error: "We couldn't secure this signup in the current browser. Contact support to recover it safely." };
  }
  return checkout(applicant);
}

export async function resumeMemberCheckout(): Promise<MemberRegistrationResult<{ checkoutUrl: string }>> {
  if (!isMemberAuthEmailDeliveryReady())
    return { ok: false, error: "Member email verification is not ready yet. Try again later." };
  const applicant = await readApplicantFromCookie().catch(() => null);
  if (!applicant)
    return { ok: false, error: "This browser has no active Member checkout to resume. Start signup again or contact support for help." };
  return checkout(applicant);
}

export async function completeMemberRegistration(input: {
  sessionId: string;
}): Promise<MemberRegistrationResult<{ userId: string; email: string; next: string; locale: Locale }>> {
  if (typeof input?.sessionId !== "string" || !/^cs_[A-Za-z0-9_]{8,240}$/.test(input.sessionId))
    return { ok: false, error: "We couldn't verify this Member checkout. Resume checkout in the browser where you started signup." };

  const applicant = await readApplicantFromCookie().catch(() => null);
  if (!applicant)
    return { ok: false, error: "We couldn't verify this Member checkout. Resume checkout in the browser where you started signup." };
  const paid = await confirmPaidRegularMemberCheckout(input.sessionId, applicant.userId).catch(() => false);
  if (!paid)
    return { ok: false, error: "Payment is not confirmed yet. Finish checkout in the browser where you started signup." };

  const [billing, entitlement] = await Promise.all([
    getPlatformBillingState(applicant.userId).catch(() => ({ ok: false as const, error: "lookup" as const })),
    getPlatformEntitlement(applicant.userId).catch(() => ({ ok: false as const, error: "lookup" as const })),
  ]);
  if (
    !billing.ok || billing.state.activeSubscription?.tier !== "regular" ||
    billing.state.activeSubscription.free_invite_id ||
    !entitlement.ok || entitlement.entitlement?.tier !== "regular" || entitlement.entitlement.source !== "stripe"
  ) return { ok: false, error: "We couldn't verify Member access yet. Refresh this page or contact support." };

  return {
    ok: true,
    data: {
      userId: applicant.userId,
      email: applicant.email,
      next: applicant.next,
      locale: applicant.locale,
    },
  };
}

export async function clearMemberRegistrationCookie() {
  const store = await cookies();
  store.set(MEMBER_REGISTRATION_COOKIE, "", { ...cookieOptions(), maxAge: 0 });
}
