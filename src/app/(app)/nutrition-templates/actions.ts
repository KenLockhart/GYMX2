"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  assignNutritionPlanTemplate,
  loadNutritionTemplateAuthoringAccess,
  publishNutritionPlanTemplate,
  submitNutritionPlanTemplateForReview,
} from "@/lib/nutrition-plan-assignments-server";
import type { NutritionPlanAssignmentActionResult } from "@/lib/nutrition-plan-assignment-ui";
import { requireAuthenticatedAccount } from "@/lib/auth";
import { isMyAiDraftPlan } from "@/lib/ai-agents-server";
import type { ActionState } from "@/lib/types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_RECIPIENTS = 100;

function formText(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

async function currentTemplateMutationAccess() {
  await requireAuthenticatedAccount();
  return loadNutritionTemplateAuthoringAccess();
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

  const access = await currentTemplateMutationAccess();
  if (access === "none") {
    return { error: "This account does not currently have permission to submit template versions." };
  }
  // Verified authors publish alone and confirm the plan is general education; the test-only lane
  // still goes to Admin review.
  if (access === "approved" && formText(formData, "general_education_confirmed") !== "true") {
    return { error: "Confirm this plan is general nutrition education before publishing." };
  }

  // Plans an AI agent saved go out only after the owner confirms they reviewed them.
  if (formText(formData, "reviewed_ai_draft") !== "true") {
    let aiDraft: boolean;
    try {
      aiDraft = await isMyAiDraftPlan(planId);
    } catch {
      return { error: "This plan version could not be submitted. Refresh the plan and try again." };
    }
    if (aiDraft) return { error: "Tick “I've reviewed this plan” before submitting an AI draft." };
  }

  let versionId: string;
  try {
    versionId = access === "approved"
      ? await publishNutritionPlanTemplate(planId, expectedRevision)
      : await submitNutritionPlanTemplateForReview(planId, expectedRevision);
  } catch {
    return {
      error: access === "approved"
        ? "This plan version could not be published. Refresh the plan and try again."
        : "This plan version could not be submitted. Refresh the plan and try again.",
    };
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

  await requireAuthenticatedAccount();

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
