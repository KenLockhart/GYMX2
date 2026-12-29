// Only the signed-in site owner can create a support view. This cookie identifies
// the view. The database independently validates ownership and the current login.
export const OWNER_COOKIE = process.env.NODE_ENV === "production" ? "__Host-gymx2-support" : "gymx2-support";
export const OWNER_ROUTE = "/owner-session";
export const SUPPORT_HEADER = "x-gymx2-support";
export const isSupportId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);

export type SupportView = { id: string; email: string; role: string; expires_at: string };

export function supportView(data: unknown): SupportView | null {
  if (!data || typeof data !== "object" || !("support" in data) || !data.support) return null;
  const s = data.support as Partial<SupportView>;
  if (!isSupportId(s.id) || typeof s.email !== "string" || !s.email ||
      typeof s.role !== "string" || !["admin", "member", "coach", "moderator"].includes(s.role) ||
      typeof s.expires_at !== "string" || !(Date.parse(s.expires_at) > Date.now())) return null;
  return s as SupportView;
}

// Only the dedicated control route accepts writes. In particular a Next action
// can be posted from a different page, so checking the current page isn't enough.
export function supportRequest(method: string, url: URL) {
  const path = url.pathname;
  if (path === OWNER_ROUTE) return "control";
  if (method !== "GET" && method !== "HEAD") return "blocked";
  if (/^\/(auth|login|signup|reset-password|forgot-password|account-deleted|membership|join|r|api\/me|api\/cron)(\/|$)/.test(path) ||
      /^\/armory\/[^/]+\/download\/?$/.test(path) ||
      ["checkout", "session_id", "free_invite_setup_session_id", "upgrade", "purchase", "membership"].some((key) => url.searchParams.has(key))) {
    return "restricted";
  }
  return "view";
}
