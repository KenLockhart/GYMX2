"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useActionState, useEffect, useRef, useState, useTransition } from "react";
import { Field } from "@/components/form-parts";
import { setLocale } from "@/i18n/actions";
import { useLocale, useT } from "@/i18n/client";
import { translateServerText } from "@/i18n/server-text";
import { LOCALE_NAME, LOCALES } from "@/i18n/config";
import {
  resendSignupCode,
  signUp,
  verifySignupEmail,
  type SignupActionState,
} from "../actions";
import type { ActionState } from "@/lib/types";

export function SignupForm({
  next,
  startWithVerification = false,
}: {
  next?: string;
  startWithVerification?: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const emailInput = useRef<HTMLInputElement>(null);
  const [switchingLocale, startLocaleTransition] = useTransition();
  const [signupState, signupAction, signupPending] = useActionState<SignupActionState, FormData>(signUp, {});
  const [verifyState, verifyAction, verifyPending] = useActionState<ActionState, FormData>(verifySignupEmail, {});
  const [resendState, resendAction, resendPending] = useActionState<
    ActionState & { cooldownUntil?: number },
    FormData
  >(resendSignupCode, {});
  const [dismissedSignupState, setDismissedSignupState] = useState<SignupActionState | null>(null);
  const [emailDraft, setEmailDraft] = useState<{ source: SignupActionState; value: string } | null>(null);
  const [verificationAttempt, setVerificationAttempt] = useState<{ source: SignupActionState; email: string } | null>(null);
  const [resendAttempt, setResendAttempt] = useState<{ source: SignupActionState; email: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  function submitSignup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => signupAction(formData));
  }

  function submitVerification(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = emailInput.current?.value ?? "";
    setVerificationAttempt({ source: signupState, email });
    const formData = new FormData(event.currentTarget);
    startTransition(() => verifyAction(formData));
  }

  const verification = signupState.verification;
  const activeVerification =
    verification && signupState !== dismissedSignupState ? verification : undefined;
  const showingVerification = startWithVerification || Boolean(activeVerification);
  const verificationEmail =
    emailDraft?.source === signupState
      ? emailDraft.value
      : activeVerification?.email ?? "";
  const verifyNext = verification?.next ?? next ?? "/dashboard";
  const cooldownUntil = Math.max(
    activeVerification?.resendAfter ?? 0,
    resendState.cooldownUntil ?? 0,
  );
  const cooldown = Math.max(0, Math.ceil((cooldownUntil - now) / 1000));
  const showVerificationError =
    verificationAttempt?.source === signupState &&
    verificationAttempt.email === verificationEmail &&
    verifyState.error;
  const showResendMessage =
    resendAttempt?.source === signupState &&
    resendAttempt.email === verificationEmail &&
    resendState.message &&
    !resendPending;

  if (showingVerification) {
    return (
      <section className="space-y-4" aria-labelledby="signup-verify-title">
        <div className="space-y-2">
          <h2 id="signup-verify-title" className="text-2xl font-semibold">
            {t.auth.signup.verifyTitle}
          </h2>
          <p className="text-sm text-muted">
            {verificationEmail ? (
              <>
                {t.auth.signup.verifySentTo}{" "}
                <strong className="text-foreground">{verificationEmail}</strong>.
              </>
            ) : (
              t.auth.signup.verifyPrompt
            )}
          </p>
          <p className="text-sm text-muted">{t.auth.signup.verifyHelp}</p>
          <p className="text-sm text-muted">{t.auth.signup.linkAlternative}</p>
          <p className="text-sm text-muted">
            {t.auth.signup.alreadyVerified}{" "}
            <Link
              href={next ? `/login?next=${encodeURIComponent(next)}` : "/login"}
              className="text-link"
            >
              {t.auth.signup.login}
            </Link>
          </p>
        </div>

        <form action={verifyAction} onSubmit={submitVerification} className="space-y-4">
          <input type="hidden" name="next" value={verifyNext} />
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">{t.auth.email}</span>
            <input
              ref={emailInput}
              className="field-input"
              name="email"
              type="email"
              autoComplete="email"
              value={verificationEmail}
              onChange={(event) => setEmailDraft({ source: signupState, value: event.target.value })}
              maxLength={254}
              required
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">{t.auth.signup.codeLabel}</span>
            <input
              className="field-input"
              name="token"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9 ]{6,12}"
              minLength={6}
              maxLength={12}
              required
              aria-describedby="signup-code-hint"
            />
          </label>
          <p id="signup-code-hint" className="text-xs text-muted">
            {t.auth.signup.codeHint}
          </p>
          {showVerificationError && verifyState.error && (
            <p role="alert" className="text-sm text-danger">
              {translateServerText(verifyState.error, locale)}
            </p>
          )}
          <button type="submit" disabled={verifyPending} className="btn-primary w-full">
            {verifyPending ? t.auth.signup.verifying : t.auth.signup.verifyButton}
          </button>
        </form>

        <div className="space-y-2">
          {showResendMessage && resendState.message && (
            <p role="status" className="text-sm text-success">
              {translateServerText(resendState.message, locale)}
            </p>
          )}
          <form
            action={resendAction}
            onSubmit={(event) => {
              if (!emailInput.current?.reportValidity()) {
                event.preventDefault();
                return;
              }
              setResendAttempt({ source: signupState, email: verificationEmail });
            }}
          >
            <input type="hidden" name="email" value={verificationEmail} readOnly />
            <input type="hidden" name="next" value={verifyNext} />
            <button
              type="submit"
              disabled={resendPending || cooldown > 0}
              className="btn-secondary w-full"
            >
              {resendPending
                ? t.auth.signup.resending
                : cooldown > 0
                  ? t.auth.signup.resendCountdown(cooldown)
                  : t.auth.signup.resend}
            </button>
          </form>
          <p className="text-xs text-muted">{t.auth.signup.resendHint}</p>
        </div>

        <button
          type="button"
          className="text-sm text-link"
          onClick={() => {
            if (startWithVerification) {
              router.replace(next ? `/signup?next=${encodeURIComponent(next)}` : "/signup");
              return;
            }
            setDismissedSignupState(signupState);
          }}
        >
          {activeVerification ? t.auth.signup.changeEmail : t.auth.signup.backToSignup}
        </button>
      </section>
    );
  }

  const verifyHref = next
    ? `/signup?verify=1&next=${encodeURIComponent(next)}`
    : "/signup?verify=1";

  return (
    <div className="space-y-4">
      <form action={signupAction} onSubmit={submitSignup} className="space-y-4">
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">{t.auth.signup.language}</span>
          <select
            value={locale}
            disabled={switchingLocale}
            onChange={(event) => {
              const chosen = event.target.value;
              startLocaleTransition(async () => {
                await setLocale(chosen);
                router.refresh();
              });
            }}
            className="field-input"
          >
            {LOCALES.map((option) => (
              <option key={option} value={option} lang={option}>
                {LOCALE_NAME[option]}
              </option>
            ))}
          </select>
          <span className="block text-xs text-muted">
            {t.auth.signup.languageHint}
          </span>
        </label>
        <input type="hidden" name="locale" value={locale} />
        {next && <input type="hidden" name="next" value={next} />}
        <Field label={t.auth.name} name="display_name" autoComplete="name" maxLength={80} required />
        <Field label={t.auth.email} name="email" type="email" autoComplete="email" maxLength={254} required />
        <Field label={t.auth.password} name="password" type="password" autoComplete="new-password" minLength={8} hint={t.auth.passwordHint} required />
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            name="coach_requested"
            className="mt-0.5 size-4 accent-accent"
          />
          <span>
            {t.auth.signup.coach}
            <span className="block text-muted">{t.auth.signup.coachHint}</span>
          </span>
        </label>
        <p className="text-sm text-muted">
          {t.auth.signup.agreeBefore}{" "}
          <Link href="/terms" className="text-link">
            {t.auth.signup.terms}
          </Link>{" "}
          {t.auth.signup.and}{" "}
          <Link href="/privacy" className="text-link">
            {t.auth.signup.privacy}
          </Link>
          {t.auth.signup.legalInEnglish}
          {t.auth.signup.agreeAfter}
        </p>
        <p className="rounded-lg border border-border bg-surface p-3 text-sm text-muted">
          {t.auth.signup.emailRequiredNotice}
        </p>
        {signupState.error && (
          <p role="alert" className="text-sm text-danger">
            {translateServerText(signupState.error, locale)}
          </p>
        )}
        <button type="submit" disabled={signupPending} className="btn-primary w-full">
          {signupPending ? t.auth.signup.pending : t.auth.signup.submit}
        </button>
      </form>
      <p className="text-center text-sm text-muted">
        <Link href={verifyHref} className="text-link">
          {t.auth.signup.alreadyHaveCode}
        </Link>
      </p>
    </div>
  );
}
