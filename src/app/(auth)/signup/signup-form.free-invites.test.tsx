import { useReducer } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ validateInvite: vi.fn(), loadInviteSetup: vi.fn() }));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual, useReducer: vi.fn(actual.useReducer) };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/i18n/actions", () => ({ setLocale: vi.fn() }));
vi.mock("@/lib/signup", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/signup")>();
  return {
    ...original,
    SIGNUP_MONTHLY_PRICES: {
      ...original.SIGNUP_MONTHLY_PRICES,
      member: [
        { key: "basic", amountCents: 800 },
        { key: "premium", amountCents: 2495 },
      ],
    },
  };
});
vi.mock("../actions", () => ({
  resendSignupCode: vi.fn(),
  signUp: vi.fn(),
  loadFreeInviteSetupState: mocks.loadInviteSetup,
  validateFreeInviteCode: mocks.validateInvite,
  verifySignupEmail: vi.fn(),
}));
vi.mock("./member-checkout/actions", () => ({ resumeMemberCheckoutAction: vi.fn() }));

import { I18nProvider } from "@/i18n/client";
import type { SignupAccountType } from "@/lib/signup";
import {
  inviteCodeFromHash,
  inviteUiReducer,
  isCurrentInviteValidation,
  needsMemberBillingConsent,
  signupBaseMonthlyPriceCents,
  signupBlockedForInviteValidation,
  SignupForm,
} from "./signup-form";

function markup(locale: "en" | "es", initialAccountType?: SignupAccountType) {
  return renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <SignupForm initialAccountType={initialAccountType} />
    </I18nProvider>,
  );
}

function radioInput(html: string, value: string) {
  const inputs = html.match(/<input\b[^>]*>/g) ?? [];
  return inputs.find((input) => input.includes('name="account_type"') && input.includes(`value="${value}"`)) ?? "";
}

describe("free invite signup", () => {
  it("reads invite tokens from fragments rather than query strings", () => {
    expect(inviteCodeFromHash("#invite=ABC123XYZ")).toBe("ABC123XYZ");
    expect(inviteCodeFromHash("#invite=ABC%2B123&other=value")).toBe("ABC+123");
    expect(inviteCodeFromHash("#other=value")).toBeNull();
  });

  it("locks fields to a valid code and clears locked values after failed validation", () => {
    const validated = inviteUiReducer(
      { code: "INVITE12345", email: "locked@example.com", role: "coach", validation: null, error: "", pending: true, consent: false },
      { type: "validation_succeeded", code: "INVITE12345", validation: {
        ok: true,
        email: "locked@example.com",
        role: "coach",
        duration: 3,
        requiresCard: true,
      } },
    );
    expect(validated.email).toBe("locked@example.com");
    expect(validated.role).toBe("coach");

    const failed = inviteUiReducer(
      { ...validated, consent: true },
      { type: "validation_failed", error: "Invalid code", initialRole: "member" },
    );
    expect(failed.code).toBe("INVITE12345");
    expect(failed.email).toBe("");
    expect(failed.role).toBe("member");
    expect(failed.validation).toBeNull();
    expect(failed.consent).toBe(false);
  });

  it.each([true, false])("withholds paid plans and checkout until the code is verified (pending=%s)", (pending) => {
    vi.mocked(useReducer).mockReturnValueOnce([{
      code: "INVITE12345", email: "", role: "member", validation: null, pending,
      error: pending ? "" : "Invite verification is temporarily unavailable.", consent: false,
    }, vi.fn()]);
    const html = markup("en");
    expect(html).toContain("INVITE12345");
    if (!pending) expect(html).toContain("Invite verification is temporarily unavailable.");
    expect(html).not.toContain("$8.00");
    expect(html).not.toContain('name="membership_consent"');
    expect(html).not.toContain('name="password"');
    expect(html).not.toContain("Continue to secure checkout");
  });

  it("shows only the verified no-card Coach terms and account fields after a successful retry", () => {
    const validation = { ok: true, email: "coach@example.com", role: "coach", duration: 6, requiresCard: false };
    vi.mocked(useReducer).mockReturnValueOnce([{
      code: "INVITE12345", email: validation.email, role: validation.role, validation,
      pending: false, error: "", consent: false,
    }, vi.fn()]);
    const html = markup("en");
    expect(html).toContain("No card required. No automatic charges.");
    expect(html).toContain("Your six free months begin when you verify your email address.");
    expect(html).toContain('name="password"');
    expect(html).toContain('name="invite_code"');
    expect(html).toContain('name="account_type" value="coach"');
    expect(html).not.toContain("$8.00");
    expect(html).not.toContain('name="membership_consent"');
    expect(html).not.toContain("Continue to secure checkout");
  });

  it("ignores delayed results once the invite input changes", () => {
    expect(isCurrentInviteValidation(1, 2, "FIRST12345", "SECOND12345")).toBe(false);
    expect(isCurrentInviteValidation(2, 2, "SECOND12345", "SECOND12345")).toBe(true);
  });

  it("blocks submission until an entered invitation is validated", () => {
    expect(signupBlockedForInviteValidation({ code: "BAD-CODE", isValidated: false, isPending: false, hasCheckoutReturn: false })).toBe(true);
    expect(signupBlockedForInviteValidation({ code: "BAD-CODE", isValidated: false, isPending: true, hasCheckoutReturn: false })).toBe(true);
    expect(signupBlockedForInviteValidation({ code: "INVITE12345", isValidated: true, isPending: false, hasCheckoutReturn: true })).toBe(false);
    expect(signupBlockedForInviteValidation({ code: "", isValidated: false, isPending: false, hasCheckoutReturn: false })).toBe(false);
  });
});

describe("paid Member signup", () => {
  it("uses the configured regular plan instead of the legacy basic and premium catalog", () => {
    const html = markup("en");
    const memberInput = radioInput(html, "member");
    const memberInputIndex = html.indexOf(memberInput);
    const memberChoiceStart = html.lastIndexOf("<label", memberInputIndex);
    const memberChoiceEnd = html.indexOf("</label>", memberInputIndex);
    const memberChoice = html.slice(memberChoiceStart, memberChoiceEnd + "</label>".length);

    expect(needsMemberBillingConsent("member", false)).toBe(true);
    expect(needsMemberBillingConsent("member", true)).toBe(false);
    expect(needsMemberBillingConsent("coach", false)).toBe(false);
    expect(signupBaseMonthlyPriceCents("member")).toBe(800);
    expect(memberChoice).toContain("$8.00");
    expect(memberChoice).not.toContain("$24.95");
    expect(memberChoice).not.toContain("Premium");
    expect(html).toContain('name="membership_consent"');
    expect(html).toContain("I authorize an initial GYMX2 Member charge of $8.00 at checkout");
  });
});
