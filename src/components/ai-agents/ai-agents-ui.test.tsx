import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/(app)/nutrition-meal-plans/actions", () => ({
  addNutritionPlanMeal: vi.fn(),
  deleteNutritionPlanMeal: vi.fn(),
  duplicateNutritionMealPlan: vi.fn(),
  moveNutritionPlanMeal: vi.fn(),
  refreshNutritionPlanMeal: vi.fn(),
  setNutritionPlanDayType: vi.fn(),
  setNutritionPlanMealPortions: vi.fn(),
  updateNutritionMealPlan: vi.fn(),
}));
vi.mock("@/app/(app)/nutrition-templates/actions", () => ({ submitNutritionTemplateAction: vi.fn() }));

import { I18nProvider } from "@/i18n/client";
import type { AiAgentConnection, AiDraftReview } from "@/lib/ai-agents";
import { ApiKeysPanel } from "./api-keys-panel";
import { ConnectPanel } from "./connect-panel";
import { AiDraftReviewPanel } from "@/components/nutrition-meal-plans/ai-draft-review";
import { NutritionMealPlanEditor } from "@/components/nutrition-meal-plans/meal-plan-editor";

const KEY_ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("ConnectPanel", () => {
  it("shows the nine tiles, Claude's apps, and API-key steps with the MCP URL", () => {
    const html = renderToStaticMarkup(createElement(ConnectPanel, { origin: "https://gymx2.test" }));
    for (const name of ["Claude", "ChatGPT", "Grok", "Gemini", "Cursor", "OpenClaw", "Hermes", "Other app", "API / code"]) {
      expect(html).toContain(name);
    }
    expect(html).toContain("Claude (web &amp; desktop)");
    expect(html).toContain("https://gymx2.test/api/mcp");
    expect(html).toContain("Add custom connector");
    expect(html).toContain("Recommended");
    expect(html).toContain("Coming soon");
    expect(html).toContain("Having trouble?");
    expect(html).toMatch(/Show my members who allow AI access/);
    expect(html).toMatch(/share their intake with you and allow AI access/);
  });

  it("gives Coaches program prompts instead of meal plan prompts", () => {
    const html = renderToStaticMarkup(createElement(ConnectPanel, { origin: "https://gymx2.test", focus: "programs" }));
    expect(html).toContain("List my programs and program drafts");
    expect(html).toContain("Your agent saves programs as drafts");
    expect(html).toContain("validate_program");
    expect(html).not.toMatch(/Show my members who allow AI access|create_meal_plan_draft/);
  });

  it("speaks Spanish", () => {
    const html = renderToStaticMarkup(<I18nProvider locale="es"><ConnectPanel origin="https://gymx2.test" /></I18nProvider>);
    expect(html).toContain("Elige tu agente");
    expect(html).toContain("Crear una clave de API");
    expect(html).toContain("Añade GYMX2 a Claude");
    expect(html).toContain("Pega esta URL");
  });
});

describe("ApiKeysPanel", () => {
  const connection: AiAgentConnection = {
    connection_id: "c1", client_name: "Claude", auth_type: "api_key", created_at: "2026-12-01T00:00:00Z",
    last_used_at: null, revoked_at: null, api_key_id: KEY_ID, last_four: "cdef", drafts_created: 3,
  };

  it("lists connections with their key ending and a Revoke button, never the key", () => {
    const html = renderToStaticMarkup(createElement(ApiKeysPanel, {
      connections: [connection, { ...connection, connection_id: "c2", revoked_at: "2026-12-02T00:00:00Z" }],
      canCreate: true,
      createAction: vi.fn(),
      revokeAction: vi.fn(),
    }));
    expect(html).toContain("gx2_live_…cdef");
    expect(html).toContain("Revoke");
    expect(html).toContain("Revoked");
    expect(html).toContain("Create an API key");
  });

  it("hides key creation when AI agents are off but keeps Revoke", () => {
    const html = renderToStaticMarkup(createElement(ApiKeysPanel, {
      connections: [connection], canCreate: false, createAction: vi.fn(), revokeAction: vi.fn(),
    }));
    expect(html).not.toContain('name="name"');
    expect(html).toContain("You can&#x27;t create keys");
    expect(html).toContain("Revoke");
  });
});

describe("AI draft review", () => {
  const review: AiDraftReview = {
    plan_id: KEY_ID, source_app: "Claude", auth_type: "api_key", version: 2, parent_plan_id: null,
    status: "draft", created_at: "2026-12-01T00:00:00Z",
    errors: [],
    warnings: [{ path: "days[0]", code: "kcal_off_target", message: "Day 1 has 330 kcal, more than 10% away from the 1000 kcal target." }],
    targets: { target_kcal_per_day: 1000, target_macros: null },
    days: [{ day: 1, day_type: "rest", totals: { energy_kcal: 330, protein_g: 62, carbohydrate_g: 0, fat_g: 7.2 } }],
    totals: { plan: { energy_kcal: 330 }, daily_average: { energy_kcal: 330, protein_g: 62, carbohydrate_g: 0, fat_g: 7.2 } },
  };

  it("shows the badge, source app, warnings and totals per day", () => {
    const html = renderToStaticMarkup(createElement(AiDraftReviewPanel, { review }));
    expect(html).toContain("AI draft");
    expect(html).toContain("From Claude");
    expect(html).toContain("Version 2");
    expect(html).toContain("more than 10% away");
    expect(html).toContain("Daily target: 1,000 kcal.");
    expect(html).toContain("Day 1");
    expect(html).toContain("330");
  });

  it("requires the reviewed tick before an AI draft can be submitted", () => {
    const props = {
      plan: {
        id: KEY_ID, owner_id: "o", title: "AI plan", duration_days: 1, revision: 1, is_template: true,
        created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z",
      },
      days: [], meals: [], ingredients: [], recipes: [], canAuthor: false, canSubmitTemplate: true,
      templateAuthoringMode: "approved" as const, templateVersions: [],
    };
    const ai = renderToStaticMarkup(createElement(NutritionMealPlanEditor, { ...props, aiDraft: true }));
    expect(ai).toContain("I&#x27;ve reviewed this plan");
    expect(ai).toMatch(/<input[^>]*required=""[^>]*name="reviewed_ai_draft"/);
    const builder = renderToStaticMarkup(createElement(NutritionMealPlanEditor, props));
    expect(builder).not.toContain("reviewed_ai_draft");
  });
});
