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
import type { SignupAccountType } from "@/lib/signup";
import { SignupForm } from "./signup-form";

function markup(
  locale: "en" | "es",
  props: {
    next?: string;
    initialAccountType?: SignupAccountType;
    startWithVerification?: boolean;
  } = {},
) {
  return renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <SignupForm {...props} />
    </I18nProvider>,
  );
}

function radioInput(html: string, value: string) {
  const inputs = html.match(/<input\b[^>]*>/g) ?? [];
  return inputs.find(
    (input) => input.includes('name="account_type"') && input.includes(`value="${value}"`),
  ) ?? "";
}

function visibleText(html: string) {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

describe("signup verification entry", () => {
  it("explains that account email verification is required before signup", () => {
    const html = markup("en", { next: "/membership" });

    expect(html).toContain("verify your email before you can sign in");
    expect(html).toContain("Already have a code? Verify email");
    expect(html).toContain('href="/signup?as=member&amp;verify=1&amp;next=%2Fmembership"');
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

  it("shows all four account choices and preselects the Nutritionist path", () => {
    const html = markup("en", { initialAccountType: "nutritionist", next: "/profile" });

    expect(html).toContain("How would you like to use GYMX2?");
    expect(html).toContain('name="account_type" value="member"');
    expect(html).toContain('name="account_type" value="coach"');
    const nutritionistRadio = radioInput(html, "nutritionist");
    expect(nutritionistRadio).toContain('name="account_type"');
    expect(nutritionistRadio).toContain('value="nutritionist"');
    expect(nutritionistRadio).toContain('checked=""');
    expect(html).toContain('name="account_type" value="coach_nutritionist"');
    expect(html).toContain('name="requested_professional_region"');
    expect(html).toContain('required=""');
    expect(html).toContain("does not claim or grant a professional license");
    expect(html).toContain('href="/signup?as=nutritionist&amp;verify=1&amp;next=%2Fprofile"');
  });

  it("shows the member default without requiring a professional state", () => {
    const html = markup("en");

    const memberRadio = radioInput(html, "member");
    expect(memberRadio).toContain('name="account_type"');
    expect(memberRadio).toContain('value="member"');
    expect(memberRadio).toContain('checked=""');
    expect(html).not.toContain('name="requested_professional_region"');
  });

  it("shows the configured Member and professional monthly prices before account creation in English", () => {
    const text = visibleText(markup("en"));

    expect(text).toContain("Member $8.00 / month");
    expect(text).not.toContain("Basic $8.00 / month");
    expect(text).not.toContain("Premium $24.95 / month");
    expect(text).toContain("$40.00 / month");
    expect(text).toContain("$50.00 / month");
    expect(text).toContain("Total $75.00 / month");
    expect(text).toContain("GYMX2 will not send the verification email until the first payment is confirmed.");
    expect(text.indexOf("Total $75.00 / month")).toBeLessThan(
      text.indexOf("Continue to secure checkout"),
    );
  });

  it("localizes the configured Member and professional monthly prices in Spanish", () => {
    const text = visibleText(markup("es"));

    expect(text).toContain("Miembro $8.00 / mes");
    expect(text).not.toContain("Básico $8.00 / mes");
    expect(text).not.toContain("Premium $24.95 / mes");
    expect(text).toContain("$40.00 / mes");
    expect(text).toContain("$50.00 / mes");
    expect(text).toContain("Total $75.00 / mes");
    expect(text).toContain("GYMX2 no enviará el correo de verificación hasta confirmar el primer pago.");
  });

  it("explains the Nutritionist request in Spanish", () => {
    const html = markup("es", { initialAccountType: "coach_nutritionist" });

    expect(html).toContain("Coach + Nutricionista");
    expect(html).toContain("Estado de EE. UU. donde esperas ejercer");
    expect(html).toContain("no afirma ni concede una licencia profesional");
  });
});
