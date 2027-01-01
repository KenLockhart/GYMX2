import { generateKeyPairSync } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AppLayout from "@/app/(app)/layout";
import { messages } from "@/i18n/messages";
import { hideFloatingHelp } from "./floating-help";

const page = vi.hoisted(() => ({
  role: "member",
  locale: "en" as "en" | "es",
  pathname: "/dashboard",
  session: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => page.pathname,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/app-header", () => ({ AppHeader: () => null }));
vi.mock("@/lib/auth", () => ({
  requireAuthenticatedAccount: async () => ({
    profile: { id: "fixture", display_name: "Test Member", role: page.role },
  }),
}));
vi.mock("@/lib/registration-session", () => ({ readRegistrationSession: page.session }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async () => ({ data: [] }),
    from: () => ({
      count: 0,
      select() { return this; },
      eq() { return this; },
      is() { return this; },
      neq() { return this; },
    }),
  }),
}));
vi.mock("@/lib/ai-agents-server", () => ({ loadMyAiAgentStatus: async () => null }));
vi.mock("@/lib/admin-console-server", () => ({
  loadAdminCounts: async () => ({}), sidebarBadges: () => ({}),
}));
vi.mock("@/lib/nutritionist-workspace-server", () => ({
  loadNutritionistWorkspaceIdentity: async () => ({}),
}));
vi.mock("@/lib/nutrition-authoring-server", () => ({ canAuthorPrivateNutritionContent: async () => false }));
vi.mock("@/i18n/server", () => ({
  getT: async () => messages[page.locale],
  getLocale: async () => page.locale,
}));

const verified = {
  user: { id: "fixture", email: "private@example.invalid", email_confirmed_at: "2026-12-01" },
  access: { state: "paid", plan: "regular" },
  support: null,
};
const jwk = generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" });

async function render() {
  return renderToStaticMarkup(await AppLayout({ children: <p>Page content</p> }));
}

beforeEach(() => {
  page.role = "member";
  page.locale = "en";
  page.pathname = "/dashboard";
  page.session.mockResolvedValue(verified);
  vi.stubEnv("SUPPORT_CHAT_ENABLED", "true");
  vi.stubEnv("SUPPORT_CHAT_SIGNING_KEY", JSON.stringify(jwk));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("signed-in floating Help", () => {
  it.each(["regular", "coach", "nutritionist", "coach_nutritionist"])("allows a verified %s", async (plan) => {
    page.role = plan === "regular" ? "member" : "coach";
    page.session.mockResolvedValue({ ...verified, access: { state: "paid", plan } });
    const html = await render();
    expect(html).toContain("data-floating-help");
    expect(html).not.toMatch(/SUPPORT_CHAT_|private@example\.invalid/);
    expect(html).not.toContain(jwk.d);
    expect(html).not.toContain(jwk.x);
  });

  it.each([
    ["admin profile", "admin", verified],
    ["admin access", "member", { ...verified, access: { state: "admin" } }],
    ["owner support", "member", { ...verified, support: { id: "owner" } }],
    ["unconfirmed email", "member", { ...verified, user: { ...verified.user, email_confirmed_at: null } }],
    ["verification pending", "member", { ...verified, access: { state: "verify" } }],
    ["closed account", "member", { ...verified, access: { state: "closed" } }],
    ["missing session", "member", null],
  ] as const)("omits the whole control for %s", async (_, role, session) => {
    page.role = role;
    page.session.mockResolvedValue(session);
    expect(await render()).not.toMatch(/data-floating-help|\/support\/open/);
  });

  it.each([
    ["off", "false", JSON.stringify(jwk)],
    ["missing switch", undefined, JSON.stringify(jwk)],
    ["missing key", "true", undefined],
    ["broken key", "true", "broken-private-value"],
  ])("omits the whole control with configuration %s", async (_, enabled, key) => {
    vi.stubEnv("SUPPORT_CHAT_ENABLED", enabled);
    vi.stubEnv("SUPPORT_CHAT_SIGNING_KEY", key);
    expect(await render()).not.toMatch(/data-floating-help|\/support\/open|broken-private-value/);
  });

  it.each([
    ["en", "Help", "Every day, 10 AM to 6 PM Eastern"],
    ["es", "Ayuda", "Todos los días, de 10 a. m. a 6 p. m., hora del Este"],
  ] as const)("starts closed with one native chat form and its %s disclosure", async (locale, label, hours) => {
    page.locale = locale;
    const t = messages[locale].help;
    const html = await render();
    expect(html).toContain('aria-label="' + label + '"');
    const id = html.match(/aria-controls="([^"]+)"/)?.[1];
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('<section id="' + id + '" hidden=""');
    expect(html).toContain(t.needHelp);
    expect(html).toContain(hours);
    expect(html).toContain(t.holidays);
    expect(html.match(/<form /g)).toHaveLength(1);
    expect(html).toContain('action="/support/open" method="post"');
    expect(html).toContain(t.chat);
    expect(html.match(/<\/form><p[^>]*>([^<]+)<a [^>]*href="\/privacy"[^>]*>([^<]+)<\/a>\.<\/p>/)?.slice(1))
      .toEqual([t.privacyNotice + " ", t.privacyPolicy]);
    expect(html).toContain('href="/help"');
    expect(html).toContain(t.visitHelp);
  });
});

describe("floating Help routes", () => {
  it.each([
    "/help", "/messages", "/messages/thread-1", "/messages/thread-1/replies",
    "/groups/coach-1", "/calendar/42/live", "/calendar/42/join",
    "/print", "/programs/42/print", "/meals/print/preview",
  ])("hides on %s at both widths and returns when leaving", async (path) => {
    for (const wide of [false, true]) {
      expect(hideFloatingHelp(path, wide)).toBe(true);
      expect(hideFloatingHelp(path + "/", wide)).toBe(true);
    }
    page.pathname = path;
    expect(await render()).not.toContain("data-floating-help");
    page.pathname = "/community";
    expect(await render()).toContain("data-floating-help");
  });

  it.each(["/coaches", "/coaches/", "/coaches/42", "/coaches/42/book"])("hides %s only on phones", (path) => {
    expect(hideFloatingHelp(path, false)).toBe(true);
    expect(hideFloatingHelp(path, true)).toBe(false);
  });

  it.each(["/dashboard", "/checkin/daily", "/groups", "/calendar/42", "/messages-old", "/printable", "/coaches-list"])(
    "keeps %s available", (path) => {
      for (const wide of [false, true]) expect(hideFloatingHelp(path, wide)).toBe(false);
    },
  );
});
