import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm, FormStatus, SubmitButton } from "@/components/form-parts";
import { requireCoach, getCoachActivation } from "@/lib/auth";
import { getPlatformBillingState } from "@/lib/platform-membership-server";
import { T } from "@/i18n/t";
import { startCoachNutritionUpgrade } from "./actions";

export const metadata: Metadata = { title: "Upgrade nutrition membership" };

export default async function CoachNutritionUpgradePage() {
  const { profile } = await requireCoach();
  const [activation, billing] = await Promise.all([
    getCoachActivation(profile.id),
    getPlatformBillingState(profile.id),
  ]);

  if (billing.ok && billing.state.houseTier) redirect("/membership");
  const activeTier = billing.ok ? billing.state.activeSubscription?.tier : null;
  const latestSubscription = billing.ok ? billing.state.latestSubscription : null;
  const eligible = activation?.plan === "coach" && activeTier === "coach";
  const combinedIsActive =
    (activation?.plan === "coach" || activation?.plan === "coach_nutritionist") &&
    activeTier === "coach_nutritionist";
  const combinedNeedsBillingAttention =
    activation?.plan === "coach_nutritionist" &&
    latestSubscription?.tier === "coach_nutritionist" &&
    !combinedIsActive;

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <header className="space-y-2">
        <p className="text-xs font-bold uppercase tracking-widest text-accent">
          <T>Platform membership</T>
        </p>
        <h1 className="text-4xl sm:text-5xl">
          <T>Upgrade to Coach + Nutritionist</T>
        </h1>
      </header>

      {combinedIsActive ? (
        <section className="space-y-3 rounded-2xl border border-border bg-surface p-5">
          <p role="status">
            <T>Your combined membership is active at $75/month (USD).</T>
          </p>
          <p className="text-sm text-muted">
            <T>Nutrition publication still requires a current, approved credential. Payment does not approve credentials.</T>
          </p>
          <Link href="/nutrition" className="text-link">
            <T>Return to nutrition applications</T>
          </Link>
        </section>
      ) : eligible ? (
        <>
          <section className="space-y-3 rounded-2xl border border-border bg-surface p-5">
            <p><T>The combined plan is $75/month (USD) and updates your existing membership.</T></p>
            <p className="text-sm text-muted">
              <T>Stripe will show any amount due before you confirm.</T>
            </p>
            <p className="text-sm text-muted">
              <T>Nutrition publishing requires the combined membership and a current, approved credential. Membership billing and credential approval are separate.</T>
            </p>
          </section>
          <ActionForm action={startCoachNutritionUpgrade} className="space-y-3">
            <FormStatus />
            <SubmitButton pendingText="Opening Stripe…">
              <T>Continue to Stripe to review the upgrade</T>
            </SubmitButton>
          </ActionForm>
        </>
      ) : (
        <section className="space-y-3 rounded-2xl border border-border bg-surface p-5">
          <p role="status" className="text-sm text-muted">
            {billing.ok
              ? combinedNeedsBillingAttention
                ? <T>Your combined membership needs payment attention. Check the billing notice on your dashboard.</T>
                : activation?.plan === "coach"
                  ? <T>A paid, current Coach membership is required before you can upgrade.</T>
                  : <T>This upgrade isn’t available for your account.</T>
              : <T>Membership status could not be verified. Refresh the page before trying again.</T>}
          </p>
          <Link href={combinedNeedsBillingAttention ? "/dashboard" : "/nutrition"} className="text-link">
            {combinedNeedsBillingAttention
              ? <T>Open dashboard billing notice</T>
              : <T>Return to nutrition applications</T>}
          </Link>
        </section>
      )}

      <p className="rounded-xl border border-border p-4 text-sm text-muted">
        <T>Nutrition publishing requires the combined membership and a current, approved credential. If your payment is still being confirmed, wait a moment and refresh.</T>
      </p>
    </div>
  );
}
