import Link from "next/link";
import type { CoachActivationState } from "@/lib/coach-registration";
import type { getPlatformBillingState } from "@/lib/platform-membership-server";
import { T } from "@/i18n/t";

type BillingResult = Awaited<ReturnType<typeof getPlatformBillingState>>;

export function NutritionUpgradeStatus({
  activation,
  billing,
  upgradeReturned = false,
}: {
  activation: CoachActivationState | null;
  billing: BillingResult;
  upgradeReturned?: boolean;
}) {
  if (!activation || (activation.plan !== "coach" && activation.plan !== "coach_nutritionist")) {
    return null;
  }

  const activeTier = billing.ok ? billing.state.activeSubscription?.tier : null;
  const latestSubscription = billing.ok ? billing.state.latestSubscription : null;
  const combinedIsActive = activeTier === "coach_nutritionist";
  const coachIsActive = activeTier === "coach";
  const combinedNeedsBillingAttention =
    activation.plan === "coach_nutritionist" &&
    latestSubscription?.tier === "coach_nutritionist" &&
    !combinedIsActive;

  return (
    <section
      data-testid="nutrition-upgrade-status"
      className="space-y-3 rounded-2xl border border-border bg-surface p-5"
      aria-labelledby="nutrition-upgrade-heading"
    >
      <h2 id="nutrition-upgrade-heading" className="text-2xl">
        <T>Nutrition education access</T>
      </h2>

      {!billing.ok ? (
        <p role="status" className="text-sm text-muted">
          <T>Membership status could not be verified. Nutrition publishing remains unavailable until it is confirmed.</T>
        </p>
      ) : combinedIsActive ? (
        <p role="status" className="text-sm">
          <T>Your $75/month combined membership is active. Nutrition publishing also requires a current, approved credential. Membership billing and credential approval are separate.</T>
        </p>
      ) : combinedNeedsBillingAttention ? (
        <>
          <p role="status" className="text-sm text-muted">
            <T>Your combined membership needs payment attention. Check the billing notice on your dashboard. Nutrition credential approval is separate from membership billing.</T>
          </p>
          <Link href="/dashboard" className="text-link">
            <T>Open dashboard billing notice</T>
          </Link>
        </>
      ) : upgradeReturned ? (
        <>
          <p role="status" className="text-sm text-muted">
            <T>Your membership update may still be processing. Wait a moment, then refresh. Nutrition publishing requires the combined membership and a current, approved credential.</T>
          </p>
          <Link href="/nutrition?upgrade=returned" className="text-link">
            <T>Refresh membership status</T>
          </Link>
        </>
      ) : coachIsActive && activation.plan === "coach" ? (
        <>
          <p className="text-sm text-muted">
            <T>Your $40/month Coach membership is active. Nutrition publishing requires the $75/month combined plan and a current, approved credential. Credential approval and membership payment are separate.</T>
          </p>
          <Link href="/membership/upgrade" className="btn-primary inline-flex">
            <T>Review combined plan upgrade</T>
          </Link>
        </>
      ) : (
        <p role="status" className="text-sm text-muted">
          <T>Nutrition publishing requires a combined membership and a current, approved credential. Credential approval and membership billing are separate.</T>
        </p>
      )}
    </section>
  );
}
