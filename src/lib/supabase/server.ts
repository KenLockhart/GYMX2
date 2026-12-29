import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getSupabaseEnv } from "./env";
import { OWNER_COOKIE, SUPPORT_HEADER } from "../owner-support";

export function createClient() {
  return sessionClient(false);
}

// Only the owner session POST handler uses the original identity. Its RPCs
// check the actor, login and target before any support operation.
export function createOwnerControlClient() {
  return sessionClient(true);
}

async function sessionClient(control: boolean) {
  const cookieStore = await cookies();
  const { url, publishableKey } = getSupabaseEnv();

  const support = cookieStore.get(OWNER_COOKIE);
  return createServerClient(url, publishableKey, {
    ...(!control && support ? { global: { headers: { [SUPPORT_HEADER]: support.value || "invalid" } } } : {}),
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options),
          );
        } catch {
          // Server Components can't write cookies; the proxy refreshes the session instead.
        }
      },
    },
  });
}
