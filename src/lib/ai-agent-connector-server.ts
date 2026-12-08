import "server-only";
import { createClient } from "@supabase/supabase-js";
import { getSiteUrl, getSupabaseEnv } from "@/lib/supabase/env";
import type { ConnectorRpc, McpHttpDeps } from "@/lib/ai-agent-connector";
import type { RestDeps } from "@/lib/ai-agent-rest";

// Connector calls run as the anon role with no user session: the API key is the only
// credential, and each database function resolves it to one Nutritionist. No service role.
export function createConnectorRpc(): ConnectorRpc {
  const { url, publishableKey } = getSupabaseEnv();
  const client = createClient(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return async (fn, args, signal) => {
    const call = client.rpc(fn, args);
    const { data, error } = await (signal ? call.abortSignal(signal) : call);
    if (error) throw new Error("GYMX2 connector database call failed");
    return data;
  };
}

export function mcpHttpDeps(): McpHttpDeps {
  let siteOrigin: string[] = [];
  try {
    siteOrigin = [new URL(getSiteUrl()).origin];
  } catch {
    siteOrigin = [];
  }
  return {
    rpc: createConnectorRpc(),
    allowedOrigins: siteOrigin,
    allowLocalhostOrigins: process.env.NODE_ENV !== "production",
    siteOrigin: siteOrigin[0],
  };
}

/** REST API v1 uses the same anon RPC client, origin rules and site origin as MCP. */
export function restDeps(): RestDeps {
  return mcpHttpDeps();
}
