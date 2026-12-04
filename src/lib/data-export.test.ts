import { describe, expect, it, vi } from "vitest";
import type { Profile } from "@/lib/types";

vi.mock("server-only", () => ({}));

import { accountExportRecord, addNutritionAssignmentExportSections, mapOwnedCoachLinks } from "@/lib/data-export";

const profile: Profile = {
  id: "owner-id",
  role: "member",
  display_name: "Owner",
  bio: "",
  coach_requested: false,
  requested_professional_classification: "fitness_trainer",
  requested_professional_region: null,
  instagram_url: null,
  tiktok_url: null,
  youtube_url: null,
  x_url: null,
  website_url: null,
  email_updates: false,
  join_mode: "free",
  share_tracking: false,
  protein_target_g: 0,
  calorie_target: null,
  goals: [],
  experience: null,
  focus: null,
  onboarded_at: null,
  specialties: [],
  public_slug: null,
  public_page: false,
  locale: "en",
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
};

describe("account export profile", () => {
  it("includes the owner's exact tracking preference values", () => {
    expect(accountExportRecord("owner@example.test", profile)).toMatchObject({
      email: "owner@example.test",
      share_tracking: false,
      protein_target_g: 0,
      calorie_target: null,
    });
  });

  it("keeps owned coach links for promoted accounts and only adds safe available names", () => {
    expect(
      mapOwnedCoachLinks(
        [
          {
            member_id: "retained-member",
            created_at: "2026-12-01T00:00:00Z",
            member: { display_name: "Embedded Member" },
          },
          {
            member_id: "unavailable-member",
            created_at: "2026-12-02T00:00:00Z",
            member: null,
          },
        ],
        new Map(),
      ),
    ).toEqual([
      {
        member_id: "retained-member",
        display_name: "Embedded Member",
        created_at: "2026-12-01T00:00:00Z",
      },
      {
        member_id: "unavailable-member",
        display_name: null,
        created_at: "2026-12-02T00:00:00Z",
      },
    ]);
  });

  it("uses a scoped linked identity only if the existing safe name embed is missing", () => {
    expect(
      mapOwnedCoachLinks(
        [{ member_id: "linked-member", created_at: "2026-12-01T00:00:00Z", member: null }],
        new Map([["linked-member", "Scoped Member"]]),
      ),
    ).toEqual([
      {
        member_id: "linked-member",
        display_name: "Scoped Member",
        created_at: "2026-12-01T00:00:00Z",
      },
    ]);
  });
});

describe("nutrition assignment export sections", () => {
  it("adds only the owner-scoped metadata returned by the assignment export RPC", () => {
    const sections: Record<string, unknown[]> = { nutrition: [{ day: "2026-12-02" }] };
    const body = { title: "Never export the fixed body" };
    const exported = addNutritionAssignmentExportSections(sections, {
      country: [{ country: "US" }],
      received_assignments: [{ title: "Assigned plan", assigned_at: "2026-12-02", is_test_resource: true }],
      submitted_templates: [{ title: "Submitted template", review_status: "approved", is_test_resource: true }],
    });

    expect(exported).toEqual({
      nutrition: [{ day: "2026-12-02" }],
      nutrition_resource_country: [{ country: "US" }],
      assigned_meal_plan_metadata: [{ title: "Assigned plan", assigned_at: "2026-12-02", is_test_resource: true }],
      submitted_nutrition_template_metadata: [{ title: "Submitted template", review_status: "approved", is_test_resource: true }],
    });
    expect(JSON.stringify(exported)).not.toContain(body.title);
  });

  it("omits empty optional assignment metadata without disturbing existing export sections", () => {
    const sections: Record<string, unknown[]> = { account_history: [{ id: "owner" }] };
    addNutritionAssignmentExportSections(sections, { country: [], received_assignments: [], submitted_templates: [] });
    expect(sections).toEqual({ account_history: [{ id: "owner" }] });
  });
});
