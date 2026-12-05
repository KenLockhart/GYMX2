import { describe, expect, it } from "vitest";
import type { AdminUser } from "@/lib/types";
import { PROFESSIONAL_CLASSIFICATIONS } from "@/lib/credentials";
import {
  getCapabilityChipLabel,
  getKeepCapabilitiesLabel,
  getProfessionalFilterCounts,
  getProfessionalRoleLabel,
  getRoleFormSelection,
  matchesAdminRosterFilter,
  matchesProfessionalFilter,
  PROFESSIONAL_CAPABILITY_PAGE_SIZE,
  readCompleteProfessionalCapabilities,
  type AdminProfessionalCapability,
  type AdminProfessionalUser,
} from "./admin-professional";

const USER_ID = "11111111-1111-4111-8111-111111111111";

function user(
  overrides: Partial<AdminProfessionalUser> = {},
): AdminProfessionalUser {
  const base: AdminUser = {
    id: USER_ID,
    display_name: "Taylor Example",
    role: "coach",
    coach_requested: false,
    created_at: "2026-01-01T00:00:00Z",
    requested_professional_classification: "fitness_trainer",
    requested_professional_region: "NY",
    email: "taylor@example.test",
  };
  return {
    ...base,
    professionalCapabilityStatus: "available",
    professionalCapabilities: [],
    ...overrides,
  };
}

function capability(
  classification: AdminProfessionalCapability["classification"],
  status: AdminProfessionalCapability["status"] = "requested",
  coachId = USER_ID,
): AdminProfessionalCapability {
  return {
    coach_id: coachId,
    capability: classification === "fitness_trainer" ? "fitness_training" : "nutrition_education",
    classification,
    status,
    jurisdiction_country: classification === "fitness_trainer" ? null : "US",
    jurisdiction_region: classification === "fitness_trainer" ? "US" : "NY",
  };
}

describe("complete professional capability reads", () => {
  it("reads all pages and groups validated facts by account", async () => {
    const rows = Array.from({ length: PROFESSIONAL_CAPABILITY_PAGE_SIZE + 1 }, (_, index) => ({
      coach_id: `synthetic-${index}`,
      capability: "fitness_training",
      classification: "fitness_trainer",
      status: "approved",
      jurisdiction_country: null,
      jurisdiction_region: "US",
    }));
    const ranges: Array<[number, number]> = [];

    const result = await readCompleteProfessionalCapabilities(async (from, to) => {
      ranges.push([from, to]);
      return {
        data: rows.slice(from, to + 1),
        error: null,
        count: rows.length,
      };
    });

    expect(ranges).toEqual([[0, 499], [500, 999]]);
    expect(result.status).toBe("available");
    expect(result.byUser.size).toBe(rows.length);
  });

  it("marks failed, incomplete, or malformed reads unavailable without partial facts", async () => {
    const fullPage = Array.from({ length: PROFESSIONAL_CAPABILITY_PAGE_SIZE }, (_, index) => ({
      coach_id: `synthetic-${index}`,
      capability: "fitness_training",
      classification: "fitness_trainer",
      status: "approved",
      jurisdiction_country: null,
      jurisdiction_region: "US",
    }));
    const failedSecondPage = await readCompleteProfessionalCapabilities(async (from) => ({
      data: from === 0 ? fullPage : null,
      error: from === 0 ? null : new Error("synthetic read failure"),
      count: 501,
    }));
    expect(failedSecondPage).toEqual({ status: "unavailable", byUser: new Map() });

    const malformed = await readCompleteProfessionalCapabilities(async () => ({
      data: [{ coach_id: USER_ID, capability: "unknown", classification: "fitness_trainer", status: "approved", jurisdiction_country: null, jurisdiction_region: "US" }],
      error: null,
      count: 1,
    }));
    expect(malformed).toEqual({ status: "unavailable", byUser: new Map() });
  });
});

describe("professional roster classifications", () => {
  it("includes every nutrition classification and assignment status without inferring status", () => {
    const nutritionClassifications = PROFESSIONAL_CLASSIFICATIONS.filter(
      (item) => item.value !== "fitness_trainer",
    );
    const statuses = ["requested", "approved", "needs_info", "rejected", "revoked"] as const;
    const users = nutritionClassifications.map((item, index) => {
      const assignment = capability(item.value, statuses[index % statuses.length]);
      const entry = user({ id: `synthetic-${index}`, professionalCapabilities: [assignment] });
      return entry;
    });

    expect(users.every((entry) => matchesProfessionalFilter(entry, "nutritionist"))).toBe(true);
    expect(users.map((entry) => entry.professionalCapabilities[0]?.status)).toEqual([
      "requested",
      "approved",
      "needs_info",
      "rejected",
      "revoked",
    ]);
    expect(getCapabilityChipLabel(capability("nutritionist", "requested"))).toBe(
      "Nutritionist · Requested · NY",
    );
  });

  it("keeps needs-info capabilities visible and selects their saved class for an unchanged admin edit", async () => {
    const read = await readCompleteProfessionalCapabilities(async () => ({
      data: [
        {
          coach_id: USER_ID,
          capability: "nutrition_education",
          classification: "nutritionist",
          status: "needs_info",
          jurisdiction_country: "US",
          jurisdiction_region: "FL",
        },
      ],
      error: null,
      count: 1,
    }));
    expect(read.status).toBe("available");
    const saved = read.byUser.get(USER_ID)?.[0];
    expect(saved).toEqual({
      ...capability("nutritionist", "needs_info"),
      jurisdiction_region: "FL",
    });
    if (!saved) throw new Error("Expected the validated saved capability");

    const coach = user({
      requested_professional_region: "GA",
      professionalCapabilities: [saved],
    });

    expect(getCapabilityChipLabel(saved)).toBe("Nutritionist · Needs info · FL");
    expect(getProfessionalRoleLabel(coach)).toBe("Nutritionist");
    expect(matchesProfessionalFilter(coach, "nutritionist")).toBe(true);
    expect(getRoleFormSelection(coach)).toBe("nutritionist");
    expect(getKeepCapabilitiesLabel(coach)).toBe("Keep current capabilities");
    expect(saved.jurisdiction_region).toBe("FL");
  });

  it("shows dual capability accounts in both tabs, legacy coaches only in Coaches, and keeps revoked members as Members", () => {
    const dual = user({
      professionalCapabilities: [
        capability("fitness_trainer", "approved"),
        capability("nutritionist", "requested"),
      ],
    });
    const legacyCoach = user({ id: "legacy", professionalCapabilities: [] });
    const nutritionOnly = user({ id: "nutrition-only", professionalCapabilities: [capability("nutritionist")] });
    const historicalMember = user({
      id: "historical-member",
      role: "member",
      professionalCapabilities: [capability("nutritionist", "revoked", "historical-member")],
    });

    expect(matchesProfessionalFilter(dual, "coach")).toBe(true);
    expect(matchesProfessionalFilter(dual, "nutritionist")).toBe(true);
    expect(getProfessionalFilterCounts([dual, legacyCoach, nutritionOnly])).toEqual({
      coach: 2,
      nutritionist: 2,
    });
    expect(getProfessionalRoleLabel(dual)).toBe("Coach + Nutritionist");
    expect(matchesProfessionalFilter(legacyCoach, "coach")).toBe(true);
    expect(matchesProfessionalFilter(legacyCoach, "nutritionist")).toBe(false);
    expect(getProfessionalRoleLabel(legacyCoach)).toBe("Coach · Unclassified");
    expect(matchesProfessionalFilter(nutritionOnly, "coach")).toBe(false);
    expect(matchesProfessionalFilter(nutritionOnly, "nutritionist")).toBe(true);
    expect(matchesProfessionalFilter(historicalMember, "nutritionist")).toBe(false);
    expect(getProfessionalRoleLabel(historicalMember)).toBe("Member");
  });

  it("keeps unknown reads out of professional filters and reflects only persisted active capabilities", () => {
    const unknown = user({ professionalCapabilityStatus: "unavailable" });
    expect(matchesProfessionalFilter(unknown, "coach")).toBe(false);
    expect(matchesProfessionalFilter(unknown, "nutritionist")).toBe(false);
    expect(getProfessionalFilterCounts([unknown])).toEqual({ coach: null, nutritionist: null });
    expect(getProfessionalRoleLabel(unknown)).toBe("Coach · Status unavailable");

    const singleNutritionist = user({ professionalCapabilities: [capability("nutritionist")] });
    expect(getRoleFormSelection(singleNutritionist)).toBe("nutritionist");

    const dual = user({
      professionalCapabilities: [
        capability("fitness_trainer", "approved"),
        capability("nutritionist", "requested"),
      ],
    });
    expect(getRoleFormSelection(dual)).toBe("keep");

    const rejected = user({
      professionalCapabilities: [capability("nutritionist", "rejected")],
    });
    expect(getRoleFormSelection(rejected)).toBe("keep");
    const revoked = user({
      professionalCapabilities: [capability("nutritionist", "revoked")],
    });
    expect(getRoleFormSelection(revoked)).toBe("keep");

    const differentSavedRegion = user({
      requested_professional_region: "GA",
      professionalCapabilities: [
        { ...capability("nutritionist", "requested"), jurisdiction_region: "FL" },
      ],
    });
    expect(getRoleFormSelection(differentSavedRegion)).toBe("nutritionist");
  });

  it("preserves the account-role and coach-request filters", () => {
    const request = user({ role: "member", coach_requested: true });
    const member = user({ role: "member", coach_requested: false });
    const moderator = user({ role: "moderator" });
    const admin = user({ role: "admin" });

    expect(matchesAdminRosterFilter(request, "requests")).toBe(true);
    expect(matchesAdminRosterFilter(request, "member")).toBe(true);
    expect(matchesAdminRosterFilter(member, "requests")).toBe(false);
    expect(matchesAdminRosterFilter(moderator, "moderator")).toBe(true);
    expect(matchesAdminRosterFilter(admin, "admin")).toBe(true);
    expect(matchesAdminRosterFilter(admin, "all")).toBe(true);
  });
});
