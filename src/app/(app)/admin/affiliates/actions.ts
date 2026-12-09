"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { refreshAffiliatePayouts } from "@/lib/affiliate-payouts";
import {
  COMMISSION_HISTORY_PAGE_SIZE,
  loadAffiliateCommissionEligibility,
} from "@/lib/affiliate-eligibility";
import { loadProgramSettings } from "@/lib/affiliate-server";
import { BASE_LABELS, effectiveRates, referralLink } from "@/lib/affiliates";
import { formatMoney } from "@/lib/armory";
import { requireAdmin } from "@/lib/auth";
import { translate } from "@/i18n/phrases";
import { loadRecipient, sendEmail } from "@/lib/email";
import {
  affiliateDecisionEmail,
  affiliatePayoutEmail,
} from "@/lib/email-templates";
import { getStripe, isStripeConfigured } from "@/lib/stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getSiteUrl } from "@/lib/supabase/env";
import type { ActionState } from "@/lib/types";
import {
  affiliateRatesSchema,
  idSchema,
  programSettingsSchema,
} from "@/lib/validation";

function done(message: string): ActionState {
  revalidatePath("/admin/affiliates");
  return { message };
}

export async function saveProgramSettings(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();
  const parsed = programSettingsSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { signup_bonus, min_payout, ...rest } = parsed.data;
  const { error } = await createAdminClient()
    .from("affiliate_settings")
    .update({
      ...rest,
      signup_bonus_cents: signup_bonus,
      min_payout_cents: min_payout,
      updated_at: new Date().toISOString(),
    })
    .eq("id", true);
  if (error)
    return {
      error: "We couldn't save the program settings. Please try again.",
    };
  return done(
    "Program settings saved. New commissions use them; earlier ones don't change.",
  );
}

// Approve (with optional custom rates) or reject an application, and email the applicant.
export async function decideApplication(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();
  const approve = formData.get("decision") === "approve";
  const parsed = affiliateRatesSchema.safeParse({
    user_id: formData.get("user_id"),
    sale_percent: formData.get("sale_percent") ?? "",
    signup_bonus: formData.get("signup_bonus") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const { data, error } = await createAdminClient()
    .from("affiliates")
    .update({
      status: approve ? "approved" : "rejected",
      decided_at: new Date().toISOString(),
      ...(approve
        ? {
            sale_percent: parsed.data.sale_percent,
            signup_bonus_cents: parsed.data.signup_bonus,
          }
        : {}),
    })
    .eq("user_id", parsed.data.user_id)
    .eq("status", "pending")
    .is("removed_at", null)
    .select("code, sale_percent, signup_bonus_cents")
    .maybeSingle();
  if (error || !data)
    return {
      error: "We couldn't update that application. Refresh and try again.",
    };

  after(async () => {
    try {
      const [person, settings] = await Promise.all([
        loadRecipient(parsed.data.user_id),
        loadProgramSettings(),
      ]);
      if (!person) return;
      const { data: current } = await createAdminClient()
        .from("affiliates")
        .select("status, removed_at")
        .eq("user_id", parsed.data.user_id)
        .maybeSingle();
      if (
        !current ||
        current.removed_at ||
        current.status !== (approve ? "approved" : "rejected")
      ) return;
      const rates = effectiveRates(settings, data);
      await sendEmail(
        person.email,
        affiliateDecisionEmail({
          locale: person.locale,
          siteUrl: getSiteUrl(),
          name: person.name,
          approved: approve,
          link: referralLink(getSiteUrl(), data.code as string),
          terms: [
            translate(
              "You earn {percent}% of {base} on eligible Armory purchases by people you refer, for {months} months. Apparel and gear purchases are excluded.",
              person.locale,
              {
                percent: rates.salePercent,
                base: translate(BASE_LABELS[settings.sale_base], person.locale),
                months: settings.attribution_months,
              },
            ),
            translate(
              "Plus {bonus} when someone you refer makes their first eligible purchase.",
              person.locale,
              { bonus: formatMoney(rates.signupBonusCents) },
            ),
            translate(
              "Commissions can be paid {days} days after each sale.",
              person.locale,
              { days: settings.hold_days },
            ),
          ],
        }),
      );
    } catch (emailError) {
      console.error(emailError);
    }
  });
  return done(
    approve
      ? "Approved. We emailed them their link."
      : "Application declined. We let them know.",
  );
}

export async function saveAffiliateRates(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();
  const parsed = affiliateRatesSchema.safeParse({
    user_id: formData.get("user_id"),
    sale_percent: formData.get("sale_percent") ?? "",
    signup_bonus: formData.get("signup_bonus") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { data, error } = await createAdminClient()
    .from("affiliates")
    .update({
      sale_percent: parsed.data.sale_percent,
      signup_bonus_cents: parsed.data.signup_bonus,
    })
    .eq("user_id", parsed.data.user_id)
    .is("removed_at", null)
    .select("user_id")
    .maybeSingle();
  if (error)
    return { error: "We couldn't save those rates. Please try again." };
  if (!data)
    return { error: "That affiliate was removed or no longer exists." };
  return done("Rates saved. They apply to new commissions.");
}

export async function setAffiliatePaused(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();
  const userId = idSchema.safeParse(formData.get("user_id"));
  if (!userId.success) return { error: "Choose an affiliate." };
  const pause = formData.get("pause") === "true";
  const { data, error } = await createAdminClient()
    .from("affiliates")
    .update({ status: pause ? "paused" : "approved" })
    .eq("user_id", userId.data)
    .in("status", ["approved", "paused"])
    .is("removed_at", null)
    .select("user_id")
    .maybeSingle();
  if (error)
    return { error: "We couldn't change that affiliate. Please try again." };
  if (!data)
    return { error: "That affiliate was removed or no longer exists." };
  return done(
    pause
      ? "Paused. Their link stops earning until you resume it."
      : "Resumed.",
  );
}

export async function removeAffiliate(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();
  const userId = idSchema.safeParse(formData.get("user_id"));
  const reason = String(formData.get("reason") ?? "").trim();
  if (!userId.success) return { error: "Choose an affiliate." };
  if (reason.length < 8 || reason.length > 1000) {
    return { error: "Enter a removal reason between 8 and 1,000 characters." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc(
    "admin_remove_affiliate",
    { target_user_id: userId.data, target_reason: reason },
  );
  if (error || !idSchema.safeParse(data).success) {
    return {
      error: "We couldn't remove that affiliate. Refresh and try again.",
    };
  }
  revalidatePath("/affiliate");
  return done("Affiliate removed. Existing referrals, earnings, and payout history are preserved.");
}

// Stripe errors that mean the request was refused and no transfer was made. Anything else
// (network, rate limit, Stripe outage) might have sent money, so the claim is kept.
const STRIPE_REFUSALS = new Set([
  "StripeCardError",
  "StripeInvalidRequestError",
  "StripePermissionError",
  "StripeAuthenticationError",
]);

const payoutAttemptSchema = z.object({
  attempt_id: z.uuid(),
  amount_cents: z.number().int().positive(),
  commission_count: z.number().int().positive(),
  status: z.enum(["processing", "paid", "released"]),
  stripe_transfer_id: z.string().nullable(),
  exception_count: z.number().int().nonnegative(),
  resumed: z.boolean().optional(),
});

// Pays an affiliate everything that's ready, through a Stripe transfer to their account.
export async function payAffiliate(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();
  const userId = idSchema.safeParse(formData.get("user_id"));
  if (!userId.success) return { error: "Choose an affiliate." };
  if (!isStripeConfigured()) return { error: "Stripe isn't set up." };

  const db = createAdminClient();
  const [{ data: affiliate, error: affiliateError }, settings] = await Promise.all([
    db
      .from("affiliates")
      .select("stripe_account_id")
      .eq("user_id", userId.data)
      .maybeSingle(),
    loadProgramSettings(),
  ]);
  if (affiliateError)
    return { error: "We couldn't verify this affiliate's payout details." };

  const eligibleAt = new Date().toISOString();
  const rows: { id: string; amount_cents: number }[] = [];
  const maxReadyRows = 50_000;
  const pageSize = COMMISSION_HISTORY_PAGE_SIZE;
  let expectedCount: number | null = null;
  for (let offset = 0; ; ) {
    const page = await db
      .from("commissions")
      .select("id, amount_cents", { count: "exact" })
      .eq("affiliate_id", userId.data)
      .eq("status", "pending")
      .lte("available_at", eligibleAt)
      .order("id")
      .range(offset, offset + pageSize - 1);
    if (page.error || page.count === null) {
      return {
        error: "We couldn't verify all ready commissions. No payout was sent.",
      };
    }
    if (expectedCount !== null && expectedCount !== page.count) {
      return { error: "Ready commissions changed while they were checked. Try again." };
    }
    expectedCount = page.count;
    if (expectedCount > maxReadyRows) {
      return { error: "There are too many ready commissions to verify safely." };
    }
    const batch = (page.data ?? []) as { id: string; amount_cents: number }[];
    const expectedPageLength = Math.min(pageSize, expectedCount - offset);
    if (batch.length !== expectedPageLength) {
      return {
        error: "We couldn't verify all ready commissions. No payout was sent.",
      };
    }
    rows.push(...batch);
    if (rows.length === expectedCount) break;
    offset += batch.length;
  }

  const checked = await loadAffiliateCommissionEligibility(
    rows.map((row) => row.id),
    (batch) =>
      db.rpc("affiliate_commission_eligibility", {
        target_commission_ids: batch,
      }),
    "pending",
  );
  if (!checked.complete) {
    return {
      error: "We couldn't verify all ready commissions. No payout was sent.",
    };
  }
  const payableRows = rows.filter(
    (row) => checked.eligibility.get(row.id) === "eligible",
  );
  const readyTotal = payableRows.reduce((sum, row) => sum + row.amount_cents, 0);

  // Reserve the commissions for one payout attempt before any money moves. A second click, a
  // retry or a failed step gets the same open attempt back, so nothing can be paid twice.
  const supabase = await createClient();
  const claim = await supabase.rpc("admin_claim_affiliate_payout", {
    target_affiliate_id: userId.data,
    target_commission_ids: payableRows.map((row) => row.id),
  });
  if (claim.error) {
    const { code, hint } = claim.error as { code?: string; hint?: string };
    if (hint === "nothing_ready")
      return { error: "There are no eligible commissions ready to pay." };
    if (hint === "below_minimum") {
      return {
        error: `Only ${formatMoney(readyTotal)} is ready, below the ${formatMoney(settings.min_payout_cents)} minimum.`,
      };
    }
    if (hint === "changed" || code === "40001") {
      return { error: "Ready commissions changed while they were checked. Try again." };
    }
    console.error("Affiliate payout claim failed", claim.error);
    return { error: "We couldn't reserve these commissions. No payout was sent." };
  }
  const attempt = payoutAttemptSchema.safeParse(claim.data);
  if (!attempt.success) {
    console.error("Affiliate payout claim returned an unexpected shape");
    return { error: "We couldn't reserve these commissions. No payout was sent." };
  }
  const { attempt_id: attemptId, amount_cents: amount } = attempt.data;
  const transferGroup = `gymx2-affiliate-payout-${attemptId}`;
  const stillReserved =
    "The commissions stay reserved for this payout, so press Pay again to finish. It won't pay twice.";

  async function release(message: string): Promise<ActionState> {
    const released = await supabase.rpc("admin_release_affiliate_payout", {
      target_attempt_id: attemptId,
    });
    if (released.error) {
      console.error("Affiliate payout claim not released", attemptId, released.error);
      return { error: `${message} ${stillReserved}` };
    }
    return { error: message };
  }

  let transferId = attempt.data.stripe_transfer_id;
  if (!transferId && attempt.data.resumed) {
    // An earlier try may have sent the transfer and then failed before recording it.
    try {
      const existing = await getStripe().transfers.list({
        transfer_group: transferGroup,
        limit: 1,
      });
      transferId = existing.data[0]?.id ?? null;
    } catch (error) {
      console.error("Couldn't look up the payout transfer", attemptId, error);
      return {
        error: `We couldn't check Stripe for this payout's transfer. ${stillReserved}`,
      };
    }
  }

  if (!transferId) {
    if (!affiliate?.stripe_account_id)
      return release("They haven't set up payouts yet.");
    const enabled = await refreshAffiliatePayouts(
      userId.data,
      affiliate.stripe_account_id as string,
    ).catch(() => false);
    if (!enabled) {
      return release(
        "Their Stripe account can't receive payouts yet. Ask them to finish setup.",
      );
    }
    try {
      const transfer = await getStripe().transfers.create(
        {
          amount,
          currency: "usd",
          destination: affiliate.stripe_account_id as string,
          description: `GYMX2 affiliate commissions (${attempt.data.commission_count})`,
          transfer_group: transferGroup,
          metadata: { affiliate_id: userId.data, payout_attempt_id: attemptId },
        },
        { idempotencyKey: transferGroup },
      );
      transferId = transfer.id;
    } catch (error) {
      console.error(error);
      const { type, code } = error as { type?: string; code?: string };
      if (type && STRIPE_REFUSALS.has(type)) {
        // Stripe refused the request outright, so no transfer exists for this attempt.
        return release(
          code === "balance_insufficient"
            ? "GYMX2's Stripe balance doesn't have enough available to send this yet. Try again once recent sales settle."
            : "Stripe couldn't send this payout. Please try again.",
        );
      }
      return {
        error: `We couldn't confirm whether Stripe sent this payout. ${stillReserved}`,
      };
    }
  }

  const recorded = await supabase.rpc("admin_record_affiliate_payout_transfer", {
    target_attempt_id: attemptId,
    target_transfer_id: transferId,
  });
  if (recorded.error) {
    console.error("Affiliate payout sent but not recorded", transferId, recorded.error);
    return {
      error: `Stripe sent the money (${transferId}), but we couldn't record it yet. ${stillReserved}`,
    };
  }
  const completed = await supabase.rpc("admin_complete_affiliate_payout", {
    target_attempt_id: attemptId,
  });
  const result = payoutAttemptSchema.safeParse(completed.data);
  if (completed.error || !result.success || result.data.status !== "paid") {
    console.error("Affiliate payout recorded but commissions not marked paid", {
      transferId,
      error: completed.error,
    });
    return {
      error: `Stripe sent the money (${transferId}), but we couldn't mark the commissions paid yet. ${stillReserved}`,
    };
  }

  const paidCount = result.data.commission_count - result.data.exception_count;
  after(async () => {
    try {
      const person = await loadRecipient(userId.data);
      if (person) {
        await sendEmail(
          person.email,
          affiliatePayoutEmail({
            locale: person.locale,
            siteUrl: getSiteUrl(),
            name: person.name,
            amountCents: amount,
            count: paidCount,
          }),
        );
      }
    } catch (error) {
      console.error("Affiliate payout email failed", attemptId, error);
    }
  });
  const exceptions = result.data.exception_count;
  return done(
    exceptions > 0
      ? `Paid ${formatMoney(amount)}. ${exceptions} commission${exceptions === 1 ? " was" : "s were"} refunded during the payout and not marked paid; check ${exceptions === 1 ? "it" : "them"} before the next payout.`
      : `Paid ${formatMoney(amount)}.`,
  );
}
