"use server";

import { revalidatePath } from "next/cache";
import {
  recallNutritionPlanTemplateVersion,
  reviewNutritionPlanTemplateVersion,
  stopNutritionPlanTemplateAssignments,
} from "@/lib/nutrition-plan-assignments-server";
import { requireAdmin } from "@/lib/auth";
import type { ActionState } from "@/lib/types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_NOTE_LENGTH = 500;

function formText(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function revalidateReview(versionId: string) {
  revalidatePath("/admin/nutrition-templates");
  revalidatePath(`/admin/nutrition-templates/${versionId}`);
  revalidatePath("/nutrition-templates");
  revalidatePath(`/nutrition-templates/${versionId}`);
  revalidatePath("/assigned-meal-plans");
}

export async function reviewNutritionTemplateAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const versionId = formText(formData, "version_id");
  const decision = formText(formData, "decision");
  const note = formText(formData, "review_note");
  const generalEducationConfirmed = formData.get("general_education_confirmed") === "on";
  if (!UUID.test(versionId) || (decision !== "approve" && decision !== "reject") ||
      note.length > MAX_NOTE_LENGTH || (decision === "approve" && !generalEducationConfirmed) ||
      (decision === "reject" && !note)) {
    return { error: "Choose a valid review decision. Rejections need a reason; approvals need the education confirmation." };
  }

  await requireAdmin();
  try {
    await reviewNutritionPlanTemplateVersion({
      versionId,
      approve: decision === "approve",
      generalEducationConfirmed,
      note,
    });
  } catch {
    return { error: "The template review could not be saved. Refresh and try again." };
  }
  revalidateReview(versionId);
  return { message: decision === "approve" ? "Reviewed version approved." : "Review decision saved." };
}

export async function stopNutritionTemplateAssignmentsAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const versionId = formText(formData, "version_id");
  if (!UUID.test(versionId) || formData.get("confirm_stop") !== "on") {
    return { error: "Confirm that new assignments should stop, then try again." };
  }
  await requireAdmin();
  try {
    await stopNutritionPlanTemplateAssignments(versionId);
  } catch {
    return { error: "New assignments could not be stopped. Refresh and try again." };
  }
  revalidateReview(versionId);
  return { message: "New assignments are stopped. Existing assignments remain available unless the version is separately recalled." };
}

export async function recallNutritionTemplateAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const versionId = formText(formData, "version_id");
  const reason = formText(formData, "reason");
  if (!UUID.test(versionId) || formData.get("confirm_recall") !== "on" ||
      !reason || reason.length > MAX_NOTE_LENGTH) {
    return { error: "Enter a short recall reason and confirm the safety recall." };
  }
  await requireAdmin();
  try {
    await recallNutritionPlanTemplateVersion(versionId, reason);
  } catch {
    return { error: "The safety recall could not be saved. Refresh and try again." };
  }
  revalidateReview(versionId);
  return { message: "Safety recall applied. Assigned members can no longer view this version." };
}
