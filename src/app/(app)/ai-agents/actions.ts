"use server";

import { revalidatePath } from "next/cache";
import { requireAuthenticatedAccount } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "@/lib/types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = /^gx2_live_[A-Za-z0-9]{32,}$/;

/** A new key is shown once, from this state, and never stored by the app. */
export type ApiKeyState = ActionState & { apiKey?: string; name?: string };

function text(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

export async function createAiAgentApiKey(_previous: ApiKeyState, formData: FormData): Promise<ApiKeyState> {
  await requireAuthenticatedAccount();
  const name = text(formData, "name");
  if (name.length < 1 || name.length > 80) return { error: "Name the key with 1 to 80 characters." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_my_ai_agent_api_key", { p_name: name });
  if (error) {
    if (error.code === "54000") return { error: "You already have 10 active API keys. Revoke one before creating another." };
    if (error.code === "42501") return { error: "AI agents aren't available for your account right now." };
    return { error: "The key couldn't be created. Try again." };
  }
  const created = data as { api_key?: unknown; name?: unknown } | null;
  if (!created || typeof created.api_key !== "string" || !KEY.test(created.api_key)) {
    return { error: "The key couldn't be created. Try again." };
  }
  revalidatePath("/ai-agents");
  return {
    message: "Key created. Copy it now: GYMX2 won't show it again.",
    apiKey: created.api_key,
    name: typeof created.name === "string" ? created.name : name,
  };
}

export async function revokeAiAgentApiKey(_previous: ActionState, formData: FormData): Promise<ActionState> {
  await requireAuthenticatedAccount();
  const keyId = text(formData, "api_key_id");
  if (!UUID.test(keyId)) return { error: "Choose a key to revoke." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("revoke_my_ai_agent_api_key", { p_api_key_id: keyId });
  if (error || data !== true) return { error: "The key couldn't be revoked. Refresh and try again." };
  revalidatePath("/ai-agents");
  return { message: "Key revoked. Agents using it are refused on their next request." };
}
