import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ href, children, ...props }: React.ComponentProps<"a">) => <a href={href} {...props}>{children}</a> }));
vi.mock("@/i18n/t", () => ({ T: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/app/(app)/profile/free-invite-role-actions", () => ({
  requestFreeInviteFitnessAddition: vi.fn(),
  submitFreeInviteNutritionAddition: vi.fn(),
}));
vi.mock("@/components/nutrition-education-application-form", () => ({
  NutritionEducationApplicationForm: ({ action }: { action: unknown }) => <form data-testid="nutrition-form" data-action={typeof action} />,
}));
vi.mock("@/components/free-invite-role-addition-fitness-button", () => ({
  FreeInviteRoleAdditionFitnessButton: () => <button>Request coach capability review</button>,
}));

import { FreeInviteRoleAdditionTasks } from "./free-invite-role-addition-tasks";

const base = {
  inviteId: "d476aada-b16c-4596-941b-24b3ea21489c",
  userId: "9449c67e-d34f-45b1-ae73-e22f1302d63a",
  email: "professional@example.com",
  state: "needs_applicant_input" as const,
  classification: null,
  region: null,
  createdAt: "2026-12-19T10:00:00.000Z",
  submittedAt: null,
  reviewedAt: null,
  reviewedBy: null,
  reviewNote: "",
};

describe("free invite capability follow-up tasks", () => {
  it("routes nutrition additions into the shared qualification and state form", () => {
    const html = renderToStaticMarkup(<FreeInviteRoleAdditionTasks additions={[{ ...base, missingCapability: "nutrition_education" }]} />);
    expect(html).toContain('data-testid="nutrition-form" data-action="function"');
    expect(html).toContain("existing education application and credential review");
  });

  it("shows the fitness request and points the applicant to existing credentials", () => {
    const html = renderToStaticMarkup(<FreeInviteRoleAdditionTasks additions={[{ ...base, missingCapability: "fitness_training" }]} />);
    expect(html).toContain("Request coach capability review");
    expect(html).toContain("does not approve your credentials");
    expect(html).toContain('href="/profile/coach?tab=coach-credentials"');
  });

  it("shows a pending addition as waiting and links to the existing review workspace", () => {
    const html = renderToStaticMarkup(<FreeInviteRoleAdditionTasks additions={[{ ...base, missingCapability: "fitness_training", state: "pending_review" }]} />);
    expect(html).toContain("Waiting for review");
    expect(html).toContain("Open qualifications and credentials");
    expect(html).not.toContain("Request coach capability review");
  });

  it("shows approved and declined statuses without granting more tasks", () => {
    const approved = renderToStaticMarkup(<FreeInviteRoleAdditionTasks additions={[{ ...base, missingCapability: "nutrition_education", state: "approved" }]} />);
    const rejected = renderToStaticMarkup(<FreeInviteRoleAdditionTasks additions={[{ ...base, missingCapability: "fitness_training", state: "rejected", reviewNote: "Please try again." }]} />);
    expect(approved).toContain("The additional capability has been approved.");
    expect(approved).not.toContain("Apply for education profile review");
    expect(rejected).toContain("Please try again.");
    expect(rejected).toContain("Request coach capability review");
  });
});
