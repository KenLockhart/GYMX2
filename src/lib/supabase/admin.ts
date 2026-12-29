import "server-only";
import { createClient } from "@supabase/supabase-js";
import { getSupabaseEnv } from "./env";
import { cookies } from "next/headers";
import { OWNER_COOKIE } from "../owner-support";

// Some dashboard reads also try to sync badges or update counters. Keep those
// requests read-only in support mode, including service-side RPCs.
const supportAwareFetch: typeof fetch = async (input, init) => {
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  if (method === "GET" || method === "HEAD") return fetch(input, init);
  const cookieStore = await cookies().catch(() => null);
  if (!cookieStore?.has(OWNER_COOKIE)) return fetch(input, init);
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.pathname.startsWith("/rest/v1/rpc/")) {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set("x-gymx2-readonly", "1");
    return fetch(input, { ...init, headers });
  }
  if (method === "POST" && url.pathname.startsWith("/storage/v1/object/sign/")) return fetch(input, init);
  return Response.json({ message: "Read only during owner support." }, { status: 403 });
};

// This client skips row security, so check what the signed-in person may do before using it.
export function createAdminClient() {
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!secretKey) throw new Error("Missing SUPABASE_SECRET_KEY. See .env.example.");

  return createClient(getSupabaseEnv().url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: supportAwareFetch },
  });
}
