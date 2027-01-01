import { isPlatformTier, type PlatformTier } from "@/lib/platform-memberships";

export type AccessState = "paid" | "retry" | "invite" | "house" | "admin" | "pending" | "verify" | "closed";
export type RegistrationAccess = { state: AccessState; plan: PlatformTier };

export function canOpenWorkspace(state: unknown) {
  return state === "paid" || state === "retry" || state === "invite" || state === "house" || state === "admin";
}

export function parseAccess(value: unknown): RegistrationAccess | null {
  if (!value || typeof value !== "object") return null;
  const { state, plan } = value as Partial<RegistrationAccess>;
  if (typeof plan !== "string" || !isPlatformTier(plan)) return null;
  if (state !== "paid" && state !== "retry" && state !== "invite" && state !== "house" && state !== "admin" &&
      state !== "pending" && state !== "verify" && state !== "closed") return null;
  return { state, plan };
}

export function pendingReturn(search: URLSearchParams) {
  const next = new URLSearchParams();
  for (const key of ["checkout", "session_id", "plan", "free_invite_setup_session_id"]) {
    const value = search.get(key);
    if (value && value.length < 256) next.set(key, value);
  }
  return next.toString();
}
