import { describe, expect, it } from "vitest";
import {
  centimetersToInches,
  feetAndInchesToInches,
  inchesToCentimeters,
  kilogramsToPounds,
  poundsToKilograms,
} from "./member-intake";
import {
  automaticRestingEnergyEstimate,
  calculateNutritionEstimates,
  estimateDailyEnergyFromFactor,
  estimateMacroEnergy,
  mifflinStJeorRestingEnergy,
  type AutomaticRestingEstimateInput,
} from "./nutrition-estimates";

const eligible: AutomaticRestingEstimateInput = {
  age: 30,
  sex: "female",
  weightKg: 70,
  heightCm: 170,
  attestsHealthyAdult: true,
  notPregnantOrBreastfeeding: true,
};

describe("optional nutrition estimates", () => {
  it("extracts the pure Mifflin equation without adding eligibility rules to the shared helper", () => {
    const raw = mifflinStJeorRestingEnergy(70, 170, 30, "female");
    expect(raw).toBe(1451.5);
    expect(mifflinStJeorRestingEnergy(70, 170, 18, "male")).toBe(1677.5);
  });

  it("requires the calculator's healthy nonpregnant adult study guard", () => {
    expect(automaticRestingEnergyEstimate(eligible)).toBe(1451.5);
    expect(automaticRestingEnergyEstimate({ ...eligible, age: 18 })).toBeNull();
    expect(automaticRestingEnergyEstimate({ ...eligible, age: 79 })).toBeNull();
    expect(automaticRestingEnergyEstimate({ ...eligible, sex: null })).toBeNull();
    expect(automaticRestingEnergyEstimate({ ...eligible, attestsHealthyAdult: false })).toBeNull();
    expect(automaticRestingEnergyEstimate({ ...eligible, notPregnantOrBreastfeeding: false })).toBeNull();
    expect(automaticRestingEnergyEstimate({ ...eligible, weightKg: undefined })).toBeNull();
  });

  it("rejects nonfinite, nonpositive, and physically out-of-range equation inputs", () => {
    expect(mifflinStJeorRestingEnergy(Number.NaN, 170, 30, "female")).toBeNull();
    expect(mifflinStJeorRestingEnergy(70, Number.POSITIVE_INFINITY, 30, "female")).toBeNull();
    expect(mifflinStJeorRestingEnergy(0, 170, 30, "female")).toBeNull();
    expect(mifflinStJeorRestingEnergy(70, 170, Number.NaN, "female")).toBeNull();
    expect(mifflinStJeorRestingEnergy(701, 170, 30, "female")).toBeNull();
  });

  it("produces equivalent metric and US inputs using the existing conversions", () => {
    const weightKg = 70;
    const heightCm = 172.72;
    const pounds = kilogramsToPounds(weightKg);
    const poundsAsKg = poundsToKilograms(pounds);
    const heightInches = centimetersToInches(heightCm);
    const [feet, inches] = [Math.floor(heightInches / 12), Math.round(heightInches % 12)];
    const inchesFromUS = feetAndInchesToInches(feet, inches);
    expect(poundsAsKg).toBeCloseTo(weightKg, 10);
    expect(inchesToCentimeters(heightInches)).toBeCloseTo(heightCm, 10);
    expect(inchesFromUS).not.toBeNull();
    expect(automaticRestingEnergyEstimate({ ...eligible, weightKg, heightCm })).toBe(1468.5);
    expect(
      automaticRestingEnergyEstimate({
        ...eligible,
        weightKg: poundsToKilograms(pounds),
        heightCm: inchesToCentimeters(inchesFromUS!),
      }),
    ).toBe(1468.5);
  });

  it("uses only a manually entered activity assumption and clears daily results when invalid", () => {
    expect(estimateDailyEnergyFromFactor(1500, null)).toBeNull();
    expect(estimateDailyEnergyFromFactor(1500, Number.NaN)).toBeNull();
    expect(estimateDailyEnergyFromFactor(1500, 0)).toBeNull();
    expect(estimateDailyEnergyFromFactor(1500, 3.1)).toBeNull();
    expect(estimateDailyEnergyFromFactor(1500, 1.4)).toBe(2100);
    expect(estimateDailyEnergyFromFactor(Number.POSITIVE_INFINITY, 1.4)).toBeNull();
  });

  it("keeps macro energy unknown until all three values are supplied and accepts explicit zero", () => {
    expect(estimateMacroEnergy(25, 30, null)).toBeNull();
    expect(estimateMacroEnergy(0, 0, 0)).toBe(0);
    expect(estimateMacroEnergy(25, 30, 10)).toBe(310);
    expect(estimateMacroEnergy(Number.NaN, 30, 10)).toBeNull();
    expect(estimateMacroEnergy(-1, 30, 10)).toBeNull();
    expect(estimateMacroEnergy(Number.POSITIVE_INFINITY, 30, 10)).toBeNull();
  });

  it("clears stale resting/daily results when eligibility or entered values become invalid", () => {
    const valid = calculateNutritionEstimates({
      ...eligible,
      activityFactor: 1.4,
      proteinGrams: 0,
      carbohydrateGrams: 0,
      fatGrams: 0,
    });
    expect(valid).toEqual({ restingEnergyKcal: 1452, dailyEnergyKcal: 2033, macroEnergyKcal: 0 });

    const ineligible = calculateNutritionEstimates({
      ...eligible,
      age: 18,
      activityFactor: 1.4,
    });
    expect(ineligible.restingEnergyKcal).toBeNull();
    expect(ineligible.dailyEnergyKcal).toBeNull();

    const invalidManualOverride = calculateNutritionEstimates({
      ...eligible,
      manualRestingKcal: Number.NaN,
      activityFactor: 1.4,
    });
    expect(invalidManualOverride.restingEnergyKcal).toBeNull();
    expect(invalidManualOverride.dailyEnergyKcal).toBeNull();

    expect(calculateNutritionEstimates({
      age: undefined,
      sex: null,
      weightKg: undefined,
      heightCm: undefined,
      attestsHealthyAdult: false,
      notPregnantOrBreastfeeding: false,
      manualRestingKcal: null,
      activityFactor: null,
      proteinGrams: null,
      carbohydrateGrams: null,
      fatGrams: null,
    })).toEqual({ restingEnergyKcal: null, dailyEnergyKcal: null, macroEnergyKcal: null });
  });

  it("allows an unverified manual value only for eligible adults while preserving independent macro estimates", () => {
    const manualOutsideAutomaticRange = calculateNutritionEstimates({
      ...eligible,
      age: 80,
      sex: null,
      manualRestingKcal: 1600,
      activityFactor: 1.5,
    });
    expect(manualOutsideAutomaticRange.restingEnergyKcal).toBe(1600);
    expect(manualOutsideAutomaticRange.dailyEnergyKcal).toBe(2400);

    const ineligibleManualInputs = [
      { ...eligible, age: 17 },
      { ...eligible, age: undefined },
      { ...eligible, attestsHealthyAdult: false },
      { ...eligible, notPregnantOrBreastfeeding: false },
    ];
    for (const input of ineligibleManualInputs) {
      const result = calculateNutritionEstimates({
        ...input,
        manualRestingKcal: 1600,
        activityFactor: 1.5,
        proteinGrams: 25,
        carbohydrateGrams: 30,
        fatGrams: 10,
      });
      expect(result.restingEnergyKcal).toBeNull();
      expect(result.dailyEnergyKcal).toBeNull();
      expect(result.macroEnergyKcal).toBe(310);
    }

    const age18ManualInput = calculateNutritionEstimates({
      ...eligible,
      age: 18,
      sex: null,
      manualRestingKcal: 1600,
    });
    expect(age18ManualInput.restingEnergyKcal).toBe(1600);
  });
});
