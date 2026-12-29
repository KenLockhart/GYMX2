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

export function shareUrl(origin: string, token: string) {
  const url = new URL(origin);
  if (url.protocol !== "https:" && url.hostname !== "localhost") throw new Error("Invalid sharing origin");
  return new URL("/s/" + token, url.origin).href;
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
