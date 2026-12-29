import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AdminProfessionalCapability, AdminProfessionalUser } from "@/lib/admin-professional";

vi.mock("@/app/(app)/admin/role-form", () => ({
  RoleForm: ({ user }: { user: AdminProfessionalUser }) =>
    createElement("div", null, `role-form:${user.id}`),
}));

vi.mock("@/app/(app)/admin/users/delete-member", () => ({
  DeleteMember: () => createElement("button", null, "Delete Member"),
}));

import { AdminMembersRoster } from "./admin-members-roster";

function capability(
  coachId: string,
  capabilityName: AdminProfessionalCapability["capability"],
  classification: AdminProfessionalCapability["classification"],
  status: AdminProfessionalCapability["status"],
): AdminProfessionalCapability {
  return {
    coach_id: coachId,
    capability: capabilityName,
    classification,
    status,
    jurisdiction_country: capabilityName === "nutrition_education" ? "US" : null,
    jurisdiction_region: capabilityName === "nutrition_education" ? "NY" : "US",
  };
}

function user(
  id: string,
  name: string,
  overrides: Partial<AdminProfessionalUser> & { photoUrl?: string | null } = {},
): AdminProfessionalUser & { photoUrl: string | null } {
  return {
    id,
    display_name: name,
    role: "member",
    coach_requested: false,
    created_at: "2026-01-01T00:00:00Z",
    requested_professional_classification: "fitness_trainer",
    requested_professional_region: "NY",
    email: `${id}@example.test`,
    professionalCapabilityStatus: "available",
    professionalCapabilities: [],
    photoUrl: null,
    ...overrides,
  };
}

describe("admin members roster", () => {
  it("keeps deletion available on pending registrations without granting role controls", () => {
    const markup = renderToStaticMarkup(createElement(AdminMembersRoster, {
      heading: "Pending Payment",
      users: [user("pending", "Pending", { access_state: "pending", email_verified: true })],
    }));
    expect(markup).toContain("Pending Payment");
    expect(markup).toContain("Delete Member");
    expect(markup).not.toContain("role-form:");
  });

  it("labels a permanent house grant separately from a paid subscription", () => {
    const markup = renderToStaticMarkup(createElement(AdminMembersRoster, {
      users: [user("internal", "Internal Coach", { access_state: "house", role: "coach" })],
    }));
    expect(markup).toContain("House account · No payment required");
    expect(markup).not.toContain("Paid membership");
    expect(markup).toContain("role-form:internal");
  });

  it("never renders member deletion for an administrator", () => {
    const markup = renderToStaticMarkup(createElement(AdminMembersRoster, {
      users: [user("owner", "Owner", { access_state: "admin", role: "admin" })],
    }));
    expect(markup).not.toContain("Delete Member");
  });

  it("keeps photo, request, account-role, and actual capability status display intact", () => {
    const historicalMember = user("member-1", "Historical Member", {
      coach_requested: true,
      professionalCapabilities: [
        capability("member-1", "nutrition_education", "nutritionist", "revoked"),
      ],
      photoUrl: "https://images.example.test/signed/member-photo",
    });
    const dualCoach = user("coach-1", "Dual Coach", {
      role: "coach",
      professionalCapabilities: [
        capability("coach-1", "fitness_training", "fitness_trainer", "approved"),
        capability("coach-1", "nutrition_education", "nutritionist", "requested"),
      ],
    });
    const markup = renderToStaticMarkup(
      createElement(AdminMembersRoster, { users: [historicalMember, dualCoach] }),
    );

    expect(markup).toContain('src="https://images.example.test/signed/member-photo"');
    expect(markup).toContain("Coach requested");
    expect(markup).toContain("Member</span>");
    expect(markup).toContain("Nutritionist · Revoked · NY");
    expect(markup).toContain("Coach + Nutritionist");
    expect(markup).toContain("Fitness trainer · Approved");
    expect(markup).toContain("Nutritionist · Requested · NY");
    expect(markup).toContain("DC");
  });
});
