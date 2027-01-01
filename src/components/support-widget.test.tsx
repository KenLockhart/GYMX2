import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/client";
import { messages } from "@/i18n/messages";
import { SupportWidget, isSupportClose, supportFrameState } from "./support-widget";

describe("embedded support", () => {
  it.each(["en", "es"] as const)("mounts the %s frame before its named POST and keeps a separate tab action", (locale) => {
    const t = messages[locale].help;
    const html = renderToStaticMarkup(
      <I18nProvider locale={locale}>
        <SupportWidget id="chat" wide={locale === "en"} onDismiss={vi.fn()} />
      </I18nProvider>,
    );
    const frame = html.match(/<iframe[^>]*>/g);
    expect(frame).toHaveLength(1);
    expect(frame![0]).toContain('name="gymx2-support"');
    expect(frame![0]).toContain('title="' + t.widgetTitle + '"');
    expect(frame![0]).not.toMatch(/src=|srcdoc=/);
    expect(html).toContain(t.opening);
    expect(html).toContain(t.openInTab);
    expect(html).toContain(t.privacyNotice);
    expect(html).toContain('href="/privacy"');
    expect(html).toContain(t.privacyPolicy);
    const forms = html.match(/<form[^>]*>/g)!;
    expect(forms).toHaveLength(2);
    for (const form of forms) {
      expect(form).toContain('method="post"');
      expect(form).toContain('action="/support/open"');
    }
    const embedded = forms.find((form) => form.includes('target="gymx2-support"'))!;
    expect(embedded).toBeDefined();
    expect(embedded).not.toContain("rel=");
    expect(html.indexOf(embedded)).toBeGreaterThan(html.indexOf(frame![0]));
    expect(forms.find((form) => form.includes('target="_blank"'))).toContain('rel="noopener"');
    expect(html).not.toMatch(/SUPPORT_CHAT_|customer-support\.app|#pass=/);
  });

  it("only accepts a close request from this exact portal window and origin", () => {
    const source = {} as Window;
    const frame = { contentWindow: source } as HTMLIFrameElement;
    const event = { source, origin: "https://gymx2.customer-support.app", data: "gymx2-support:close" } as MessageEvent;
    expect(isSupportClose(event, frame)).toBe(true);
    expect(isSupportClose({ ...event, origin: "https://another.example" }, frame)).toBe(false);
    expect(isSupportClose({ ...event, source: {} as Window }, frame)).toBe(false);
    expect(isSupportClose({ ...event, data: "other" }, frame)).toBe(false);
    expect(isSupportClose(event, null)).toBe(false);
  });

  it("waits for a navigation away from the initial empty document", () => {
    const frame = { contentWindow: { location: { href: "about:blank" } } };
    expect(supportFrameState(frame as HTMLIFrameElement, true)).toBe("opening");
    expect(supportFrameState(frame as HTMLIFrameElement, false)).toBe("unavailable");
  });

  it("accepts the portal when the browser denies cross-origin location access", () => {
    const view = { get location(): Location { throw new DOMException("Cross-origin", "SecurityError"); } };
    expect(supportFrameState({ contentWindow: view } as HTMLIFrameElement, false)).toBe("ready");
  });

  it.each(["/help?issue=unavailable", "/login?next=/help", "/pending-payment?support=unavailable", "/"])(
    "rejects any readable redirect including %s", (path) => {
      const frame = { contentWindow: { location: { href: "https://gymx2.com" + path } } };
      expect(supportFrameState(frame as HTMLIFrameElement, true)).toBe("unavailable");
    },
  );
});
