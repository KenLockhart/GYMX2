import { describe, expect, it } from "vitest";
import type { OwnCredential } from "@/lib/credentials-server";
import {
  isNutritionistOnlyWorkspace,
  nutritionCredentialStep,
  nutritionWorkspaceReview,
  parseNutritionWorkspaceMetrics,
  professionalWorkspaceKind,
  type NutritionWorkspaceCapability,
} from "@/lib/nutritionist-workspace";

const nutrition = (overrides: Partial<NutritionWorkspaceCapability> = {}): NutritionWorkspaceCapability => ({
  id: "cap-1",
  coach_id: "coach-1",
  capability: "nutrition_education",
  classification: "registered_dietitian",
  status: "requested",
  jurisdiction_country: "US",
  jurisdiction_region: "NY",
  credential_id: null,
  credential_revision: null,
  review_note: "",
  source: "nutrition_application",
  created_at: "2026-12-01T00:00:00.000Z",
  ...overrides,
});

const credential: OwnCredential = {
  id: "credential-1",
  kind: "license",
  organization: "State board",
  title: "Registered dietitian",
  credentialNumber: "private",
  issuedOn: null,
  expiresOn: "2027-12-31",
  professionalClassification: "registered_dietitian",
  jurisdictionCountry: "US",
  jurisdictionRegion: "NY",
  authorizationRevision: 4,
  hasDocument: true,
  status: "verified",
  shown: "verified",
  adminNote: "",
};

describe("Nutritionist-only workspace classification", () => {
  it("requires an actual nutrition application and excludes any fitness intent row", () => {
    expect(isNutritionistOnlyWorkspace("coach", [nutrition()])).toBe(true);
    expect(isNutritionistOnlyWorkspace("coach", [nutrition({ source: "admin_role" })])).toBe(true);
    expect(isNutritionistOnlyWorkspace("member", [nutrition()])).toBe(false);
    expect(isNutritionistOnlyWorkspace("coach", [{ capability: "nutrition_education", source: "legacy_seed" }])).toBe(false);
    expect(isNutritionistOnlyWorkspace("coach", [
      nutrition(),
      { capability: "fitness_training", source: "admin_role" },
    ])).toBe(false);
    expect(isNutritionistOnlyWorkspace("coach", [
      nutrition(),
      { capability: "fitness_training", source: "legacy_seed" },
    ])).toBe(false);
    expect(isNutritionistOnlyWorkspace("coach", [
      nutrition(),
      nutrition({ capability: "fitness_training", source: "trainer_application", status: "revoked" }),
    ])).toBe(false);
  });

  it("classifies combined role intent independently of approval state", () => {
    const dual = [
      nutrition(),
      { capability: "fitness_training", source: "trainer_application" },
    ] as const;
    expect(professionalWorkspaceKind("coach", dual)).toBe("joint");
    expect(professionalWorkspaceKind("coach", [
      nutrition(),
      { capability: "fitness_training", source: "legacy_seed" },
    ])).toBe("joint");
    expect(professionalWorkspaceKind("coach", [
      { capability: "fitness_training", source: "trainer_application" },
    ])).toBe("coach");
    expect(professionalWorkspaceKind("coach", [nutrition()])).toBe("nutritionist");
    expect(professionalWorkspaceKind("coach", [])).toBe("professional");
    expect(professionalWorkspaceKind("member", dual)).toBe("none");
  });

  it("uses the current bound credential and revision for the approved state", () => {
    const approved = nutrition({
      status: "approved",
      credential_id: credential.id,
      credential_revision: credential.authorizationRevision,
    });
    expect(nutritionWorkspaceReview([approved], "coach-1", [credential], "2026-12-04")).toMatchObject({
      status: "approved",
      current: true,
      credentialOutOfDate: false,
    });
    expect(nutritionWorkspaceReview([approved], "coach-1", [credential], "2028-01-01")).toMatchObject({
      status: "authorization_unavailable",
      current: false,
      credentialOutOfDate: true,
    });
    expect(nutritionWorkspaceReview([approved], "other-coach", [credential], "2026-12-04")).toMatchObject({
      status: "authorization_unavailable",
      current: false,
      credentialOutOfDate: true,
    });
  });

  it("keeps a current approval when another qualification is still pending", () => {
    const approved = nutrition({
      status: "approved",
      credential_id: credential.id,
      credential_revision: credential.authorizationRevision,
    });
    const pending = nutrition({
      id: "cap-2",
      classification: "sports_nutrition",
      jurisdiction_region: "CA",
      created_at: "2026-12-03T00:00:00.000Z",
    });
    expect(nutritionWorkspaceReview([approved, pending], "coach-1", [credential], "2026-12-04"))
      .toMatchObject({
        status: "approved",
        capability: { id: "cap-1" },
        current: true,
        additionalPendingApplications: 1,
      });
  });

  it("recognizes an administrator-assigned nutrition capability only with its current exact credential", () => {
    const approved = nutrition({
      source: "admin_role",
      status: "approved",
      credential_id: credential.id,
      credential_revision: credential.authorizationRevision,
    });
    expect(nutritionWorkspaceReview([approved], "coach-1", [credential], "2026-12-04"))
      .toMatchObject({ status: "approved", current: true });
    expect(nutritionWorkspaceReview([nutrition({ source: "admin_role" })], "coach-1", []))
      .toMatchObject({ status: "pending", current: false });
  });

  it.each([
    ["requested", "pending"],
    ["needs_info", "needs_info"],
    ["rejected", "rejected"],
    ["revoked", "suspended"],
  ] as const)("keeps %s as %s instead of treating it as approved", (status, expected) => {
    expect(nutritionWorkspaceReview([nutrition({ status })], "coach-1", [])).toMatchObject({
      status: expected,
      current: false,
    });
  });

  it("rejects malformed or negative dashboard metric values", () => {
    expect(parseNutritionWorkspaceMetrics({ active_program_enrollments: 0, followers: 12 })).toEqual({
      activeProgramEnrollments: 0,
      followers: 12,
    });
    expect(parseNutritionWorkspaceMetrics({ active_program_enrollments: "0", followers: 12 })).toBeNull();
    expect(parseNutritionWorkspaceMetrics({ active_program_enrollments: -1, followers: 12 })).toBeNull();
  });
});

describe("nutritionCredentialStep", () => {
  const today = "2026-12-07";
  const application = nutrition();
  it("counts a matching credential only once it's sent for verification", () => {
    expect(nutritionCredentialStep(application, [{ ...credential, status: "unverified" }], today)).toBe("unsent");
    expect(nutritionCredentialStep(application, [{ ...credential, status: "pending" }], today)).toBe("sent");
    expect(nutritionCredentialStep(application, [credential], today)).toBe("sent");
  });
  it("ignores credentials for another qualification or state", () => {
    // The production case: saved as the Fitness trainer default.
    expect(nutritionCredentialStep(application, [{ ...credential, professionalClassification: "fitness_trainer", jurisdictionRegion: null }], today)).toBe("missing");
    expect(nutritionCredentialStep(application, [{ ...credential, jurisdictionRegion: "GA" }], today)).toBe("missing");
  });
  it("reports expired and rejected matches, and no application", () => {
    expect(nutritionCredentialStep(application, [{ ...credential, expiresOn: "2026-01-01" }], today)).toBe("expired");
    expect(nutritionCredentialStep(application, [{ ...credential, status: "rejected" }], today)).toBe("rejected");
    expect(nutritionCredentialStep(null, [credential], today)).toBe("no_application");
  });
});
