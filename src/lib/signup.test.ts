import { describe, expect, it } from "vitest";
import { platformPlan } from "@/lib/platform-memberships";
import { SIGNUP_ACCOUNT_TYPES, SIGNUP_MONTHLY_PRICES } from "@/lib/signup";

describe("signup monthly price display", () => {
  it("sources Member amounts from the current Regular and Premium plans", () => {
    expect(SIGNUP_MONTHLY_PRICES.member).toEqual([
      { key: "basic", amountCents: platformPlan("regular").priceCents },
      { key: "premium", amountCents: platformPlan("premium").priceCents },
    ]);
  });

  it("keeps professional display amounts in the shared signup config", () => {
    expect(SIGNUP_MONTHLY_PRICES.coach).toEqual([
      { key: "coach", amountCents: 4000 },
    ]);
    expect(SIGNUP_MONTHLY_PRICES.nutritionist).toEqual([
      { key: "nutritionist", amountCents: 5000 },
    ]);
    expect(SIGNUP_MONTHLY_PRICES.coach_nutritionist).toEqual([
      { key: "combined", amountCents: 7500, total: true },
    ]);
  });

  it("covers each existing signup radio value exactly once", () => {
    expect(Object.keys(SIGNUP_MONTHLY_PRICES).sort()).toEqual(
      [...SIGNUP_ACCOUNT_TYPES].sort(),
    );
  });
});
