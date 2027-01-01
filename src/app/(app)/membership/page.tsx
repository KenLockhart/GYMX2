import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm, FormStatus, SubmitButton } from "@/components/form-parts";
import { T } from "@/i18n/t";
import { getLocale, getTr } from "@/i18n/server";
import { LOCALE_TAG } from "@/i18n/config";
import {
  confirmPlatformCheckout,
  getPlatformBillingState,
  getPlatformEntitlement,
  reconcilePlatformMembership,
} from "@/lib/platform-membership-server";
import { redirect } from "next/navigation";
import {
  isProfessionalTier,
  MEMBER_PLATFORM_PLANS,
  platformPlan,
} from "@/lib/platform-memberships";
import { PROFESSIONAL_JOIN_PATH } from "@/lib/coach-registration";
import { formatMoney } from "@/lib/armory";
import { getApplicantPlan, requireAuthenticatedAccount } from "@/lib/auth";
import {
  openPlatformBillingPortal,
  resumePlatformPlan,
  startFreeInviteExistingCardSetup,
  cancelFreeInviteComp,
  startPlatformCheckout,
} from "./actions";
import {
  completeFreeInviteExistingSetup,
  getPendingFreeInviteExistingSetupState,
  loadFreeInviteCompMarker,
} from "@/lib/free-invite-lifecycle";
import {
  canCancelActiveFreeInviteComp,
  getFreeInviteEffectiveEndAt,
  hasFreeInviteProviderCancellation,
  getVerifiedActiveFreeInviteComp,
  hasFreeInviteUserCancellation,
} from "@/lib/free-invite-membership-state";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr())("Platform membership") };
}

function requestedValue(value: string | string[] | undefined) {
  return typeof value === "string" ? value : null;
}

export default async function PlatformMembershipPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { profile } = await requireAuthenticatedAccount();
  // Professional applicants pay their plan in professional registration, never on the Member plan page.
  if (await getApplicantPlan(profile)) redirect(PROFESSIONAL_JOIN_PATH);
  const params = await searchParams;
  const checkout = requestedValue(params.checkout);
  const portalReturn = requestedValue(params.plan);
  const sessionId = requestedValue(params.session_id);
  const inviteSetupSessionId = requestedValue(params.free_invite_setup_session_id);
  const tr = await getTr();
  const locale = await getLocale();

  // Stripe IDs in the URL only request a server-side verification. A session/return query never
  // creates entitlement on its own.
  if (checkout === "complete" && sessionId) {
    await confirmPlatformCheckout(sessionId, profile.id);
  } else if (portalReturn === "updated" || portalReturn === "cancelled") {
    await reconcilePlatformMembership(profile.id).catch(() => false);
  }
  const inviteSetupReturn = inviteSetupSessionId
    ? await completeFreeInviteExistingSetup({ userId: profile.id, sessionId: inviteSetupSessionId })
    : null;
  const pendingInviteSetup = await getPendingFreeInviteExistingSetupState(profile.id);

  let billing = await getPlatformBillingState(profile.id);
  if (
    billing.ok &&
    billing.state.latestSubscription?.status === "active" &&
    !billing.state.activeSubscription
  ) {
    await reconcilePlatformMembership(profile.id).catch(() => false);
    billing = await getPlatformBillingState(profile.id);
  }
  const access = await getPlatformEntitlement(profile.id);
  const billingReady = billing.ok && access.ok;
  const state = billing.ok ? billing.state : null;
  if (access.ok && access.entitlement?.source === "invite" && access.entitlement.currentPeriodEnd) {
    const es = locale === "es";
    const date = new Date(access.entitlement.currentPeriodEnd).toLocaleString(es ? "es-US" : "en-US", {
      dateStyle: "long", timeStyle: "short", timeZone: "UTC",
    });
    return (
      <section className="mx-auto max-w-2xl space-y-4 rounded-2xl border border-border bg-surface p-6">
        <h1 className="text-4xl">{es ? "Membresía de entrenador" : "Coach membership"}</h1>
        <p>{es ? `Acceso gratuito hasta el ${date} UTC.` : `Your free Coach access ends on ${date} UTC.`}</p>
        <p>{es ? "No habrá cobros automáticos. Para continuar después, elige una suscripción de pago."
          : "No automatic charges. To continue after that date, choose a paid membership when you sign in."}</p>
        <Link className="text-link" href="/dashboard">{es ? "Volver al panel" : "Return to dashboard"}</Link>
      </section>
    );
  }
  if (state?.houseTier || (access.ok && access.entitlement?.source === "house")) {
    const es = locale === "es";
    return (
      <section className="mx-auto max-w-2xl space-y-4 rounded-2xl border border-border bg-surface p-6">
        <h1 className="text-4xl">{es ? "Cuenta interna de GYMX2" : "GYMX2 house account"}</h1>
        <p>{es
          ? "Tu membresía es gratuita. No necesitas tarjeta y no hay cobros mensuales."
          : "Your membership is complimentary. No card is required and there is no monthly charge."}</p>
        <Link className="text-link" href="/dashboard">{es ? "Volver al panel" : "Return to dashboard"}</Link>
      </section>
    );
  }
  if (access.ok && access.entitlement?.source === "retry" && access.entitlement.currentPeriodEnd) {
    const es = locale === "es";
    const date = new Date(access.entitlement.currentPeriodEnd).toLocaleString(es ? "es-US" : "en-US", {
      dateStyle: "long", timeStyle: "short", timeZone: "America/New_York",
    });
    return (
      <section className="mx-auto max-w-2xl space-y-4 rounded-2xl border border-border bg-surface p-6">
        <h1 className="text-4xl">{es ? "Renovación pendiente" : "Renewal past due"}</h1>
        <p>{es ? `Próximo intento de pago el ${date} ET.` : `Next payment attempt scheduled for ${date} ET.`}</p>
        <p>{es
          ? "Actualiza tu método de pago antes de que terminen los reintentos para conservar el acceso."
          : "Update your payment method before retries end to keep your access. You already have a subscription."}</p>
        <ActionForm action={openPlatformBillingPortal}>
          <input type="hidden" name="intent" value="manage" />
          <SubmitButton pendingText={tr("Opening...")} className="btn-primary">
            <T>Manage billing</T>
          </SubmitButton>
          <FormStatus />
        </ActionForm>
        <Link className="text-link" href="/dashboard">{es ? "Volver al panel" : "Return to dashboard"}</Link>
      </section>
    );
  }
  const active = state?.activeSubscription ?? null;
  const testGrant = state?.testEntitlement ?? null;
  const checkoutAttempt = state?.checkoutAttempt ?? null;
  const accountCanChooseRegular = profile.role === "member";

  const compMarker = active?.free_invite_id
    ? await loadFreeInviteCompMarker(active.free_invite_id, active.stripe_subscription_id).catch(() => null)
    : null;
  const activeComp = getVerifiedActiveFreeInviteComp(active, compMarker, profile.id);
  const hasActiveComp = Boolean(activeComp);
  const compEnd = getFreeInviteEffectiveEndAt(activeComp);
  const compCancellationRequested = hasFreeInviteUserCancellation(activeComp);
  const compCancellationConfirmed = hasFreeInviteProviderCancellation(activeComp);
  const lifetimeComp = Boolean(activeComp?.is_lifetime);
  const scheduledEnd = hasActiveComp ? compEnd : active?.cancel_at ?? active?.current_period_end ?? null;
  const endDate = scheduledEnd
    ? new Date(scheduledEnd).toLocaleDateString(LOCALE_TAG[locale], {
        month: "long",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      })
    : null;
  const pendingTier = checkoutAttempt?.tier ?? null;

  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <div>
        <h1 className="text-5xl">
          <T>Platform membership</T>
        </h1>
        <p className="mt-2 max-w-2xl text-muted">
          {profile.role === "member" ? (
            <T>Choose a paid platform membership to use GYMX2.</T>
          ) : (
            <T>Premium membership gives shoppers access to items marked Premium across all categories.</T>
          )}
        </p>
      </div>

      {params.issue === "required" && !active && !testGrant && (
        <p role="status" className="rounded-lg border border-accent bg-surface p-4">
          <T>Choose a paid platform membership to continue using member features.</T>
        </p>
      )}
      {(params.issue === "check" || !billingReady) && (
        <p role="alert" className="rounded-lg border border-danger bg-surface p-4 text-danger">
          <T>We couldn&apos;t verify your membership status. Please refresh and try again.</T>
        </p>
      )}
      {checkout === "cancelled" && (
        <p role="status" className="rounded-lg border border-border bg-surface p-4">
          <T>Checkout wasn&apos;t completed. No membership was created.</T>
        </p>
      )}
      {requestedValue(params.free_invite_setup) === "cancelled" && (
        <p role="status" className="rounded-lg border border-border bg-surface p-4">
          <T>Your card wasn&apos;t added. Your Free Invite billing setup is still pending.</T>
        </p>
      )}
      {inviteSetupReturn && (
        <p role={inviteSetupReturn.ok ? "status" : "alert"} className="rounded-lg border border-border bg-surface p-4">
          {inviteSetupReturn.ok
            ? <T>Your card was verified and your Free Invite membership is being activated.</T>
            : <T>We couldn&apos;t verify that card setup. Your membership access has not changed; refresh and try again.</T>}
        </p>
      )}
      {checkout === "complete" && !active && !testGrant && (
        <p role="status" className="rounded-lg border border-border bg-surface p-4">
          <T>We&apos;re waiting for Stripe to confirm your payment. Refresh this page in a moment.</T>
        </p>
      )}
      {portalReturn === "updated" && active && (
        <p role="status" className="rounded-lg border border-accent bg-surface p-4">
          <T>Your plan change was confirmed by Stripe.</T>
        </p>
      )}
      {portalReturn === "cancelled" && active?.cancel_at_period_end && (
        <p role="status" className="rounded-lg border border-accent bg-surface p-4">
          <T>Your membership is scheduled to end at the end of the paid period.</T>
        </p>
      )}

      {pendingInviteSetup && (
        <section className="space-y-3 rounded-xl border border-accent bg-surface p-5">
          <h2 className="text-2xl"><T>Activate your Free Invite</T></h2>
          <p className="text-sm text-muted">
            <T>Add a card to activate your complimentary plan. The plan will automatically bill</T>{" "}
            {formatMoney(pendingInviteSetup.monthlyPriceCents)}<T>/month after the comp ends. You can cancel before then and keep access through the full comp.</T>
          </p>
          {pendingInviteSetup.hasOpenSetup && (
            <p className="text-sm text-muted"><T>A card setup is already open. Continue it to finish this Free Invite.</T></p>
          )}
          <ActionForm action={startFreeInviteExistingCardSetup}>
            <label className="flex gap-2 text-sm text-muted">
              <input type="checkbox" name="free_invite_billing_consent" required />
              <span><T>I agree to monthly billing of</T>{" "}{formatMoney(pendingInviteSetup.monthlyPriceCents)}{" "}<T>after my Free Invite comp ends until I cancel.</T></span>
            </label>
            <SubmitButton pendingText={tr("Opening secure billing setup...")} className="btn-primary mt-3">
              {pendingInviteSetup.ready ? <T>Finish activating Free Invite</T> : <T>Add card and activate Free Invite</T>}
            </SubmitButton>
            <FormStatus />
          </ActionForm>
        </section>
      )}

      {active ? (
        <section className="space-y-4 rounded-xl border border-border bg-surface p-5">
          <div>
            <p className="text-sm font-semibold uppercase tracking-widest text-accent">
              <T>Current plan</T>
            </p>
            <h2 className="mt-1 text-3xl">
              {tr(platformPlan(active.tier).label)}
            </h2>
            <p className="mt-1 text-muted">
              {formatMoney(platformPlan(active.tier).priceCents)}
              <T>/month</T>
            </p>
            <p className="mt-2 text-sm text-muted">
              {compCancellationConfirmed && compEnd && endDate
                ? tr("Stripe confirmed your membership will end on {date}. You keep access through that date.", { date: endDate })
                : compCancellationRequested && compEnd && endDate
                ? tr("Your cancellation request is saved. You keep access through {date}; Stripe confirmation is pending.", { date: endDate })
                : hasActiveComp && compEnd && endDate
                  ? tr("Your comp ends on {date}; regular billing starts after that date.", { date: endDate })
                : hasActiveComp && lifetimeComp
                  ? tr("Your membership has a lifetime Free Invite comp.")
                : !hasActiveComp && active.cancel_at_period_end && endDate
                ? tr("Your plan ends on {date}. You keep access until then.", { date: endDate })
                : !hasActiveComp && endDate
                  ? tr("Your plan renews on {date}.", { date: endDate })
                  : tr("Your membership is active.")}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <ActionForm action={openPlatformBillingPortal}>
              <input type="hidden" name="intent" value="manage" />
              <SubmitButton pendingText={tr("Opening...")} className="btn-secondary">
                <T>Manage billing</T>
              </SubmitButton>
              <FormStatus />
            </ActionForm>

            {hasActiveComp ? canCancelActiveFreeInviteComp(activeComp) && compEnd && endDate ? (
              <ActionForm
                action={cancelFreeInviteComp}
                confirmMessage={tr("End the subscription when your comp ends on {date}? You will keep access through that date and will not be billed after it.", { date: endDate })}
              >
                <SubmitButton pendingText={tr("Saving...")} className="btn-secondary">
                  <T>Cancel membership</T>
                </SubmitButton>
                <FormStatus />
              </ActionForm>
            ) : null : isProfessionalTier(active.tier) ? null : active.cancel_at_period_end ? (
              <ActionForm
                action={resumePlatformPlan}
                confirmMessage={tr("Resume your platform membership and monthly billing?")}
              >
                <SubmitButton pendingText={tr("Saving...")} className="btn-secondary">
                  <T>Resume membership</T>
                </SubmitButton>
                <FormStatus />
              </ActionForm>
            ) : (
              <ActionForm
                action={openPlatformBillingPortal}
                confirmMessage={tr("Continue to Stripe to review cancellation. Your paid access lasts through the period end.")}
              >
                <input type="hidden" name="intent" value="cancel" />
                <SubmitButton pendingText={tr("Opening...")} className="btn-secondary">
                  <T>Cancel membership</T>
                </SubmitButton>
                <FormStatus />
              </ActionForm>
            )}

            {!hasActiveComp && !isProfessionalTier(active.tier) && (active.tier === "regular" || accountCanChooseRegular) && (
              <ActionForm
                action={openPlatformBillingPortal}
                confirmMessage={tr("Stripe will show the new amount and any proration before you confirm the plan change.")}
              >
                <input type="hidden" name="intent" value="change" />
                <input
                  type="hidden"
                  name="tier"
                  value={active.tier === "regular" ? "premium" : "regular"}
                />
                <SubmitButton pendingText={tr("Opening...")} className="btn-secondary">
                  {active.tier === "regular" ? tr("Review Premium plan") : tr("Review Regular plan")}
                </SubmitButton>
                <FormStatus />
              </ActionForm>
            )}
          </div>
          <p className="text-xs text-muted">
            <T>Stripe asks you to confirm plan changes before applying them.</T>
          </p>
        </section>
      ) : testGrant ? (
        <section className="space-y-2 rounded-xl border border-accent bg-surface p-5">
          <p className="text-sm font-semibold uppercase tracking-widest text-accent">
            <T>Access provided by GYMX2</T>
          </p>
          <h2 className="text-3xl">
            {tr(platformPlan(testGrant.tier).label)}
          </h2>
          <p className="text-sm text-muted">
            <T>This access is managed by GYMX2 and does not include a Stripe subscription or bill.</T>
          </p>
        </section>
      ) : checkoutAttempt &&
        (!state?.latestSubscription ||
          ["canceled", "incomplete_expired"].includes(
            state.latestSubscription.status,
          )) ? (
        <section className="space-y-3 rounded-xl border border-border bg-surface p-5">
          <h2 className="text-2xl">
            <T>Checkout in progress</T>
          </h2>
          <p className="text-sm text-muted">
            {tr("A {plan} checkout is already open. Continue it to avoid starting a second subscription.", {
              plan: pendingTier === "premium" ? tr("Premium") : tr("Regular"),
            })}
          </p>
          <ActionForm action={startPlatformCheckout}>
            <input type="hidden" name="tier" value={pendingTier ?? "regular"} />
            <SubmitButton pendingText={tr("Opening...")} className="btn-primary">
              {pendingTier === "premium" ? tr("Continue Premium checkout") : tr("Continue Regular checkout")}
            </SubmitButton>
            <FormStatus />
          </ActionForm>
        </section>
      ) : billingReady && state?.latestSubscription && !["canceled", "incomplete_expired"].includes(state.latestSubscription.status) ? (
        <section className="space-y-3 rounded-xl border border-border bg-surface p-5">
          <h2 className="text-2xl"><T>Payment status needs attention</T></h2>
          <p className="text-sm text-muted">
            <T>Your Stripe membership is not currently active. Update billing details or contact support before starting another subscription.</T>
          </p>
          <ActionForm action={openPlatformBillingPortal}>
            <input type="hidden" name="intent" value="manage" />
            <SubmitButton pendingText={tr("Opening...")} className="btn-secondary">
              <T>Manage billing</T>
            </SubmitButton>
            <FormStatus />
          </ActionForm>
        </section>
      ) : billingReady ? (
        <section className="grid gap-4 md:grid-cols-2">
          {MEMBER_PLATFORM_PLANS.filter((plan) => accountCanChooseRegular || plan.tier === "premium").map((plan) => (
            <article key={plan.tier} className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-5">
              <div>
                <h2 className="text-3xl">{tr(plan.label)}</h2>
                <p className="mt-1 text-2xl font-semibold">
                  {formatMoney(plan.priceCents)}<span className="text-base font-normal text-muted"><T>/month</T></span>
                </p>
              </div>
              <ul className="space-y-1 text-sm text-muted">
                {plan.tier === "premium" ? (
                  <li>· <T>Premium members can access items marked Everyone or Premium across all categories.</T></li>
                ) : (
                  <li>· <T>Item access is set individually. Everyone items are open to everyone; Premium items require Premium.</T></li>
                )}
              </ul>
              <p className="text-xs text-muted">
                <T>Renews monthly until you cancel. No free trial.</T>
              </p>
              <ActionForm action={startPlatformCheckout} className="mt-auto">
                <input type="hidden" name="tier" value={plan.tier} />
                <SubmitButton pendingText={tr("Opening...")} className="btn-primary">
                  {plan.tier === "regular" ? tr("Choose Regular") : tr("Choose Premium")}
                </SubmitButton>
                <FormStatus />
              </ActionForm>
            </article>
          ))}
        </section>
      ) : null}

      <div className="flex flex-wrap gap-3 text-sm">
        <Link href="/armory" className="text-link">
          <T>Browse the Armory</T>
        </Link>
        <Link href="/profile" className="text-link">
          <T>Account and privacy settings</T>
        </Link>
      </div>
    </div>
  );
}
