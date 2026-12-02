export type MifflinSex = "male" | "female";

export type AutomaticRestingEstimateInput = {
  age: number | undefined;
  sex: MifflinSex | null;
  weightKg: number | undefined;
  heightCm: number | undefined;
  attestsHealthyAdult: boolean;
  notPregnantOrBreastfeeding: boolean;
};

export type NutritionEstimateInput = AutomaticRestingEstimateInput & {
  manualRestingKcal?: number | null;
  activityFactor?: number | null;
  proteinGrams?: number | null;
  carbohydrateGrams?: number | null;
  fatGrams?: number | null;
};

export type NutritionEstimateResult = {
  restingEnergyKcal: number | null;
  dailyEnergyKcal: number | null;
  macroEnergyKcal: number | null;
};

const MAX_WEIGHT_KG = 700;
const MAX_HEIGHT_CM = 300;
const MAX_RESTING_KCAL = 10_000;
const MAX_ACTIVITY_FACTOR = 3;
const MAX_MACRO_GRAMS = 1_000_000;

/** Returns the raw Mifflin–St Jeor resting-energy estimate. Eligibility is a caller decision. */
export function mifflinStJeorRestingEnergy(
  weightKg: number,
  heightCm: number,
  ageYears: number,
  sex: MifflinSex,
): number | null {
  if (
    !Number.isFinite(weightKg) || weightKg <= 0 || weightKg > MAX_WEIGHT_KG ||
    !Number.isFinite(heightCm) || heightCm <= 0 || heightCm > MAX_HEIGHT_CM ||
    !Number.isSafeInteger(ageYears) || ageYears <= 0 || ageYears > 120 ||
    (sex !== "male" && sex !== "female")
  ) {
    return null;
  }

  const sexAdjustment = sex === "male" ? 5 : -161;
  const estimate = 10 * weightKg + 6.25 * heightCm - 5 * ageYears + sexAdjustment;
  return Number.isFinite(estimate) && estimate > 0 ? estimate : null;
}

/** Automatic estimates are limited to the healthy, nonpregnant/nonbreastfeeding study population. */
export function automaticRestingEnergyEstimate(
  input: AutomaticRestingEstimateInput,
): number | null {
  if (
    !input.attestsHealthyAdult ||
    !input.notPregnantOrBreastfeeding ||
    !Number.isSafeInteger(input.age) ||
    input.age! < 19 || input.age! > 78 ||
    input.sex === null ||
    input.weightKg === undefined || input.heightCm === undefined
  ) {
    return null;
  }
  return mifflinStJeorRestingEnergy(input.weightKg, input.heightCm, input.age!, input.sex);
}

export function estimateDailyEnergyFromFactor(
  restingKcal: number | null,
  activityFactor: number | null | undefined,
): number | null {
  if (
    restingKcal === null || !Number.isFinite(restingKcal) || restingKcal <= 0 ||
    !Number.isFinite(activityFactor) || activityFactor! < 1 || activityFactor! > MAX_ACTIVITY_FACTOR
  ) {
    return null;
  }
  const estimate = Math.round(restingKcal * activityFactor!);
  return Number.isFinite(estimate) && estimate > 0 ? estimate : null;
}

/** Uses the approximate general Atwater factors; every macro field must be present. */
export function estimateMacroEnergy(
  proteinGrams: number | null | undefined,
  carbohydrateGrams: number | null | undefined,
  fatGrams: number | null | undefined,
): number | null {
  const values = [proteinGrams, carbohydrateGrams, fatGrams];
  if (values.some((value) =>
    value === null || value === undefined || !Number.isFinite(value) ||
    value < 0 || value > MAX_MACRO_GRAMS,
  )) {
    return null;
  }
  const estimate = 4 * proteinGrams! + 4 * carbohydrateGrams! + 9 * fatGrams!;
  return Number.isFinite(estimate) && estimate >= 0 ? Math.round(estimate) : null;
}

export function calculateNutritionEstimates(input: NutritionEstimateInput): NutritionEstimateResult {
  const manual = input.manualRestingKcal;
  const manualEligibility =
    Number.isSafeInteger(input.age) && input.age! >= 18 && input.age! <= 120 &&
    input.attestsHealthyAdult && input.notPregnantOrBreastfeeding;
  const resting = manual === undefined || manual === null
    ? automaticRestingEnergyEstimate(input)
    : manualEligibility && Number.isFinite(manual) && manual > 0 && manual <= MAX_RESTING_KCAL
      ? manual
      : null;
  const roundedResting = resting !== null && Number.isFinite(resting) && resting > 0
    ? Math.round(resting)
    : null;
  return {
    restingEnergyKcal: roundedResting,
    dailyEnergyKcal: estimateDailyEnergyFromFactor(roundedResting, input.activityFactor),
    macroEnergyKcal: estimateMacroEnergy(
      input.proteinGrams,
      input.carbohydrateGrams,
      input.fatGrams,
    ),
  };
}
