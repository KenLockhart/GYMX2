"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { ActionForm, Field, FormStatus, SubmitButton } from "@/components/form-parts";
import { NUTRIENTS } from "@/lib/nutrition-studio";
import {
  convertNutritionInputToCanonical,
  formatNutritionInputAmount,
  formatNutritionUnitEquivalents,
  nutritionInputDisplayBounds,
  type NutritionDisplayUnit,
} from "@/lib/nutrition-us-measurements";
import {
  WHOLE_FOOD_ALLERGENS,
  WHOLE_FOOD_CATEGORIES,
} from "@/lib/whole-food-catalog";
import type { ActionState } from "@/lib/types";
import { T } from "@/i18n/t";
import { createPrivateWholeFood, submitPrivateWholeFood } from "@/app/(app)/nutrition-studio/catalog-actions";

type WholeFoodCreateState = ActionState & {
  createdFoodId?: string;
  catalogRevision?: number;
};

const CATEGORY_LABELS: Record<(typeof WHOLE_FOOD_CATEGORIES)[number], string> = {
  meat: "Meat",
  poultry: "Poultry",
  seafood: "Seafood",
  produce: "Produce",
  dairy_eggs: "Dairy and eggs",
  whole_grains: "Whole grains",
  legumes: "Legumes",
  nuts_seeds: "Nuts and seeds",
  spices_herbs: "Spices and herbs",
  oils_fats: "Oils and fats",
  other: "Other",
};

const ALLERGEN_LABELS: Record<(typeof WHOLE_FOOD_ALLERGENS)[number], string> = {
  milk: "Milk",
  eggs: "Eggs",
  fish: "Fish",
  shellfish: "Crustacean shellfish",
  tree_nuts: "Tree nuts",
  peanuts: "Peanuts",
  wheat: "Wheat",
  soy: "Soy",
  sesame: "Sesame",
};

export function PrivateWholeFoodForm() {
  const formRef = useRef<HTMLFormElement>(null);
  const [state, setState] = useState<WholeFoodCreateState>({});
  const [pending, startTransition] = useTransition();
  const [editedSinceSave, setEditedSinceSave] = useState(false);
  const [portionInput, setPortionInput] = useState("");
  const [portionUnit, setPortionUnit] = useState<NutritionDisplayUnit>("oz");
  const [portionGrams, setPortionGrams] = useState("");
  const [portionError, setPortionError] = useState("");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (portionError || (portionInput && !portionGrams)) {
      setPortionError("Enter a valid positive measured mass, or clear the optional portion amount.");
      return;
    }
    const data = new FormData(event.currentTarget);
    startTransition(async () => {
      try {
        const result = await createPrivateWholeFood({}, data);
        setState(result);
        if (!result.error) {
          formRef.current?.reset();
          setEditedSinceSave(false);
          setPortionInput("");
          setPortionUnit("oz");
          setPortionGrams("");
          setPortionError("");
        }
      } catch {
        setState({ error: "We couldn't save this private food. Check the fields and try again." });
      }
    });
  }

  return (
    <div className="space-y-5">
      <form ref={formRef} onSubmit={submit} onChange={() => setEditedSinceSave(true)} className="space-y-4">
        <h3 className="text-xl font-semibold"><T>Add a whole food</T></h3>
        <p className="text-sm text-muted"><T>Enter one food in its natural form. Blank nutrient values stay unknown. Manual allergen entries are not verified: selected allergens remain marked as needing review, and no selection remains unknown.</T></p>
        <Field label="Whole food name" name="name" required maxLength={120} />
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium"><T>Food category</T></span>
            <select name="category" className="field-input min-h-11" required defaultValue="">
              <option value="" disabled><T>Choose a category</T></option>
              {WHOLE_FOOD_CATEGORIES.map((category) => <option key={category} value={category}>{CATEGORY_LABELS[category]}</option>)}
            </select>
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium"><T>Produce type (only for Produce)</T></span>
            <select name="subcategory" className="field-input min-h-11" defaultValue="">
              <option value=""><T>Choose if applicable</T></option>
              <option value="vegetables"><T>Vegetables</T></option>
              <option value="fruits"><T>Fruits</T></option>
            </select>
          </label>
        </div>

        <fieldset className="space-y-3 rounded-xl border border-border p-4">
          <legend className="px-2 text-sm font-semibold"><T>Possible allergens</T></legend>
          <p className="text-xs text-muted"><T>Select any known or possible allergens. Manual entries remain unverified and include an unknown marker until Admin review.</T></p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {WHOLE_FOOD_ALLERGENS.map((allergen) => (
              <label key={allergen} className="flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                <input type="checkbox" name="allergen" value={allergen} />
                <T>{ALLERGEN_LABELS[allergen]}</T>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="space-y-3 rounded-xl border border-border p-4">
          <legend className="px-2 text-sm font-semibold"><T>Nutrients per 100 g</T></legend>
          <p className="text-xs text-muted"><T>Leave a nutrient blank if you do not know it. Blank is saved as unknown, never as zero.</T></p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {NUTRIENTS.map(({ key, label, unit }) => (
              <Field key={key} label={`${label} (${unit})`} name={key} type="number" min="0" max="1000000" step="any" />
            ))}
          </div>
        </fieldset>

        <fieldset className="space-y-3 rounded-xl border border-border p-4">
          <legend className="px-2 text-sm font-semibold"><T>Optional serving portion</T></legend>
          <p className="text-xs text-muted"><T>Only add a portion when you know its weight in grams.</T></p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Portion label" name="portion_label" maxLength={80} />
            <input type="hidden" name={portionError ? undefined : "portion_grams"} value={portionGrams} />
            <div className="space-y-1.5">
              <Field label="Portion weight" type="number" min={nutritionInputDisplayBounds(portionUnit, 0)?.min} max={nutritionInputDisplayBounds(portionUnit, 0)?.max} step="any" value={portionInput} onChange={(event) => {
                const value = event.target.value;
                setPortionInput(value);
                const converted = convertNutritionInputToCanonical(value, portionUnit);
                const validMass = converted.ok && converted.value.unit === "g";
                const error = validMass || value === "" ? "" : converted.ok ? "Choose a mass unit for a gram portion." : converted.error;
                setPortionGrams(validMass ? String(converted.value.amount) : "");
                setPortionError(error);
                event.currentTarget.setCustomValidity(error);
              }} />
              <select aria-label="Portion weight unit" className="field-input" value={portionUnit} onChange={(event) => {
                const selected = event.target.value as NutritionDisplayUnit;
                setPortionUnit(selected);
                if (portionGrams) {
                  setPortionInput(formatNutritionInputAmount(portionGrams, "g", selected));
                  setPortionError("");
                }
              }}>
                <option value="oz">oz (weight)</option><option value="lb">lb</option><option value="g">g</option>
              </select>
              <p className="text-xs text-muted">{formatNutritionUnitEquivalents(portionGrams, "g") ?? ""}</p>
              {portionError && <p role="alert" className="text-xs text-danger">{portionError}</p>}
            </div>
          </div>
        </fieldset>

        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" name="single_ingredient" value="true" />
          <T>I confirm this is one ingredient in its natural form.</T>
        </label>
        <p className="text-xs text-muted"><T>This remains a private food entry. Submission for catalog review is a separate step after saving.</T></p>
        {state.error && <p role="alert" className="text-sm text-danger">{state.error}</p>}
        {state.message && <p role="status" className="text-sm text-success">{state.message}</p>}
        <button type="submit" disabled={pending} className="btn-primary min-h-11 px-4 py-2">
          {pending ? <T>Saving private food…</T> : <T>Add to My Foods</T>}
        </button>
      </form>

      {state.createdFoodId && state.catalogRevision && !editedSinceSave && (
        <section className="space-y-3 rounded-xl border border-border bg-surface-raised p-4">
          <div>
            <h3 className="font-semibold"><T>Private food saved</T></h3>
            <p className="text-sm text-muted"><T>You can use this food in your own recipes now. Catalog submission is optional and requires a confirmed single ingredient and current Nutritionist review access.</T></p>
          </div>
          <ActionForm action={submitPrivateWholeFood} className="flex flex-wrap items-center gap-3">
            <input type="hidden" name="food_id" value={state.createdFoodId} />
            <input type="hidden" name="expected_revision" value={state.catalogRevision} />
            <SubmitButton pendingText="Submitting…" className="btn-secondary min-h-11 px-4 py-2">
              <T>Submit this revision for catalog review</T>
            </SubmitButton>
            <FormStatus />
          </ActionForm>
        </section>
      )}
    </div>
  );
}
