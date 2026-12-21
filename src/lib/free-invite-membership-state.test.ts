import { describe, expect, it } from "vitest";
import {
  canCancelActiveFreeInviteComp,
  getFreeInviteEffectiveEndAt,
  getVerifiedActiveFreeInviteComp,
  hasFreeInviteProviderCancellation,
  hasFreeInviteUserCancellation,
} from "@/lib/free-invite-membership-state";

const userId = "user-1";
const inviteId = "invite-1";
const subscriptionId = "sub-1";
const now = new Date("2027-01-10T00:00:00.000Z");

const membership = {
  status: "active" as const,
  free_invite_id: inviteId,
  stripe_subscription_id: subscriptionId,
};

const marker = {
  id: inviteId,
  redeemed_by: userId,
  status: "active_comp",
  stripe_subscription_id: subscriptionId,
  comp_ends_at: "2027-01-19T00:00:00.000Z",
  early_end_at: null,
  is_lifetime: false,
  effective_comp_ends_at: undefined,
  user_cancel_requested_at: null,
  user_cancel_confirmed_at: null,
};

describe("getVerifiedActiveFreeInviteComp", () => {
  it.each(["converted", "ended"])(
    "does not treat retained %s provenance as an active comp",
    (status) => {
      expect(
        getVerifiedActiveFreeInviteComp(membership, { ...marker, status }, userId, now),
      ).toBeNull();
    },
  );

  it("does not suppress billing controls after the comp window elapses", () => {
    expect(
      getVerifiedActiveFreeInviteComp(
        membership,
        { ...marker, comp_ends_at: "2027-01-09T23:59:59.000Z" },
        userId,
        now,
      ),
    ).toBeNull();
  });

  it("uses the earlier ending date when one is scheduled", () => {
    expect(
      getVerifiedActiveFreeInviteComp(
        membership,
        { ...marker, early_end_at: "2027-01-09T23:59:59.000Z" },
        userId,
        now,
      ),
    ).toBeNull();
  });

  it("recognizes an active lifetime comp even without an end date", () => {
    const lifetimeMarker = {
      ...marker,
      comp_ends_at: null,
      early_end_at: null,
      is_lifetime: true,
      effective_comp_ends_at: null,
    };

    expect(
      getVerifiedActiveFreeInviteComp(membership, lifetimeMarker, userId, now),
    ).toEqual(lifetimeMarker);
    expect(getFreeInviteEffectiveEndAt(lifetimeMarker)).toBeNull();
    expect(canCancelActiveFreeInviteComp(lifetimeMarker)).toBe(false);
  });

  it("allows opting out of an Owner-ended Lifetime comp during its effective notice period", () => {
    const endingLifetime = {
      ...marker,
      comp_ends_at: null,
      early_end_at: null,
      is_lifetime: true,
      effective_comp_ends_at: "2027-01-19T00:00:00.000Z",
    };

    const activeComp = getVerifiedActiveFreeInviteComp(membership, endingLifetime, userId, now);
    expect(activeComp).toEqual(endingLifetime);
    expect(getFreeInviteEffectiveEndAt(activeComp)).toBe(endingLifetime.effective_comp_ends_at);
    expect(canCancelActiveFreeInviteComp(activeComp)).toBe(true);
  });

  it("does not keep an Owner-ended Lifetime comp active after its effective date", () => {
    const expiredLifetime = {
      ...marker,
      comp_ends_at: null,
      early_end_at: null,
      is_lifetime: true,
      effective_comp_ends_at: "2027-01-09T23:59:59.000Z",
    };

    expect(getVerifiedActiveFreeInviteComp(membership, expiredLifetime, userId, now)).toBeNull();
  });

  it("uses the sticky user marker for cancellation state, not a system billing fallback", () => {
    const membershipWithSystemFallback = {
      ...membership,
      cancel_at: "2027-01-19T00:00:00.000Z",
    };
    const systemFallback = {
      ...marker,
      effective_comp_ends_at: "2027-01-19T00:00:00.000Z",
      user_cancel_requested_at: null,
      user_cancel_confirmed_at: null,
    };

    const activeComp = getVerifiedActiveFreeInviteComp(
      membershipWithSystemFallback,
      systemFallback,
      userId,
      now,
    );
    expect(hasFreeInviteUserCancellation(activeComp)).toBe(false);
    expect(hasFreeInviteProviderCancellation(activeComp)).toBe(false);
    expect(canCancelActiveFreeInviteComp(activeComp)).toBe(true);

    const userRequested = {
      ...systemFallback,
      user_cancel_requested_at: "2027-01-10T12:00:00.000Z",
    };
    expect(hasFreeInviteUserCancellation(userRequested)).toBe(true);
    expect(hasFreeInviteProviderCancellation(userRequested)).toBe(false);
    expect(canCancelActiveFreeInviteComp(userRequested)).toBe(false);

    const providerConfirmed = {
      ...userRequested,
      user_cancel_confirmed_at: "2027-01-10T12:01:00.000Z",
    };
    expect(hasFreeInviteUserCancellation(providerConfirmed)).toBe(true);
    expect(hasFreeInviteProviderCancellation(providerConfirmed)).toBe(true);
    expect(canCancelActiveFreeInviteComp(providerConfirmed)).toBe(false);
  });

  it.each([
    ["different member", { ...marker, redeemed_by: "user-2" }, userId],
    ["different invite", { ...marker, id: "invite-2" }, userId],
    ["different subscription", { ...marker, stripe_subscription_id: "sub-2" }, userId],
  ])("rejects a marker with %s", (_label, invalidMarker, targetUserId) => {
    expect(
      getVerifiedActiveFreeInviteComp(membership, invalidMarker, targetUserId),
    ).toBeNull();
  });
});
