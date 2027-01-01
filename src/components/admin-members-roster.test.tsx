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

  it("identifies retrying renewals without claiming they are paid", () => {
    const markup = renderToStaticMarkup(createElement(AdminMembersRoster, {
      users: [user("renewing", "Returning member", { access_state: "retry" })],
    }));
    expect(markup).toContain("Renewal past due · Access during retry");
    expect(markup).not.toContain("Paid membership");
    expect(markup).toContain("role-form:renewing");
  });

  it("labels a permanent house grant separately from a paid subscription", () => {
    const markup = renderToStaticMarkup(createElement(AdminMembersRoster, {
      users: [user("internal", "Internal Coach", { access_state: "house", role: "coach" })],
    }));
    expect(markup).toContain("House account · No payment required");
    expect(markup).not.toContain("Paid membership");
    expect(markup).toContain("role-form:internal");
  });

  it("shows the owner switch for other accounts only, including pending registrations", () => {
    const users = [
      user("primary", "Primary", { role: "admin", access_state: "admin", is_owner: true }),
      user("second", "Second", { role: "admin", access_state: "admin" }),
      user("registered", "Pending", { access_state: "pending" }),
    ];
    const owner = renderToStaticMarkup(createElement(AdminMembersRoster, { users, ownerId: "primary" }));
    const ordinary = renderToStaticMarkup(createElement(AdminMembersRoster, { users }));
    expect(owner.match(/role="switch"/g)).toHaveLength(2);
    expect(owner).not.toContain("Log in as Primary");
    expect(owner).toContain("Log in as Second");
    expect(owner).toContain("Log in as Pending");
    expect(ordinary).not.toContain('role="switch"');
  });

  it("marks only the designated administrator as owner and protects their role", () => {
    const markup = renderToStaticMarkup(createElement(AdminMembersRoster, {
      users: [
        user("primary", "Primary", { role: "admin", access_state: "admin", is_owner: true }),
        user("second", "Second", { role: "admin", access_state: "admin", is_owner: false }),
      ],
    }));
    expect(markup.match(/Owner and Admin/g)).toHaveLength(1);
    expect(markup).toContain("primary@example.test");
    expect(markup).not.toContain("role-form:primary");
    expect(markup).toContain("role-form:second");
    expect(markup).not.toContain("Delete Member");
  });

  it("does not display an owner badge for a non-admin", () => {
    const markup = renderToStaticMarkup(createElement(AdminMembersRoster, {
      users: [user("person", "Person", { role: "member", is_owner: true })],
    }));
    expect(markup).not.toContain("Owner and Admin");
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
