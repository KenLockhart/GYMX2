"use client";

import { useState } from "react";
import { ActionForm, Field, FormStatus, SubmitButton } from "@/components/form-parts";
import { NUTRIENTS, type FoodBasis, type FoodNutritionSnapshot } from "@/lib/nutrition-studio";
import type { ActionState } from "@/lib/types";
import { T } from "@/i18n/t";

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
          onChange={(event) => setBasis(event.target.value as FoodBasis)}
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
          <Field
            label="Label basis amount"
            name="basis_amount"
            type="number"
            min="0.0001"
            max="1000000"
            step="any"
            required
            defaultValue={initial?.basis_kind === "per_label_serving" ? initial.basis_amount : ""}
          />
          <label className="block space-y-1.5">
            <span className="text-sm font-medium"><T>Basis unit</T></span>
            <select name="basis_unit" className="field-input" defaultValue={initial?.basis_kind === "per_label_serving" ? initial.basis_unit : "g"}>
              <option value="g">g</option>
              <option value="ml">ml</option>
              <option value="serving"><T>serving</T></option>
            </select>
          </label>
          <Field label="Serving label (optional)" name="serving_label" maxLength={80} defaultValue={initial?.serving_label ?? ""} />
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Mass per serving in grams (optional)"
          name="serving_mass_g"
          type="number"
          min="0.0001"
          max="1000000"
          step="any"
          defaultValue={initial?.serving_mass_g ?? ""}
          hint="Only enter this when the label gives a mass. It allows serving-to-gram math."
        />
        <Field
          label="Volume per serving in milliliters (optional)"
          name="serving_volume_ml"
          type="number"
          min="0.0001"
          max="1000000"
          step="any"
          defaultValue={initial?.serving_volume_ml ?? ""}
          hint="Only enter this when the label gives a volume. Mass and volume are not assumed equivalent."
        />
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
