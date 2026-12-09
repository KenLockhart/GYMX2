"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "@/lib/types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function text(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function onOff(formData: FormData): boolean | null {
  const value = text(formData, "enabled");
  return value === "true" ? true : value === "false" ? false : null;
}

// The member-data switch is deliberately not offered: it waits on the Phase 4 privacy decision.

export async function setAiAgentConnectorEnabled(_previous: ActionState, formData: FormData): Promise<ActionState> {
  await requireAdmin();
  const enabled = onOff(formData);
  if (enabled === null) return { error: "Choose on or off." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_ai_agent_connector_enabled", { p_enabled: enabled });
  if (error) return { error: "The connector switch couldn't be changed. Try again." };
  revalidatePath("/admin/ai-agents");
  return { message: enabled ? "AI agents are on." : "AI agents are off. Every agent is refused on its next request." };
}

// Rows are Coaches, approved Nutritionists or older accounts; the reply names the row's kind.
function accountLabel(formData: FormData) {
  const kind = text(formData, "kind");
  return kind === "coach" ? "this Coach" : kind === "nutritionist" ? "this Nutritionist" : "this account";
}

export async function setAiAgentNutritionistAccess(_previous: ActionState, formData: FormData): Promise<ActionState> {
  await requireAdmin();
  const userId = text(formData, "user_id");
  const enabled = onOff(formData);
  if (!UUID.test(userId) || enabled === null) return { error: "Choose an account and on or off." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_ai_agent_nutritionist_access", { p_user_id: userId, p_enabled: enabled });
  if (error) return { error: "Access couldn't be changed. Try again." };
  revalidatePath("/admin/ai-agents");
  const who = accountLabel(formData);
  return { message: enabled ? `AI agents turned on for ${who}.` : `AI agents turned off for ${who}.` };
}
