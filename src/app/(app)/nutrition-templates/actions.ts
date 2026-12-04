"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { canAuthorPrivateNutritionContent } from "@/lib/nutrition-authoring-server";
import {
  assignNutritionPlanTemplate,
  submitNutritionPlanTemplateForReview,
} from "@/lib/nutrition-plan-assignments-server";
import type { NutritionPlanAssignmentActionResult } from "@/lib/nutrition-plan-assignment-ui";
import { requireAuthenticatedAccount } from "@/lib/auth";
import type { ActionState } from "@/lib/types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_RECIPIENTS = 100;

function formText(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

async function approvedAuthor() {
  const account = await requireAuthenticatedAccount();
  return await canAuthorPrivateNutritionContent(account.profile.role) ? account : null;
}

export async function submitNutritionTemplateAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const planId = formText(formData, "plan_id");
  const expectedRevision = Number(formText(formData, "expected_revision"));
  if (!UUID.test(planId) || !Number.isInteger(expectedRevision) || expectedRevision < 1) {
    return { error: "This plan version could not be submitted. Refresh the plan and try again." };
  }

  if (!(await approvedAuthor())) {
    return { error: "Only approved nutrition professionals can submit private template versions." };
  }

  let versionId: string;
  try {
    versionId = await submitNutritionPlanTemplateForReview(planId, expectedRevision);
  } catch {
    return { error: "This plan version could not be submitted. Refresh the plan and try again." };
  }

  revalidatePath(`/nutrition-meal-plans/${planId}`);
  revalidatePath("/nutrition-templates");
  revalidatePath("/admin/nutrition-templates");
  redirect(`/nutrition-templates/${versionId}`);
}

export async function assignNutritionTemplateMembers(
  versionId: string,
  recipientIds: string[],
  requestId: string,
): Promise<NutritionPlanAssignmentActionResult> {
  if (!UUID.test(versionId) || !UUID.test(requestId) || !Array.isArray(recipientIds) ||
      recipientIds.length < 1 || recipientIds.length > MAX_RECIPIENTS ||
      recipientIds.some((id) => typeof id !== "string" || !UUID.test(id)) ||
      new Set(recipientIds).size !== recipientIds.length) {
    return { ok: false, error: "Choose one or more current linked members and try again." };
  }

  if (!(await approvedAuthor())) {
    return { ok: false, error: "Only approved nutrition professionals can assign reviewed versions." };
  }

  try {
    const receipts = await assignNutritionPlanTemplate({ versionId, recipientIds, requestId });
    revalidatePath(`/nutrition-templates/${versionId}`);
    revalidatePath("/assigned-meal-plans");
    return {
      ok: true,
      createdCount: receipts.filter((receipt) => receipt.created).length,
      existingCount: receipts.filter((receipt) => !receipt.created).length,
    };
  } catch {
    return { ok: false, error: "The assignment could not be completed. Refresh the member list and try again." };
  }
}
