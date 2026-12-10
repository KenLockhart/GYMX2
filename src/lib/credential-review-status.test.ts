import { describe, expect, it } from "vitest";
import {
  canRequestReview,
  credentialRenewalSchema,
  DISPLAY_LABEL,
  displayStatus,
  isPubliclyVisibleCredential,
} from "./credentials";
import { describeNotification } from "./notifications";

const TODAY = "2026-12-09";

describe("credential review statuses", () => {
  it("labels every status the spec names", () => {
    expect(DISPLAY_LABEL.unverified).toBe("Not submitted");
    expect(DISPLAY_LABEL.pending).toBe("Pending verification");
    expect(DISPLAY_LABEL.verified).toBe("Approved");
    expect(DISPLAY_LABEL.info_requested).toBe("Additional information required");
    expect(DISPLAY_LABEL.expired).toBe("Expired");
    expect(DISPLAY_LABEL.revoked).toBe("Revoked");
  });

  it("works out Expired from the date and keeps Rejected for its own note", () => {
    expect(displayStatus("verified", "2026-12-08", TODAY)).toBe("expired");
    expect(displayStatus("verified", "2026-12-09", TODAY)).toBe("verified");
    expect(displayStatus("pending", "2026-01-01", TODAY)).toBe("expired");
    expect(displayStatus("revoked", "2026-01-01", TODAY)).toBe("revoked");
    expect(displayStatus("info_requested", null, TODAY)).toBe("info_requested");
    expect(displayStatus("rejected", null, TODAY)).toBeNull();
  });

  it("shows members only approved, unexpired credentials", () => {
    expect(isPubliclyVisibleCredential("verified", null, TODAY)).toBe(true);
    expect(isPubliclyVisibleCredential("verified", "2027-01-01", TODAY)).toBe(true);
    expect(isPubliclyVisibleCredential("verified", "2026-12-08", TODAY)).toBe(false);
    for (const status of ["unverified", "pending", "rejected", "info_requested", "revoked"] as const)
      expect(isPubliclyVisibleCredential(status, null, TODAY)).toBe(false);
  });

  it("lets a Coach resubmit after a rejection, a request for information or a revocation", () => {
    expect(canRequestReview("unverified")).toBe(true);
    expect(canRequestReview("rejected")).toBe(true);
    expect(canRequestReview("info_requested")).toBe(true);
    expect(canRequestReview("revoked")).toBe(true);
    expect(canRequestReview("pending")).toBe(false);
    expect(canRequestReview("verified")).toBe(false);
  });

  it("validates renewal dates", () => {
    expect(credentialRenewalSchema.safeParse({ expiresOn: "2028-01-31" }).success).toBe(true);
    expect(credentialRenewalSchema.safeParse({ expiresOn: "" }).success).toBe(false);
    expect(
      credentialRenewalSchema.safeParse({ issuedOn: "2028-02-01", expiresOn: "2028-01-31" }).success,
    ).toBe(false);
  });
});

describe("credential notifications", () => {
  it.each([
    ["credential_received", "received"],
    ["credential_approved", "approved"],
    ["credential_rejected", "couldn't approve"],
    ["credential_info_requested", "more information"],
    ["credential_revoked", "removed the verification"],
    ["credential_expiring", "expires soon"],
  ] as const)("describes %s", (type, text) => {
    expect(describeNotification({ type, actorName: "Admin", count: 1 })).toContain(text);
  });
});
