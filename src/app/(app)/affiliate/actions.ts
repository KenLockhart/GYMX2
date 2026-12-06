"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { normalizeCode } from "@/lib/affiliates";
import {
  loadAffiliateCommissionEligibility,
  loadCompleteAffiliateCommissionRows,
} from "@/lib/affiliate-eligibility";
import { requireAccount } from "@/lib/auth";
import { getStripe, isStripeConfigured } from "@/lib/stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getSiteUrl } from "@/lib/supabase/env";
import type { ActionState } from "@/lib/types";
import { affiliateApplicationSchema } from "@/lib/validation";

export async function applyToAffiliateProgram(_: ActionState, formData: FormData): Promise<ActionState> {
  const { profile } = await requireAccount();
  if (profile.role === "admin") return { error: "Admins run the program, so they can't join it." };

  const parsed = affiliateApplicationSchema.safeParse({
    code: normalizeCode(String(formData.get("code") ?? "")),
    application: formData.get("application") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const db = createAdminClient();
  const { data: existing, error: lookupError } = await db
    .from("affiliates")
    .select("status, removed_at")
    .eq("user_id", profile.id)
    .maybeSingle();
  if (lookupError) {
    return { error: "We couldn't verify your application. Please try again." };
  }
  if (existing?.removed_at) {
    return {
      error: "Your affiliate access was removed. You can't submit a new application.",
    };
  }
  if (existing && existing.status !== "rejected") return { error: "You've already applied." };

  const row = { code: parsed.data.code, application: parsed.data.application, status: "pending", decided_at: null };
  const { data: saved, error } = existing
    ? await db
        .from("affiliates")
        .update(row)
        .eq("user_id", profile.id)
        .eq("status", "rejected")
        .is("removed_at", null)
        .select("user_id")
        .maybeSingle()
    : await db
        .from("affiliates")
        .insert({ ...row, user_id: profile.id })
        .select("user_id")
        .maybeSingle();
  if (error) {
    return {
      error: error.code === "23505" ? "That link name is taken. Try another." : "We couldn't send your application. Please try again.",
    };
  }
  if (!saved) {
    return { error: "That application has changed. Refresh and try again." };
  }

  revalidatePath("/affiliate");
  return { message: "Thanks! An admin will review your application." };
}

type OwnAffiliatePayoutRow = {
  status: string;
  removed_at: string | null;
  stripe_account_id: string | null;
};

async function ownAffiliatePayoutRow(userId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("affiliates")
    .select("status, removed_at, stripe_account_id")
    .eq("user_id", userId)
    .maybeSingle();
  return error ? null : (data as OwnAffiliatePayoutRow | null);
}

async function hasRecordedUnpaidEligibleCommission(userId: string) {
  const supabase = await createClient();
  const history = await loadCompleteAffiliateCommissionRows<{
    id: string;
    amount_cents: number;
  }>((offset, pageSize) =>
    supabase
      .from("commissions")
      .select("id, amount_cents", { count: "exact" })
      .eq("affiliate_id", userId)
      .eq("status", "pending")
      .order("id")
      .range(offset, offset + pageSize - 1),
  );
  if (!history.complete || history.rows.length === 0) return false;

  const eligibility = await loadAffiliateCommissionEligibility(
    history.rows.map((row) => row.id),
    (batch) =>
      supabase.rpc("affiliate_commission_eligibility", {
        target_commission_ids: batch,
      }),
    "pending",
  );
  if (!eligibility.complete) return false;
  return history.rows.some(
    (row) =>
      row.amount_cents > 0 &&
      eligibility.eligibility.get(row.id) === "eligible",
  );
}

// Connects a bank account through Stripe so commissions can be paid. A coach who already set up
// payouts for their Armory sales uses that same account.
export async function startAffiliatePayoutSetup(): Promise<ActionState> {
  const { profile, email } = await requireAccount();
  if (!isStripeConfigured()) return { error: "Payouts aren't switched on yet. Please check back soon." };
  const affiliate = await ownAffiliatePayoutRow(profile.id);
  if (!affiliate) return { error: "We couldn't verify your payout settings." };
  const removed = Boolean(affiliate.removed_at);
  if (removed) {
    const hasOwedCommissions = await hasRecordedUnpaidEligibleCommission(profile.id);
    if (!hasOwedCommissions) {
      return { error: "Payout setup is available after removal only for recorded eligible earnings." };
    }
  } else if (affiliate.status !== "approved") {
    return { error: "Only approved affiliates can set up payouts." };
  }

  const db = createAdminClient();
  const stripe = getStripe();
  let accountId = affiliate.stripe_account_id as string | null;
  let url: string;
  try {
    if (!accountId) {
      const { data: coachAccount } = await db
        .from("payout_accounts")
        .select("stripe_account_id")
        .eq("coach_id", profile.id)
        .maybeSingle();
      accountId = (coachAccount?.stripe_account_id as string | undefined) ?? null;
      if (!accountId) {
        const account = await stripe.accounts.create({
          type: "express",
          country: "US",
          email,
          capabilities: { transfers: { requested: true } },
          business_profile: { product_description: "GYMX2 affiliate commissions" },
          metadata: { affiliate_id: profile.id },
        });
        accountId = account.id;
      }
      const update = db
        .from("affiliates")
        .update({ stripe_account_id: accountId })
        .eq("user_id", profile.id);
      const guardedUpdate = removed
        ? update
            .eq("status", "rejected")
            .eq("removed_at", affiliate.removed_at)
        : update.eq("status", "approved").is("removed_at", null);
      const { data: saved, error } = await guardedUpdate
        .select("user_id")
        .maybeSingle();
      if (error || !saved) throw error ?? new Error("Affiliate access changed");
    }
    const link = await stripe.accountLinks.create({
      account: accountId,
      type: "account_onboarding",
      refresh_url: `${getSiteUrl()}/affiliate?setup=again`,
      return_url: `${getSiteUrl()}/affiliate?setup=done`,
    });
    url = link.url;
  } catch (error) {
    console.error(error);
    return { error: "We couldn't reach Stripe. Please try again." };
  }
  redirect(url);
}

export async function openAffiliateStripe(): Promise<ActionState> {
  const { profile } = await requireAccount();
  const affiliate = await ownAffiliatePayoutRow(profile.id);
  const canViewExistingAccount = Boolean(
    affiliate?.removed_at && affiliate.stripe_account_id,
  );
  const canViewApprovedAccount = Boolean(
    affiliate?.status === "approved" && !affiliate.removed_at,
  );
  if (!canViewExistingAccount && !canViewApprovedAccount) {
    return { error: "Set up payouts first." };
  }
  if (!affiliate?.stripe_account_id) return { error: "Set up payouts first." };
  let url: string;
  try {
    url = (await getStripe().accounts.createLoginLink(affiliate.stripe_account_id as string)).url;
  } catch (error) {
    console.error(error);
    return { error: "We couldn't open Stripe. Finish setting up payouts first, then try again." };
  }
  redirect(url);
}
