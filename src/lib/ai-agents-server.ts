import "server-only";
import { getSiteUrl } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";
import {
  auditRpcArgs,
  type AiAgentConnection,
  type AiAgentStatus,
  type AiDraftReview,
  type AiDraftRow,
  type AiProgramDraft,
  type AiProgramDraftRow,
  type AuditFilters,
  type AuditRow,
} from "@/lib/ai-agents";

// Reads for the AI Agents page, the builder's review panel and the admin portal. Each one is a
// database function that checks the caller itself; nothing here uses the service role.

export function siteOrigin(): string {
  try {
    return new URL(getSiteUrl()).origin;
  } catch {
    return "https://gymx2.com";
  }
}

export async function loadMyAiAgentStatus(): Promise<AiAgentStatus | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_my_ai_agent_status");
  if (error || !data) return null;
  return data as AiAgentStatus;
}

/** How many of the Nutritionist's members allow AI access, and how many of those share their intake. */
export async function loadMyAiAgentMemberCounts(): Promise<{ allow_ai_access: number; intake_shared: number } | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("count_my_ai_agent_members");
  if (error || !data || typeof data !== "object") return null;
  const counts = data as { allow_ai_access?: unknown; intake_shared?: unknown };
  return typeof counts.allow_ai_access === "number" && typeof counts.intake_shared === "number"
    ? { allow_ai_access: counts.allow_ai_access, intake_shared: counts.intake_shared }
    : null;
}

export async function loadMyAiAgentConnections(): Promise<AiAgentConnection[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("list_my_ai_agent_connections");
  if (error) throw new Error("Unable to load connected agents.");
  return (data ?? []) as AiAgentConnection[];
}

export async function loadMyAiDrafts(limit = 10): Promise<AiDraftRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("list_my_ai_drafts", { p_limit: limit });
  if (error) throw new Error("Unable to load AI drafts.");
  return (data ?? []) as AiDraftRow[];
}

/** The review panel for one plan, or null when it isn't the caller's AI draft. */
export async function loadMyAiDraftReview(planId: string): Promise<AiDraftReview | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_my_ai_draft_review", { p_plan_id: planId });
  if (error) return null;
  return (data ?? null) as AiDraftReview | null;
}

const PROGRAM_DRAFT_COLUMNS = "id, title, version, day_count, status, imported_program_id, created_at";

/** The Coach's program drafts from AI agents, newest first. Row security limits them to the owner. */
export async function loadMyAiProgramDrafts(limit = 10): Promise<AiProgramDraftRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ai_agent_program_drafts")
    .select(PROGRAM_DRAFT_COLUMNS)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error("Unable to load program drafts.");
  return (data ?? []) as AiProgramDraftRow[];
}

/** One program draft with its days, or null when it isn't the caller's. */
export async function loadMyAiProgramDraft(id: string): Promise<AiProgramDraft | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ai_agent_program_drafts")
    .select(`${PROGRAM_DRAFT_COLUMNS}, parent_draft_id, description, notes, days, suggested_audience, suggested_pricing_mode, suggested_price_cents`)
    .eq("id", id)
    .maybeSingle();
  if (error || !data) return null;
  const draft = data as unknown as AiProgramDraft;
  return { ...draft, days: Array.isArray(draft.days) ? [...draft.days].sort((a, b) => a.day - b.day) : [] };
}

export type AdminAiAgentSettings = {
  connector_enabled: boolean;
  member_data_enabled: boolean;
  nutritionists: {
    user_id: string;
    display_name: string;
    approved: boolean;
    ai_enabled: boolean;
    active_keys: number;
    last_used_at: string | null;
    drafts_created: number;
    coach?: boolean;
    program_drafts_created?: number;
  }[];
};

export async function loadAdminAiAgentSettings(): Promise<AdminAiAgentSettings> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_get_ai_agent_settings");
  if (error || !data) throw new Error("Unable to load AI agent settings.");
  return data as AdminAiAgentSettings;
}

export async function loadAdminAiAgentAudit(filters: AuditFilters, limit: number): Promise<AuditRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_list_ai_agent_audit", auditRpcArgs(filters, limit));
  if (error) throw new Error("Unable to load the AI agent audit log.");
  return (data ?? []) as AuditRow[];
}

/** Whether a plan the caller owns was saved by an AI agent. Row security limits it to the owner. */
export async function isMyAiDraftPlan(planId: string): Promise<boolean> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("nutrition_meal_plans").select("source").eq("id", planId).maybeSingle();
  // Before the AI connector migrations, the column doesn't exist and no plan can be an AI draft.
  if (error?.code === "42703") return false;
  if (error) throw new Error("Unable to check this plan.");
  return data?.source === "ai_agent";
}
