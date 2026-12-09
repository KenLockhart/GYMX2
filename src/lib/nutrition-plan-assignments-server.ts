import "server-only";

import { createClient } from "@/lib/supabase/server";
import {
  collectCompleteNutritionPages,
  parseNutritionPlanTemplateSnapshot,
  parseNutritionTemplateAuthoringAccess,
  type AdminNutritionTemplateFilter,
  type AdminNutritionTemplateReviewDetail,
  type AdminNutritionTemplateReviewItem,
  type NutritionAssignedPlanRead,
  type NutritionAssignedPlanSummary,
  type NutritionLinkedMemberIdentity,
  type NutritionPlanTemplateSnapshot,
  type NutritionResourceCountry,
  type NutritionResourceExport,
  type NutritionTemplateAssignmentReceipt,
  type NutritionTemplateAssignmentStatus,
  type NutritionTemplateAuthoringAccess,
  type NutritionTemplateReviewStatus,
  type NutritionTemplateVersionDetail,
  type NutritionTemplateVersionStatus,
} from "@/lib/nutrition-plan-assignments";

type RpcClient = {
  rpc(name: string, args?: Record<string, unknown>): PromiseLike<{
    data: unknown;
    error: { code?: string; message?: string } | null;
  }>;
};

async function lockedMutationRpc(client: RpcClient, name: string, args: Record<string, unknown>) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const result = await client.rpc(name, args);
    if (!result.error || (result.error.code !== "40P01" && result.error.code !== "40001") || attempt === 2) {
      return result;
    }
    await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
  }
  throw new Error("The nutrition request is unavailable. Please refresh and try again.");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function reviewStatus(value: unknown): value is NutritionTemplateReviewStatus {
  return value === "submitted" || value === "approved" || value === "rejected";
}

function throwUnavailable(label: string): never {
  throw new Error(`${label} are unavailable. Please refresh and try again.`);
}

function parseVersionStatus(value: unknown): NutritionTemplateVersionStatus | null {
  if (!isRecord(value) || !isString(value.version_id) || !Number.isInteger(value.source_revision) ||
      !isString(value.title) || !reviewStatus(value.review_status) ||
      typeof value.assignment_stopped !== "boolean" || typeof value.recalled !== "boolean" ||
      typeof value.is_test_resource !== "boolean" ||
      !isString(value.submitted_at) || !isString(value.review_note) ||
      !isCount(value.assignment_count) || !isCount(value.total_count)) return null;
  return {
    version_id: value.version_id,
    source_revision: value.source_revision as number,
    title: value.title,
    review_status: value.review_status,
    assignment_stopped: value.assignment_stopped,
    recalled: value.recalled,
    is_test_resource: value.is_test_resource,
    submitted_at: value.submitted_at,
    review_note: value.review_note,
    assignment_count: value.assignment_count,
    total_count: value.total_count,
  };
}

function parseTemplateAssignmentStatus(value: unknown): NutritionTemplateAssignmentStatus | null {
  const status = parseVersionStatus(value);
  if (!status) return null;
  return { ...status, total_count: isCount((value as Record<string, unknown>).total_count)
    ? (value as Record<string, unknown>).total_count as number
    : 0 };
}

function parseLinkedIdentity(value: unknown): NutritionLinkedMemberIdentity | null {
  if (!isRecord(value) || !isString(value.id) || !isString(value.display_name) ||
      !isCount(value.total_count)) return null;
  return { id: value.id, display_name: value.display_name, total_count: value.total_count };
}

function parseAdminReviewItem(value: unknown): AdminNutritionTemplateReviewItem | null {
  if (!isRecord(value) || !isString(value.version_id) || !isString(value.title) ||
      !Number.isInteger(value.duration_days) ||
      !reviewStatus(value.review_status) || !isString(value.author_attribution) ||
      !isString(value.submitted_at) || !isString(value.review_note) ||
      typeof value.assignment_stopped !== "boolean" || typeof value.recalled !== "boolean" ||
      typeof value.is_test_resource !== "boolean" ||
      !isCount(value.total_count)) return null;
  return {
    version_id: value.version_id,
    title: value.title,
    duration_days: value.duration_days as number,
    author_attribution: value.author_attribution,
    review_status: value.review_status,
    submitted_at: value.submitted_at,
    review_note: value.review_note,
    assignment_stopped: value.assignment_stopped,
    recalled: value.recalled,
    is_test_resource: value.is_test_resource,
    total_count: value.total_count,
  };
}

function parseAssignedSummary(value: unknown): NutritionAssignedPlanSummary | null {
  if (!isRecord(value) || !isString(value.assignment_id) || !isString(value.title) ||
      !Number.isInteger(value.duration_days) || !isString(value.author_attribution) ||
      !isString(value.assigned_at) || typeof value.recalled !== "boolean" ||
      typeof value.is_test_resource !== "boolean" ||
      !isCount(value.total_count)) return null;
  return {
    assignment_id: value.assignment_id,
    title: value.title,
    duration_days: value.duration_days as number,
    author_attribution: value.author_attribution,
    assigned_at: value.assigned_at,
    recalled: value.recalled,
    is_test_resource: value.is_test_resource,
    total_count: value.total_count,
  };
}

async function pagedRpc<T>(input: {
  client: RpcClient;
  rpc: string;
  args?: Record<string, unknown>;
  limit: number;
  maximum: number;
  parse: (row: unknown) => (T & { total_count: number }) | null;
  identity: (row: T) => string;
  label: string;
}): Promise<T[]> {
  return collectCompleteNutritionPages({
    pageSize: input.limit,
    maximum: input.maximum,
    label: input.label,
    fetchPage: async (offset, limit) => {
      const { data, error } = await input.client.rpc(input.rpc, {
        ...(input.args ?? {}), p_offset: offset, p_limit: limit,
      });
      if (error) throwUnavailable(input.label);
      return data;
    },
    parse: input.parse,
    identity: input.identity,
  });
}

export async function loadOwnNutritionTemplateVersions(
  planId: string,
): Promise<NutritionTemplateVersionStatus[]> {
  return pagedRpc({
    client: await createClient(), rpc: "list_nutrition_plan_template_versions",
    args: { p_plan_id: planId }, limit: 100, maximum: 10_000,
    parse: parseVersionStatus, identity: (row) => row.version_id,
    label: "Template review status",
  });
}

export async function loadMyNutritionTemplateVersion(
  versionId: string,
): Promise<NutritionTemplateVersionDetail | null> {
  const { data, error } = await (await createClient()).rpc("read_my_nutrition_template_version", {
    p_version_id: versionId,
  });
  if (error) throwUnavailable("Template version detail");
  if (data === null) return null;
  const row = Array.isArray(data) ? data[0] : data;
  if (!isRecord(row) || !isString(row.version_id) || !isString(row.title) ||
      !Number.isInteger(row.duration_days) || !reviewStatus(row.review_status) ||
      !isString(row.submitted_at) || !isString(row.review_note) ||
      typeof row.assignment_stopped !== "boolean" || typeof row.recalled !== "boolean" ||
      typeof row.is_test_resource !== "boolean" || typeof row.can_assign !== "boolean") {
    throwUnavailable("Template version detail");
  }
  const snapshot = parseNutritionPlanTemplateSnapshot(row.snapshot);
  if (!snapshot) throwUnavailable("Template snapshot");
  return {
    version_id: row.version_id,
    title: row.title,
    duration_days: row.duration_days as number,
    review_status: row.review_status,
    submitted_at: row.submitted_at,
    review_note: row.review_note,
    assignment_stopped: row.assignment_stopped,
    recalled: row.recalled,
    is_test_resource: row.is_test_resource,
    can_assign: row.can_assign,
    snapshot,
  };
}

export async function loadNutritionTemplateAuthoringAccess(): Promise<NutritionTemplateAuthoringAccess> {
  try {
    const { data, error } = await (await createClient()).rpc("get_my_nutrition_template_authoring_access");
    if (error) return "none";
    return parseNutritionTemplateAuthoringAccess(data);
  } catch {
    return "none";
  }
}

export async function loadNutritionAssignmentRecipients(versionId: string): Promise<NutritionLinkedMemberIdentity[]> {
  return pagedRpc({
    client: await createClient(), rpc: "list_nutrition_template_assignment_recipients",
    args: { p_version_id: versionId },
    limit: 100, maximum: 10_000, parse: parseLinkedIdentity,
    identity: (row) => row.id, label: "Linked member list",
  });
}

export async function loadMyNutritionTemplateAssignmentStatus(): Promise<NutritionTemplateAssignmentStatus[]> {
  return pagedRpc({
    client: await createClient(), rpc: "list_my_nutrition_template_assignment_status",
    limit: 100, maximum: 10_000, parse: parseTemplateAssignmentStatus,
    identity: (row) => row.version_id, label: "Your template status",
  });
}

export async function loadAdminNutritionPlanReviews(
  status: AdminNutritionTemplateFilter,
): Promise<AdminNutritionTemplateReviewItem[]> {
  return pagedRpc({
    client: await createClient(), rpc: "list_admin_nutrition_plan_template_reviews",
    args: { p_status: status }, limit: 50, maximum: 10_000,
    parse: parseAdminReviewItem, identity: (row) => row.version_id,
    label: "Nutrition template review queue",
  });
}

export async function loadAdminNutritionPlanReviewDetail(
  versionId: string,
): Promise<AdminNutritionTemplateReviewDetail | null> {
  const { data, error } = await (await createClient()).rpc("read_admin_nutrition_plan_template_version", {
    p_version_id: versionId,
  });
  if (error) throwUnavailable("Nutrition template review detail");
  if (data === null) return null;
  const row = Array.isArray(data) ? data[0] : data;
  const item = parseAdminReviewItem({ ...(isRecord(row) ? row : {}), total_count: 0 });
  if (!item || !isRecord(row)) throwUnavailable("Nutrition template review detail");
  const snapshot = parseNutritionPlanTemplateSnapshot(row.snapshot);
  if (!snapshot) throwUnavailable("Nutrition template review snapshot");
  const { total_count: _total, ...detail } = item;
  // Older databases don't return the flag; those versions read as Admin-reviewed, as before.
  return { ...detail, snapshot, published_by_author: row.published_by_author === true };
}

export async function loadMyAssignedNutritionPlans(): Promise<NutritionAssignedPlanSummary[]> {
  return pagedRpc({
    client: await createClient(), rpc: "list_my_nutrition_plan_assignments",
    limit: 100, maximum: 10_000, parse: parseAssignedSummary,
    identity: (row) => row.assignment_id, label: "Assigned meal plans",
  });
}

export async function loadMyAssignedNutritionPlan(
  assignmentId: string,
): Promise<NutritionAssignedPlanRead | null> {
  const { data, error } = await (await createClient()).rpc("read_my_nutrition_plan_assignment", {
    p_assignment_id: assignmentId,
  });
  if (error) throwUnavailable("Assigned meal plan");
  if (data === null) return null;
  const row = Array.isArray(data) ? data[0] : data;
  const summary = parseAssignedSummary({ ...(isRecord(row) ? row : {}), total_count: 0 });
  const accessStates = new Set(["available", "country_required", "country_unavailable", "recalled", "membership_required"]);
  if (!summary || !isRecord(row) || !accessStates.has(String(row.access_state)) ||
      !["US", "other", "unknown", "not_set"].includes(String(row.country_state))) {
    throwUnavailable("Assigned meal plan");
  }
  const state = row.access_state as NutritionAssignedPlanRead["access_state"];
  const snapshot = row.snapshot === null ? null : parseNutritionPlanTemplateSnapshot(row.snapshot);
  if (state === "available" ? snapshot === null : snapshot !== null) throwUnavailable("Assigned meal plan");
  return {
    assignment_id: summary.assignment_id,
    title: summary.title,
    duration_days: summary.duration_days,
    author_attribution: summary.author_attribution,
    assigned_at: summary.assigned_at,
    recalled: summary.recalled,
    is_test_resource: summary.is_test_resource,
    country_state: row.country_state as NutritionAssignedPlanRead["country_state"],
    access_state: state,
    snapshot,
  };
}

export async function getMyNutritionResourceCountry(): Promise<NutritionResourceCountry | null> {
  const { data, error } = await (await createClient()).rpc("get_my_nutrition_resource_country");
  if (error) throwUnavailable("Nutrition resource country preference");
  if (data === null) return null;
  if (data === "US" || data === "other" || data === "unknown") return data;
  throwUnavailable("Nutrition resource country preference");
}

export async function submitNutritionPlanTemplateForReview(planId: string, expectedRevision: number): Promise<string> {
  const { data, error } = await lockedMutationRpc(await createClient(), "submit_nutrition_plan_template_for_review", {
    p_plan_id: planId, p_expected_revision: expectedRevision,
  });
  if (error || !isString(data)) throwUnavailable("Template submission");
  return data;
}

/** A verified author publishes a revision alone, confirming it's general nutrition education. */
export async function publishNutritionPlanTemplate(planId: string, expectedRevision: number): Promise<string> {
  const { data, error } = await lockedMutationRpc(await createClient(), "publish_nutrition_plan_template", {
    p_plan_id: planId, p_expected_revision: expectedRevision, p_general_education_confirmed: true,
  });
  if (error || !isString(data)) throwUnavailable("Template publication");
  return data;
}

export async function reviewNutritionPlanTemplateVersion(input: {
  versionId: string; approve: boolean; generalEducationConfirmed: boolean; note: string;
}): Promise<void> {
  const { error } = await lockedMutationRpc(await createClient(), "review_nutrition_plan_template_version", {
    p_version_id: input.versionId, p_approve: input.approve,
    p_general_education_confirmed: input.generalEducationConfirmed, p_note: input.note,
  });
  if (error) throwUnavailable("Template review");
}

export async function stopNutritionPlanTemplateAssignments(versionId: string): Promise<void> {
  const { error } = await lockedMutationRpc(await createClient(), "stop_nutrition_plan_template_assignments", {
    p_version_id: versionId,
  });
  if (error) throwUnavailable("Template assignment stop");
}

export async function recallNutritionPlanTemplateVersion(versionId: string, reason: string): Promise<void> {
  const { error } = await lockedMutationRpc(await createClient(), "recall_nutrition_plan_template_version", {
    p_version_id: versionId, p_reason: reason,
  });
  if (error) throwUnavailable("Template safety recall");
}

export async function assignNutritionPlanTemplate(input: {
  versionId: string; recipientIds: string[]; requestId: string;
}): Promise<NutritionTemplateAssignmentReceipt[]> {
  const { data, error } = await lockedMutationRpc(await createClient(), "assign_nutrition_plan_template", {
    p_version_id: input.versionId, p_recipient_ids: input.recipientIds, p_request_id: input.requestId,
  });
  if (error || !Array.isArray(data) || data.length !== input.recipientIds.length) {
    throwUnavailable("Nutrition plan assignment");
  }
  const rows = data.map((value) => {
    if (!isRecord(value) || !isString(value.assignment_id) || !isString(value.recipient_id) ||
        !isString(value.assigned_at) || typeof value.created !== "boolean" ||
        typeof value.is_test_resource !== "boolean") return null;
    return {
      assignment_id: value.assignment_id,
      recipient_id: value.recipient_id,
      assigned_at: value.assigned_at,
      created: value.created,
      is_test_resource: value.is_test_resource,
    };
  });
  if (rows.some((row) => row === null) ||
      new Set((rows as NutritionTemplateAssignmentReceipt[]).map((row) => row.recipient_id)).size !== input.recipientIds.length ||
      input.recipientIds.some((id) => !(rows as NutritionTemplateAssignmentReceipt[]).some((row) => row.recipient_id === id)) ||
      new Set((rows as NutritionTemplateAssignmentReceipt[]).map((row) => row.is_test_resource)).size !== 1) {
    throwUnavailable("Nutrition plan assignment");
  }
  return rows as NutritionTemplateAssignmentReceipt[];
}

export async function setMyNutritionResourceCountry(country: NutritionResourceCountry): Promise<void> {
  const { data, error } = await (await createClient()).rpc("set_my_nutrition_resource_country", {
    p_country: country,
  });
  if (error || data !== country) throwUnavailable("Nutrition resource country preference");
}

async function loadExportSection(client: RpcClient, section: string): Promise<Record<string, unknown>[]> {
  const values = await pagedRpc({
    client, rpc: "list_my_nutrition_resource_export", args: { p_section: section },
    limit: 100, maximum: 10_000,
    parse: (value) => isRecord(value) && isRecord(value.row_data) && isCount(value.total_count)
      ? { row_data: value.row_data, total_count: value.total_count }
      : null,
    identity: (row) => JSON.stringify(row.row_data),
    label: "Nutrition assignment export",
  });
  return values.map((row) => row.row_data);
}

export async function loadNutritionAssignmentExport(): Promise<NutritionResourceExport> {
  const client = await createClient();
  const [country, received_assignments, submitted_templates] = await Promise.all([
    loadExportSection(client, "country"),
    loadExportSection(client, "received_assignments"),
    loadExportSection(client, "submitted_templates"),
  ]);
  return { country, received_assignments, submitted_templates };
}

export function parseSnapshotForServer(value: unknown): NutritionPlanTemplateSnapshot | null {
  return parseNutritionPlanTemplateSnapshot(value);
}
