import { describe, expect, it } from "vitest";
import { hasNutritionAuthoringAccess } from "./nutrition-authoring";

describe("hasNutritionAuthoringAccess", () => {
  it("requires a coach role and a true server capability result", () => {
    expect(hasNutritionAuthoringAccess("coach", true)).toBe(true);
    for (const role of ["admin", "member", "moderator", "trainer", ""]) {
      expect(hasNutritionAuthoringAccess(role, true)).toBe(false);
    }
  });

  it("fails closed for absent, false, malformed, or failed capability checks", () => {
    for (const value of [false, null, undefined, 1, "true"]) {
      expect(hasNutritionAuthoringAccess("coach", value)).toBe(false);
    }
    expect(hasNutritionAuthoringAccess("coach", true, true)).toBe(false);
  });
});
