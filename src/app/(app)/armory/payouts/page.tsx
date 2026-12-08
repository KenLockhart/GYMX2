import type { Metadata } from "next";
import Link from "next/link";
import { PayoutSetupPanel } from "@/components/payout-setup-panel";
import { PLATFORM_FEE_PERCENT } from "@/lib/armory";
import { requireCoach } from "@/lib/auth";
import { loadPayoutStatus } from "@/lib/payout-status-server";
import { T } from "@/i18n/t";
import { getTr } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTr())("Payouts") };
}

export default async function PayoutsPage() {
  const { profile } = await requireCoach();
  // Stripe is the source of truth, so the status is refreshed every time this page opens.
  const status = await loadPayoutStatus(profile.id, { refresh: true });

  return (
    <div className="space-y-6">
      <Link href="/armory" className="text-link text-sm">
        <T>Back to the Armory</T>
      </Link>
      <div>
        <h1 className="text-5xl">
          <T>Payouts</T>
        </h1>
        <p className="mt-2 max-w-2xl text-muted">
          Sell ebooks and programs in the Armory and get paid straight to your
          bank account through Stripe. You get each sale minus GYMX2&apos;s{" "}
          {PLATFORM_FEE_PERCENT}% fee and Stripe&apos;s card fees.
        </p>
      </div>
      <PayoutSetupPanel status={status} returnTo="armory" />
    </div>
  );
}
