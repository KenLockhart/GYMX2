import { expect, it } from "vitest";
import { canOpenWorkspace, parseAccess } from "./registration-access";

it("opens the workspace only for an authorized retry, keeping raw Stripe states out", () => {
  expect(canOpenWorkspace(parseAccess({ state: "retry", plan: "regular" })?.state)).toBe(true);
  for (const state of ["past_due", "pending", "unpaid", "verify", "closed", null]) {
    expect(canOpenWorkspace(parseAccess({ state, plan: "regular" })?.state)).toBe(false);
  }
  expect(parseAccess({ state: "retry", plan: "unknown" })).toBeNull();
});
