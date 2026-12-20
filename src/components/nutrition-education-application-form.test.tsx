import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ action: undefined as unknown }));
vi.mock("@/components/form-parts", () => ({
  ActionForm: ({ action, children }: { action: unknown; children: React.ReactNode }) => {
    mocks.action = action;
    return <form>{children}</form>;
  },
  FormStatus: () => null,
  SubmitButton: ({ children }: { children: React.ReactNode }) => <button>{children}</button>,
}));
vi.mock("@/i18n/t", () => ({
  T: ({ children }: { children: React.ReactNode }) => children,
  useTr: () => (value: string) => value,
}));
vi.mock("@/app/(app)/nutrition/actions", () => ({ applyForNutritionEducation: vi.fn() }));

import { NutritionEducationApplicationForm } from "./nutrition-education-application-form";
import { applyForNutritionEducation } from "@/app/(app)/nutrition/actions";

function renderForm(action?: (state: { error?: string; message?: string }, formData: FormData) => Promise<{ error?: string; message?: string }>) {
  return renderToStaticMarkup(<NutritionEducationApplicationForm action={action} />);
}

describe("NutritionEducationApplicationForm action injection", () => {
  it("keeps the existing application action as the default", () => {
    renderForm();
    expect(mocks.action).toBe(applyForNutritionEducation);
  });

  it("uses a supplied action for linked role-addition applications", () => {
    const additionAction = vi.fn();
    renderForm(additionAction);
    expect(mocks.action).toBe(additionAction);
  });
});
