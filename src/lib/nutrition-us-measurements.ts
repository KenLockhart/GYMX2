import type { NutritionUnit } from "@/lib/nutrition-studio";

export const US_MEASUREMENTS_GUIDE_URL =
  "https://docs.google.com/document/d/1qlf5r6iqjREU-D4Jxwpnx8RlysMzBTAGUq-hyEEtzs8/edit";

export type NutritionDisplayUnit =
  | NutritionUnit
  | "oz"
  | "lb"
  | "tsp"
  | "tbsp"
  | "fl_oz"
  | "cup_us"
  | "cup_label"
  | "pt"
  | "qt"
  | "gal";

export type CanonicalNutritionAmount = {
  amount: number;
  unit: NutritionUnit;
};

export type NutritionFoodMeasurement = {
  servingMassG?: number | null;
  servingVolumeMl?: number | null;
};

export type MeasurementConversion =
  | { ok: true; value: CanonicalNutritionAmount }
  | { ok: false; error: string };

export const NUTRITION_DISPLAY_UNITS: readonly {
  value: NutritionDisplayUnit;
  label: string;
  system: "metric" | "us" | "neutral";
}[] = [
  { value: "g", label: "g", system: "metric" },
  { value: "ml", label: "mL", system: "metric" },
  { value: "serving", label: "serving", system: "neutral" },
  { value: "oz", label: "oz (weight)", system: "us" },
  { value: "lb", label: "lb", system: "us" },
  { value: "tsp", label: "tsp", system: "us" },
  { value: "tbsp", label: "tbsp", system: "us" },
  { value: "fl_oz", label: "fl oz (volume)", system: "us" },
  { value: "cup_us", label: "cup (US, 237 mL)", system: "us" },
  { value: "cup_label", label: "cup (label, 240 mL)", system: "us" },
  { value: "pt", label: "pt (US)", system: "us" },
  { value: "qt", label: "qt (US)", system: "us" },
  { value: "gal", label: "gal (US)", system: "us" },
] as const;

// Precise customary conversions are used for arithmetic. The UI rounds their
// metric equivalents to the values in the supplied guide (5/15/30/237/473/946/3.79).
export const US_MEASUREMENT_FACTORS = {
  gramsPerOunce: 28.349523125,
  ouncesPerPound: 16,
  millilitresPerUsCup: 236.5882365,
  millilitresPerLabelCup: 240,
  teaspoonsPerTablespoon: 3,
  tablespoonsPerFluidOunce: 2,
  fluidOuncesPerUsCup: 8,
  usCupsPerPint: 2,
  usPintsPerQuart: 2,
  usQuartsPerGallon: 4,
} as const;

const MAX_CANONICAL_AMOUNT = 1_000_000;
const TEASPOONS_PER_US_CUP =
  US_MEASUREMENT_FACTORS.teaspoonsPerTablespoon *
  US_MEASUREMENT_FACTORS.tablespoonsPerFluidOunce *
  US_MEASUREMENT_FACTORS.fluidOuncesPerUsCup;
const TABLESPOONS_PER_US_CUP =
  US_MEASUREMENT_FACTORS.tablespoonsPerFluidOunce * US_MEASUREMENT_FACTORS.fluidOuncesPerUsCup;
const MILLILITRES_PER_TSP = US_MEASUREMENT_FACTORS.millilitresPerUsCup / TEASPOONS_PER_US_CUP;
const MILLILITRES_PER_TBSP = US_MEASUREMENT_FACTORS.millilitresPerUsCup / TABLESPOONS_PER_US_CUP;
const MILLILITRES_PER_FL_OZ =
  US_MEASUREMENT_FACTORS.millilitresPerUsCup / US_MEASUREMENT_FACTORS.fluidOuncesPerUsCup;

const DISPLAY_TO_CANONICAL: Record<
  NutritionDisplayUnit,
  { unit: NutritionUnit; factor: number }
> = {
  g: { unit: "g", factor: 1 },
  ml: { unit: "ml", factor: 1 },
  serving: { unit: "serving", factor: 1 },
  oz: { unit: "g", factor: US_MEASUREMENT_FACTORS.gramsPerOunce },
  lb: {
    unit: "g",
    factor: US_MEASUREMENT_FACTORS.gramsPerOunce * US_MEASUREMENT_FACTORS.ouncesPerPound,
  },
  tsp: { unit: "ml", factor: MILLILITRES_PER_TSP },
  tbsp: { unit: "ml", factor: MILLILITRES_PER_TBSP },
  fl_oz: { unit: "ml", factor: MILLILITRES_PER_FL_OZ },
  cup_us: { unit: "ml", factor: US_MEASUREMENT_FACTORS.millilitresPerUsCup },
  cup_label: { unit: "ml", factor: US_MEASUREMENT_FACTORS.millilitresPerLabelCup },
  pt: {
    unit: "ml",
    factor: US_MEASUREMENT_FACTORS.millilitresPerUsCup * US_MEASUREMENT_FACTORS.usCupsPerPint,
  },
  qt: {
    unit: "ml",
    factor:
      US_MEASUREMENT_FACTORS.millilitresPerUsCup *
      US_MEASUREMENT_FACTORS.usCupsPerPint *
      US_MEASUREMENT_FACTORS.usPintsPerQuart,
  },
  gal: {
    unit: "ml",
    factor:
      US_MEASUREMENT_FACTORS.millilitresPerUsCup *
      US_MEASUREMENT_FACTORS.usCupsPerPint *
      US_MEASUREMENT_FACTORS.usPintsPerQuart *
      US_MEASUREMENT_FACTORS.usQuartsPerGallon,
  },
};

export function preferredUsNutritionUnit(unit: NutritionUnit): NutritionDisplayUnit {
  if (unit === "g") return "oz";
  if (unit === "ml") return "fl_oz";
  return "serving";
}

export function convertNutritionInputToCanonical(
  value: unknown,
  displayUnit: NutritionDisplayUnit,
): MeasurementConversion {
  if (!Object.prototype.hasOwnProperty.call(DISPLAY_TO_CANONICAL, displayUnit)) {
    return { ok: false, error: "Choose a supported nutrition measurement unit." };
  }
  const amount = typeof value === "number" ? value : Number(String(value ?? "").trim());
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_CANONICAL_AMOUNT) {
    return { ok: false, error: "Enter a finite positive amount before converting units." };
  }

  const conversion = DISPLAY_TO_CANONICAL[displayUnit];
  const canonicalAmount = amount * conversion.factor;
  if (!Number.isFinite(canonicalAmount) || canonicalAmount <= 0 || canonicalAmount > MAX_CANONICAL_AMOUNT) {
    return { ok: false, error: "That amount is outside the supported range." };
  }

  return { ok: true, value: { amount: canonicalAmount, unit: conversion.unit } };
}

export function convertCanonicalNutritionAmountToDisplay(
  value: unknown,
  canonicalUnit: NutritionUnit,
  displayUnit: NutritionDisplayUnit,
  foodMeasurement?: NutritionFoodMeasurement,
): number | null {
  if (!Object.prototype.hasOwnProperty.call(DISPLAY_TO_CANONICAL, displayUnit)) return null;
  const amount = typeof value === "number" ? value : Number(String(value ?? "").trim());
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_CANONICAL_AMOUNT) return null;

  const conversion = DISPLAY_TO_CANONICAL[displayUnit];
  let amountInDisplayDimension = amount;
  if (conversion.unit !== canonicalUnit) {
    const mass = foodMeasurement?.servingMassG;
    const volume = foodMeasurement?.servingVolumeMl;
    const hasMeasuredPair = Number.isFinite(mass) && Number(mass) > 0 &&
      Number.isFinite(volume) && Number(volume) > 0;
    if (!hasMeasuredPair) return null;
    if (canonicalUnit === "g" && conversion.unit === "ml") {
      amountInDisplayDimension = (amount / Number(mass)) * Number(volume);
    } else if (canonicalUnit === "ml" && conversion.unit === "g") {
      amountInDisplayDimension = (amount / Number(volume)) * Number(mass);
    } else {
      return null;
    }
  }
  const displayed = amountInDisplayDimension / conversion.factor;
  return Number.isFinite(displayed) && displayed > 0 ? displayed : null;
}

export function formatNutritionInputAmount(
  value: unknown,
  canonicalUnit: NutritionUnit,
  displayUnit: NutritionDisplayUnit,
  maximumFractionDigits = 2,
  foodMeasurement?: NutritionFoodMeasurement,
): string {
  const displayed = convertCanonicalNutritionAmountToDisplay(value, canonicalUnit, displayUnit, foodMeasurement);
  if (displayed === null) return "";
  const digits = usefulFractionDigits(displayed, maximumFractionDigits);
  return Number(displayed.toFixed(digits)).toString();
}

export function nutritionInputDisplayBounds(
  displayUnit: NutritionDisplayUnit,
  minimumCanonicalAmount = 0.0001,
  maximumCanonicalAmount = MAX_CANONICAL_AMOUNT,
): { min: number; max: number } | null {
  if (!Object.prototype.hasOwnProperty.call(DISPLAY_TO_CANONICAL, displayUnit)) return null;
  if (
    !Number.isFinite(minimumCanonicalAmount) || minimumCanonicalAmount < 0 ||
    !Number.isFinite(maximumCanonicalAmount) || maximumCanonicalAmount < minimumCanonicalAmount
  ) return null;
  const factor = DISPLAY_TO_CANONICAL[displayUnit].factor;
  // Display rounding can move a valid canonical boundary a fraction of a display unit.
  // Keep browser constraints just outside that rounded value; server actions still
  // enforce the canonical range after conversion.
  return {
    min: minimumCanonicalAmount === 0 ? 0 : (minimumCanonicalAmount / factor) * 0.99,
    max: (maximumCanonicalAmount / factor) * 1.01,
  };
}

function usefulFractionDigits(value: number, minimum: number): number {
  if (!Number.isFinite(value) || value <= 0 || value >= 1) return minimum;
  return Math.min(12, Math.max(minimum, Math.ceil(-Math.log10(value)) + 2));
}

function formatNumber(value: number, maximumFractionDigits: number): string {
  const digits = usefulFractionDigits(value, maximumFractionDigits);
  return Number(value.toFixed(digits)).toLocaleString("en-US", {
    maximumFractionDigits: digits,
  });
}

function metricVolumeLabel(amountMl: number): string {
  const guideValues: readonly [number, string][] = [
    [MILLILITRES_PER_TSP, "5 mL"],
    [MILLILITRES_PER_TBSP, "15 mL"],
    [MILLILITRES_PER_FL_OZ, "30 mL"],
    [US_MEASUREMENT_FACTORS.millilitresPerUsCup, "237 mL"],
    [US_MEASUREMENT_FACTORS.millilitresPerUsCup * 2, "473 mL"],
    [US_MEASUREMENT_FACTORS.millilitresPerUsCup * 4, "946 mL"],
    [US_MEASUREMENT_FACTORS.millilitresPerUsCup * 16, "3.79 L"],
    [US_MEASUREMENT_FACTORS.millilitresPerLabelCup, "240 mL"],
  ];
  for (const [factor, label] of guideValues) {
    if (Math.abs(amountMl - factor) < 0.000001) return label;
  }
  return amountMl >= 1000
    ? `${formatNumber(amountMl / 1000, 2)} L`
    : `${formatNumber(amountMl, 1)} mL`;
}

function metricMassLabel(amountG: number): string {
  if (Math.abs(amountG - US_MEASUREMENT_FACTORS.gramsPerOunce) < 0.000001) return "28.35 g";
  const gramsPerPound = US_MEASUREMENT_FACTORS.gramsPerOunce * US_MEASUREMENT_FACTORS.ouncesPerPound;
  if (Math.abs(amountG - gramsPerPound) < 0.000001) return "453.6 g";
  return `${formatNumber(amountG, 2)} g`;
}

export function formatNutritionUnitEquivalents(
  value: unknown,
  canonicalUnit: NutritionUnit,
): string | null {
  const amount = typeof value === "number" ? value : Number(String(value ?? "").trim());
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_CANONICAL_AMOUNT) return null;
  if (canonicalUnit === "serving") return null;
  if (canonicalUnit === "g") {
    const unit = amount >= US_MEASUREMENT_FACTORS.gramsPerOunce * 16 ? "lb" : "oz";
    const usAmount = unit === "lb"
      ? amount / (US_MEASUREMENT_FACTORS.gramsPerOunce * 16)
      : amount / US_MEASUREMENT_FACTORS.gramsPerOunce;
    if (usAmount < 0.000000001) return metricMassLabel(amount);
    return `${formatNumber(usAmount, 2)} ${unit} (${metricMassLabel(amount)})`;
  }

  const usPintMl = US_MEASUREMENT_FACTORS.millilitresPerUsCup * 2;
  const usQuartMl = usPintMl * 2;
  const usGallonMl = usQuartMl * 4;
  let usAmount: number;
  let usUnit: string;
  if (amount >= usGallonMl) {
    usAmount = amount / usGallonMl;
    usUnit = "US gal";
  } else if (amount >= usQuartMl) {
    usAmount = amount / usQuartMl;
    usUnit = "US qt";
  } else if (amount >= usPintMl) {
    usAmount = amount / usPintMl;
    usUnit = "US pt";
  } else if (Math.abs(amount - US_MEASUREMENT_FACTORS.millilitresPerLabelCup) < 0.000001) {
    usAmount = amount / MILLILITRES_PER_FL_OZ;
    usUnit = "fl oz";
  } else if (
    Math.abs(amount - US_MEASUREMENT_FACTORS.millilitresPerUsCup) < 0.000001 ||
    amount >= US_MEASUREMENT_FACTORS.millilitresPerUsCup * 1.005
  ) {
    usAmount = amount / US_MEASUREMENT_FACTORS.millilitresPerUsCup;
    usUnit = "US cup";
  } else if (amount >= US_MEASUREMENT_FACTORS.millilitresPerUsCup) {
    usAmount = amount / MILLILITRES_PER_FL_OZ;
    usUnit = "fl oz";
  } else if (amount >= MILLILITRES_PER_FL_OZ) {
    usAmount = amount / MILLILITRES_PER_FL_OZ;
    usUnit = "fl oz";
  } else if (amount >= MILLILITRES_PER_TBSP) {
    usAmount = amount / MILLILITRES_PER_TBSP;
    usUnit = "tbsp";
  } else {
    usAmount = amount / MILLILITRES_PER_TSP;
    usUnit = "tsp";
  }
  if (usAmount < 0.000000001) return `${metricVolumeLabel(amount)}`;
  return `${formatNumber(usAmount, 2)} ${usUnit} (${metricVolumeLabel(amount)})`;
}
