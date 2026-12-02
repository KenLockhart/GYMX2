import { describe, expect, it } from "vitest";
import {
  containsExternalProgramPaymentRequest,
  parseProgramPriceCents,
} from "./program-policy";

describe("paid program policy helpers", () => {
  it.each([
    ["10", 1000],
    ["10.0", 1000],
    ["10.01", 1001],
    ["999999.99", 99_999_999],
  ])("parses the supported USD amount %s", (value, expected) => {
    expect(parseProgramPriceCents(value)).toBe(expected);
  });

  it.each(["9.99", "1000000", "10.001", "1e3", "-10", "", "10,00"])(
    "rejects invalid or unsupported amount %s",
    (value) => expect(parseProgramPriceCents(value)).toBeNull(),
  );

  it.each([
    "Pay me directly on Venmo",
    "Use https://buy.stripe.com/example",
    "Send payment off-platform",
  ])("detects an external payment request: %s", (value) => {
    expect(containsExternalProgramPaymentRequest(value)).toBe(true);
  });

  it.each([
    "Read this article at https://example.com/technique",
    "Pay attention to your form during the squat.",
    "Use the Stripe API documentation to understand recurring billing.",
  ])("keeps ordinary instructional text: %s", (value) => {
    expect(containsExternalProgramPaymentRequest(value)).toBe(false);
  });
});
