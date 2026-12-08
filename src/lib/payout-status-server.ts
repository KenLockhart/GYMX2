import "server-only";
import { refreshPayoutAccount } from "@/lib/purchases";
import { isStripeConfigured } from "@/lib/stripe";
import { createClient } from "@/lib/supabase/server";

export type PayoutStatus = {
  charges_enabled: boolean;
  payouts_enabled: boolean;
} | null;

// Where a Coach's own payout setup stands. With `refresh`, Stripe is asked for the current status
// (Stripe is the source of truth); without it the last saved status is used, which is enough for a hint.
export async function loadPayoutStatus(
  coachId: string,
  { refresh = false }: { refresh?: boolean } = {},
): Promise<PayoutStatus> {
  const supabase = await createClient();
  const { data: account } = await supabase
    .from("payout_accounts")
    .select("stripe_account_id, charges_enabled, payouts_enabled")
    .eq("coach_id", coachId)
    .maybeSingle();
  if (!account) return null;
  let status = {
    charges_enabled: Boolean(account.charges_enabled),
    payouts_enabled: Boolean(account.payouts_enabled),
  };
  if (refresh && isStripeConfigured()) {
    try {
      status = await refreshPayoutAccount(coachId, account.stripe_account_id as string);
    } catch (error) {
      console.error(error);
    }
  }
  return status;
}
