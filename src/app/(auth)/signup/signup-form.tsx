"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useActionState, useCallback, useEffect, useReducer, useRef, useState, useTransition } from "react";
import { Field } from "@/components/form-parts";
import { setLocale } from "@/i18n/actions";
import { useLocale, useT } from "@/i18n/client";
import { translateServerText } from "@/i18n/server-text";
import { LOCALE_NAME, LOCALES } from "@/i18n/config";
import { formatMoney } from "@/lib/armory";
import { US_STATES } from "@/lib/credentials";
import { platformPlan } from "@/lib/platform-memberships";
import {
  isNutritionSignupType,
  SIGNUP_MONTHLY_PRICES,
  type SignupAccountType,
} from "@/lib/signup";
import {
  resendSignupCode,
  signUp,
  loadFreeInviteSetupState,
  validateFreeInviteCode,
  verifySignupEmail,
  type SignupActionState,
} from "../actions";
import { resumeMemberCheckoutAction } from "./member-checkout/actions";
import type { ActionState } from "@/lib/types";

type FreeInviteValidation = {
  ok: true;
  email: string;
  role: SignupAccountType;
  duration: 1 | 3 | 6 | 12 | "lifetime";
  requiresCard: boolean;
};

export function signupBaseMonthlyPriceCents(accountType: SignupAccountType) {
  return platformPlan(accountType === "member" ? "regular" : accountType).priceCents;
}

export function inviteCodeFromHash(hash: string) {
  return new URLSearchParams(hash.replace(/^#/, "")).get("invite");
}

export function isCurrentInviteValidation(
  requestId: number,
  currentRequestId: number,
  submittedCode: string,
  currentCode: string,
) {
  return requestId === currentRequestId && submittedCode.trim() === currentCode.trim();
}

export function signupBlockedForInviteValidation(input: {
  code: string;
  isValidated: boolean;
  isPending: boolean;
  hasCheckoutReturn: boolean;
  checkoutOpen?: boolean;
}) {
  return input.isPending ||
    (Boolean(input.code.trim()) && !input.isValidated) ||
    (input.hasCheckoutReturn && !input.isValidated) ||
    Boolean(input.checkoutOpen);
}

export function needsMemberBillingConsent(accountType: SignupAccountType, hasInvite: boolean) {
  return accountType === "member" && !hasInvite;
}

type InviteUiState = {
  code: string;
  email: string;
  role: SignupAccountType;
  validation: FreeInviteValidation | null;
  error: string;
  pending: boolean;
  consent: boolean;
};

type InviteUiAction =
  | { type: "code_changed"; code: string; initialRole: SignupAccountType }
  | { type: "email_changed"; email: string }
  | { type: "role_changed"; role: SignupAccountType }
  | { type: "validation_started" }
  | { type: "validation_failed"; error: string; initialRole: SignupAccountType }
  | { type: "validation_succeeded"; code: string; validation: FreeInviteValidation }
  | { type: "consent_changed"; consent: boolean }
  | { type: "reset"; initialRole: SignupAccountType };

function initialInviteUiState(initialRole: SignupAccountType): InviteUiState {
  return {
    code: "",
    email: "",
    role: initialRole,
    validation: null,
    error: "",
    pending: false,
    consent: false,
  };
}

export function inviteUiReducer(state: InviteUiState, action: InviteUiAction): InviteUiState {
  switch (action.type) {
    case "code_changed":
      return { ...initialInviteUiState(action.initialRole), code: action.code };
    case "email_changed":
      return { ...state, email: action.email };
    case "role_changed":
      return { ...state, role: action.role };
    case "validation_started":
      return { ...state, pending: true, error: "" };
    case "validation_failed":
      return {
        ...state,
        email: "",
        role: action.initialRole,
        validation: null,
        error: action.error,
        pending: false,
        consent: false,
      };
    case "validation_succeeded":
      return {
        ...state,
        code: action.code,
        email: action.validation.email,
        role: action.validation.role,
        validation: action.validation,
        error: "",
        pending: false,
        consent: false,
      };
    case "consent_changed":
      return { ...state, consent: action.consent };
    case "reset":
      return initialInviteUiState(action.initialRole);
  }
}

export function SignupForm({
  next,
  initialAccountType = "member",
  startWithVerification = false,
  initialVerificationEmail,
  inviteCheckoutReturn,
}: {
  next?: string;
  initialAccountType?: SignupAccountType;
  startWithVerification?: boolean;
  // Coach registration already knows the address it is waiting to verify.
  initialVerificationEmail?: string;
  inviteCheckoutReturn?: { status: "complete" | "cancelled"; sessionId?: string };
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const emailInput = useRef<HTMLInputElement>(null);
  const inviteValidationRequestId = useRef(0);
  const currentInviteCode = useRef("");
  const [switchingLocale, startLocaleTransition] = useTransition();
  const [inviteUi, dispatchInviteUi] = useReducer(
    inviteUiReducer,
    initialAccountType,
    initialInviteUiState,
  );
  const { code: inviteCode, email: signupEmail, role: accountType, validation: inviteValidation,
    error: inviteValidationError, pending: inviteValidationPending, consent: inviteConsent } = inviteUi;
  const [professionalRegion, setProfessionalRegion] = useState("");
  const [memberBillingConsent, setMemberBillingConsent] = useState(false);
  const [memberCheckoutRetryError, setMemberCheckoutRetryError] = useState("");
  const [memberCheckoutRetryPending, startMemberCheckoutRetry] = useTransition();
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
  const [checkoutContext, setCheckoutContext] = useState<{
    status: "ready" | "open";
    checkoutUrl: string | null;
  } | null>(null);
  const [checkoutContextPending, setCheckoutContextPending] = useState(false);
  const [checkoutContextError, setCheckoutContextError] = useState("");
  const nutritionRequest = isNutritionSignupType(accountType);
  const memberConsentRequired = needsMemberBillingConsent(accountType, Boolean(inviteValidation));
  const inviteBlocked = signupBlockedForInviteValidation({
    code: inviteCode,
    isValidated: Boolean(inviteValidation),
    isPending: inviteValidationPending || checkoutContextPending,
    hasCheckoutReturn: Boolean(inviteCheckoutReturn),
    checkoutOpen: checkoutContext?.status === "open",
  });

  const validateInvite = useCallback(async (code: string) => {
    const requestId = ++inviteValidationRequestId.current;
    dispatchInviteUi({ type: "validation_started" });
    try {
      const result = await validateFreeInviteCode(code);
      if (!isCurrentInviteValidation(requestId, inviteValidationRequestId.current, code, currentInviteCode.current)) return;
      if (!result.ok) {
        dispatchInviteUi({ type: "validation_failed", error: result.error, initialRole: initialAccountType });
        return;
      }
      dispatchInviteUi({ type: "validation_succeeded", code, validation: { ok: true, ...result.data } });
    } catch {
      if (!isCurrentInviteValidation(requestId, inviteValidationRequestId.current, code, currentInviteCode.current)) return;
      dispatchInviteUi({ type: "validation_failed", error: t.auth.signup.invite.invalidCode, initialRole: initialAccountType });
    }
  }, [initialAccountType, t.auth.signup.invite.invalidCode]);

  useEffect(() => {
    const code = inviteCodeFromHash(window.location.hash);
    if (!code) return;
    currentInviteCode.current = code;
    dispatchInviteUi({ type: "code_changed", code, initialRole: initialAccountType });
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    void validateInvite(code);
  }, [initialAccountType, validateInvite]);

  useEffect(() => {
    if (!inviteCheckoutReturn || currentInviteCode.current.trim()) return;
    const requestId = ++inviteValidationRequestId.current;
    setCheckoutContextPending(true);
    setCheckoutContextError("");
    void (async () => {
      try {
        const result = await loadFreeInviteSetupState(
          inviteCheckoutReturn.status === "complete"
            ? inviteCheckoutReturn.sessionId
            : undefined,
        );
        if (!isCurrentInviteValidation(requestId, inviteValidationRequestId.current, "", currentInviteCode.current)) return;
        if (!result.ok) {
          setCheckoutContextError(result.error);
          setCheckoutContextPending(false);
          return;
        }
        currentInviteCode.current = "";
        dispatchInviteUi({
          type: "validation_succeeded",
          code: "",
          validation: {
            ok: true,
            email: result.email,
            role: result.role,
            duration: result.duration,
            requiresCard: result.requiresCard,
          },
        });
        setCheckoutContext({ status: result.status, checkoutUrl: result.checkoutUrl });
        setCheckoutContextPending(false);
      } catch {
        if (!isCurrentInviteValidation(requestId, inviteValidationRequestId.current, "", currentInviteCode.current)) return;
        setCheckoutContextError(t.auth.signup.invite.checkoutContextError);
        setCheckoutContextPending(false);
      }
    })();
  }, [inviteCheckoutReturn, t.auth.signup.invite.checkoutContextError]);

  useEffect(() => {
    const checkoutUrl = signupState.checkout?.url;
    if (checkoutUrl) window.location.assign(checkoutUrl);
  }, [signupState.checkout?.url]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  function submitSignup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inviteBlocked) return;
    const formData = new FormData(event.currentTarget);
    startTransition(() => signupAction(formData));
  }

  function applyManualInviteCode() {
    const code = inviteCode.trim();
    if (!code) {
      dispatchInviteUi({ type: "validation_failed", error: t.auth.signup.invite.invalidCode, initialRole: initialAccountType });
      return;
    }
    void validateInvite(code);
  }

  function removeInvite() {
    inviteValidationRequestId.current += 1;
    currentInviteCode.current = "";
    setMemberBillingConsent(false);
    dispatchInviteUi({ type: "reset", initialRole: initialAccountType });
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
  const inviteRoleLabel = inviteValidation
    ? {
        member: t.auth.signup.memberChoice,
        coach: t.auth.signup.coachChoice,
        nutritionist: t.auth.signup.nutritionistChoice,
        coach_nutritionist: t.auth.signup.combinedChoice,
      }[inviteValidation.role]
    : "";
  const inviteDurationLabel = inviteValidation
    ? inviteValidation.duration === "lifetime"
      ? t.auth.signup.invite.durationLifetime
      : t.auth.signup.invite.durationMonths(inviteValidation.duration)
    : "";
  const deferredCoach = inviteValidation?.role === "coach" && inviteValidation.duration === 6 &&
    inviteValidation.requiresCard === false;
  const es = locale === "es";
  const inviteMonthlyPrice = inviteValidation
    ? formatMoney(signupBaseMonthlyPriceCents(inviteValidation.role))
    : "";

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
        {inviteCheckoutReturn?.sessionId && checkoutContext?.status === "ready" && (
          <input type="hidden" name="invite_setup_session_id" value={inviteCheckoutReturn.sessionId} />
        )}
        <section className="space-y-3 rounded-lg border border-border bg-surface p-4" aria-labelledby="signup-invite-title">
          <div>
            <h2 id="signup-invite-title" className="text-lg font-semibold">{t.auth.signup.invite.codeLabel}</h2>
            <p id="signup-invite-help" className="mt-1 text-sm text-muted">{t.auth.signup.invite.codeHint}</p>
          </div>
          {inviteCheckoutReturn && checkoutContextPending && (
            <p role="status" className="text-sm text-muted">{t.auth.signup.invite.cardSetupChecking}</p>
          )}
          {checkoutContext?.status === "ready" && (
            <p role="status" className="text-sm text-success">{t.auth.signup.invite.cardSetupReady}</p>
          )}
          {checkoutContext?.status === "open" && (
            <div className="space-y-2 rounded-lg border border-warning p-3">
              <p role="status" className="text-sm text-muted">{t.auth.signup.invite.cardSetupRetry}</p>
              <button
                type="button"
                className="btn-secondary"
                disabled={!inviteConsent || !checkoutContext.checkoutUrl || signupPending}
                onClick={() => {
                  if (checkoutContext.checkoutUrl) window.location.assign(checkoutContext.checkoutUrl);
                }}
              >
                {t.auth.signup.invite.continueCardSetup}
              </button>
            </div>
          )}
          {checkoutContextError && <p role="alert" className="text-sm text-danger">{translateServerText(checkoutContextError, locale)}</p>}
          <div className="flex flex-wrap gap-2">
            <input
              className="field-input min-w-[12rem] flex-1"
              type="text"
              inputMode="text"
              autoComplete="one-time-code"
              maxLength={80}
              value={inviteCode}
              readOnly={Boolean(inviteValidation)}
              onChange={(event) => {
                currentInviteCode.current = event.target.value;
                inviteValidationRequestId.current += 1;
                setMemberBillingConsent(false);
                setCheckoutContextPending(false);
                setCheckoutContext(null);
                setCheckoutContextError("");
                dispatchInviteUi({ type: "code_changed", code: event.target.value, initialRole: initialAccountType });
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (!inviteValidation && !inviteValidationPending) applyManualInviteCode();
                }
              }}
              placeholder={t.auth.signup.invite.codePlaceholder}
              aria-describedby="signup-invite-help"
              aria-label={t.auth.signup.invite.codeLabel}
            />
            {!inviteValidation && (
              <button
                type="button"
                className="btn-secondary"
                disabled={inviteValidationPending || !inviteCode.trim()}
                onClick={applyManualInviteCode}
              >
                {inviteValidationPending ? t.auth.signup.invite.validatingCode : t.auth.signup.invite.validateCode}
              </button>
            )}
            {(inviteValidation || inviteCode.trim()) && !inviteCheckoutReturn && (
              <button type="button" className="btn-secondary" onClick={removeInvite}>
                {t.auth.signup.invite.removeCode}
              </button>
            )}
          </div>
          {inviteCode.trim() && !inviteValidation && !inviteValidationPending && (
            <p className="text-sm text-muted">{es
              ? "Aplica el código para confirmar tu invitación antes de continuar."
              : "Apply the code to confirm your invitation before continuing."}</p>
          )}
          {inviteValidationError && <p role="alert" className="text-sm text-danger">{translateServerText(inviteValidationError, locale)}</p>}
          {inviteValidation && (
            <div className="space-y-3 rounded-lg border border-accent p-4" aria-live="polite">
              <p role="status" className="text-sm font-medium">{t.auth.signup.invite.validCode}</p>
              <p className="text-sm text-muted">
                {inviteRoleLabel} · {inviteDurationLabel}. {deferredCoach
                  ? es ? "Sin tarjeta ni cobros automáticos." : "No card required. No automatic charges."
                  : <>Regular plan price after the comp: {inviteMonthlyPrice} / {t.auth.signup.month}.</>}
              </p>
              {deferredCoach ? (
                <p className="text-sm text-muted">{es
                  ? "Los seis meses gratuitos comienzan cuando verificas tu correo electrónico."
                  : "Your six free months begin when you verify your email address."}</p>
              ) : inviteValidation.requiresCard ? (
                <p className="text-sm text-muted">{t.auth.signup.invite.cardRequired}</p>
              ) : (
                <p className="text-sm text-muted">{t.auth.signup.invite.noCardRequired}</p>
              )}
              <label className="flex items-start gap-2 text-sm font-medium">
                <input
                  className="mt-1 size-4 shrink-0 accent-accent"
                  type="checkbox"
                  name="invite_billing_consent"
                  value="on"
                  checked={inviteConsent}
                  onChange={(event) => dispatchInviteUi({ type: "consent_changed", consent: event.target.checked })}
                  required
                />
                <span>{deferredCoach
                  ? es ? "Entiendo que necesitaré una suscripción de pago para continuar después de seis meses."
                    : "I understand that I’ll need a paid membership to continue after six months."
                  : inviteValidation.duration === "lifetime"
                  ? t.auth.signup.invite.consentLifetime(inviteRoleLabel)
                  : t.auth.signup.invite.consentTimeLimited(inviteRoleLabel, inviteDurationLabel, inviteMonthlyPrice)}</span>
              </label>
              <p className="text-xs text-muted">
                {deferredCoach
                  ? es ? "Las compras adicionales se pagan por separado." : "Optional purchases are separate."
                  : inviteValidation.duration === "lifetime"
                  ? t.auth.signup.invite.lifetimeScopeNotice
                  : t.auth.signup.invite.firstChargeDateNotice}
              </p>
            </div>
          )}
        </section>
        {!inviteBlocked && (
          <>
            <Field label={t.auth.name} name="display_name" autoComplete="name" maxLength={80} required />
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">{t.auth.email}</span>
              <input
                className="field-input"
                name="email"
                type="email"
                autoComplete="email"
                maxLength={254}
                value={inviteValidation?.email ?? signupEmail}
                readOnly={Boolean(inviteValidation)}
                onChange={(event) => dispatchInviteUi({ type: "email_changed", email: event.target.value })}
                required
              />
            </label>
            <Field label={t.auth.password} name="password" type="password" autoComplete="new-password" minLength={8} hint={t.auth.passwordHint} required />
            {inviteCode.trim() && <input type="hidden" name="invite_code" value={inviteCode.trim()} />}
            {inviteValidation && <input type="hidden" name="account_type" value={inviteValidation.role} />}
            {!deferredCoach && (
              <fieldset className="space-y-3" disabled={Boolean(inviteValidation)}>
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
                        onChange={() => {
                          setMemberBillingConsent(false);
                          dispatchInviteUi({ type: "role_changed", role: value });
                        }}
                        disabled={Boolean(inviteValidation)}
                        className="mt-0.5 size-4 shrink-0 accent-accent"
                      />
                      <span>
                        <span className="font-medium">{label}</span>
                        <span className="mt-1 block text-muted">{hint}</span>
                        <span className="mt-2 block space-y-1">
                          {(value === "member"
                            ? [{ key: "member" as const, amountCents: signupBaseMonthlyPriceCents("member"), total: false }]
                            : SIGNUP_MONTHLY_PRICES[value]
                          ).map((price) => (
                            <span
                              key={price.key}
                              className="block text-base font-semibold text-foreground"
                            >
                              {(price.key === "member" || price.key === "basic" || price.key === "premium") && (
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
            )}
            {!inviteValidation && (
              <p className="text-xs text-muted">
                {accountType !== "member"
                  ? t.auth.signup.coachPriceNotice
                  : t.auth.signup.memberCheckout.priceNotice}
              </p>
            )}
            {memberConsentRequired && (
              <label className="flex items-start gap-2 rounded-lg border border-border bg-surface p-3 text-sm">
                <input
                  className="mt-1 size-4 shrink-0 accent-accent"
                  type="checkbox"
                  name="membership_consent"
                  value="on"
                  checked={memberBillingConsent}
                  onChange={(event) => setMemberBillingConsent(event.target.checked)}
                  required
                />
                <span>{t.auth.signup.memberBillingConsent(formatMoney(signupBaseMonthlyPriceCents("member")))}</span>
              </label>
            )}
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
            {!deferredCoach && accountType !== "member" && (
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
              {deferredCoach
                ? es ? "Verifica tu correo y completa tu perfil de entrenador."
                  : "Verify your email, then complete your Coach profile."
                : accountType !== "member"
                ? t.auth.signup.coachEmailNotice
                : t.auth.signup.emailRequiredNotice}
            </p>
            {signupState.error && (
              <p role="alert" className="text-sm text-danger">
                {translateServerText(signupState.error, locale)}
              </p>
            )}
            {signupState.checkout?.url && (
              <p role="status" className="text-sm text-muted">{t.auth.signup.invite.checkoutPending}</p>
            )}
            {signupState.checkoutRetry && (
              <button
                type="button"
                className="btn-secondary w-full"
                disabled={memberCheckoutRetryPending}
                onClick={() => {
                  setMemberCheckoutRetryError("");
                  startMemberCheckoutRetry(async () => {
                    try {
                      const result = await resumeMemberCheckoutAction();
                      if (result.ok) window.location.assign(result.data.checkoutUrl);
                      else setMemberCheckoutRetryError(result.error);
                    } catch {
                      setMemberCheckoutRetryError(t.auth.signup.memberCheckout.retryError);
                    }
                  });
                }}
              >
                {memberCheckoutRetryPending ? t.auth.signup.memberCheckout.resuming : t.auth.signup.memberCheckout.resume}
              </button>
            )}
            {memberCheckoutRetryError && (
              <p role="alert" className="text-sm text-danger">
                {translateServerText(memberCheckoutRetryError, locale)}
              </p>
            )}
            <button
              type="submit"
              disabled={signupPending || (memberConsentRequired && !memberBillingConsent)}
              className="btn-primary w-full"
            >
              {signupPending
                ? memberConsentRequired ? t.auth.signup.memberCheckout.pending : t.auth.signup.pending
                : accountType !== "member" && !deferredCoach
                  ? t.auth.signup.coachSubmit
                  : memberConsentRequired ? t.auth.signup.memberCheckout.continue : t.auth.signup.submit}
            </button>
          </>
        )}
      </form>
      <p className="text-center text-sm text-muted">
        <Link href={verifyHref} className="text-link">
          {t.auth.signup.alreadyHaveCode}
        </Link>
      </p>
    </div>
  );
}
