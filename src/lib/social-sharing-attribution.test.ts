import { describe, expect, it } from "vitest";
import { resolveSocialSharingAttribution, type AffiliateEligibility, type Assignment, type AssignmentLevel } from "./social-sharing-attribution";

const eligible = (affiliateId: string): AffiliateEligibility => ({ state: "eligible", affiliateId });
const none = { state: "ineligible" } as const;
const lookup = new Map<string, AffiliateEligibility>([["A", eligible("A")], ["B", eligible("B")], ["removed", none]]);
const assign = (affiliateId: string, versionId = "v1"): Assignment => ({ kind: "affiliate", affiliateId, versionId });

function resolve(assignments: Partial<Record<AssignmentLevel, Assignment>> = {}, own: AffiliateEligibility = none) {
  return resolveSocialSharingAttribution({ own, assignments, assignmentEligibility: lookup });
}

describe("social sharing attribution policy", () => {
  it("always preserves an eligible affiliate's own opportunity", () => {
    expect(resolve({ individual: assign("A"), campaign: assign("B") }, eligible("self"))).toEqual({
      kind: "affiliate", beneficiary: "self", source: "own", assignmentVersionId: null,
    });
  });
  it("defaults non-affiliates to no beneficiary", () => {
    expect(resolve()).toEqual({ kind: "none", source: "unassigned", assignmentVersionId: null, invalidAssignment: false });
  });
  it("uses the first explicit level: individual, campaign, role, global", () => {
    expect(resolve({ global: assign("A") })).toMatchObject({ source: "global", beneficiary: "A" });
    expect(resolve({ global: assign("A"), role: assign("B") })).toMatchObject({ source: "role", beneficiary: "B" });
    expect(resolve({ role: assign("A"), campaign: assign("B") })).toMatchObject({ source: "campaign", beneficiary: "B" });
    expect(resolve({ campaign: assign("A"), individual: assign("B", "v2") })).toMatchObject({ source: "individual", beneficiary: "B", assignmentVersionId: "v2" });
  });
  it("distinguishes explicit no-affiliate from inherited assignment", () => {
    expect(resolve({ global: assign("A"), individual: { kind: "inherit" } })).toMatchObject({ beneficiary: "A" });
    expect(resolve({ global: assign("A"), individual: { kind: "none", versionId: "v3" } })).toEqual({
      kind: "none", source: "individual", assignmentVersionId: "v3", invalidAssignment: false,
    });
  });
  it("does not fall through to another affiliate if the assigned beneficiary is ineligible", () => {
    expect(resolve({ individual: assign("removed"), global: assign("A") })).toEqual({
      kind: "none", source: "individual", assignmentVersionId: "v1", invalidAssignment: true,
    });
  });
  it("blocks rather than guesses when existing affiliate eligibility is unavailable", () => {
    expect(resolve({ global: assign("A") }, { state: "unavailable" })).toEqual({
      kind: "blocked", reason: "own_eligibility_unavailable",
    });
  });
  it("blocks when assigned affiliate eligibility cannot be resolved", () => {
    expect(resolve({ global: assign("unknown") })).toEqual({
      kind: "blocked", reason: "assignment_eligibility_unavailable",
    });
  });
  it("does not mutate past issuance results when a later assignment changes", () => {
    const past = resolve({ global: assign("A", "old") });
    const current = resolve({ global: assign("B", "new") });
    expect(past).toMatchObject({ beneficiary: "A", assignmentVersionId: "old" });
    expect(current).toMatchObject({ beneficiary: "B", assignmentVersionId: "new" });
    expect(resolve({ global: assign("B", "new") }, eligible("self"))).toMatchObject({ beneficiary: "self" });
  });
});
