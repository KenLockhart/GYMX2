import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/client";
import { isMemberCheckoutSessionId } from "@/lib/member-checkout-url";
import { MemberCheckoutReturn } from "./member-checkout-return";

vi.mock("@/app/(auth)/actions", () => ({ finishMemberRegistration: vi.fn() }));
vi.mock("./actions", () => ({ resumeMemberCheckoutAction: vi.fn() }));

function markup(checkout: "complete" | "cancelled" | "invalid", sessionId: string | null) {
  return renderToStaticMarkup(
    <I18nProvider locale="en">
      <MemberCheckoutReturn checkout={checkout} sessionId={sessionId} />
    </I18nProvider>,
  );
}

describe("pre-verification Member checkout return", () => {
  it("accepts only Stripe checkout session identifiers", () => {
    expect(isMemberCheckoutSessionId("cs_test_12345678")).toBe(true);
    expect(isMemberCheckoutSessionId("https://attacker.example/")).toBe(false);
    expect(isMemberCheckoutSessionId(undefined)).toBe(false);
  });

  it("shows a same-browser resume path after checkout cancellation", () => {
    const html = markup("cancelled", null);
    expect(html).toContain("Checkout was not completed");
    expect(html).toContain("Resume checkout");
    expect(html).toContain("only be resumed in the browser where it was started");
    expect(html).not.toContain("verification code");
  });

  it("does not claim a payment or verification email before server confirmation", () => {
    const html = markup("complete", "cs_test_12345678");
    expect(html).toContain("Confirming your payment");
    expect(html).not.toContain("We sent a verification code");
    expect(html).not.toContain("member@example.com");
  });
});
