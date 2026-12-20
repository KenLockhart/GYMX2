"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { finishMemberRegistration, type SignupActionState } from "@/app/(auth)/actions";
import { useLocale, useT } from "@/i18n/client";
import { translateServerText } from "@/i18n/server-text";
import { SignupForm } from "../signup-form";
import { resumeMemberCheckoutAction } from "./actions";

type Verification = NonNullable<SignupActionState["verification"]>;

export function MemberCheckoutReturn({
  checkout,
  sessionId,
}: {
  checkout: "complete" | "cancelled" | "invalid";
  sessionId: string | null;
}) {
  const t = useT();
  const locale = useLocale();
  const [verification, setVerification] = useState<Verification | null>(null);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const attempted = useRef(false);

  const checkPayment = useCallback(async () => {
    if (!sessionId) {
      setError(t.auth.signup.memberCheckout.retryError);
      return;
    }
    setError("");
    startTransition(async () => {
      try {
        const result = await finishMemberRegistration(sessionId);
        if (result.verification) {
          setVerification(result.verification);
          return;
        }
        setError(result.error ?? t.auth.signup.memberCheckout.retryError);
      } catch {
        setError(t.auth.signup.memberCheckout.retryError);
      }
    });
  }, [sessionId, t.auth.signup.memberCheckout.retryError]);

  useEffect(() => {
    if (checkout !== "complete" || attempted.current) return;
    attempted.current = true;
    void checkPayment();
  }, [checkout, checkPayment]);

  async function resumeCheckout() {
    setError("");
    startTransition(async () => {
      try {
        const result = await resumeMemberCheckoutAction();
        if (result.ok) {
          window.location.assign(result.data.checkoutUrl);
          return;
        }
        setError(result.error);
      } catch {
        setError(t.auth.signup.memberCheckout.retryError);
      }
    });
  }

  if (verification) {
    return (
      <section className="space-y-4">
        <p role="status" className="text-sm text-success">{t.auth.signup.memberCheckout.verificationSent}</p>
        <SignupForm
          key={`member-verify:${verification.email}`}
          next={verification.next}
          startWithVerification
          initialVerificationEmail={verification.email}
        />
      </section>
    );
  }

  return (
    <section className="space-y-4" aria-labelledby="member-checkout-title">
      <h1 id="member-checkout-title" className="text-3xl font-semibold">{t.auth.signup.memberCheckout.title}</h1>
      {checkout === "complete" ? (
        <p role="status" className="text-sm text-muted">{pending ? t.auth.signup.memberCheckout.retrying : error ? t.auth.signup.memberCheckout.retryError : t.auth.signup.memberCheckout.checking}</p>
      ) : (
        <p role="status" className="text-sm text-muted">{t.auth.signup.memberCheckout.cancelled}</p>
      )}
      {error && <p role="alert" className="text-sm text-danger">{translateServerText(error, locale)}</p>}
      <p className="text-sm text-muted">{t.auth.signup.memberCheckout.recovery}</p>
      {checkout === "complete" ? (
        <button type="button" className="btn-secondary" disabled={pending} onClick={() => void checkPayment()}>
          {pending ? t.auth.signup.memberCheckout.retrying : t.auth.signup.memberCheckout.retryCheck}
        </button>
      ) : (
        <button type="button" className="btn-primary" disabled={pending} onClick={() => void resumeCheckout()}>
          {pending ? t.auth.signup.memberCheckout.resuming : t.auth.signup.memberCheckout.resume}
        </button>
      )}
    </section>
  );
}
