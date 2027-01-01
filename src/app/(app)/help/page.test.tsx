import { generateKeyPairSync } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messages } from "@/i18n/messages";
import { SUPPORT_EMAIL } from "@/lib/legal";
import { allDestinations, menuGroups, type Role } from "@/lib/nav";
import { navLabel } from "@/lib/nav-labels";
import PendingPaymentPage from "@/app/(auth)/pending-payment/page";
import ProfessionalJoinPage from "@/app/(auth)/join/page";
import HelpPage from "./page";

const mocks = vi.hoisted(() => ({
  session: vi.fn(), account: vi.fn(), requireAccount: vi.fn(), locale: vi.fn(), billing: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  requireAuthenticatedAccount: mocks.requireAccount,
  getCurrentAccount: mocks.account,
  getApplicantPlan: async () => "coach",
}));
vi.mock("@/lib/registration-session", () => ({ readRegistrationSession: mocks.session }));
vi.mock("@/lib/platform-membership-server", () => ({ getPlatformBillingState: mocks.billing }));
vi.mock("@/lib/free-invite-lifecycle", () => ({ getPendingFreeInviteExistingSetupState: async () => null }));
vi.mock("@/lib/coach-registration-server", () => ({
  coachMembershipStatus: async () => ({ ok: true, paid: false }),
  readCoachRegistrationApplicant: async () => ({ id: "applicant", plan: "coach" }),
}));
vi.mock("@/app/(auth)/actions", () => ({ signOut: vi.fn() }));
vi.mock("@/app/(auth)/pending-payment/actions", () => ({ continuePayment: vi.fn() }));
vi.mock("@/app/(auth)/join/actions", () => ({ startCoachCheckout: vi.fn() }));
vi.mock("@/app/(auth)/signup/signup-form", () => ({ SignupForm: () => null }));
vi.mock("@/i18n/server", () => ({ getLocale: mocks.locale, getTr: async () => (text: string) => text }));

const session = {
  user: { id: "fixture", email: "fixture@example.invalid", email_confirmed_at: "2026-12-01T00:00:00Z" },
  access: { state: "paid", plan: "regular" }, support: null,
};
const pending = { ...session, access: { state: "pending", plan: "regular" } };
const key = generateKeyPairSync("ed25519").privateKey;
const chat = 'action="/support/open"';
const email = `href="mailto:${SUPPORT_EMAIL}"`;

async function help(issue?: string) {
  return renderToStaticMarkup(await HelpPage({ searchParams: Promise.resolve({ issue }) }));
}
async function payment(support?: string) {
  return renderToStaticMarkup(await PendingPaymentPage({ searchParams: Promise.resolve({ support }) }));
}
async function join() {
  return renderToStaticMarkup(await ProfessionalJoinPage({ searchParams: Promise.resolve({}) }));
}

beforeEach(() => {
  mocks.session.mockResolvedValue(session);
  mocks.account.mockResolvedValue({ profile: { id: session.user.id, role: "member" } });
  mocks.locale.mockResolvedValue("en");
  mocks.billing.mockResolvedValue({ ok: true, state: {} });
  vi.stubEnv("SUPPORT_CHAT_ENABLED", "false");
  vi.stubEnv("SUPPORT_CHAT_SIGNING_KEY", JSON.stringify(key.export({ format: "jwk" })));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("support entry points", () => {
  it("keeps Help in Account and search in both languages for every menu", () => {
    const menus: [Role, boolean][] = [
      ["member", false], ["moderator", false], ["admin", false], ["coach", false], ["coach", true],
    ];
    for (const [role, nutritionistOnly] of menus) {
      const options = { nutritionistOnly, trainerProfile: !nutritionistOnly, nutritionProfile: true };
      const group = menuGroups(role, options).find((g) => g.title === "Account");
      const entry = group?.items.find((item) => item.href === "/help");
      expect(entry?.icon).toBe("help");
      expect(allDestinations(role, options).filter((item) => item.href === "/help")).toEqual([entry]);
      expect(navLabel(entry!, role, nutritionistOnly, messages.en.nav)).toBe("Help");
      expect(navLabel(entry!, role, nutritionistOnly, messages.es.nav)).toBe("Ayuda");
    }
  });

  it("keeps email and guidance on Help, Join and Pending Payment when off", async () => {
    const page = await help();
    expect(mocks.requireAccount).toHaveBeenCalledOnce();
    expect(page).toContain('href="/messages"');
    expect(page).toContain("Every day, 10 AM to 6 PM Eastern");
    expect(page).toContain(messages.en.help.holidays);
    expect(page).toContain("card numbers or passwords");
    const registration = await join();
    mocks.session.mockResolvedValue(pending);
    for (const html of [page, registration, await payment()]) {
      expect(html).not.toContain(chat);
      expect(html).toContain(email);
      expect(html).toContain("Email us at");
      expect(html).not.toContain(messages.en.help.privacyNotice);
    }
  });

  it.each([
    ["en", "What you write goes to the GYMX2 support team. See our", "Privacy Policy"],
    ["es", "Lo que escribas se enviará al equipo de soporte de GYMX2. Consulta nuestra", "Política de privacidad"],
  ] as const)("pairs every chat button with the %s privacy notice", async (locale, notice, label) => {
    mocks.locale.mockResolvedValue(locale);
    vi.stubEnv("SUPPORT_CHAT_ENABLED", "true");
    const page = await help();
    expect(page).toContain('type="button"');
    expect(page).toContain(messages[locale].help.chat);
    expect(page).not.toContain(chat);
    expect(page).not.toContain("<iframe");
    const pages = [page, await join()];
    mocks.session.mockResolvedValue(pending);
    pages.push(await payment());
    for (const html of pages) {
      const disclosure = html.match(/<\/(?:form|button)><p[^>]*>([^<]+)<a [^>]*href="\/privacy"[^>]*>([^<]+)<\/a>\.<\/p>/);
      expect(disclosure?.slice(1)).toEqual([notice + " ", label]);
    }
    expect(await payment("unavailable")).not.toContain(notice);
    expect(await help("unavailable")).not.toContain(notice);
    expect(page).toContain(messages[locale].help.hours);
    vi.stubEnv("SUPPORT_CHAT_SIGNING_KEY", "");
    expect(await join()).not.toContain(notice);
  });

  it("keeps the native new-tab POST on Join and Pending Payment", async () => {
    vi.stubEnv("SUPPORT_CHAT_ENABLED", "true");
    const pages = [await join()];
    mocks.session.mockResolvedValue(pending);
    pages.push(await payment());
    for (const html of pages) {
      const form = html.match(/<form[^>]*action="\/support\/open"[^>]*>/g);
      expect(form).toHaveLength(1);
      expect(form![0]).toContain('method="post"');
      expect(form![0]).toContain('rel="noopener"');
      expect(form![0]).toContain('target="_blank"');
      expect(html).not.toContain("SIGNING_KEY");
    }
  });

  it("never offers chat in an owner view, during verification or to a registration claimant", async () => {
    vi.stubEnv("SUPPORT_CHAT_ENABLED", "true");
    mocks.session.mockResolvedValue({ ...session, support: { id: "another" } });
    expect(await help()).not.toContain(messages.en.help.privacyNotice);
    expect(await join()).not.toContain(chat);
    mocks.session.mockResolvedValue({ ...pending, support: { id: "another" } });
    expect(await payment()).not.toContain(chat);
    mocks.session.mockResolvedValue({ ...pending, access: { state: "verify", plan: "regular" } });
    expect(await payment()).not.toContain(chat);
    mocks.account.mockResolvedValue(null);
    mocks.session.mockResolvedValue(null);
    const registration = await join();
    expect(registration).not.toContain(chat);
    expect(registration).toContain(email);
  });

  it("shows Spanish guidance and an email fallback without suggesting a billing failure", async () => {
    mocks.locale.mockResolvedValue("es");
    vi.stubEnv("SUPPORT_CHAT_ENABLED", "true");
    expect(await help()).toContain("Por ahora, el chat de soporte está en inglés.");
    expect(await join()).toContain(messages.es.help.chat);
    const page = await help("unavailable");
    mocks.session.mockResolvedValue(pending);
    const billing = await payment("unavailable");
    for (const html of [page, billing]) {
      expect(html).toContain(messages.es.help.unavailable);
      expect(html).toContain(email);
      expect(html).not.toContain(chat);
    }
    expect(billing).not.toContain("No pudimos confirmar el acceso");
  });
});
