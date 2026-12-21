import type { FreeInviteCompMarker } from "@/lib/free-invite-lifecycle";
import type { PlatformMembershipRow } from "@/lib/platform-membership-server";

type MembershipProvenance = Pick<
  PlatformMembershipRow,
  "free_invite_id" | "stripe_subscription_id" | "status"
>;

type InviteCompState = Pick<
  FreeInviteCompMarker,
  "id" | "redeemed_by" | "status" | "stripe_subscription_id" | "comp_ends_at" | "early_end_at" | "is_lifetime"
> & {
  effective_comp_ends_at?: string | null;
  user_cancel_requested_at?: string | null;
  user_cancel_confirmed_at?: string | null;
};

export function getFreeInviteEffectiveEndAt(marker: InviteCompState | null): string | null {
  if (!marker) return null;
  // The explicit null in the current marker is authoritative for a perpetual Lifetime comp.
  // Fall back only when reading older marker shapes that did not include the canonical field.
  if (marker.effective_comp_ends_at !== undefined) return marker.effective_comp_ends_at;
  return marker.early_end_at ?? marker.comp_ends_at ?? null;
}

export function hasFreeInviteUserCancellation(marker: InviteCompState | null): boolean {
  return Boolean(marker?.user_cancel_requested_at);
}

export function hasFreeInviteProviderCancellation(marker: InviteCompState | null): boolean {
  return Boolean(marker?.user_cancel_confirmed_at);
}

export function canCancelActiveFreeInviteComp(marker: InviteCompState | null): boolean {
  return Boolean(
    marker &&
    getFreeInviteEffectiveEndAt(marker) &&
    !hasFreeInviteUserCancellation(marker) &&
    !hasFreeInviteProviderCancellation(marker),
  );
}

export function getVerifiedActiveFreeInviteComp(
  membership: MembershipProvenance | null,
  marker: InviteCompState | null,
  userId: string,
  now = new Date(),
): InviteCompState | null {
  const effectiveEnd = getFreeInviteEffectiveEndAt(marker);
  const perpetual = Boolean(marker?.is_lifetime && !effectiveEnd);

  if (
    membership?.status !== "active" ||
    !marker ||
    marker.status !== "active_comp" ||
    marker.redeemed_by !== userId ||
    marker.id !== membership.free_invite_id ||
    marker.stripe_subscription_id !== membership.stripe_subscription_id ||
    (!perpetual && (!effectiveEnd || Date.parse(effectiveEnd) <= now.getTime()))
  ) {
    return null;
  }

  return marker;
}
