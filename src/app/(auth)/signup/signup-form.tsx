"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useActionState, useEffect, useRef, useState, useTransition } from "react";
import { Field } from "@/components/form-parts";
import { setLocale } from "@/i18n/actions";
import { useLocale, useT } from "@/i18n/client";
import { translateServerText } from "@/i18n/server-text";
import { LOCALE_NAME, LOCALES } from "@/i18n/config";
import { formatMoney } from "@/lib/armory";
import { US_STATES } from "@/lib/credentials";
import {
  isNutritionSignupType,
  SIGNUP_MONTHLY_PRICES,
  type SignupAccountType,
} from "@/lib/signup";
import {
  resendSignupCode,
  signUp,
  verifySignupEmail,
  type SignupActionState,
} from "../actions";
import type { ActionState } from "@/lib/types";

export function SignupForm({
  next,
  initialAccountType = "member",
  startWithVerification = false,
  initialVerificationEmail,
}: {
  next?: string;
  initialAccountType?: SignupAccountType;
  startWithVerification?: boolean;
  // Coach registration already knows the address it is waiting to verify.
  initialVerificationEmail?: string;
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const emailInput = useRef<HTMLInputElement>(null);
  const [switchingLocale, startLocaleTransition] = useTransition();
  const [accountType, setAccountType] = useState<SignupAccountType>(initialAccountType);
  const [professionalRegion, setProfessionalRegion] = useState("");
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
  const nutritionRequest = isNutritionSignupType(accountType);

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
      : activeVerification?.email ?? initialVerificationEmail ?? "";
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
  const signupHref = next
    ? `/signup?as=${accountType}&next=${encodeURIComponent(next)}`
    : `/signup?as=${accountType}`;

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
              router.replace(signupHref);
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
    ? `/signup?as=${accountType}&verify=1&next=${encodeURIComponent(next)}`
    : `/signup?as=${accountType}&verify=1`;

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
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium">{t.auth.signup.accountTypeLabel}</legend>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {([
              ["member", t.auth.signup.memberChoice, t.auth.signup.memberChoiceHint],
              ["coach", t.auth.signup.coachChoice, t.auth.signup.coachChoiceHint],
              ["nutritionist", t.auth.signup.nutritionistChoice, t.auth.signup.nutritionistChoiceHint],
              ["coach_nutritionist", t.auth.signup.combinedChoice, t.auth.signup.combinedChoiceHint],
            ] as const).map(([value, label, hint]) => (
              <label
                key={value}
                className={`flex min-h-24 cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm ${accountType === value ? "border-accent bg-surface" : "border-border"}`}
              >
                <input
                  type="radio"
                  name="account_type"
                  value={value}
                  checked={accountType === value}
                  onChange={() => setAccountType(value)}
                  className="mt-0.5 size-4 shrink-0 accent-accent"
                />
                <span>
                  <span className="font-medium">{label}</span>
                  <span className="mt-1 block text-muted">{hint}</span>
                  <span className="mt-2 block space-y-1">
                    {SIGNUP_MONTHLY_PRICES[value].map((price) => (
                      <span
                        key={price.key}
                        className="block text-base font-semibold text-foreground"
                      >
                        {(price.key === "basic" || price.key === "premium") && (
                          <>{t.auth.signup.monthlyPriceLabels[price.key]}{" "}</>
                        )}
                        {price.total && <>{t.auth.signup.monthlyPriceTotal}{" "}</>}
                        {formatMoney(price.amountCents)}{" "}
                        <span className="text-sm font-normal text-muted">
                          / {t.auth.signup.month}
                        </span>
                      </span>
                    ))}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <p className="text-xs text-muted">
          {accountType !== "member"
            ? t.auth.signup.coachPriceNotice
            : t.auth.signup.professionalPriceNotice}
        </p>
        {nutritionRequest && (
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">{t.auth.signup.professionalRegion}</span>
            <select
              name="requested_professional_region"
              value={professionalRegion}
              onChange={(event) => setProfessionalRegion(event.target.value)}
              className="field-input"
              required
            >
              <option value="">{t.auth.signup.chooseProfessionalRegion}</option>
              {US_STATES.map((state) => (
                <option key={state.value} value={state.value}>{state.label}</option>
              ))}
            </select>
          </label>
        )}
        {accountType !== "member" && (
          <p className="rounded-lg border border-border bg-surface p-3 text-sm text-muted">
            {accountType === "coach"
              ? t.auth.signup.coachActivationNotice
              : t.auth.signup.nutritionActivationNotice}
          </p>
        )}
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
          {accountType !== "member"
            ? t.auth.signup.coachEmailNotice
            : t.auth.signup.emailRequiredNotice}
        </p>
        {signupState.error && (
          <p role="alert" className="text-sm text-danger">
            {translateServerText(signupState.error, locale)}
          </p>
        )}
        <button type="submit" disabled={signupPending} className="btn-primary w-full">
          {signupPending
            ? t.auth.signup.pending
            : accountType !== "member"
              ? t.auth.signup.coachSubmit
              : t.auth.signup.submit}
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
