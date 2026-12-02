import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/i18n/actions", () => ({ setLocale: vi.fn() }));
vi.mock("../actions", () => ({
  resendSignupCode: vi.fn(),
  signUp: vi.fn(),
  verifySignupEmail: vi.fn(),
}));

import { I18nProvider } from "@/i18n/client";
import { SignupForm } from "./signup-form";

function markup(locale: "en" | "es", props: { next?: string; startWithVerification?: boolean } = {}) {
  return renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <SignupForm {...props} />
    </I18nProvider>,
  );
}

describe("signup verification entry", () => {
  it("explains that account email verification is required before signup", () => {
    const html = markup("en", { next: "/membership" });

    expect(html).toContain("verify your email before you can sign in");
    expect(html).toContain("Already have a code? Verify email");
    expect(html).toContain('href="/signup?verify=1&amp;next=%2Fmembership"');
    expect(html).toContain('autoComplete="email"');
    expect(html).not.toContain("Stripe");
  });

  it("lets someone with an issued code resume after refresh without an email or code in the URL", () => {
    const html = markup("en", { next: "/membership", startWithVerification: true });

    expect(html).toContain("Check your email");
    expect(html).toContain('name="email"');
    expect(html).toContain('name="token"');
    expect(html).toContain('inputMode="numeric"');
    expect(html).toContain('autoComplete="one-time-code"');
    expect(html).toContain('pattern="[0-9 ]{6,12}"');
    expect(html).toContain("Verify email");
    expect(html).toContain("confirmation link");
    expect(html).toContain("Resend verification code");
    expect(html).toContain('name="next" value="/membership"');
    expect(html).not.toMatch(/name="token"[^>]*value=/);
  });

  it("provides the same verification path in Spanish", () => {
    const html = markup("es", { startWithVerification: true });

    expect(html).toContain("Revisa tu correo");
    expect(html).toContain("Código de verificación");
    expect(html).toContain("Verificar correo");
    expect(html).toContain("Reenviar código de verificación");
  });
});
