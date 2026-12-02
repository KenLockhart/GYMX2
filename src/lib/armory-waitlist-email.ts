import "server-only";

import { isEmailConfigured } from "@/lib/email";
import { isStripeConfigured, isStripeTestMode } from "@/lib/stripe";

export const ARMORY_WAITLIST_FROM = "GYMX2 <no-reply@gymx2.com>";
export const ARMORY_WAITLIST_RETRY_KEY_PREFIX = "armory-waitlist-available/";

export type FrozenArmoryWaitlistEmail = {
  body: string;
  purchaseUrl: string;
  idempotencyKey: string;
};

export type ArmoryWaitlistDeliveryResult = {
  outcome: "accepted" | "retryable_rejection" | "ambiguous" | "permanent_rejection";
  providerEmailId: string | null;
};

export const ARMORY_WAITLIST_ITEM_IDS = [
  "c40fc99b-48b9-4cce-8541-4cc253195a7b",
  "380965b4-ad9f-46c9-a93a-5f73ac3638e7",
] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isArmoryWaitlistItemId(value: unknown): value is (typeof ARMORY_WAITLIST_ITEM_IDS)[number] {
  return typeof value === "string" &&
    ARMORY_WAITLIST_ITEM_IDS.some((itemId) => itemId === value.toLowerCase());
}

export function canonicalArmoryWaitlistSiteUrl(value: string | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      !["gymx2.com", "www.gymx2.com"].includes(url.hostname.toLowerCase()) ||
      url.username || url.password || url.port ||
      (url.pathname !== "/" && url.pathname !== "") ||
      url.search || url.hash
    ) return null;
    return "https://gymx2.com";
  } catch {
    return null;
  }
}

function cleanTitle(value: string) {
  return value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

export function escapeArmoryWaitlistHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildFrozenArmoryWaitlistEmail(input: {
  requestId: string;
  itemId: string;
  productId: string;
  recipientEmail: string;
  itemTitle: string;
  siteUrl: string | null;
}): FrozenArmoryWaitlistEmail | null {
  if (
    !UUID.test(input.requestId) ||
    !isArmoryWaitlistItemId(input.itemId) ||
    !UUID.test(input.productId) ||
    !EMAIL.test(input.recipientEmail) ||
    input.recipientEmail.length > 254 ||
    !input.siteUrl
  ) return null;

  const siteUrl = canonicalArmoryWaitlistSiteUrl(input.siteUrl);
  const title = cleanTitle(input.itemTitle);
  if (!siteUrl || !title) return null;

  const purchaseUrl = new URL("/armory/apparel", siteUrl);
  purchaseUrl.searchParams.set("product", input.productId.toLowerCase());
  const url = purchaseUrl.toString();
  const escapedTitle = escapeArmoryWaitlistHtml(title);
  const escapedUrl = escapeArmoryWaitlistHtml(url);
  const subject = `Now available: ${title} | GYMX2`;
  const text = `The GYMX2 item you asked about is now available: ${title}.

Shop the item: ${url}

You’re receiving this email because you asked to be notified about this item.
`;
  const html = `<!doctype html><html><body><main>
<h1>${escapedTitle} is available</h1>
<p>The GYMX2 item you asked about is now available.</p>
<p><a href="${escapedUrl}">Shop ${escapedTitle}</a></p>
<p>You’re receiving this email because you asked to be notified about this item.</p>
</main></body></html>`;

  const body = JSON.stringify({
    from: ARMORY_WAITLIST_FROM,
    to: [input.recipientEmail.toLowerCase()],
    subject,
    html,
    text,
  });

  return {
    body,
    purchaseUrl: url,
    idempotencyKey: `${ARMORY_WAITLIST_RETRY_KEY_PREFIX}${input.requestId.toLowerCase()}`,
  };
}

export function isArmoryWaitlistEmailDispatchEnabled() {
  const stripeSecret = process.env.STRIPE_SECRET_KEY ?? "";
  return process.env.VERCEL_ENV === "production" &&
    process.env.WAITLIST_EMAILS_ENABLED === "true" &&
    process.env.PRINTFUL_APPAREL_CHECKOUT_ENABLED === "true" &&
    process.env.PRINTFUL_APPAREL_FULFILLMENT_ENABLED === "true" &&
    isEmailConfigured() &&
    isStripeConfigured() &&
    /^(sk|rk)_live_/.test(stripeSecret) &&
    !isStripeTestMode() &&
    canonicalArmoryWaitlistSiteUrl(process.env.NEXT_PUBLIC_SITE_URL) !== null;
}

export async function sendFrozenArmoryWaitlistEmail(
  providerBody: string,
  idempotencyKey: string,
): Promise<ArmoryWaitlistDeliveryResult> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey || !providerBody || providerBody.length > 50_000 ||
    idempotencyKey.length < 1 || idempotencyKey.length > 256 ||
    /[\r\n]/.test(idempotencyKey)) {
    return { outcome: "permanent_rejection", providerEmailId: null };
  }

  let response: Response;
  try {
    response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: providerBody,
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
    });
  } catch {
    return { outcome: "ambiguous", providerEmailId: null };
  }

  if (response.status === 429 || response.status === 409) return { outcome: "retryable_rejection", providerEmailId: null };
  if (response.status >= 500) return { outcome: "ambiguous", providerEmailId: null };
  if (!response.ok) return { outcome: "permanent_rejection", providerEmailId: null };

  try {
    const result: unknown = await response.json();
    const providerEmailId = result && typeof result === "object" &&
      "id" in result && typeof result.id === "string" && UUID.test(result.id)
      ? result.id
      : null;
    return providerEmailId
      ? { outcome: "accepted", providerEmailId }
      : { outcome: "ambiguous", providerEmailId: null };
  } catch {
    return { outcome: "ambiguous", providerEmailId: null };
  }
}
