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
};

type SignupResendActionState = ActionState & { cooldownUntil?: number };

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
  const store = await cookies();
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
