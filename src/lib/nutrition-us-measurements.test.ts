import { describe, expect, it } from "vitest";
import {
  convertCanonicalNutritionAmountToDisplay,
  convertNutritionInputToCanonical,
  formatNutritionInputAmount,
  formatNutritionUnitEquivalents,
  NUTRITION_DISPLAY_UNITS,
  nutritionInputDisplayBounds,
  preferredUsNutritionUnit,
  US_MEASUREMENT_FACTORS,
} from "./nutrition-us-measurements";

describe("U.S. nutrition measurement adapter", () => {
  it("converts weight ounces and pounds to canonical grams with precise factors", () => {
    expect(convertNutritionInputToCanonical(1, "oz")).toEqual({
      ok: true,
      value: { amount: 28.349523125, unit: "g" },
    });
    expect(convertNutritionInputToCanonical(1, "lb")).toEqual({
      ok: true,
      value: { amount: 453.59237, unit: "g" },
    });
    expect(formatNutritionUnitEquivalents(28.349523125, "g")).toBe("1 oz (28.35 g)");
    expect(formatNutritionUnitEquivalents(453.59237, "g")).toBe("1 lb (453.6 g)");
  });

  it("uses customary volume ratios and keeps the 240 mL label cup distinct", () => {
    const cup = convertNutritionInputToCanonical(1, "cup_us");
    const labelCup = convertNutritionInputToCanonical(1, "cup_label");

    expect(cup).toEqual({
      ok: true,
      value: { amount: US_MEASUREMENT_FACTORS.millilitresPerUsCup, unit: "ml" },
    });
    expect(labelCup).toEqual({ ok: true, value: { amount: 240, unit: "ml" } });
    expect(convertNutritionInputToCanonical(1, "tsp")).toEqual({
      ok: true,
      value: { amount: US_MEASUREMENT_FACTORS.millilitresPerUsCup / 48, unit: "ml" },
    });
    expect(convertNutritionInputToCanonical(1, "tbsp")).toEqual({
      ok: true,
      value: { amount: US_MEASUREMENT_FACTORS.millilitresPerUsCup / 16, unit: "ml" },
    });
    expect(convertNutritionInputToCanonical(1, "fl_oz")).toEqual({
      ok: true,
      value: { amount: US_MEASUREMENT_FACTORS.millilitresPerUsCup / 8, unit: "ml" },
    });
    expect(convertNutritionInputToCanonical(1, "pt")).toEqual({
      ok: true,
      value: { amount: US_MEASUREMENT_FACTORS.millilitresPerUsCup * 2, unit: "ml" },
    });
    expect(convertNutritionInputToCanonical(1, "qt")).toEqual({
      ok: true,
      value: { amount: US_MEASUREMENT_FACTORS.millilitresPerUsCup * 4, unit: "ml" },
    });
    expect(convertNutritionInputToCanonical(1, "gal")).toEqual({
      ok: true,
      value: { amount: US_MEASUREMENT_FACTORS.millilitresPerUsCup * 16, unit: "ml" },
    });
    expect(formatNutritionUnitEquivalents(cup.ok ? cup.value.amount : null, "ml")).toBe("1 US cup (237 mL)");
    expect(formatNutritionUnitEquivalents(240, "ml")).toBe("8.12 fl oz (240 mL)");
    expect(formatNutritionUnitEquivalents(US_MEASUREMENT_FACTORS.millilitresPerUsCup * 2, "ml")).toBe("1 US pt (473 mL)");
    expect(formatNutritionUnitEquivalents(US_MEASUREMENT_FACTORS.millilitresPerUsCup * 4, "ml")).toBe("1 US qt (946 mL)");
    expect(formatNutritionUnitEquivalents(US_MEASUREMENT_FACTORS.millilitresPerUsCup * 16, "ml")).toBe("1 US gal (3.79 L)");
    expect(formatNutritionUnitEquivalents(US_MEASUREMENT_FACTORS.millilitresPerUsCup / 48, "ml")).toBe("1 tsp (5 mL)");
    expect(formatNutritionUnitEquivalents(US_MEASUREMENT_FACTORS.millilitresPerUsCup / 16, "ml")).toBe("1 tbsp (15 mL)");
    expect(formatNutritionUnitEquivalents(US_MEASUREMENT_FACTORS.millilitresPerUsCup / 8, "ml")).toBe("1 fl oz (30 mL)");
  });

  it("never treats a fluid ounce as weight or converts volume into food mass", () => {
    expect(convertNutritionInputToCanonical(1, "fl_oz")).toEqual({
      ok: true,
      value: { amount: US_MEASUREMENT_FACTORS.millilitresPerUsCup / 8, unit: "ml" },
    });
    expect(convertCanonicalNutritionAmountToDisplay(30, "ml", "oz")).toBeNull();
    expect(convertCanonicalNutritionAmountToDisplay(1, "g", "fl_oz")).toBeNull();
    expect(convertCanonicalNutritionAmountToDisplay(100, "g", "cup_us")).toBeNull();
    expect(convertCanonicalNutritionAmountToDisplay(100, "g", "cup_us", {
      servingMassG: 100,
      servingVolumeMl: 240,
    })).toBeCloseTo(240 / US_MEASUREMENT_FACTORS.millilitresPerUsCup);
    expect(convertCanonicalNutritionAmountToDisplay(1, "ml", "cup_label")).toBeCloseTo(1 / 240);
    expect(convertNutritionInputToCanonical(1, "cup_us").ok).toBe(true);
  });

  it("rounds only the displayed value, so the canonical backing value survives an untouched edit", () => {
    const displayed = formatNutritionInputAmount(100, "g", "oz");
    expect(displayed).toBe("3.53");
    expect(convertNutritionInputToCanonical(displayed, "oz")).toEqual({
      ok: true,
      value: { amount: 3.53 * US_MEASUREMENT_FACTORS.gramsPerOunce, unit: "g" },
    });
    // Forms must keep the original 100 g backing value unless the input is changed.
    expect(formatNutritionUnitEquivalents(100, "g")).toBe("3.53 oz (100 g)");
    expect(formatNutritionUnitEquivalents(0.000000001, "g")).toBe("0.000000001 g");
  });

  it("rejects invalid and out-of-range values and provides US defaults while retaining metric options", () => {
    expect(convertNutritionInputToCanonical("", "oz").ok).toBe(false);
    expect(convertNutritionInputToCanonical(0, "cup_us").ok).toBe(false);
    expect(convertNutritionInputToCanonical(Number.POSITIVE_INFINITY, "lb").ok).toBe(false);
    expect(convertNutritionInputToCanonical(1_000_000, "gal").ok).toBe(false);
    const ounceBounds = nutritionInputDisplayBounds("oz");
    expect(ounceBounds?.min).toBeCloseTo((0.0001 / US_MEASUREMENT_FACTORS.gramsPerOunce) * 0.99);
    expect(ounceBounds?.max).toBeCloseTo((1_000_000 / US_MEASUREMENT_FACTORS.gramsPerOunce) * 1.01);
    const minimumOunceAmount = convertNutritionInputToCanonical(ounceBounds?.min, "oz");
    expect(minimumOunceAmount.ok).toBe(true);
    if (minimumOunceAmount.ok) expect(minimumOunceAmount.value.amount).toBeLessThan(0.0001);
    for (const unit of ["oz", "lb"] as const) {
      const bounds = nutritionInputDisplayBounds(unit);
      const roundedMinimum = formatNutritionInputAmount(0.0001, "g", unit);
      expect(Number(roundedMinimum)).toBeGreaterThanOrEqual(bounds?.min ?? Number.POSITIVE_INFINITY);
    }
    expect(preferredUsNutritionUnit("g")).toBe("oz");
    expect(preferredUsNutritionUnit("ml")).toBe("fl_oz");
    expect(preferredUsNutritionUnit("serving")).toBe("serving");
    expect(NUTRITION_DISPLAY_UNITS.some((unit) => unit.value === "g" && unit.system === "metric")).toBe(true);
    expect(NUTRITION_DISPLAY_UNITS.some((unit) => unit.value === "ml" && unit.system === "metric")).toBe(true);
    for (const unit of ["oz", "lb", "tsp", "tbsp", "fl_oz", "cup_us", "cup_label", "pt", "qt", "gal"] as const) {
      expect(NUTRITION_DISPLAY_UNITS.some((choice) => choice.value === unit && choice.system === "us")).toBe(true);
    }
  });
});
