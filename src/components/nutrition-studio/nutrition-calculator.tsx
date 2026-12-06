"use client";

import { useMemo, useState } from "react";
import { T } from "@/i18n/t";
import {
  centimetersToInches,
  feetAndInchesToInches,
  inchesToCentimeters,
  kilogramsToPounds,
  poundsToKilograms,
} from "@/lib/member-intake";
import { calculateNutritionEstimates } from "@/lib/nutrition-estimates";

type UnitSystem = "metric" | "us";
type CalculatorDraft = {
  units: UnitSystem;
  age: string;
  sex: string;
  weight: string;
  weightKg: number | null;
  heightCm: string;
  heightCentimeters: number | null;
  heightFeet: string;
  heightInches: string;
  attestsHealthyAdult: boolean;
  notPregnantOrBreastfeeding: boolean;
  manualRestingKcal: string;
  activityFactor: string;
  proteinGrams: string;
  carbohydrateGrams: string;
  fatGrams: string;
};

const EMPTY_DRAFT: CalculatorDraft = {
  units: "us",
  age: "",
  sex: "",
  weight: "",
  weightKg: null,
  heightCm: "",
  heightCentimeters: null,
  heightFeet: "",
  heightInches: "",
  attestsHealthyAdult: false,
  notPregnantOrBreastfeeding: false,
  manualRestingKcal: "",
  activityFactor: "",
  proteinGrams: "",
  carbohydrateGrams: "",
  fatGrams: "",
};

function numericValue(value: string): number | null {
  if (value.trim() === "") return null;
  return Number(value);
}

function NumberField({
  id,
  label,
  value,
  onChange,
  min,
  max,
  step = "any",
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  min?: number;
  max?: number;
  step?: string;
}) {
  return (
    <label htmlFor={id} className="block space-y-1.5">
      <span className="text-sm font-medium"><T>{label}</T></span>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="field-input"
      />
    </label>
  );
}

export function NutritionCalculator() {
  const [draft, setDraft] = useState<CalculatorDraft>(EMPTY_DRAFT);
  const [outputsHidden, setOutputsHidden] = useState(false);
  const estimates = useMemo(() => {
    const age = numericValue(draft.age);
    const sex = draft.sex === "male" || draft.sex === "female" ? draft.sex : null;
    const manualRestingKcal = numericValue(draft.manualRestingKcal);
    const activityFactor = numericValue(draft.activityFactor);
    const proteinGrams = numericValue(draft.proteinGrams);
    const carbohydrateGrams = numericValue(draft.carbohydrateGrams);
    const fatGrams = numericValue(draft.fatGrams);

    return calculateNutritionEstimates({
      age: age === null ? undefined : age,
      sex,
      weightKg: draft.weightKg ?? undefined,
      heightCm: draft.heightCentimeters ?? undefined,
      attestsHealthyAdult: draft.attestsHealthyAdult,
      notPregnantOrBreastfeeding: draft.notPregnantOrBreastfeeding,
      manualRestingKcal,
      activityFactor,
      proteinGrams,
      carbohydrateGrams,
      fatGrams,
    });
  }, [draft]);
  const dailyEnergyUnavailableText = estimates.restingEnergyKcal === null
    ? "A resting-energy estimate is needed before daily energy can be estimated."
    : "Enter a valid activity factor from 1 to 3.";

  function switchUnits(units: UnitSystem) {
    if (units === draft.units) return;
    if (units === "us") {
      const totalInches = draft.heightCentimeters !== null
        ? Math.round(centimetersToInches(draft.heightCentimeters))
        : null;
      setDraft((current) => ({
        ...current,
        units,
        weight: current.weightKg !== null
          ? String(Math.round(kilogramsToPounds(current.weightKg) * 10) / 10)
          : "",
        heightCm: "",
        heightFeet: totalInches === null ? "" : String(Math.floor(totalInches / 12)),
        heightInches: totalInches === null ? "" : String(totalInches % 12),
      }));
      return;
    }

    setDraft((current) => ({
      ...current,
      units,
      weight: current.weightKg !== null
        ? String(Math.round(current.weightKg * 10) / 10)
        : "",
      heightFeet: "",
      heightInches: "",
      heightCm: current.heightCentimeters === null ? "" : String(Math.round(current.heightCentimeters * 10) / 10),
    }));
  }

  function clearCalculator() {
    setDraft({ ...EMPTY_DRAFT, units: draft.units });
    setOutputsHidden(false);
  }

  return (
    <section className="mx-auto max-w-4xl space-y-8">
      <header className="space-y-3">
        <p className="text-xs font-bold uppercase tracking-widest text-accent">GYMX2 · Nutrition Studio</p>
        <h1 className="text-4xl sm:text-5xl"><T>Optional nutrition estimates</T></h1>
        <p className="text-muted"><T>Use this private calculator for rough energy estimates. It does not set a goal, prescribe intake, or create a meal plan.</T></p>
        <p className="rounded-xl border border-border p-3 text-sm text-muted"><T>Inputs stay in temporary page state. They are not saved, sent, or filled from your profile.</T></p>
      </header>

      <section className="space-y-5 rounded-2xl border border-border bg-surface p-5">
        <div>
          <h2 className="text-2xl font-semibold"><T>Resting and daily energy</T></h2>
          <p className="mt-1 text-sm text-muted"><T>Automatic resting-energy estimates use the Mifflin–St Jeor equation only within its healthy adult study age range and when the eligibility statements below apply.</T></p>
        </div>

        <fieldset className="space-y-3">
          <legend className="text-sm font-medium"><T>Measurement units</T></legend>
          <div className="flex gap-2">
            {(["metric", "us"] as const).map((units) => (
              <button
                key={units}
                type="button"
                aria-pressed={draft.units === units}
                onClick={() => switchUnits(units)}
                className={draft.units === units ? "btn-primary px-4 py-2" : "btn-secondary px-4 py-2"}
              >
                <T>{units === "metric" ? "Metric" : "US"}</T>
              </button>
            ))}
          </div>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <NumberField id="calculator-age" label="Age in years" value={draft.age} min={1} max={120} step="1" onChange={(age) => setDraft((current) => ({ ...current, age }))} />
          <label htmlFor="calculator-sex" className="block space-y-1.5">
            <span className="text-sm font-medium"><T>Equation sex input</T></span>
            <select id="calculator-sex" value={draft.sex} onChange={(event) => setDraft((current) => ({ ...current, sex: event.target.value }))} className="field-input">
              <option value=""><T>Select or leave blank</T></option>
              <option value="male"><T>Male</T></option>
              <option value="female"><T>Female</T></option>
            </select>
          </label>
          <NumberField
            id="calculator-weight"
            label={draft.units === "metric" ? "Weight (kg)" : "Weight (lb)"}
            value={draft.weight}
            min={draft.units === "metric" ? 1 : 1}
            max={draft.units === "metric" ? 700 : 1543}
            onChange={(weight) => setDraft((current) => {
              const value = numericValue(weight);
              const weightKg = value === null || !Number.isFinite(value) || value <= 0
                ? null
                : current.units === "metric" ? value : poundsToKilograms(value);
              return { ...current, weight, weightKg };
            })}
          />
          {draft.units === "metric" ? (
            <NumberField id="calculator-height-cm" label="Height (cm)" value={draft.heightCm} min={1} max={300} onChange={(heightCm) => setDraft((current) => {
              const value = numericValue(heightCm);
              const heightCentimeters = value === null || !Number.isFinite(value) || value <= 0 ? null : value;
              return { ...current, heightCm, heightCentimeters };
            })} />
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <NumberField id="calculator-height-ft" label="Height (ft)" value={draft.heightFeet} min={1} max={10} step="1" onChange={(heightFeet) => setDraft((current) => {
                const feet = numericValue(heightFeet);
                const inches = numericValue(current.heightInches);
                const totalInches = feet === null || inches === null ||
                  !Number.isSafeInteger(feet) || !Number.isSafeInteger(inches)
                  ? null
                  : feetAndInchesToInches(feet, inches);
                const heightCentimeters = totalInches === null ? null : inchesToCentimeters(totalInches);
                return { ...current, heightFeet, heightCentimeters };
              })} />
              <NumberField id="calculator-height-in" label="Height (in)" value={draft.heightInches} min={0} max={11} step="1" onChange={(heightInches) => setDraft((current) => {
                const feet = numericValue(current.heightFeet);
                const inches = numericValue(heightInches);
                const totalInches = feet === null || inches === null ||
                  !Number.isSafeInteger(feet) || !Number.isSafeInteger(inches)
                  ? null
                  : feetAndInchesToInches(feet, inches);
                const heightCentimeters = totalInches === null ? null : inchesToCentimeters(totalInches);
                return { ...current, heightInches, heightCentimeters };
              })} />
            </div>
          )}
        </div>

        <div className="space-y-3 rounded-xl bg-surface-raised p-4">
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" checked={draft.attestsHealthyAdult} onChange={(event) => setDraft((current) => ({ ...current, attestsHealthyAdult: event.target.checked }))} className="mt-1" />
            <span><T>I consider myself a healthy adult for this rough estimate.</T></span>
          </label>
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" checked={draft.notPregnantOrBreastfeeding} onChange={(event) => setDraft((current) => ({ ...current, notPregnantOrBreastfeeding: event.target.checked }))} className="mt-1" />
            <span><T>I am not pregnant or breastfeeding.</T></span>
          </label>
          <p className="text-xs text-muted"><T>Select male or female for the equation. If you prefer not to answer, leave it blank; no automatic estimate is calculated.</T></p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <NumberField id="calculator-manual-resting" label="Manual resting-energy value (kcal/day), if supplied by a qualified professional" value={draft.manualRestingKcal} min={1} max={10000} onChange={(manualRestingKcal) => setDraft((current) => ({ ...current, manualRestingKcal }))} />
          <NumberField id="calculator-activity-factor" label="Activity factor assumption (optional)" value={draft.activityFactor} min={1} max={3} step="0.01" onChange={(activityFactor) => setDraft((current) => ({ ...current, activityFactor }))} />
        </div>
        <p className="text-xs text-muted"><T>A manual value is available only for adults age 18 or older who consider themselves healthy and are not pregnant or breastfeeding. It is user-entered and not verified. An optional daily estimate multiplies resting energy by your chosen factor; no factor is selected for you.</T></p>

        <div className="rounded-xl border border-border p-4" aria-live="polite">
          <h3 className="mb-3 font-semibold"><T>Energy estimates</T></h3>
          {outputsHidden ? (
            <p className="text-sm text-muted"><T>Energy results are hidden.</T></p>
          ) : (
            <dl className="grid gap-3 sm:grid-cols-2">
              <div><dt className="text-sm text-muted"><T>Resting-energy estimate</T></dt><dd className="text-2xl font-semibold">{estimates.restingEnergyKcal === null ? <T>Unavailable</T> : `${estimates.restingEnergyKcal} kcal/day`}</dd></div>
              <div><dt className="text-sm text-muted"><T>Estimated daily energy</T></dt><dd className="text-2xl font-semibold">{estimates.dailyEnergyKcal === null ? <T>{dailyEnergyUnavailableText}</T> : `${estimates.dailyEnergyKcal} kcal/day`}</dd></div>
            </dl>
          )}
        </div>
      </section>

      <section className="space-y-5 rounded-2xl border border-border bg-surface p-5">
        <div>
          <h2 className="text-2xl font-semibold"><T>Approximate energy from macros</T></h2>
          <p className="mt-1 text-sm text-muted"><T>Enter protein, carbohydrate, and fat grams from your own label. All three are required; an explicit zero is valid. The approximation uses 4 kcal/g for protein and carbohydrate and 9 kcal/g for fat. It does not fill missing food or recipe label calories.</T></p>
          <p className="mt-1 text-xs text-muted"><T>Package-label calories may differ because of rounding and calories from other sources, such as alcohol.</T></p>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <NumberField id="calculator-protein" label="Protein (g)" value={draft.proteinGrams} min={0} max={1000000} onChange={(proteinGrams) => setDraft((current) => ({ ...current, proteinGrams }))} />
          <NumberField id="calculator-carbohydrate" label="Carbohydrate (g)" value={draft.carbohydrateGrams} min={0} max={1000000} onChange={(carbohydrateGrams) => setDraft((current) => ({ ...current, carbohydrateGrams }))} />
          <NumberField id="calculator-fat" label="Fat (g)" value={draft.fatGrams} min={0} max={1000000} onChange={(fatGrams) => setDraft((current) => ({ ...current, fatGrams }))} />
        </div>
        <div className="rounded-xl border border-border p-4" aria-live="polite">
          <p className="text-sm text-muted"><T>Approximate energy from entered macros</T></p>
          <p className="text-2xl font-semibold">{outputsHidden ? <T>Energy results are hidden.</T> : estimates.macroEnergyKcal === null ? <T>Enter all three macro values to see this estimate.</T> : `${estimates.macroEnergyKcal} kcal`}</p>
        </div>
      </section>

      <div className="flex flex-wrap gap-3">
        <button type="button" className="btn-secondary px-4 py-2" onClick={() => setOutputsHidden((hidden) => !hidden)}>
          {outputsHidden ? <T>Show energy results</T> : <T>Hide energy results</T>}
        </button>
        <button type="button" className="btn-secondary px-4 py-2" onClick={clearCalculator}>
          <T>Clear all inputs and results</T>
        </button>
      </div>
      <p className="text-xs text-muted"><T>Informational estimates only. Not medical advice, a calorie goal, a nutrition prescription, or an individualized service.</T></p>
    </section>
  );
}
