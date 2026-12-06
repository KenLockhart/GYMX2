"use client";

import { useRef, useState } from "react";
import { ActionForm, Field, FormStatus, SubmitButton } from "@/components/form-parts";
import { NUTRIENTS, type FoodBasis, type FoodNutritionSnapshot } from "@/lib/nutrition-studio";
import {
  convertCanonicalNutritionAmountToDisplay,
  convertNutritionInputToCanonical,
  formatNutritionInputAmount,
  formatNutritionUnitEquivalents,
  nutritionInputDisplayBounds,
  NUTRITION_DISPLAY_UNITS,
  preferredUsNutritionUnit,
  type NutritionDisplayUnit,
} from "@/lib/nutrition-us-measurements";
import type { ActionState } from "@/lib/types";
import { T } from "@/i18n/t";

const MASS_DISPLAY_UNITS = new Set<NutritionDisplayUnit>(["g", "oz", "lb"]);
const VOLUME_DISPLAY_UNITS = new Set<NutritionDisplayUnit>([
  "ml", "tsp", "tbsp", "fl_oz", "cup_us", "cup_label", "pt", "qt", "gal",
]);

export type NutritionFoodRecord = FoodNutritionSnapshot & {
  id: string;
  basis_kind: FoodBasis;
  basis_amount: number;
  basis_unit: "g" | "ml" | "serving";
  serving_label: string;
  serving_mass_g: number | null;
  serving_volume_ml: number | null;
  allergen_statement: string;
  dietary_tags: string[];
  is_favorite: boolean;
};

export function FoodEntryForm({
  action,
  initial,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  initial?: NutritionFoodRecord;
}) {
  const [basis, setBasis] = useState<FoodBasis>(initial?.basis_kind ?? "per_100g");
  const edit = Boolean(initial);
  const [basisAmount, setBasisAmount] = useState(initial?.basis_kind === "per_label_serving" ? String(initial.basis_amount) : "");
  const [basisUnit, setBasisUnit] = useState<"g" | "ml" | "serving">(initial?.basis_kind === "per_label_serving" ? initial.basis_unit : "g");
  const [basisInputUnit, setBasisInputUnit] = useState<NutritionDisplayUnit>(preferredUsNutritionUnit(initial?.basis_kind === "per_label_serving" ? initial.basis_unit : "g"));
  const [basisInputAmount, setBasisInputAmount] = useState(initial?.basis_kind === "per_label_serving"
    ? formatNutritionInputAmount(initial.basis_amount, initial.basis_unit, preferredUsNutritionUnit(initial.basis_unit))
    : "");
  const [basisError, setBasisError] = useState("");
  const basisUnitSelectRef = useRef<HTMLSelectElement>(null);
  const [servingMass, setServingMass] = useState(initial?.serving_mass_g === null || initial?.serving_mass_g === undefined ? "" : String(initial.serving_mass_g));
  const [servingMassInputUnit, setServingMassInputUnit] = useState<NutritionDisplayUnit>("oz");
  const [servingMassInput, setServingMassInput] = useState(initial?.serving_mass_g == null ? "" : formatNutritionInputAmount(initial.serving_mass_g, "g", "oz"));
  const [servingMassError, setServingMassError] = useState("");
  const [servingVolume, setServingVolume] = useState(initial?.serving_volume_ml == null ? "" : String(initial.serving_volume_ml));
  const [servingVolumeInputUnit, setServingVolumeInputUnit] = useState<NutritionDisplayUnit>("fl_oz");
  const [servingVolumeInput, setServingVolumeInput] = useState(initial?.serving_volume_ml == null ? "" : formatNutritionInputAmount(initial.serving_volume_ml, "ml", "fl_oz"));
  const [servingVolumeError, setServingVolumeError] = useState("");

  function changeCanonicalInput(
    raw: string,
    displayUnit: NutritionDisplayUnit,
    setCanonical: (value: string) => void,
    setError: (value: string) => void,
    input: HTMLInputElement,
  ) {
    if (raw === "") {
      setCanonical("");
      setError("");
      input.setCustomValidity("");
      return;
    }
    const converted = convertNutritionInputToCanonical(raw, displayUnit);
    if (converted.ok) setCanonical(String(converted.value.amount));
    else setCanonical("");
    setError(converted.ok ? "" : converted.error);
    input.setCustomValidity(converted.ok ? "" : converted.error);
  }

  function updateBasisUnit(displayUnit: NutritionDisplayUnit, select: HTMLSelectElement) {
    const displayed = convertCanonicalNutritionAmountToDisplay(basisAmount, basisUnit, displayUnit);
    setBasisInputUnit(displayUnit);
    setBasisInputAmount(displayed === null ? "" : formatNutritionInputAmount(basisAmount, basisUnit, displayUnit));
    if (displayed === null) {
      const message = "Choose a unit in the same dimension as the saved label amount, or enter a new amount.";
      setBasisError(message);
      select.setCustomValidity(message);
    } else {
      setBasisError("");
      select.setCustomValidity("");
    }
  }

  function updateServingMassUnit(displayUnit: NutritionDisplayUnit) {
    if (servingMassError && servingMassInput !== "") {
      setServingMassInputUnit(displayUnit);
      return;
    }
    const displayed = convertCanonicalNutritionAmountToDisplay(servingMass, "g", displayUnit);
    setServingMassInputUnit(displayUnit);
    setServingMassInput(displayed === null ? "" : formatNutritionInputAmount(servingMass, "g", displayUnit));
    setServingMassError("");
  }

  function updateServingVolumeUnit(displayUnit: NutritionDisplayUnit) {
    if (servingVolumeError && servingVolumeInput !== "") {
      setServingVolumeInputUnit(displayUnit);
      return;
    }
    const displayed = convertCanonicalNutritionAmountToDisplay(servingVolume, "ml", displayUnit);
    setServingVolumeInputUnit(displayUnit);
    setServingVolumeInput(displayed === null ? "" : formatNutritionInputAmount(servingVolume, "ml", displayUnit));
    setServingVolumeError("");
  }

  return (
    <ActionForm action={action} className="space-y-4">
      {initial && <input type="hidden" name="food_id" value={initial.id} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Food name" name="name" required maxLength={120} defaultValue={initial?.name ?? ""} />
        <Field label="Brand (optional)" name="brand" maxLength={120} defaultValue={initial?.brand ?? ""} />
      </div>

      <label className="block space-y-1.5">
        <span className="text-sm font-medium"><T>Nutrition label basis</T></span>
        <select
          name="basis_kind"
          value={basis}
          onChange={(event) => {
            setBasis(event.target.value as FoodBasis);
            setBasisError("");
          }}
          className="field-input"
        >
          <option value="per_100g">Per 100 g</option>
          <option value="per_label_serving">Per label serving</option>
        </select>
      </label>
      {basis === "per_100g" ? (
        <p className="rounded-lg bg-surface-raised p-3 text-sm text-muted">
          <T>Enter nutrient values for exactly 100 g. Missing label values stay unknown.</T>
        </p>
      ) : (
        <div className="grid gap-4 rounded-lg bg-surface-raised p-4 sm:grid-cols-3">
          <input type="hidden" name={basisError ? undefined : "basis_amount"} value={basisAmount} />
          <Field label="Label basis amount" type="number" min={nutritionInputDisplayBounds(basisInputUnit)?.min} max={nutritionInputDisplayBounds(basisInputUnit)?.max} step="any" required value={basisInputAmount} onChange={(event) => {
            const raw = event.target.value;
            setBasisInputAmount(raw);
            if (raw === "") {
              setBasisAmount("");
              setBasisError("");
              event.currentTarget.setCustomValidity("");
              return;
            }
            const converted = convertNutritionInputToCanonical(raw, basisInputUnit);
            if (converted.ok) {
              setBasisAmount(String(converted.value.amount));
              setBasisUnit(converted.value.unit);
              setBasisError("");
              event.currentTarget.setCustomValidity("");
              basisUnitSelectRef.current?.setCustomValidity("");
            } else {
              setBasisAmount("");
              setBasisError(converted.error);
              event.currentTarget.setCustomValidity(converted.error);
            }
          }} />
          <p className="text-xs text-muted">{formatNutritionUnitEquivalents(basisAmount, basisUnit) ?? ""}</p>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium"><T>Basis unit</T></span>
            <input type="hidden" name="basis_unit" value={basisUnit} />
            <select ref={basisUnitSelectRef} className="field-input" value={basisInputUnit} onChange={(event) => {
              const selected = event.target.value as NutritionDisplayUnit;
              updateBasisUnit(selected, event.currentTarget);
            }}>
              {NUTRITION_DISPLAY_UNITS.map((unit) => <option key={unit.value} value={unit.value}>{unit.label}</option>)}
            </select>
          </label>
          {basisError && <p role="alert" className="text-xs text-danger">{basisError}</p>}
          <Field label="Serving label (optional)" name="serving_label" maxLength={80} defaultValue={initial?.serving_label ?? ""} />
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <input type="hidden" name={servingMassError ? undefined : "serving_mass_g"} value={servingMass} />
        <div className="space-y-1.5">
          <Field label="Mass per serving (optional)" type="number" min={nutritionInputDisplayBounds(servingMassInputUnit)?.min} max={nutritionInputDisplayBounds(servingMassInputUnit)?.max} step="any" value={servingMassInput} onChange={(event) => {
            const raw = event.target.value;
            setServingMassInput(raw);
            changeCanonicalInput(raw, servingMassInputUnit, setServingMass, setServingMassError, event.currentTarget);
          }} hint="Only enter this when the label gives a mass. It allows serving-to-gram math." />
          <p className="text-xs text-muted">{formatNutritionUnitEquivalents(servingMass, "g") ?? ""}</p>
          {servingMassError && <p role="alert" className="text-xs text-danger">{servingMassError}</p>}
          <select aria-label="Mass unit" className="field-input" value={servingMassInputUnit} onChange={(event) => updateServingMassUnit(event.target.value as NutritionDisplayUnit)}>
            {NUTRITION_DISPLAY_UNITS.filter((unit) => MASS_DISPLAY_UNITS.has(unit.value)).map((unit) => <option key={unit.value} value={unit.value}>{unit.label}</option>)}
          </select>
        </div>
        <input type="hidden" name={servingVolumeError ? undefined : "serving_volume_ml"} value={servingVolume} />
        <div className="space-y-1.5">
          <Field label="Volume per serving (optional)" type="number" min={nutritionInputDisplayBounds(servingVolumeInputUnit)?.min} max={nutritionInputDisplayBounds(servingVolumeInputUnit)?.max} step="any" value={servingVolumeInput} onChange={(event) => {
            const raw = event.target.value;
            setServingVolumeInput(raw);
            changeCanonicalInput(raw, servingVolumeInputUnit, setServingVolume, setServingVolumeError, event.currentTarget);
          }} hint="Only enter this when the label gives a volume. Mass and volume are not assumed equivalent." />
          <p className="text-xs text-muted">{formatNutritionUnitEquivalents(servingVolume, "ml") ?? ""}</p>
          {servingVolumeError && <p role="alert" className="text-xs text-danger">{servingVolumeError}</p>}
          <select aria-label="Volume unit" className="field-input" value={servingVolumeInputUnit} onChange={(event) => updateServingVolumeUnit(event.target.value as NutritionDisplayUnit)}>
            {NUTRITION_DISPLAY_UNITS.filter((unit) => VOLUME_DISPLAY_UNITS.has(unit.value)).map((unit) => <option key={unit.value} value={unit.value}>{unit.label}</option>)}
          </select>
        </div>
      </div>

      <fieldset className="space-y-3 rounded-xl border border-border p-4">
        <legend className="px-2 text-sm font-semibold"><T>Nutrients on this basis</T></legend>
        <p className="text-xs text-muted"><T>Blank values are unknown, not zero. Values are user-entered from the label.</T></p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {NUTRIENTS.map(({ key, label, unit }) => (
            <Field
              key={key}
              label={`${label} (${unit})`}
              name={key}
              type="number"
              min="0"
              max="1000000"
              step="any"
              defaultValue={initial?.nutrients[key] ?? ""}
            />
          ))}
        </div>
      </fieldset>

      <Field
        label="Allergen statement (user-entered; blank means unknown)"
        name="allergen_statement"
        maxLength={1500}
        defaultValue={initial?.allergen_statement ?? ""}
        hint="Do not leave this blank to claim allergen-free; blank means the information is unknown."
      />
      <Field
        label="Dietary labels (user-entered, comma separated)"
        name="dietary_tags"
        maxLength={1000}
        defaultValue={initial?.dietary_tags.join(", ") ?? ""}
      />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="is_favorite" value="true" defaultChecked={initial?.is_favorite ?? false} />
        <T>Favorite food</T>
      </label>
      <FormStatus />
      <SubmitButton pendingText="Saving food…" className="btn-primary px-4 py-2">
        {edit ? <T>Save food label</T> : <T>Add to my food library</T>}
      </SubmitButton>
    </ActionForm>
  );
}
