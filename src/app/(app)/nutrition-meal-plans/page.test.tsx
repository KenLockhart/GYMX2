import { renderToStaticMarkup } from "react-dom/server";
import type { AriaAttributes, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ownerId = "a4200000-0000-4000-8000-000000000707";
const mocks = vi.hoisted(() => ({
  requireAccount: vi.fn(),
  canDraft: vi.fn(),
  canAuthor: vi.fn(),
  loadPlans: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAuthenticatedAccount: mocks.requireAccount }));
vi.mock("@/lib/nutrition-authoring-server", () => ({
  canAuthorPrivateNutritionContent: mocks.canAuthor,
  canManagePrivateNutritionDrafts: mocks.canDraft,
}));
vi.mock("@/lib/nutrition-meal-plans-server", () => ({ loadOwnNutritionMealPlans: mocks.loadPlans }));
vi.mock("next/link", () => ({
  default: ({ href, children, className, "aria-current": ariaCurrent }: {
    href: string;
    children?: ReactNode;
    className?: string;
    "aria-current"?: AriaAttributes["aria-current"];
  }) => <a href={href} className={className} aria-current={ariaCurrent}>{children}</a>,
}));
vi.mock("./actions", () => ({ createNutritionMealPlan: vi.fn() }));
vi.mock("@/components/nutrition-meal-plans/plan-catalog-controls", () => ({
  PlanCatalogControls: () => <div data-testid="plan-controls">Plan controls</div>,
}));
vi.mock("@/i18n/t", () => ({
  T: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/form-parts", () => ({
  ActionForm: ({ children }: { children?: ReactNode }) => <form>{children}</form>,
  Field: ({ label }: { label: string }) => <label>{label}<input /></label>,
  FormStatus: () => <span />,
  SubmitButton: ({ children }: { children?: ReactNode }) => <button>{children}</button>,
}));

import NutritionMealPlansPage from "./page";

async function render(page = "0") {
  const element = await NutritionMealPlansPage({ searchParams: Promise.resolve({ page }) });
  return renderToStaticMarkup(element);
}

describe("Nutrition meal-plan workspace route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAccount.mockResolvedValue({ profile: { id: ownerId, role: "coach" } });
    mocks.canDraft.mockResolvedValue(true);
    mocks.canAuthor.mockResolvedValue(false);
    mocks.loadPlans.mockResolvedValue({
      plans: [{ id: "a4500000-0000-4000-8000-000000000707", title: "Weekday meals", is_template: false, duration_days: 7, revision: 2 }],
      recipes: [],
      total: 3,
      pageSize: 1,
    });
  });

  it("keeps the workspace tabs, pagination and recipe path together", async () => {
    const html = await render("1");

    expect(html).toContain("Nutrition workspace");
    expect(html).toContain('href="/nutrition-meal-plans?page=1"');
    expect(html).toContain('href="/nutrition-studio?tab=foods"');
    expect(html).toContain('href="/nutrition-studio?tab=recipes"');
    expect(html).toContain("Create a recipe");
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(mocks.loadPlans).toHaveBeenCalledWith(ownerId, 1);
    expect(html).toContain('data-testid="plan-controls"');
  });

  it("does not render plan creation for an account without private draft access", async () => {
    mocks.canDraft.mockResolvedValue(false);
    const html = await render();

    expect(html).toContain("Private plan creation and structural edits are unavailable");
    expect(html).not.toContain("Create plan");
    expect(html).not.toContain("Start a plan");
    expect(html).not.toContain('name="duration_preset"');
  });
});
