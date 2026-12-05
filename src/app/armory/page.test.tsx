import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  getCurrentAccount: vi.fn(),
  getPlatformEntitlement: vi.fn(),
  rpc: vi.fn(),
  catalogQuery: vi.fn(),
  catalogRows: [] as unknown[],
  publicProjectionRows: [] as unknown[],
  fromCall: 0,
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode; [key: string]: unknown }) =>
    createElement("a", { href, ...props }, children),
}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("notFound"); } }));
vi.mock("@/components/armory-public-header", () => ({ ArmoryPublicHeader: () => createElement("header", null, "Armory") }));
vi.mock("@/lib/auth", () => ({ getCurrentAccount: mocks.getCurrentAccount }));
vi.mock("@/lib/platform-membership-server", () => ({ getPlatformEntitlement: mocks.getPlatformEntitlement }));
vi.mock("@/lib/supabase/env", () => ({ getSupabaseEnv: () => ({ url: "https://supabase.example" }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/i18n/server", () => ({ getTr: async () => (value: string) => value }));
vi.mock("@/i18n/t", () => ({ T: ({ children }: { children: React.ReactNode }) => children }));

import PublicArmoryPage from "./page";

const ITEM_ID = "11111111-1111-4111-8111-111111111111";
const PRODUCT_ID = "22222222-2222-4222-8222-222222222222";

function queryResult(data: unknown) {
  const query = {
    select: vi.fn(() => query),
    order: vi.fn(() => query),
    limit: vi.fn(() => query),
    eq: vi.fn(() => query),
    in: vi.fn(() => query),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data, error: null }).then(resolve),
  };
  return query;
}

describe("Armory Printful sale-link cards", () => {
  afterEach(() => vi.unstubAllEnvs());

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.fromCall = 0;
    mocks.catalogRows = [{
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
    }];
    mocks.publicProjectionRows = [];
    vi.stubEnv("PRINTFUL_APPAREL_CHECKOUT_ENABLED", "true");
    vi.stubEnv("PRINTFUL_APPAREL_FULFILLMENT_ENABLED", "true");
    mocks.getCurrentAccount.mockResolvedValue(null);
    mocks.getPlatformEntitlement.mockResolvedValue({ ok: false, entitlement: null });
    mocks.catalogQuery.mockImplementation(() => {
      const rows = mocks.fromCall++ === 0 ? mocks.catalogRows : mocks.publicProjectionRows;
      return queryResult(rows);
    });
    mocks.rpc.mockResolvedValue({ data: [{ item_id: ITEM_ID, product_id: PRODUCT_ID }], error: null });
    mocks.createClient.mockResolvedValue({
      from: mocks.catalogQuery,
      rpc: mocks.rpc,
    });
  });

  it("routes an approved preview card to its exact apparel product", async () => {
    const html = renderToStaticMarkup(await PublicArmoryPage({ searchParams: Promise.resolve({}) }));

    expect(html).toContain(`href="/armory/apparel?product=${PRODUCT_ID}"`);
    expect(html).toContain("Choose options");
    expect(html).not.toContain("Coming soon · Not for sale");
  });

  it("keeps an unmapped preview as display-only when link lookup fails", async () => {
    mocks.rpc.mockRejectedValue(new Error("synthetic RPC failure"));
    const html = renderToStaticMarkup(await PublicArmoryPage({ searchParams: Promise.resolve({}) }));

    expect(html).toContain(`href="/armory/${ITEM_ID}"`);
    expect(html).toContain("Coming soon · Not for sale");
    expect(html).not.toContain("Choose options");
  });

  it("keeps the preview display-only until checkout environment gates are enabled", async () => {
    vi.stubEnv("PRINTFUL_APPAREL_FULFILLMENT_ENABLED", "false");
    const html = renderToStaticMarkup(await PublicArmoryPage({ searchParams: Promise.resolve({}) }));

    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(html).toContain("Coming soon · Not for sale");
    expect(html).not.toContain("Choose options");
  });

  it("links the two approved public legacy items directly to an open waitlist form", async () => {
    const waitlistItemId = "c40fc99b-48b9-4cce-8541-4cc253195a7b";
    const row = {
      ...(mocks.catalogRows[0] as Record<string, unknown>),
      id: waitlistItemId,
      title: "Gym Shorts",
    };
    mocks.catalogRows = [row];
    mocks.publicProjectionRows = [{
      id: waitlistItemId,
      kind: "preview",
      category: "gear",
      required_membership_tier: "everyone",
    }];

    const html = renderToStaticMarkup(await PublicArmoryPage({ searchParams: Promise.resolve({}) }));

    expect(html).toContain(`href="/armory/${waitlistItemId}?waitlist=1"`);
    expect(html).toContain("Join the Waitlist");
    expect(html).not.toContain("Coming soon · Not for sale");
  });

  it("keeps the legacy item label unchanged when public projection is unavailable", async () => {
    const waitlistItemId = "c40fc99b-48b9-4cce-8541-4cc253195a7b";
    mocks.catalogRows = [{
      ...(mocks.catalogRows[0] as Record<string, unknown>),
      id: waitlistItemId,
      title: "Gym Shorts",
    }];

    const html = renderToStaticMarkup(await PublicArmoryPage({ searchParams: Promise.resolve({}) }));

    expect(html).toContain(`href="/armory/${waitlistItemId}"`);
    expect(html).toContain("Coming soon · Not for sale");
    expect(html).not.toContain("Join the Waitlist");
  });

  it("labels coach authoring as adding an e-book while preserving the admin label", async () => {
    mocks.getCurrentAccount.mockResolvedValue({
      profile: { id: "coach-id", role: "coach" },
    });
    const coachHtml = renderToStaticMarkup(
      await PublicArmoryPage({ searchParams: Promise.resolve({}) }),
    );
    expect(coachHtml).toContain("Add an E-Book");
    expect(coachHtml).not.toContain("Add an item");

    mocks.getCurrentAccount.mockResolvedValue({
      profile: { id: "admin-id", role: "admin" },
    });
    const adminHtml = renderToStaticMarkup(
      await PublicArmoryPage({ searchParams: Promise.resolve({}) }),
    );
    expect(adminHtml).toContain("Add an item");
    expect(adminHtml).not.toContain("Add an E-Book");
  });

  it("hides the three restricted category tabs from guests while leaving Supplements unchanged", async () => {
    const html = renderToStaticMarkup(await PublicArmoryPage({ searchParams: Promise.resolve({}) }));

    expect(html).toContain('href="/armory?category=supplements"');
    expect(html).not.toContain('href="/armory?category=peptides"');
    expect(html).not.toContain('href="/armory?category=doctor_network"');
    expect(html).not.toContain('href="/armory?category=partners"');
  });

  it("hides restricted rows from Basic members even if the query returns them", async () => {
    mocks.getCurrentAccount.mockResolvedValue({ profile: { id: "basic-id", role: "member" } });
    mocks.getPlatformEntitlement.mockResolvedValue({ ok: true, entitlement: { tier: "regular" } });
    mocks.catalogRows = [
      { ...(mocks.catalogRows[0] as Record<string, unknown>), category: "partners", title: "Restricted partner", image_path: "restricted/restricted-partner.png" },
      { ...(mocks.catalogRows[0] as Record<string, unknown>), category: "supplements", title: "Existing Supplements" },
    ];

    const html = renderToStaticMarkup(await PublicArmoryPage({ searchParams: Promise.resolve({}) }));

    expect(html).toContain("Existing Supplements");
    expect(html).not.toContain("Restricted partner");
    expect(html).not.toContain("restricted/restricted-partner.png");
    expect(html).not.toContain('href="/armory?category=partners"');
  });

  it("does not render a restricted category for Basic direct category URLs", async () => {
    mocks.getCurrentAccount.mockResolvedValue({ profile: { id: "basic-id", role: "member" } });
    mocks.getPlatformEntitlement.mockResolvedValue({ ok: true, entitlement: { tier: "regular" } });

    await expect(PublicArmoryPage({
      searchParams: Promise.resolve({ category: "peptides" }),
    })).rejects.toThrow("notFound");
  });

  it("shows restricted category tabs to Premium members, coaches, and admins", async () => {
    mocks.getCurrentAccount.mockResolvedValue({ profile: { id: "premium-id", role: "member" } });
    mocks.getPlatformEntitlement.mockResolvedValue({ ok: true, entitlement: { tier: "premium" } });
    const premiumHtml = renderToStaticMarkup(await PublicArmoryPage({ searchParams: Promise.resolve({}) }));
    expect(premiumHtml).toContain('href="/armory?category=peptides"');
    expect(premiumHtml).toContain('href="/armory?category=doctor_network"');
    expect(premiumHtml).toContain('href="/armory?category=partners"');

    mocks.getCurrentAccount.mockResolvedValue({
      profile: { id: "coach-id", role: "coach", requested_professional_classification: "fitness_trainer" },
    });
    const coachHtml = renderToStaticMarkup(await PublicArmoryPage({ searchParams: Promise.resolve({}) }));
    expect(coachHtml).toContain('href="/armory?category=doctor_network"');

    mocks.getCurrentAccount.mockResolvedValue({
      profile: { id: "nutritionist-id", role: "coach", requested_professional_classification: "nutritionist" },
    });
    const nutritionistHtml = renderToStaticMarkup(await PublicArmoryPage({ searchParams: Promise.resolve({}) }));
    expect(nutritionistHtml).toContain('href="/armory?category=peptides"');

    mocks.getCurrentAccount.mockResolvedValue({ profile: { id: "admin-id", role: "admin" } });
    const adminHtml = renderToStaticMarkup(await PublicArmoryPage({ searchParams: Promise.resolve({}) }));
    expect(adminHtml).toContain('href="/armory?category=partners"');
    expect(adminHtml).toContain('href="/armory?category=other"');
  });
});
