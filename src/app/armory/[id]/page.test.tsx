import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  getCurrentAccount: vi.fn(),
  getPlatformEntitlement: vi.fn(),
  rpc: vi.fn(),
  publicMaybeSingle: vi.fn(),
  privateMaybeSingle: vi.fn(),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode; [key: string]: unknown }) =>
    createElement("a", { href, ...props }, children),
}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("notFound"); } }));
vi.mock("@/components/armory-public-header", () => ({ ArmoryPublicHeader: () => createElement("header", null, "Armory") }));
vi.mock("@/components/buy-panel", () => ({ BuyPanel: () => createElement("form") }));
vi.mock("@/components/guest-buy-panel", () => ({ GuestBuyPanel: () => createElement("form") }));
vi.mock("@/components/armory-waitlist-form", () => ({
  ArmoryWaitlistForm: ({ itemId, initiallyOpen }: { itemId: string; initiallyOpen: boolean }) =>
    createElement("div", { "data-item-id": itemId, "data-open": String(initiallyOpen) }, "Join the Waitlist form"),
}));
vi.mock("@/components/form-parts", () => ({ ActionForm: () => createElement("form"), FormStatus: () => null, SubmitButton: () => null }));
vi.mock("@/app/(app)/armory/actions", () => ({ removeArmoryItem: vi.fn() }));
vi.mock("@/lib/purchases", () => ({ confirmCheckoutSession: vi.fn() }));
vi.mock("@/lib/stripe", () => ({ stripePublishableKey: () => "", isStripeTestMode: () => false }));
vi.mock("@/lib/auth", () => ({ getCurrentAccount: mocks.getCurrentAccount }));
vi.mock("@/lib/platform-membership-server", () => ({ getPlatformEntitlement: mocks.getPlatformEntitlement }));
vi.mock("@/lib/supabase/env", () => ({ getSupabaseEnv: () => ({ url: "https://supabase.example" }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/i18n/server", () => ({ getLocale: async () => "en", getTr: async () => (value: string) => value }));
vi.mock("@/i18n/t", () => ({ T: ({ children }: { children: React.ReactNode }) => children }));

import ArmoryItemPage from "./page";

const ITEM_ID = "11111111-1111-4111-8111-111111111111";
const PRODUCT_ID = "22222222-2222-4222-8222-222222222222";
const SHORTS_ID = "c40fc99b-48b9-4cce-8541-4cc253195a7b";

const item = {
  id: ITEM_ID,
  coach_id: "33333333-3333-4333-8333-333333333333",
  seller_label: "GYMX2",
  kind: "preview",
  category: "gear",
  required_membership_tier: "everyone",
  title: "Mapped test preview",
  description: "Synthetic listing",
  price_cents: 2999,
  buy_url: null,
  sizes: ["Black / M"],
  shipping_cents: 0,
  image_path: null,
  made_to_order: false,
  delivery_min_weeks: null,
  delivery_max_weeks: null,
  created_at: "2026-11-30T00:00:00.000Z",
};

describe("Armory Printful sale-link detail", () => {
  afterEach(() => vi.unstubAllEnvs());

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("PRINTFUL_APPAREL_CHECKOUT_ENABLED", "true");
    vi.stubEnv("PRINTFUL_APPAREL_FULFILLMENT_ENABLED", "true");
    mocks.getCurrentAccount.mockResolvedValue(null);
    mocks.getPlatformEntitlement.mockResolvedValue({ ok: false, entitlement: null });
    mocks.publicMaybeSingle.mockResolvedValue({ data: item, error: null });
    mocks.privateMaybeSingle.mockResolvedValue({ data: item, error: null });
    mocks.rpc.mockResolvedValue({ data: [{ item_id: ITEM_ID, product_id: PRODUCT_ID }], error: null });
    mocks.createClient.mockResolvedValue({
      from: (table: string) => ({
        select: () => ({
          eq: () => ({ maybeSingle: table === "armory_items" ? mocks.privateMaybeSingle : mocks.publicMaybeSingle }),
        }),
      }),
      rpc: mocks.rpc,
    });
  });

  it("offers exact product options for a mapped display-only preview", async () => {
    const html = renderToStaticMarkup(await ArmoryItemPage({
      params: Promise.resolve({ id: ITEM_ID }),
      searchParams: Promise.resolve({}),
    }));

    expect(html).toContain(`href="/armory/apparel?product=${PRODUCT_ID}"`);
    expect(html).toContain("Choose options");
    expect(html).not.toContain("Coming soon · Not for sale");
  });

  it("leaves an unavailable detail display-only if link lookup fails", async () => {
    mocks.rpc.mockRejectedValue(new Error("synthetic RPC failure"));
    const html = renderToStaticMarkup(await ArmoryItemPage({
      params: Promise.resolve({ id: ITEM_ID }),
      searchParams: Promise.resolve({}),
    }));

    expect(html).toContain("Coming soon · Not for sale");
    expect(html).not.toContain("Choose options");
  });

  it("keeps the detail display-only until checkout environment gates are enabled", async () => {
    vi.stubEnv("PRINTFUL_APPAREL_CHECKOUT_ENABLED", "true");
    vi.stubEnv("PRINTFUL_APPAREL_FULFILLMENT_ENABLED", "false");
    const html = renderToStaticMarkup(await ArmoryItemPage({
      params: Promise.resolve({ id: ITEM_ID }),
      searchParams: Promise.resolve({}),
    }));

    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(html).toContain("Coming soon · Not for sale");
    expect(html).not.toContain("Choose options");
  });

  it("opens the waitlist form from the public legacy item card", async () => {
    const shorts = { ...item, id: SHORTS_ID, title: "Gym Shorts" };
    mocks.publicMaybeSingle.mockResolvedValue({ data: shorts, error: null });
    vi.stubEnv("PRINTFUL_APPAREL_CHECKOUT_ENABLED", "false");

    const html = renderToStaticMarkup(await ArmoryItemPage({
      params: Promise.resolve({ id: SHORTS_ID }),
      searchParams: Promise.resolve({ waitlist: "1" }),
    }));

    expect(html).toContain(`data-item-id="${SHORTS_ID}"`);
    expect(html).toContain('data-open="true"');
    expect(html).toContain("Join the Waitlist form");
    expect(html).not.toContain("Coming soon · Not for sale");
  });

  it("requires the current public projection before showing waitlist to a signed-in owner", async () => {
    const shorts = { ...item, id: SHORTS_ID, title: "Gym Shorts", coach: { id: "33333333-3333-4333-8333-333333333333", display_name: "GYMX2", role: "admin" } };
    mocks.getCurrentAccount.mockResolvedValue({ profile: { id: shorts.coach_id, role: "admin" } });
    mocks.privateMaybeSingle.mockResolvedValue({ data: shorts, error: null });
    mocks.publicMaybeSingle.mockResolvedValue({ data: null, error: null });
    vi.stubEnv("PRINTFUL_APPAREL_CHECKOUT_ENABLED", "false");

    const html = renderToStaticMarkup(await ArmoryItemPage({
      params: Promise.resolve({ id: SHORTS_ID }),
      searchParams: Promise.resolve({ waitlist: "1" }),
    }));

    expect(html).not.toContain("Join the Waitlist form");
    expect(html).toContain("Coming soon · Not for sale");
  });

  it("hides a restricted item URL from a Basic member even if a query returns the row", async () => {
    const restricted = { ...item, category: "partners", title: "Private partner listing" };
    mocks.getCurrentAccount.mockResolvedValue({ profile: { id: "basic-id", role: "member" } });
    mocks.getPlatformEntitlement.mockResolvedValue({ ok: true, entitlement: { tier: "regular" } });
    mocks.privateMaybeSingle.mockResolvedValue({ data: null, error: null });
    mocks.publicMaybeSingle.mockResolvedValue({ data: restricted, error: null });

    await expect(ArmoryItemPage({
      params: Promise.resolve({ id: ITEM_ID }),
      searchParams: Promise.resolve({}),
    })).rejects.toThrow("notFound");
  });

  it("allows Premium members to open restricted item URLs", async () => {
    const restricted = { ...item, category: "peptides", title: "Premium peptide listing" };
    mocks.getCurrentAccount.mockResolvedValue({ profile: { id: "premium-id", role: "member" } });
    mocks.getPlatformEntitlement.mockResolvedValue({ ok: true, entitlement: { tier: "premium" } });
    mocks.privateMaybeSingle.mockResolvedValue({ data: restricted, error: null });

    const html = renderToStaticMarkup(await ArmoryItemPage({
      params: Promise.resolve({ id: ITEM_ID }),
      searchParams: Promise.resolve({}),
    }));

    expect(html).toContain("Premium peptide listing");
  });

  it("allows a non-Premium coach to open a Premium-audience item in a restricted category", async () => {
    const restricted = {
      ...item,
      category: "doctor_network",
      required_membership_tier: "premium",
      title: "Coach-visible Doctor listing",
    };
    mocks.getCurrentAccount.mockResolvedValue({
      profile: { id: "coach-id", role: "coach", requested_professional_classification: "nutritionist" },
    });
    mocks.getPlatformEntitlement.mockResolvedValue({ ok: true, entitlement: null });
    mocks.privateMaybeSingle.mockResolvedValue({ data: restricted, error: null });

    const html = renderToStaticMarkup(await ArmoryItemPage({
      params: Promise.resolve({ id: ITEM_ID }),
      searchParams: Promise.resolve({}),
    }));

    expect(html).toContain("Coach-visible Doctor listing");
  });
});
