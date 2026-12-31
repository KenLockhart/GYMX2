export const sharingChannels = {
  facebook: "Facebook", instagram: "Instagram", tiktok: "TikTok", x: "X",
  linkedin: "LinkedIn", threads: "Threads", whatsapp: "WhatsApp", telegram: "Telegram",
  pinterest: "Pinterest", snapchat: "Snapchat", email: "Email", sms: "SMS",
  native: "Native device sharing", copy_link: "Copy link",
} as const;
export type SharingChannel = keyof typeof sharingChannels;
export const sharingMethods = {
  quick_share: "Quick Share", copy_message_share: "Copy Message & Share",
  native_share: "Device share", copy_link: "Copy link",
} as const;
export type SharingMethod = keyof typeof sharingMethods;

// Public links keep the full 128-bit receipt identifier without the visual
// overhead of a dashed UUID. Both formats resolve to the same immutable row.
const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COMPACT_TOKEN = /^[a-zA-Z0-9_-]{22}$/;
export const sharingPreview = {
  path: "/share-media/gymx2-community-v1.jpg",
  width: 1200,
  height: 630,
  alt: "GYMX2: Fitness. Nutrition. Progress. A coach supports an athlete during training.",
} as const;

export function compactShareToken(uuid: string) {
  if (!UUID_TEXT.test(uuid)) throw new Error("Invalid sharing token");
  const bytes = uuid.replaceAll("-", "").match(/.{2}/g)!;
  const binary = String.fromCharCode(...bytes.map(byte => Number.parseInt(byte, 16)));
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function expandShareToken(token: string): string | null {
  if (UUID_TEXT.test(token)) return token.toLowerCase();
  if (!COMPACT_TOKEN.test(token)) return null;
  try {
    const binary = atob(token.replaceAll("-", "+").replaceAll("_", "/") + "==");
    if (binary.length !== 16) return null;
    const h = Array.from(binary, char => char.charCodeAt(0).toString(16).padStart(2, "0")).join("");
    const uuid = [h.slice(0,8), h.slice(8,12), h.slice(12,16), h.slice(16,20), h.slice(20)].join("-");
    // Reject alternate encodings, including nonzero trailing padding bits.
    return compactShareToken(uuid) === token ? uuid : null;
  } catch { return null; }
}

export function shareUrl(origin: string, token: string) {
  const url = new URL(origin);
  if (url.protocol !== "https:" && url.hostname !== "localhost") throw new Error("Invalid sharing origin");
  const uuid = expandShareToken(token);
  if (!uuid) throw new Error("Invalid sharing token");
  return new URL("/s/" + compactShareToken(uuid), url.origin).href;
}
export function composeText(caption: string, disclosure: string, link: string) {
  return [disclosure, caption.trim(), link].filter(Boolean).join("\n\n");
}
export function publicDestination(path: unknown) {
  return path === "/" || path === "/signup" || path === "/armory" ? path : null;
}
export function sharingComposer(input: { channel: SharingChannel; method: SharingMethod; link: string; caption: string; disclosure: string; facebookAppId?: string }) {
  const { channel, method, link, caption, disclosure, facebookAppId } = input;
  const message = method === "quick_share" || method === "copy_link" ? link : composeText(caption, disclosure, link);
  const encoded = encodeURIComponent(message);
  const hasFacebookApp = Boolean(facebookAppId && /^\d+$/.test(facebookAppId));
  // A long URI can be rejected by the browser or platform. Do not truncate a disclosure.
  const long = encoded.length > 1800;
  const manualHome = (href: string) => ({href,manual:true});
  if (long) {
    if (channel === "whatsapp") return manualHome("https://web.whatsapp.com/");
    if (channel === "telegram") return manualHome("https://web.telegram.org/");
    if (channel === "x") return manualHome("https://x.com/");
    if (channel === "email" || channel === "sms") return {href:null,manual:true};
  }
  switch (channel) {
    case "whatsapp": return { href: "https://wa.me/?text=" + encoded, manual: false };
    case "telegram": return { href: "https://t.me/share/url?url=" + encodeURIComponent(link) +
      "&text=" + encodeURIComponent(method === "quick_share" ? "" : [disclosure, caption].filter(Boolean).join("\n\n")), manual: false };
    case "email": return { href: "mailto:?subject=" + encodeURIComponent("Discover GYMX2") + "&body=" + encoded, manual: false };
    case "sms": return { href: "sms:?body=" + encoded, manual: false };
    case "facebook":
      return { href: hasFacebookApp
        ? "https://www.facebook.com/dialog/share?app_id=" + facebookAppId + "&display=page&href=" + encodeURIComponent(link) +
          "&redirect_uri=" + encodeURIComponent(new URL("/social-sharing", link).href)
        : "https://www.facebook.com/", manual: !hasFacebookApp || method !== "quick_share" };
    // Not all platforms offer a public personal-post composer with prefilled text.
    // These explicit manual fallbacks never claim to publish or prefill a post.
    case "x": {
      const text = method === "quick_share" || method === "copy_link" ? "" : [disclosure,caption].filter(Boolean).join("\n\n");
      // Conservative Unicode allowance; longer messages stay intact for manual copying.
      if ([...text].length > 125) return manualHome("https://x.com/");
      return { href: "https://twitter.com/intent/tweet?text=" + encodeURIComponent(text) + "&url=" + encodeURIComponent(link), manual: false };
    }
    case "linkedin": return { href: "https://www.linkedin.com/", manual: true };
    case "instagram": return { href: "https://www.instagram.com/", manual: true };
    case "tiktok": return { href: "https://www.tiktok.com/", manual: true };
    case "threads": return { href: "https://www.threads.com/", manual: true };
    case "pinterest": return { href: "https://www.pinterest.com/", manual: true };
    case "snapchat": return { href: "https://www.snapchat.com/", manual: true };
    default: return { href: null, manual: true };
  }
}
