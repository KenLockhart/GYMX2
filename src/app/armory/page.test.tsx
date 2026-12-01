import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  getCurrentAccount: vi.fn(),
  rpc: vi.fn(),
  catalogQuery: vi.fn(),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode; [key: string]: unknown }) =>
    createElement("a", { href, ...props }, children),
}));
vi.mock("@/components/armory-public-header", () => ({ ArmoryPublicHeader: () => createElement("header", null, "Armory") }));
vi.mock("@/lib/auth", () => ({ getCurrentAccount: mocks.getCurrentAccount }));
vi.mock("@/lib/platform-membership-server", () => ({ getPlatformEntitlement: vi.fn() }));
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
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data, error: null }).then(resolve),
  };
  return query;
}

describe("Armory Printful sale-link cards", () => {
  afterEach(() => vi.unstubAllEnvs());

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("PRINTFUL_APPAREL_CHECKOUT_ENABLED", "true");
    vi.stubEnv("PRINTFUL_APPAREL_FULFILLMENT_ENABLED", "true");
    mocks.getCurrentAccount.mockResolvedValue(null);
    mocks.catalogQuery.mockReturnValue(queryResult([{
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
    }]));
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
});
