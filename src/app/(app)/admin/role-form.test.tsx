import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { getProfessionalCapabilityKey, type AdminProfessionalUser } from "@/lib/admin-professional";
import type { AdminProfessionalCapability } from "@/lib/admin-professional";

vi.mock("@/components/form-parts", () => ({
  ActionForm: ({ children }: { children: ReactNode }) => createElement("form", null, children),
  SubmitButton: ({ children }: { children: ReactNode }) => createElement("button", null, children),
  FormStatus: () => null,
}));
vi.mock("./actions", () => ({ setUserRole: vi.fn() }));

import { RoleForm } from "./role-form";

const baseUser: AdminProfessionalUser = {
  id: "11111111-1111-4111-8111-111111111111",
  display_name: "Taylor Example",
  role: "coach",
  coach_requested: false,
  created_at: "2026-01-01T00:00:00Z",
  requested_professional_classification: "fitness_trainer",
  requested_professional_region: "NY",
  email: "taylor@example.test",
  professionalCapabilityStatus: "available",
  professionalCapabilities: [],
};

function capability(
  capabilityName: AdminProfessionalCapability["capability"],
  classification: AdminProfessionalCapability["classification"],
  status: AdminProfessionalCapability["status"],
): AdminProfessionalCapability {
  return {
    coach_id: baseUser.id,
    capability: capabilityName,
    classification,
    status,
    jurisdiction_country: capabilityName === "nutrition_education" ? "US" : null,
    jurisdiction_region: capabilityName === "nutrition_education" ? "NY" : "US",
  };
}

function selectedOption(markup: string) {
  const select = markup.match(
    /<select name="professional_classification"[^>]*>([\s\S]*?)<\/select>/,
  )?.[1];
  return select?.match(/<option value="([^"]+)" selected="">([^<]*)<\/option>/)?.slice(1);
}

describe("admin professional role form", () => {
  it("shows the single needs-info FL capability after refresh even when signup intent says GA", () => {
    const refreshedUser = {
      ...baseUser,
      requested_professional_region: "GA",
      professionalCapabilities: [
        {
          ...capability("nutrition_education", "nutritionist", "needs_info"),
          jurisdiction_region: "FL",
        },
      ],
    };
    const markup = renderToStaticMarkup(createElement(RoleForm, { user: refreshedUser }));

    expect(selectedOption(markup)).toEqual(["nutritionist", "Nutritionist"]);
  });

  it("keeps a dual account on the explicit keep-current command and changes the form key after refresh", () => {
    const initiallyCoach = {
      ...baseUser,
      professionalCapabilities: [capability("fitness_training", "fitness_trainer", "approved")],
    };
    const refreshedDual = {
      ...baseUser,
      professionalCapabilities: [
        capability("fitness_training", "fitness_trainer", "approved"),
        capability("nutrition_education", "nutritionist", "requested"),
      ],
    };

    expect(getProfessionalCapabilityKey(initiallyCoach)).not.toBe(
      getProfessionalCapabilityKey(refreshedDual),
    );
    const markup = renderToStaticMarkup(createElement(RoleForm, { user: refreshedDual }));
    expect(selectedOption(markup)).toEqual([
      "keep",
      "Coach + Nutritionist — keep current",
    ]);
  });
});
