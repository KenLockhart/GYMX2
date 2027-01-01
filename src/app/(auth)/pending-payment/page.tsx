import { SupportContact } from "@/components/support-contact";
import { redirect } from "next/navigation";
import { readRegistrationSession } from "@/lib/registration-session";
import { canOpenWorkspace, parseAccess } from "@/lib/registration-access";
import { createClient } from "@/lib/supabase/server";
import { platformPlan } from "@/lib/platform-memberships";
import {
  confirmPlatformCheckout, getPlatformBillingState, reconcilePlatformMembership,
} from "@/lib/platform-membership-server";
import {
  completeFreeInviteExistingSetup, getPendingFreeInviteExistingSetupState,
} from "@/lib/free-invite-lifecycle";
import { getLocale } from "@/i18n/server";
import { signOut } from "../actions";
import { continuePayment } from "./actions";

export const metadata = { title: "Pending Payment", robots: { index: false } };

export default async function PendingPaymentPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await readRegistrationSession();
  if (!session) redirect("/login");
  const { user, access } = session;
  if (canOpenWorkspace(access.state)) redirect("/dashboard");
  const params = await searchParams;
  const unavailable = params.support === "unavailable";
  if (session.support) {
    return (
      <div className="space-y-4">
        <h1 className="text-3xl">{access.state === "verify" ? "Awaiting email verification" : "Pending Payment"}</h1>
        <p className="break-words">{user.email}</p>
        <p>Workspace access is locked. Billing and verification are unavailable during owner support.</p>
        <SupportContact compact session={session} locale={await getLocale()} unavailable={unavailable} />
      </div>
    );
  }
  const setup = params.free_invite_setup_session_id;
  const checkout = params.session_id;
  const returned = params.checkout === "complete" || params.plan === "updated" || typeof setup === "string";
  if (returned) {
    if (typeof setup === "string" && /^cs_[a-zA-Z0-9_]{8,240}$/.test(setup)) {
      await completeFreeInviteExistingSetup({ userId: user.id, sessionId: setup }).catch(() => null);
    } else if (typeof checkout === "string" && checkout.length < 256) {
      await confirmPlatformCheckout(checkout, user.id).catch(() => false);
    } else if (params.plan === "updated") {
      await reconcilePlatformMembership(user.id).catch(() => false);
    }
    const { data, error } = await (await createClient()).rpc("my_gymx2_access");
    if (!error && canOpenWorkspace(parseAccess(data)?.state)) redirect("/dashboard");
  }
  const [billing, invite, locale] = await Promise.all([
    getPlatformBillingState(user.id), getPendingFreeInviteExistingSetupState(user.id), getLocale(),
  ]);
  const es = locale === "es";
  const plan = platformPlan(access.plan);
  const currency = (cents: number) => new Intl.NumberFormat(es ? "es-US" : "en-US", {
    style: "currency", currency: "USD",
  }).format(cents / 100);
  const sub = billing.ok ? billing.state.latestSubscription : null;
  const portal = sub && !["canceled", "incomplete_expired"].includes(sub.status);
  const intent = invite ? "invite" : portal ? "portal" : "checkout";
  const retry = params.issue || !billing.ok || returned;
  return (
    <div className="space-y-5">
      <p className="text-xs font-bold uppercase tracking-widest text-accent">GYMX2</p>
      <h1 className="text-4xl">{es ? "Pago pendiente" : "Pending Payment"}</h1>
      <p className="break-words text-sm text-muted">{user.email}</p>
      <p>{es ? "Necesitas un pago confirmado o una invitación gratuita activa para entrar." :
        "Your registration is saved. GYMX2 opens after payment or activation of an admin-issued free invite."}</p>
      {retry && <p role="status" className="rounded-lg border border-border p-3 text-sm">
        {es ? "No pudimos confirmar el acceso. Si ya pagaste, actualiza la página antes de volver a intentarlo." :
          "We couldn’t confirm access yet. If you just paid, refresh before trying again."}
        {" "}<a href="/pending-payment" className="text-link">{es ? "Actualizar" : "Check again"}</a>
      </p>}
      {billing.ok && access.state === "pending" && (
        <form action={continuePayment} className="space-y-4">
          <input type="hidden" name="intent" value={intent} />
          <input type="hidden" name="plan" value={access.plan} />
          {intent !== "portal" && <label className="flex items-start gap-3 text-sm">
            <input className="mt-1" name="consent" type="checkbox" required />
            <span>{invite ? (
              es ? `Acepto pagar ${currency(invite.monthlyPriceCents)} al mes después de los ${invite.durationMonths} meses gratuitos hasta que cancele.` :
              `I agree to pay ${currency(invite.monthlyPriceCents)} monthly after the ${invite.durationMonths}-month free period until I cancel.`
            ) : (
              es ? `Acepto pagar ${currency(plan.priceCents)} hoy por el plan ${plan.label} y cada mes hasta que cancele.` :
              `I agree to pay ${currency(plan.priceCents)} for ${plan.label} today and each month until I cancel.`
            )}</span>
          </label>}
          <button type="submit" className="btn-primary w-full">
            {invite ? (es ? "Activar invitación" : "Activate free invite") :
              portal ? (es ? "Gestionar pago" : "Manage billing") :
              (es ? "Continuar al pago" : "Continue to checkout")}
          </button>
        </form>
      )}
      <form action={signOut}><button type="submit" className="text-link">{es ? "Cerrar sesión" : "Sign out"}</button></form>
      <SupportContact compact session={session} locale={locale} unavailable={unavailable} />
    </div>
  );
}
