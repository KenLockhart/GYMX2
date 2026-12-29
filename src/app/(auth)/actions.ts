"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { attributeSignup } from "@/lib/affiliate-server";
import { rememberLocale } from "@/i18n/actions";
import { isLocale } from "@/i18n/config";
import { REFERRAL_COOKIE } from "@/lib/affiliates";
import { getSiteUrl } from "@/lib/supabase/env";
import {
  PROFESSIONAL_JOIN_PATH,
  isProfessionalAccountType,
  signupNextPath,
} from "@/lib/coach-registration";
import {
  COACH_REGISTRATION_COOKIE,
  COACH_REGISTRATION_TTL_SECONDS,
  coachRegistrationSecret,
  createCoachRegistrationToken,
} from "@/lib/coach-registration-token";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getFreeInviteRedemption,
  freeInviteConfiguredPriceId,
  FREE_INVITE_ROLES,
  reserveFreeInviteSignup,
  type FreeInviteRole,
  validateFreeInviteCode as validateFreeInviteCodeServer,
} from "@/lib/free-invites";
import {
  createFreeInviteSetupCheckout,
  getFreeInviteSetupContext,
  provisionFreeInviteSignup,
} from "@/lib/free-invite-lifecycle";
import {
  beginMemberRegistration,
  clearMemberRegistrationCookie,
  completeMemberRegistration,
} from "@/lib/member-registration-server";
import type { ActionState } from "@/lib/types";
import {
  emailSchema,
  newPasswordSchema,
  safeRedirectPath,
  signInSchema,
  signUpSchema,
} from "@/lib/validation";

function text(formData: FormData, name: string) {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

function singleOptionalText(formData: FormData, name: string) {
  const values = formData.getAll(name);
  if (values.length === 0) return undefined;
  if (values.length !== 1 || typeof values[0] !== "string") return null;
  return values[0];
}

export type SignupActionState = ActionState & {
  verification?: { email: string; next: string; resendAfter: number };
  checkout?: { url: string };
  checkoutRetry?: boolean;
};

const FREE_INVITE_REDEMPTION_COOKIE = "gymx2_free_invite_redemption";
const FREE_INVITE_REDEMPTION_TTL_SECONDS = 24 * 60 * 60;
const FREE_INVITE_REDEMPTION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isFreeInviteRole(value: string): value is FreeInviteRole {
  return (FREE_INVITE_ROLES as readonly string[]).includes(value);
}

function setFreeInviteRedemptionCookie(store: Awaited<ReturnType<typeof cookies>>, redemptionId: string) {
  if (!FREE_INVITE_REDEMPTION_ID_PATTERN.test(redemptionId)) throw new Error("Invalid invite reservation.");
  store.set(FREE_INVITE_REDEMPTION_COOKIE, redemptionId, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/signup",
    maxAge: FREE_INVITE_REDEMPTION_TTL_SECONDS,
  });
}

function clearFreeInviteRedemptionCookie(store: Awaited<ReturnType<typeof cookies>>) {
  store.set(FREE_INVITE_REDEMPTION_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/signup",
    maxAge: 0,
  });
}

async function startFreeInviteSignup(input: {
  email: string;
  password: string;
  displayName: string;
  accountType: string;
  professionalRegion: string | null;
  locale: "en" | "es";
  next: string;
  inviteCode: string;
  setupSessionId: string;
  billingConsent: boolean;
  store: Awaited<ReturnType<typeof cookies>>;
}): Promise<SignupActionState> {
  if (!input.billingConsent) return { error: "Confirm the invite billing terms before continuing." };
  if (!isFreeInviteRole(input.accountType)) return { error: "Choose the role named on the invite." };

  let redemptionId = input.store.get(FREE_INVITE_REDEMPTION_COOKIE)?.value ?? "";
  let redemption = redemptionId ? await getFreeInviteRedemption(redemptionId) : null;
  if (redemptionId && !redemption) {
    clearFreeInviteRedemptionCookie(input.store);
    redemptionId = "";
  }

  if (!redemption && input.inviteCode) {
    const validation = await validateFreeInviteCodeServer(input.inviteCode);
    if (!validation.ok) return { error: validation.error };
    if (
      validation.data.role !== input.accountType ||
      validation.data.email.trim().toLowerCase() !== input.email.trim().toLowerCase()
    ) return { error: "Use the invited email address and role to continue." };
    const { deferredClaim, role, duration, requiresCard, email } = validation.data;
    if (deferredClaim) {
      if (role !== "coach" || duration !== 6 || requiresCard) {
        return { error: "The invite terms could not be verified." };
      }
      // The auth trigger locks this exact invite generation before committing
      // the account. The term starts only when the recipient verifies email.
      const { data, error } = await createAdminClient().auth.admin.createUser({
        email,
        password: input.password,
        email_confirm: false,
        user_metadata: { display_name: input.displayName, account_type: role, coach_requested: "true", locale: input.locale },
        app_metadata: { gymx2_deferred_coach: deferredClaim },
      });
      if (error || !data.user?.id) {
        return { error: "We couldn't create the invited account. Check the latest invitation or try signing in." };
      }
      return sendInviteVerification(email, input.next, input.store);
    }
    const reserved = await reserveFreeInviteSignup({
      code: input.inviteCode,
      email: input.email,
      role: validation.data.role,
      billingConsent: input.billingConsent,
    });
    if (!reserved.ok) return { error: reserved.error };
    redemptionId = reserved.data.redemptionId;
    try {
      setFreeInviteRedemptionCookie(input.store, redemptionId);
    } catch {
      return { error: "We couldn't securely save this invite in the browser. Reopen the invite link and try again." };
    }
    redemption = await getFreeInviteRedemption(redemptionId);
  }

  if (!redemption || !redemptionId) {
    return { error: "This invite is not available. Open the original invitation and try again." };
  }
  if (
    redemption.email.trim().toLowerCase() !== input.email.trim().toLowerCase() ||
    redemption.role !== input.accountType
  ) return { error: "Use the invited email address and role to continue." };

  if (redemption.duration !== "lifetime") {
    if (!redemption.setupSessionId) {
      try {
        const { url } = await createFreeInviteSetupCheckout({
          inviteId: redemption.inviteId,
          redemptionId,
          email: redemption.email,
          priceId: freeInviteConfiguredPriceId(redemption.role),
          siteUrl: getSiteUrl(),
        });
        return { checkout: { url } };
      } catch {
        return { error: "We couldn't start secure card setup. Keep this page open and try again." };
      }
    }
    const setupContext = await getFreeInviteSetupContext({
      redemptionId,
      sessionId: input.setupSessionId || undefined,
    }).catch(() => null);
    if (!setupContext) return { error: "We couldn't verify card setup. Resume checkout from this page." };
    if (!setupContext.paymentReady) {
      if (setupContext.checkoutUrl) return { checkout: { url: setupContext.checkoutUrl } };
      return { error: "Card setup is incomplete. Resume checkout from this page." };
    }
  }

  let userId = redemption.authUserId;
  if (!userId) {
    const admin = createAdminClient();
    const { data, error } = await admin.auth.admin.createUser({
      email: redemption.email,
      password: input.password,
      email_confirm: false,
      user_metadata: {
        display_name: input.displayName,
        account_type: redemption.role,
        requested_professional_region: input.professionalRegion ?? "",
        coach_requested: String(redemption.role !== "member"),
        locale: input.locale,
      },
      app_metadata: { free_invite_redemption_id: redemptionId },
    });
    if (error || !data.user?.id) {
      return { error: "We couldn't create the account for this invite. Try logging in or contact support." };
    }
    userId = data.user.id;
  }

  const boundRedemption = await getFreeInviteRedemption(redemptionId);
  if (!boundRedemption || boundRedemption.authUserId !== userId ||
      !["account_created", "active_comp"].includes(boundRedemption.state)) {
    return { error: "The invited account is being prepared. Keep this page open and try again shortly." };
  }
  const provisioned = await provisionFreeInviteSignup({
    inviteId: boundRedemption.inviteId,
    redemptionId,
    userId,
  });
  if (!provisioned.ok) {
    return { error: "The invite is ready, but billing is still being prepared. Try again shortly." };
  }

  clearFreeInviteRedemptionCookie(input.store);
  return sendInviteVerification(redemption.email, input.next, input.store);
}

async function sendInviteVerification(
  email: string, next: string, store: Awaited<ReturnType<typeof cookies>>,
): Promise<SignupActionState> {
  const supabase = await createClient();
  const { error: resendError } = await supabase.auth.resend({
    type: "signup",
    email,
    options: { emailRedirectTo: `${getSiteUrl()}/auth/confirm?next=${encodeURIComponent(next)}` },
  });
  if (resendError) {
    return { error: "The invite is ready. We couldn't send the verification code yet; try again shortly." };
  }
  store.delete(REFERRAL_COOKIE);
  return {
    verification: {
      email,
      next,
      resendAfter: Date.now() + 60_000,
    },
  };
}

type SignupResendActionState = ActionState & { cooldownUntil?: number };

export async function validateFreeInviteCode(code: string) {
  const result = await validateFreeInviteCodeServer(code);
  if (!result.ok) return result;
  const { email, duration, role, requiresCard, expiresAt } = result.data;
  return { ok: true as const, data: { email, duration, role, requiresCard, expiresAt } };
}

export async function loadFreeInviteSetupState(sessionId?: string): Promise<
  | { ok: true; email: string; role: FreeInviteRole; duration: 1 | 3 | 6 | 12 | "lifetime"; requiresCard: true; status: "ready" | "open"; checkoutUrl: string | null }
  | { ok: false; error: string }
> {
  const store = await cookies();
  const redemptionId = store.get(FREE_INVITE_REDEMPTION_COOKIE)?.value;
  const redemption = redemptionId ? await getFreeInviteRedemption(redemptionId) : null;
  if (!redemption || redemption.duration === "lifetime") {
    return { ok: false, error: "We couldn't restore this invite setup. Open the original invitation again." };
  }
  const context = await getFreeInviteSetupContext({
    redemptionId: redemption.redemptionId,
    sessionId: sessionId || undefined,
  }).catch(() => null);
  if (!context) return { ok: false, error: "We couldn't verify this card setup. Resume from the invite email." };
  if (context.duration !== redemption.duration) {
    return { ok: false, error: "This invite setup no longer matches its reservation." };
  }
  const paymentReady = context.paymentReady === true || redemption.state === "payment_ready" || redemption.state === "account_created" || redemption.state === "active_comp";
  if (!paymentReady && !context.checkoutUrl) {
    return { ok: false, error: "Card setup is incomplete. Reopen the checkout from this page." };
  }
  return {
    ok: true,
    email: context.email,
    role: context.role,
    duration: redemption.duration,
    requiresCard: true,
    status: paymentReady ? "ready" : "open",
    checkoutUrl: paymentReady ? null : context.checkoutUrl,
  };
}

export async function signIn(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = signInSchema.safeParse({
    email: text(formData, "email"),
    password: text(formData, "password"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const supabase = await createClient();
  const { data: signedIn, error } = await supabase.auth.signInWithPassword(
    parsed.data,
  );
  if (error)
    return {
      error:
        "That email and password didn't match, or the email isn't confirmed yet.",
    };

  // Use the language saved on the account on this browser too.
  if (signedIn.user) {
    const { data: saved } = await supabase
      .from("profiles")
      .select("locale")
      .eq("id", signedIn.user.id)
      .maybeSingle();
    if (isLocale(saved?.locale)) await rememberLocale(saved.locale);
  }

  redirect(safeRedirectPath(text(formData, "next")));
}

export async function signUp(
  _: ActionState,
  formData: FormData,
): Promise<SignupActionState> {
  const parsed = signUpSchema.safeParse({
    display_name: text(formData, "display_name"),
    email: text(formData, "email"),
    password: text(formData, "password"),
    account_type: singleOptionalText(formData, "account_type"),
    requested_professional_region: singleOptionalText(
      formData,
      "requested_professional_region",
    ),
    coach_requested: formData.get("coach_requested") === "on",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const {
    display_name,
    email,
    password,
    account_type,
    coach_requested,
    requested_professional_region,
  } = parsed.data;
  const defaultNext = account_type === "member" ? "/dashboard" : "/profile";
  // A professional applicant always continues in professional registration (payment, then
  // onboarding), including after the email verification link.
  const next = signupNextPath(
    account_type,
    safeRedirectPath(text(formData, "next"), defaultNext),
  );
  const chosen = text(formData, "locale");
  const locale = isLocale(chosen) ? chosen : "en";
  await rememberLocale(locale);
  const store = await cookies();
  const inviteCode = text(formData, "invite_code").trim();
  const hasInviteReservation = Boolean(store.get(FREE_INVITE_REDEMPTION_COOKIE)?.value);
  if (inviteCode || hasInviteReservation) {
    return startFreeInviteSignup({
      email,
      password,
      displayName: display_name,
      accountType: account_type,
      professionalRegion: requested_professional_region,
      locale,
      next,
      inviteCode,
      setupSessionId: text(formData, "invite_setup_session_id"),
      billingConsent: text(formData, "invite_billing_consent") === "on",
      store,
    });
  }
  if (account_type === "member") {
    const registration = await beginMemberRegistration({
      email,
      password,
      displayName: display_name,
      locale,
      next,
      billingConsent: text(formData, "membership_consent") === "on",
    });
    if (!registration.ok) {
      return { error: registration.error, checkoutRetry: registration.canResume === true };
    }
    return { checkout: { url: registration.data.checkoutUrl } };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: {
        display_name,
        account_type,
        requested_professional_region: requested_professional_region ?? "",
        coach_requested: String(coach_requested),
        locale,
      },
      emailRedirectTo: `${getSiteUrl()}/auth/confirm?next=${encodeURIComponent(next)}`,
    },
  });
  if (error)
    return {
      error:
        "We couldn't create that account. Check your details or try logging in.",
    };

  // Came through an affiliate link? Credit them. (An email that already has an account comes back
  // with no identities, and isn't a new sign-up.)
  const referralCode = store.get(REFERRAL_COOKIE)?.value;
  if (referralCode && data.user && (data.user.identities?.length ?? 0) > 0) {
    try {
      await attributeSignup(data.user.id, referralCode);
      store.delete(REFERRAL_COOKIE);
    } catch (referralError) {
      console.error(referralError);
    }
  }

  if (data.session && data.user?.email_confirmed_at) redirect(next);

  // Professional applicants pay their membership now, before they can sign in. A signed, short-lived,
  // httpOnly cookie ties this browser to the new account so the server can start that account's own
  // checkout. An email that already has an account comes back with no identities: no cookie then.
  if (
    isProfessionalAccountType(account_type) &&
    data.user &&
    (data.user.identities?.length ?? 0) > 0
  ) {
    const secret = coachRegistrationSecret();
    if (secret.length >= 32) {
      store.set(COACH_REGISTRATION_COOKIE, createCoachRegistrationToken(data.user.id, secret), {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: PROFESSIONAL_JOIN_PATH,
        maxAge: COACH_REGISTRATION_TTL_SECONDS,
      });
      redirect(PROFESSIONAL_JOIN_PATH);
    }
  }
  return { verification: { email, next, resendAfter: Date.now() + 60_000 } };
}

export async function finishMemberRegistration(sessionId: string): Promise<SignupActionState> {
  const completed = await completeMemberRegistration({ sessionId });
  if (!completed.ok) return { error: completed.error };
  const next = safeRedirectPath(completed.data.next, "/dashboard");
  await rememberLocale(completed.data.locale);
  const supabase = await createClient();
  const { error } = await supabase.auth.resend({
    type: "signup",
    email: completed.data.email,
    options: { emailRedirectTo: `${getSiteUrl()}/auth/confirm?next=${encodeURIComponent(next)}` },
  });
  if (error) {
    return { error: "Payment is confirmed. We couldn't send the verification code yet; retry this page shortly." };
  }

  const store = await cookies();
  const referralCode = store.get(REFERRAL_COOKIE)?.value;
  if (referralCode) {
    try {
      await attributeSignup(completed.data.userId, referralCode);
      store.delete(REFERRAL_COOKIE);
    } catch (referralError) {
      console.error(referralError);
    }
  }
  await clearMemberRegistrationCookie();
  return {
    verification: {
      email: completed.data.email,
      next,
      resendAfter: Date.now() + 60_000,
    },
  };
}

const signupVerificationError =
  "That code didn't work or may have expired. Check the latest email, or request a new code.";

export async function verifySignupEmail(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const emailResult = emailSchema.safeParse({ email: text(formData, "email") });
  const token = text(formData, "token").replace(/ /g, "");
  if (!emailResult.success || !/^\d{6,10}$/.test(token)) {
    return { error: signupVerificationError };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({
    email: emailResult.data.email,
    token,
    type: "email",
  });
  if (error || !data.session) return { error: signupVerificationError };

  redirect(safeRedirectPath(text(formData, "next")));
}

const resendSignupMessage =
  "If an account is waiting for email verification at that address, a new code is on its way.";

export async function resendSignupCode(
  _: ActionState,
  formData: FormData,
): Promise<SignupResendActionState> {
  const emailResult = emailSchema.safeParse({ email: text(formData, "email") });
  if (!emailResult.success)
    return { message: resendSignupMessage, cooldownUntil: Date.now() + 60_000 };

  const { data: registrationStatus, error: statusError } = await createAdminClient().rpc(
    "service_member_signup_verification_status",
    { target_email: emailResult.data.email.trim().toLowerCase() },
  );
  if (statusError || !["not_registration", "paid"].includes(String(registrationStatus))) {
    return { message: resendSignupMessage, cooldownUntil: Date.now() + 60_000 };
  }

  const next = safeRedirectPath(text(formData, "next"));
  try {
    const supabase = await createClient();
    await supabase.auth.resend({
      type: "signup",
      email: emailResult.data.email,
      options: {
        emailRedirectTo: `${getSiteUrl()}/auth/confirm?next=${encodeURIComponent(next)}`,
      },
    });
  } catch {
    // Keep the same neutral response and let Supabase enforce its resend limits.
  }
  return { message: resendSignupMessage, cooldownUntil: Date.now() + 60_000 };
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/");
}

export async function requestPasswordReset(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = emailSchema.safeParse({ email: text(formData, "email") });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const supabase = await createClient();
  await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${getSiteUrl()}/auth/confirm?next=/reset-password`,
  });

  // The same reply either way, so this form can't reveal who has an account.
  return {
    message: "If that email has an account, a reset link is on its way.",
  };
}

export async function updatePassword(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = newPasswordSchema.safeParse({
    password: text(formData, "password"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser(parsed.data);
  if (error)
    return {
      error:
        "We couldn't update your password. Request a new reset link and try again.",
    };

  redirect("/dashboard");
}
