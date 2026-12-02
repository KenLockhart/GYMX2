import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import {
  buildFrozenArmoryWaitlistEmail,
  isArmoryWaitlistEmailDispatchEnabled,
  sendFrozenArmoryWaitlistEmail,
} from "@/lib/armory-waitlist-email";

type Candidate = {
  request_id: string;
  item_id: string;
  product_id: string;
  item_title: string | null;
  recipient_email: string;
  candidate_kind: "dispatch" | "review";
};

type Claim = {
  claim_status: string;
  request_id: string;
  product_id: string | null;
  purchase_url: string | null;
  provider_body: string | null;
  idempotency_key: string | null;
  lease_token: string | null;
  attempt_count: number;
};

export type ArmoryWaitlistEmailTick = {
  status: "disabled" | "ok" | "failed";
  candidates: number;
  claimed: number;
  sent: number;
  retry: number;
  review: number;
};

const EMPTY_TICK: ArmoryWaitlistEmailTick = {
  status: "disabled",
  candidates: 0,
  claimed: 0,
  sent: 0,
  retry: 0,
  review: 0,
};

function failureResult(result: ArmoryWaitlistEmailTick): ArmoryWaitlistEmailTick {
  return { ...result, status: "failed" };
}

export async function runArmoryWaitlistEmailTick(): Promise<ArmoryWaitlistEmailTick> {
  if (!isArmoryWaitlistEmailDispatchEnabled()) return EMPTY_TICK;

  const result: ArmoryWaitlistEmailTick = { ...EMPTY_TICK, status: "ok" };
  try {
    const supabase = createAdminClient();
    const { data, error } = await supabase.rpc("list_armory_waitlist_email_candidates");
    if (error || !Array.isArray(data)) return failureResult(result);
    const candidates = data as Candidate[];
    result.candidates = candidates.length;

    for (let index = 0; index < candidates.length; index += 1) {
      // Delay before claiming so the DB readiness and lease checks are as close as possible to POST.
      if (index > 0) await new Promise((resolve) => setTimeout(resolve, 1000));
      const candidate = candidates[index];
      const frozen = candidate.candidate_kind === "dispatch"
        ? buildFrozenArmoryWaitlistEmail({
            requestId: candidate.request_id,
            itemId: candidate.item_id,
            productId: candidate.product_id,
            recipientEmail: candidate.recipient_email,
            itemTitle: candidate.item_title ?? "",
            siteUrl: process.env.NEXT_PUBLIC_SITE_URL ?? null,
          })
        : null;
      if (candidate.candidate_kind !== "dispatch" && candidate.candidate_kind !== "review") return failureResult(result);

      const leaseToken = crypto.randomUUID();
      const { data: claimData, error: claimError } = await supabase.rpc("claim_armory_waitlist_email", {
        target_request_id: candidate.request_id,
        target_product_id: candidate.product_id,
        target_provider_body: frozen?.body ?? null,
        target_purchase_url: frozen?.purchaseUrl ?? null,
        target_lease_token: leaseToken,
      });
      if (claimError || !Array.isArray(claimData) || claimData.length !== 1) return failureResult(result);
      const claim = claimData[0] as Claim;

      if (claim.claim_status === "needs_review") {
        result.review += 1;
        continue;
      }
      if (candidate.candidate_kind === "review") return failureResult(result);
      if (claim.claim_status !== "claimed") continue;
      if (
        claim.request_id !== candidate.request_id ||
        claim.lease_token !== leaseToken ||
        claim.product_id !== candidate.product_id ||
        !claim.provider_body ||
        !claim.idempotency_key ||
        !claim.purchase_url ||
        claim.purchase_url !== "https://gymx2.com/armory/apparel?product=" + candidate.product_id.toLowerCase() ||
        claim.idempotency_key !== "armory-waitlist-available/" + candidate.request_id.toLowerCase()
      ) {
        return failureResult(result);
      }

      result.claimed += 1;
      const delivery = await sendFrozenArmoryWaitlistEmail(claim.provider_body, claim.idempotency_key);
      const { data: completion, error: completionError } = await supabase.rpc("complete_armory_waitlist_email", {
        target_request_id: candidate.request_id,
        target_lease_token: leaseToken,
        target_outcome: delivery.outcome,
        target_provider_email_id: delivery.providerEmailId,
      });
      if (completionError || !["sent", "retry", "needs_review"].includes(completion)) {
        return failureResult(result);
      }
      if (completion === "sent") result.sent += 1;
      else if (completion === "retry") result.retry += 1;
      else result.review += 1;
    }

    return result;
  } catch {
    return failureResult(result);
  }
}
