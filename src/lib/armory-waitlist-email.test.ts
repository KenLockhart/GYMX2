import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import {
  ARMORY_WAITLIST_ITEM_IDS,
  buildFrozenArmoryWaitlistEmail,
  canonicalArmoryWaitlistSiteUrl,
  escapeArmoryWaitlistHtml,
  isArmoryWaitlistEmailDispatchEnabled,
  sendFrozenArmoryWaitlistEmail,
} from "./armory-waitlist-email";

const REQUEST_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ITEM_ID = ARMORY_WAITLIST_ITEM_IDS[0];
const PRODUCT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const MESSAGE_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Armory waitlist email payload", () => {
  it("freezes one item-specific, escaped message with the exact mapped product URL", () => {
    const email = buildFrozenArmoryWaitlistEmail({
      requestId: REQUEST_ID, itemId: ITEM_ID, productId: PRODUCT_ID,
      recipientEmail: "buyer@example.test", itemTitle: "<Shorts & shirt>", siteUrl: "https://gymx2.com",
    });
    expect(email).not.toBeNull();
    const expectedUrl = "https://gymx2.com/armory/apparel?product=" + PRODUCT_ID;
    expect(email?.purchaseUrl).toBe(expectedUrl);
    expect(email?.idempotencyKey).toBe("armory-waitlist-available/" + REQUEST_ID);
    const body = JSON.parse(email!.body) as { from: string; to: string[]; subject: string; html: string; text: string };
    expect(body.from).toBe("GYMX2 <no-reply@gymx2.com>");
    expect(body.to).toEqual(["buyer@example.test"]);
    expect(body.subject).toBe("Now available: <Shorts & shirt> | GYMX2");
    expect(body.html).toContain("&lt;Shorts &amp; shirt&gt;");
    expect(body.text).toContain(expectedUrl);
    expect(body.html).toContain(expectedUrl);
    expect(body.html).not.toContain("<Shorts");
    expect(email?.body).toBe(buildFrozenArmoryWaitlistEmail({
      requestId: REQUEST_ID, itemId: ITEM_ID, productId: PRODUCT_ID,
      recipientEmail: "buyer@example.test", itemTitle: "<Shorts & shirt>", siteUrl: "https://gymx2.com",
    })?.body);
    expect(escapeArmoryWaitlistHtml("\"'&<>")).toBe("&quot;&#39;&amp;&lt;&gt;");
  });

  it("rejects foreign site URLs, unsupported items, and malformed identifiers", () => {
    expect(canonicalArmoryWaitlistSiteUrl("http://gymx2.com")).toBeNull();
    expect(canonicalArmoryWaitlistSiteUrl("https://evil.example")).toBeNull();
    expect(canonicalArmoryWaitlistSiteUrl("https://gymx2.com/path")).toBeNull();
    expect(canonicalArmoryWaitlistSiteUrl("https://www.gymx2.com")).toBe("https://gymx2.com");
    expect(buildFrozenArmoryWaitlistEmail({
      requestId: REQUEST_ID, itemId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      productId: PRODUCT_ID, recipientEmail: "buyer@example.test", itemTitle: "Item", siteUrl: "https://gymx2.com",
    })).toBeNull();
  });

  it("requires production, explicit opt-in, live Stripe, both Printful gates, Resend and canonical site", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("WAITLIST_EMAILS_ENABLED", "true");
    vi.stubEnv("PRINTFUL_APPAREL_CHECKOUT_ENABLED", "true");
    vi.stubEnv("PRINTFUL_APPAREL_FULFILLMENT_ENABLED", "true");
    vi.stubEnv("RESEND_API_KEY", "re_synthetic");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_synthetic");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://gymx2.com");
    expect(isArmoryWaitlistEmailDispatchEnabled()).toBe(true);
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(isArmoryWaitlistEmailDispatchEnabled()).toBe(false);
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_synthetic");
    expect(isArmoryWaitlistEmailDispatchEnabled()).toBe(false);
    vi.stubEnv("STRIPE_SECRET_KEY", "unrecognized_live_key");
    expect(isArmoryWaitlistEmailDispatchEnabled()).toBe(false);
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_synthetic");
    vi.stubEnv("PRINTFUL_APPAREL_FULFILLMENT_ENABLED", "false");
    expect(isArmoryWaitlistEmailDispatchEnabled()).toBe(false);
  });
});

describe("frozen Resend sender", () => {
  it("posts exact frozen bytes with a stable key and rejects redirects", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_synthetic");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: MESSAGE_ID }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const body = '{"from":"GYMX2 <no-reply@gymx2.com>","to":["buyer@example.test"],"subject":"Fixed","html":"x","text":"x"}';
    const result = await sendFrozenArmoryWaitlistEmail(body, "armory-waitlist-available/" + REQUEST_ID);
    expect(result).toEqual({ outcome: "accepted", providerEmailId: MESSAGE_ID });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.body).toBe(body);
    expect(init.redirect).toBe("error");
    expect(new Headers(init.headers).get("idempotency-key")).toBe("armory-waitlist-available/" + REQUEST_ID);
  });

  it.each([
    [429, { outcome: "retryable_rejection", providerEmailId: null }],
    [409, { outcome: "retryable_rejection", providerEmailId: null }],
    [400, { outcome: "permanent_rejection", providerEmailId: null }],
    [503, { outcome: "ambiguous", providerEmailId: null }],
  ] as const)("classifies HTTP %s without reading or logging provider details", async (status, expected) => {
    vi.stubEnv("RESEND_API_KEY", "re_synthetic");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("synthetic provider body", { status })));
    expect(await sendFrozenArmoryWaitlistEmail("{}", "synthetic-key")).toEqual(expected);
  });

  it("treats malformed accepted receipts and network failures as ambiguous", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_synthetic");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "not-a-uuid" }), { status: 200 })));
    expect(await sendFrozenArmoryWaitlistEmail("{}", "stable-key")).toEqual({ outcome: "ambiguous", providerEmailId: null });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("synthetic failure")));
    expect(await sendFrozenArmoryWaitlistEmail("{}", "stable-key")).toEqual({ outcome: "ambiguous", providerEmailId: null });
  });
});
