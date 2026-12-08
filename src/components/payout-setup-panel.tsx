import Link from "next/link";
import { openPayoutDashboard, startPayoutSetup } from "@/app/(app)/armory/payments";
import { ActionForm, FormStatus, SubmitButton } from "@/components/form-parts";
import type { PayoutStatus } from "@/lib/payout-status-server";
import { isStripeConfigured, isStripeTestMode } from "@/lib/stripe";
import { T } from "@/i18n/t";
import { getTr } from "@/i18n/server";

// The Stripe Connect payout box a Coach uses to get paid for programs, memberships and Armory sales.
// `returnTo` decides where Stripe sends the Coach back after setup.
export async function PayoutSetupPanel({
  status,
  returnTo,
}: {
  status: PayoutStatus;
  returnTo: "profile" | "armory";
}) {
  const tr = await getTr();
  const setupForm = (label: string, primary: boolean) => (
    <ActionForm action={startPayoutSetup} className="space-y-2">
      <input type="hidden" name="return_to" value={returnTo} />
      <SubmitButton
        pendingText={tr("Opening Stripe...")}
        className={primary ? "btn-primary" : "btn-secondary"}
      >
        {label}
      </SubmitButton>
      <FormStatus />
    </ActionForm>
  );

  return (
    <div className="space-y-4">
      {isStripeTestMode() && (
        <p className="text-sm text-accent">
          <T>Test mode: no real money moves yet.</T>
        </p>
      )}
      {!isStripeConfigured() ? (
        <p className="rounded-lg border border-border bg-surface p-4 text-muted">
          <T>Payments aren&apos;t switched on yet. Please check back soon.</T>
        </p>
      ) : (
        <div className="max-w-2xl space-y-4 rounded-lg border border-border bg-surface p-5">
          {!status ? (
            <>
              <p className="font-semibold">
                <T>Not set up yet</T>
              </p>
              <p className="text-sm text-muted">
                <T>
                  Stripe will ask for your details and the bank account to pay
                  you into. It takes a few minutes.
                </T>
              </p>
              {setupForm(tr("Set up payouts"), true)}
            </>
          ) : status.charges_enabled ? (
            <>
              <p className="font-semibold text-success">
                <T>Ready to sell</T>
              </p>
              <p className="text-sm text-muted">
                {status.payouts_enabled
                  ? tr(
                      "Members can buy your paid items, and Stripe pays you out on its usual schedule.",
                    )
                  : tr(
                      "Members can buy your paid items. Stripe needs a little more information before it can pay you out.",
                    )}
              </p>
              <div className="flex flex-wrap gap-2">
                <ActionForm action={openPayoutDashboard} className="space-y-2">
                  <SubmitButton
                    pendingText={tr("Opening Stripe...")}
                    className="btn-primary"
                  >
                    <T>Open your Stripe dashboard</T>
                  </SubmitButton>
                  <FormStatus />
                </ActionForm>
                <Link href="/armory/sales" className="btn-secondary">
                  <T>See your sales</T>
                </Link>
                {!status.payouts_enabled && setupForm(tr("Finish setup"), false)}
              </div>
            </>
          ) : (
            <>
              <p className="font-semibold">
                <T>Almost there</T>
              </p>
              <p className="text-sm text-muted">
                <T>
                  Stripe still needs some details before members can buy from
                  you. Pick up where you left off.
                </T>
              </p>
              {setupForm(tr("Finish setup"), true)}
            </>
          )}
        </div>
      )}
    </div>
  );
}
