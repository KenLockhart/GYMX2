import { describe, expect, it } from "vitest";
import { credentialMismatchReasons, type CredentialForApplication } from "./credentials";

const application = { classification: "nutritionist", jurisdictionRegion: "IN" };
const today = "2026-12-08";
const good: CredentialForApplication = {
  status: "verified",
  professionalClassification: "nutritionist",
  jurisdictionRegion: "IN",
  expiresOn: "2030-06-11",
  hasDocument: true,
};

describe("credentialMismatchReasons", () => {
  it("returns nothing for a verified, current credential of the exact qualification and state", () => {
    expect(credentialMismatchReasons(good, application, today)).toEqual([]);
    expect(credentialMismatchReasons({ ...good, expiresOn: null }, application, today)).toEqual([]);
  });

  it("explains a Fitness trainer credential that was never sent for verification", () => {
    expect(credentialMismatchReasons(
      { ...good, status: "unverified", professionalClassification: "fitness_trainer" },
      application,
      today,
    )).toEqual([
      'Qualification is "Fitness trainer"; this application needs "Nutritionist".',
      "Not sent for verification yet. The professional needs to press Ask GYMX2 to verify.",
    ]);
  });

  it("names a wrong or missing state", () => {
    expect(credentialMismatchReasons({ ...good, jurisdictionRegion: "GA" }, application, today))
      .toEqual(["State is GA; this application needs IN."]);
    expect(credentialMismatchReasons({ ...good, jurisdictionRegion: null }, application, today))
      .toEqual(["No state is set; this application needs IN."]);
  });

  it("covers expiry, missing documents, pending and rejected credentials", () => {
    expect(credentialMismatchReasons({ ...good, expiresOn: "2026-12-07" }, application, today))
      .toEqual(["Expired on 2026-12-07."]);
    expect(credentialMismatchReasons({ ...good, status: "unverified", hasDocument: false }, application, today))
      .toEqual(["Not sent for verification yet, and no document is attached."]);
    expect(credentialMismatchReasons({ ...good, status: "pending" }, application, today))
      .toEqual(["Waiting for your verification in the credentials queue above."]);
    expect(credentialMismatchReasons({ ...good, status: "rejected" }, application, today))
      .toEqual(["Rejected. The professional needs to update it and ask again."]);
  });
});
