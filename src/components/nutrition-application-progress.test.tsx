import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { OwnCredential } from "@/lib/credentials-server";
import type { NutritionWorkspaceReview } from "@/lib/nutritionist-workspace";
import { NutritionApplicationProgress } from "./nutrition-application-progress";

const review = (overrides: Partial<NutritionWorkspaceReview> = {}): NutritionWorkspaceReview => ({
  status: "pending",
  current: false,
  credentialOutOfDate: false,
  additionalPendingApplications: 0,
  capability: {
    id: "cap-1", coach_id: "coach-1", capability: "nutrition_education",
    classification: "nutritionist", status: "requested", jurisdiction_country: "US",
    jurisdiction_region: "IN", credential_id: null, credential_revision: null,
    review_note: "", source: "nutrition_application", created_at: "2026-12-07T00:00:00.000Z",
  },
  ...overrides,
});

const credential = (overrides: Partial<OwnCredential> = {}): OwnCredential => ({
  id: "cred-1", kind: "certification", organization: "Board", title: "Nutritionist",
  credentialNumber: "", issuedOn: null, expiresOn: null,
  professionalClassification: "nutritionist", jurisdictionCountry: "US", jurisdictionRegion: "IN",
  authorizationRevision: 1, hasDocument: true, status: "unverified", shown: "unverified", adminNote: "",
  ...overrides,
});

const html = (r: NutritionWorkspaceReview, credentials: OwnCredential[]) =>
  renderToStaticMarkup(createElement(NutritionApplicationProgress, { review: r, credentials }));

describe("NutritionApplicationProgress", () => {
  it("names the qualification and state applied for", () => {
    expect(html(review(), [])).toContain("Applied as Nutritionist in Indiana");
  });

  it("tells the Nutritionist a Fitness trainer credential doesn't count", () => {
    const out = html(review(), [credential({ professionalClassification: "fitness_trainer", jurisdictionRegion: null })]);
    expect(out).toContain("exact qualification and state");
  });

  it("asks them to send a matching credential that was never sent", () => {
    expect(html(review(), [credential()])).toContain("hasn&#x27;t been sent for verification yet");
    expect(html(review(), [credential({ status: "pending" })])).toContain("is with GYMX2");
  });

  it("mentions other open applications and stays quiet once approved", () => {
    expect(html(review({ additionalPendingApplications: 1 }), [])).toContain("1 other open application");
    expect(html(review({ status: "approved" }), [credential()])).not.toContain("verification");
  });
});
