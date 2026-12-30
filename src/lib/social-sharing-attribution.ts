// Policy only; not wired to share links or commissions. Callers must supply trusted,
// freshly read server-side eligibility and active assignment records, never client input.
// The current affiliate commission pipeline remains the authority for qualifying events.

export type AffiliateEligibility =
  | { state: "eligible"; affiliateId: string }
  | { state: "ineligible" }
  | { state: "unavailable" };

export type Assignment =
  | { kind: "inherit" }
  | { kind: "none"; versionId: string }
  | { kind: "affiliate"; versionId: string; affiliateId: string };

export type AssignmentLevel = "individual" | "campaign" | "role" | "global";

export type AttributionResolution =
  | { kind: "blocked"; reason: "own_eligibility_unavailable" | "assignment_eligibility_unavailable" }
  | { kind: "affiliate"; beneficiary: string; source: "own" | AssignmentLevel; assignmentVersionId: string | null }
  | { kind: "none"; source: "unassigned" | AssignmentLevel; assignmentVersionId: string | null; invalidAssignment: boolean };

const levels: readonly AssignmentLevel[] = ["individual", "campaign", "role", "global"];

/**
 * Resolve attribution at link issuance. This result is intended for an immutable
 * issuance snapshot (originating user remains a separate field).
 *
 * Gates, source lookups, validity windows, attribution retention and the
 * existing referral/commission rules must be enforced in the server transaction.
 */
export function resolveSocialSharingAttribution(input: {
  own: AffiliateEligibility;
  assignments: Partial<Record<AssignmentLevel, Assignment>>;
  assignmentEligibility: ReadonlyMap<string, AffiliateEligibility>;
}): AttributionResolution {
  if (input.own.state === "unavailable") return { kind: "blocked", reason: "own_eligibility_unavailable" };
  if (input.own.state === "eligible") {
    return { kind: "affiliate", beneficiary: input.own.affiliateId, source: "own", assignmentVersionId: null };
  }
  for (const source of levels) {
    const assignment = input.assignments[source];
    if (!assignment || assignment.kind === "inherit") continue;
    if (assignment.kind === "none") {
      return { kind: "none", source, assignmentVersionId: assignment.versionId, invalidAssignment: false };
    }
    const eligibility = input.assignmentEligibility.get(assignment.affiliateId);
    if (!eligibility || eligibility.state === "unavailable") {
      return { kind: "blocked", reason: "assignment_eligibility_unavailable" };
    }
    if (eligibility.state === "eligible" && eligibility.affiliateId === assignment.affiliateId) {
      return { kind: "affiliate", beneficiary: assignment.affiliateId, source, assignmentVersionId: assignment.versionId };
    }
    // An invalid explicit assignment stops inheritance. Do not silently pay someone else.
    return { kind: "none", source, assignmentVersionId: assignment.versionId, invalidAssignment: true };
  }
  return { kind: "none", source: "unassigned", assignmentVersionId: null, invalidAssignment: false };
}
