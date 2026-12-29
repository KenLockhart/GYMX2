import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { supportView } from "@/lib/owner-support";
import { parseAccess } from "@/lib/registration-access";

// No user-supplied id, role or checkout status participates in this decision.
export const readRegistrationSession = cache(async () => {
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user || user.app_metadata?.gymx2_free_invite_account_closed === true) return null;
  const { data, error: stateError } = await client.rpc("my_gymx2_access");
  const access = stateError ? null : parseAccess(data);
  if (!access) throw new Error("Membership status could not be verified.");
  if (access.state === "closed") return null;
  const support = supportView(data);
  if (data?.support && !support) throw new Error("Owner session is unavailable.");
  return {
    user: support ? { id: support.id, email: support.email } : user,
    access,
    support,
  };
});
