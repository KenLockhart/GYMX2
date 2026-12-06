"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ActionForm, Field, FormStatus, SubmitButton } from "@/components/form-parts";
import {
  calculateRecipeNutrition,
  formatNutrientAmount,
  NUTRIENTS,
  parsePositivePortion,
  scaleRecipeIngredients,
  type FoodNutritionSnapshot,
  type NutritionUnit,
  type RecipeIngredientAmount,
} from "@/lib/nutrition-studio";
import {
  convertCanonicalNutritionAmountToDisplay,
  convertNutritionInputToCanonical,
  formatNutritionInputAmount,
  formatNutritionUnitEquivalents,
  NUTRITION_DISPLAY_UNITS,
  nutritionInputDisplayBounds,
  preferredUsNutritionUnit,
  type NutritionDisplayUnit,
} from "@/lib/nutrition-us-measurements";
import type { ActionState } from "@/lib/types";
import type { NutritionFoodRecord } from "./food-entry-form";
import { T } from "@/i18n/t";

export type SavedRecipe = {
  id: string;
  updated_at: string;
  title: string;
  description: string;
  instructions: string;
  servings: number;
  prep_minutes: number | null;
  cook_minutes: number | null;
  dietary_tags: string[];
  allergen_statement: string;
  ingredients: {
    id: string;
    food_id: string | null;
    amount: number;
    amount_unit: NutritionUnit;
    food_name_snapshot: string;
    food_brand_snapshot: string;
    basis_kind_snapshot: FoodNutritionSnapshot["basis"];
    basis_amount_snapshot: number;
    basis_unit_snapshot: NutritionUnit;
    serving_mass_g_snapshot: number | null;
    serving_volume_ml_snapshot: number | null;
    nutrients_snapshot: FoodNutritionSnapshot["nutrients"];
    allergen_statement_snapshot: string;
    dietary_tags_snapshot: string[];
  }[];
};

type DraftIngredient = {
  key: string;
  id: string | null;
  foodId: string | null;
  // `amount` and `unit` are the exact canonical values posted to the action.
  amount: string;
  unit: NutritionUnit;
  inputAmount: string;
  inputUnit: NutritionDisplayUnit;
  amountError: string;
  foodSnapshot: FoodNutritionSnapshot;
};

function unitLabel(unit: NutritionDisplayUnit): string {
  return NUTRITION_DISPLAY_UNITS.find((item) => item.value === unit)?.label ?? unit;
}

function displayAmount(
  amount: string,
  unit: NutritionUnit,
  inputUnit: NutritionDisplayUnit,
  food: FoodNutritionSnapshot,
): string {
  return formatNutritionInputAmount(amount, unit, inputUnit, 2, {
    servingMassG: food.servingMassG,
    servingVolumeMl: food.servingVolumeMl,
  });
}

export function resolveSelectedRecipeFoodId(
  foods: readonly { id: string }[],
  retainedFoodId: string,
): string {
  return foods.some((food) => food.id === retainedFoodId)
    ? retainedFoodId
    : foods[0]?.id ?? "";
}
function snapshotFromFood(food: NutritionFoodRecord): FoodNutritionSnapshot {
  return {
    foodId: food.id,
    name: food.name,
    brand: food.brand,
    basis: food.basis_kind,
    basisAmount: Number(food.basis_amount),
    basisUnit: food.basis_unit,
    servingMassG: food.serving_mass_g === null ? null : Number(food.serving_mass_g),
    servingVolumeMl: food.serving_volume_ml === null ? null : Number(food.serving_volume_ml),
    nutrients: food.nutrients,
    allergenStatement: food.allergen_statement,
    dietaryTags: food.dietary_tags,
  };
}

function snapshotFromSavedIngredient(ingredient: SavedRecipe["ingredients"][number]): FoodNutritionSnapshot {
  return {
    foodId: ingredient.food_id,
    name: ingredient.food_name_snapshot,
    brand: ingredient.food_brand_snapshot,
    basis: ingredient.basis_kind_snapshot,
    basisAmount: Number(ingredient.basis_amount_snapshot),
    basisUnit: ingredient.basis_unit_snapshot,
    servingMassG: ingredient.serving_mass_g_snapshot === null ? null : Number(ingredient.serving_mass_g_snapshot),
    servingVolumeMl: ingredient.serving_volume_ml_snapshot === null ? null : Number(ingredient.serving_volume_ml_snapshot),
    nutrients: ingredient.nutrients_snapshot,
    allergenStatement: ingredient.allergen_statement_snapshot,
    dietaryTags: ingredient.dietary_tags_snapshot,
  };
}

export function RecipeForm({
  action,
  foods,
  initial,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  foods: NutritionFoodRecord[];
  initial?: SavedRecipe;
}) {
  const [servings, setServings] = useState(String(initial?.servings ?? 2));
  const [scaleTarget, setScaleTarget] = useState(String(initial?.servings ?? 2));
  const [selectedFoodId, setSelectedFoodId] = useState(foods[0]?.id ?? "");
  const effectiveSelectedFoodId = resolveSelectedRecipeFoodId(foods, selectedFoodId);
  const initialNewAmount = convertNutritionInputToCanonical("1", "oz");
  const [newAmount, setNewAmount] = useState("1");
  const [newUnit, setNewUnit] = useState<NutritionDisplayUnit>("oz");
  const [newCanonicalAmount, setNewCanonicalAmount] = useState<number | null>(
    initialNewAmount.ok ? initialNewAmount.value.amount : null,
  );
  const [newCanonicalUnit, setNewCanonicalUnit] = useState<NutritionUnit>(
    initialNewAmount.ok ? initialNewAmount.value.unit : "g",
  );
  const [newAmountError, setNewAmountError] = useState("");
  const [scaleError, setScaleError] = useState("");
  const [lines, setLines] = useState<DraftIngredient[]>(() =>
    (initial?.ingredients ?? []).map((item) => ({
      key: item.id,
      id: item.id,
      foodId: item.food_id,
      amount: String(item.amount),
      unit: item.amount_unit,
      inputAmount: formatNutritionInputAmount(String(item.amount), item.amount_unit, preferredUsNutritionUnit(item.amount_unit)),
      inputUnit: preferredUsNutritionUnit(item.amount_unit),
      amountError: "",
      foodSnapshot: snapshotFromSavedIngredient(item),
    })),
  );
  const lineAmountInputs = useRef(new Map<string, HTMLInputElement>());
  useEffect(() => {
    for (const line of lines) {
      lineAmountInputs.current.get(line.key)?.setCustomValidity(line.amountError);
    }
  }, [lines]);
  const foodsById = useMemo(() => new Map(foods.map((item) => [item.id, item])), [foods]);

  const previewIngredients = useMemo<RecipeIngredientAmount[]>(() =>
    lines.flatMap((line) => {
      const amount = line.amountError ? null : parsePositivePortion(line.amount);
      const food = line.foodId === line.foodSnapshot.foodId
        ? line.foodSnapshot
        : line.foodId ? foodsById.get(line.foodId) ? snapshotFromFood(foodsById.get(line.foodId)!) : null : null;
      return food && amount !== null
        ? [{ id: line.key, amount, unit: line.unit, food }]
        : [{ id: line.key, amount: Number.NaN, unit: line.unit, food: line.foodSnapshot }];
    }), [foodsById, lines]);
  const nutrition = calculateRecipeNutrition(previewIngredients, Number(servings));
  const hiddenIngredients = JSON.stringify(lines.map((line) => ({
    id: line.id,
    food_id: line.foodId,
    amount: line.amountError ? null : parsePositivePortion(line.amount),
    unit: line.unit,
  })));
  const newAmountCanonical = newCanonicalAmount === null || newAmountError
    ? { ok: false as const, error: newAmountError || "Enter a finite positive amount before adding this ingredient." }
    : { ok: true as const, value: { amount: newCanonicalAmount, unit: newCanonicalUnit } };
  const newAmountBounds = nutritionInputDisplayBounds(newUnit, 0);

  function updateLine(key: string, updates: Partial<DraftIngredient>) {
    setLines((current) => current.map((line) => {
      if (line.key !== key) return line;
      if (updates.foodId !== undefined && updates.foodId !== line.foodId) {
        const food = updates.foodId ? foodsById.get(updates.foodId) : undefined;
        const foodSnapshot = food ? snapshotFromFood(food) : line.foodSnapshot;
        const measurement = {
          servingMassG: foodSnapshot.servingMassG,
          servingVolumeMl: foodSnapshot.servingVolumeMl,
        };
        const converted = convertCanonicalNutritionAmountToDisplay(line.amount, line.unit, line.inputUnit, measurement);
        return {
          ...line,
          ...updates,
          foodSnapshot,
          amount: line.amount,
          inputAmount: converted === null ? "" : displayAmount(line.amount, line.unit, line.inputUnit, foodSnapshot),
          amountError: converted === null
            ? "This unit cannot represent the saved amount without an explicit food measurement. Enter a new amount or choose a compatible unit."
            : "",
        };
      }
      return { ...line, ...updates };
    }));
  }

  function updateLineAmount(key: string, inputAmount: string, input: HTMLInputElement) {
    const line = lines.find((item) => item.key === key);
    if (!line) return;
    if (inputAmount === "") {
      input.setCustomValidity("");
      setLines((current) => current.map((item) => item.key === key
       ? { ...item, inputAmount, amountError: "Enter a finite positive amount." }
        : item));
      return;
    }
    const conversion = convertNutritionInputToCanonical(inputAmount, line.inputUnit);
    input.setCustomValidity(conversion.ok ? "" : conversion.error);
    setLines((current) => current.map((item) => item.key === key
      ? conversion.ok
        ? {
          ...item,
          inputAmount,
          amount: String(conversion.value.amount),
          unit: conversion.value.unit,
          amountError: "",
        }
        : { ...item, inputAmount, amountError: conversion.error }
      : item));
  }

  function updateLineUnit(key: string, inputUnit: NutritionDisplayUnit) {
    setLines((current) => current.map((line) => {
      if (line.key !== key) return line;
      const measurement = {
        servingMassG: line.foodSnapshot.servingMassG,
        servingVolumeMl: line.foodSnapshot.servingVolumeMl,
      };
      const converted = convertCanonicalNutritionAmountToDisplay(line.amount, line.unit, inputUnit, measurement);
      return {
        ...line,
        inputUnit,
        inputAmount: converted === null ? "" : displayAmount(line.amount, line.unit, inputUnit, line.foodSnapshot),
        amount: line.amount,
        amountError: converted === null
          ? "This unit cannot represent the saved amount without an explicit food measurement. Enter a new amount or choose a compatible unit."
          : "",
      };
    }));
  }

  function updateNewAmount(value: string, input: HTMLInputElement) {
    setNewAmount(value);
    if (value === "") {
      setNewCanonicalAmount(null);
      setNewAmountError("Enter a finite positive amount before adding this ingredient.");
      input.setCustomValidity("");
      return;
    }
    const converted = convertNutritionInputToCanonical(value, newUnit);
    setNewCanonicalAmount(converted.ok ? converted.value.amount : null);
    setNewCanonicalUnit(converted.ok ? converted.value.unit : newCanonicalUnit);
    setNewAmountError(converted.ok ? "" : converted.error);
    input.setCustomValidity(converted.ok ? "" : converted.error);
  }

  function updateNewUnit(unit: NutritionDisplayUnit) {
    const food = foodsById.get(effectiveSelectedFoodId);
    const measurement = food ? {
      servingMassG: food.serving_mass_g,
      servingVolumeMl: food.serving_volume_ml,
    } : undefined;
    const displayed = newCanonicalAmount === null
      ? null
      : convertCanonicalNutritionAmountToDisplay(newCanonicalAmount, newCanonicalUnit, unit, measurement);
    setNewUnit(unit);
    if (displayed === null) {
      setNewAmount("");
      setNewAmountError("This unit cannot represent the saved amount without an explicit food measurement. Enter a new amount or choose a compatible unit.");
      return;
    }
    setNewAmount(formatNutritionInputAmount(newCanonicalAmount, newCanonicalUnit, unit, 2, measurement));
    setNewAmountError("");
  }

  function addIngredient() {
    const food = foodsById.get(effectiveSelectedFoodId);
    if (!food || !newAmountCanonical.ok) return;
    setLines((current) => [...current, {
      key: crypto.randomUUID(),
      id: null,
      foodId: food.id,
      amount: String(newAmountCanonical.value.amount),
      unit: newAmountCanonical.value.unit,
      inputAmount: newAmount,
      inputUnit: newUnit,
      amountError: "",
      foodSnapshot: snapshotFromFood(food),
    }]);
  }

  function scaleIngredients() {
    setScaleError("");
    const currentServings = Number(servings);
    const target = Number(scaleTarget);
    const scaled = scaleRecipeIngredients(previewIngredients, currentServings, target);
    if (!scaled) {
      setScaleError("Enter valid serving counts and finite positive ingredient amounts before scaling.");
      return;
    }
    const amountByKey = new Map(scaled.map((item) => [item.id, item.amount]));
    setLines((current) => current.map((line) => {
      const amount = amountByKey.get(line.key) ?? Number(line.amount);
      const canonicalAmount = String(amount);
      const measurement = {
        servingMassG: line.foodSnapshot.servingMassG,
        servingVolumeMl: line.foodSnapshot.servingVolumeMl,
      };
      const converted = convertCanonicalNutritionAmountToDisplay(canonicalAmount, line.unit, line.inputUnit, measurement);
      return {
        ...line,
        amount: canonicalAmount,
        inputAmount: converted === null ? "" : displayAmount(canonicalAmount, line.unit, line.inputUnit, line.foodSnapshot),
        amountError: converted === null
          ? "This unit cannot represent the saved amount without an explicit food measurement. Enter a new amount or choose a compatible unit."
          : "",
      };
    }));
    setServings(String(target));
  }

  return (
    <ActionForm action={action} className="space-y-6">
      {initial && <input type="hidden" name="recipe_id" value={initial.id} />}
      <input type="hidden" name="ingredients_json" value={hiddenIngredients} readOnly />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Recipe name" name="title" required maxLength={120} defaultValue={initial?.title ?? ""} />
        <Field label="Yield (servings)" name="servings" type="number" min="1" max="100" step="1" required value={servings} onChange={(event) => setServings(event.target.value)} />
      </div>
      <label className="block space-y-1.5">
        <span className="text-sm font-medium"><T>Description (optional)</T></span>
        <textarea name="description" maxLength={2000} rows={3} className="field-input" defaultValue={initial?.description ?? ""} />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Preparation minutes" name="prep_minutes" type="number" min="0" max="1440" step="1" defaultValue={initial?.prep_minutes ?? ""} />
        <Field label="Cooking minutes" name="cook_minutes" type="number" min="0" max="1440" step="1" defaultValue={initial?.cook_minutes ?? ""} />
      </div>

      <section className="space-y-4 rounded-2xl border border-border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl"><T>Ingredients</T></h2>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Scale to servings" type="number" min="1" max="100" step="1" value={scaleTarget} onChange={(event) => setScaleTarget(event.target.value)} />
            <button type="button" className="btn-secondary px-3 py-2 text-sm" onClick={scaleIngredients}>
              <T>Scale amounts</T>
            </button>
          </div>
        </div>
        {foods.length === 0 && lines.length === 0 ? (
          <p className="text-sm text-muted"><T>Add a food to your private library before building a recipe.</T></p>
        ) : (
          <div className="space-y-3">
            {lines.map((line) => (
              <div key={line.key} className="grid gap-3 rounded-xl bg-surface-raised p-3 sm:grid-cols-[minmax(0,2fr)_1fr_1fr_auto] sm:items-end">
                <label className="block space-y-1.5">
                  <span className="text-sm font-medium"><T>Food</T></span>
                  <select
                    value={line.foodId ?? ""}
                    onChange={(event) => updateLine(line.key, { foodId: event.target.value || null })}
                    className="field-input"
                  >
                    {line.foodId === null && <option value="">{line.foodSnapshot.name} · saved snapshot</option>}
                    {line.foodId && !foodsById.has(line.foodId) && (
                      <option value={line.foodId}>{line.foodSnapshot.name} · saved snapshot</option>
                    )}
                    {foods.map((food) => <option key={food.id} value={food.id}>{food.name}{food.brand ? ` · ${food.brand}` : ""}</option>)}
                  </select>
                </label>
                <div>
                  <Field ref={(input: HTMLInputElement | null) => {
                    if (input) lineAmountInputs.current.set(line.key, input);
                    else lineAmountInputs.current.delete(line.key);
                  }} label="Amount" type="number" min={nutritionInputDisplayBounds(line.inputUnit, 0)?.min} max={nutritionInputDisplayBounds(line.inputUnit, 0)?.max} step="any" required value={line.inputAmount} onChange={(event) => updateLineAmount(line.key, event.target.value, event.currentTarget)} />
                  <p className="mt-1 text-xs text-muted">{formatNutritionUnitEquivalents(line.amount, line.unit) ?? ""}</p>
                  {line.amountError && <p role="alert" className="mt-1 text-xs text-danger">{line.amountError}</p>}
                </div>
                <label className="block space-y-1.5">
                  <span className="text-sm font-medium"><T>Unit</T></span>
                  <select value={line.inputUnit} onChange={(event) => updateLineUnit(line.key, event.target.value as NutritionDisplayUnit)} className="field-input">
                    {NUTRITION_DISPLAY_UNITS.map((unit) => <option key={unit.value} value={unit.value}>{unit.label}</option>)}
                  </select>
                </label>
                <button type="button" className="btn-secondary px-3 py-2 text-sm" onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}>
                  <T>Remove</T>
                </button>
              </div>
            ))}
          </div>
        )}
        {foods.length > 0 && (
          <div className="grid gap-2 sm:grid-cols-[minmax(0,2fr)_1fr_1fr_auto] sm:items-end">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium"><T>Add food</T></span>
              <select value={effectiveSelectedFoodId} onChange={(event) => setSelectedFoodId(event.target.value)} className="field-input">
                {foods.map((food) => <option key={food.id} value={food.id}>{food.name}{food.brand ? ` · ${food.brand}` : ""}</option>)}
              </select>
            </label>
            <div>
              <Field label="Amount" type="number" min={newAmountBounds?.min} max={newAmountBounds?.max} step="any" value={newAmount} onChange={(event) => updateNewAmount(event.target.value, event.currentTarget)} />
              <p className="mt-1 text-xs text-muted">{newAmountCanonical.ok
                ? formatNutritionUnitEquivalents(newAmountCanonical.value.amount, newAmountCanonical.value.unit) ?? unitLabel(newUnit)
                : unitLabel(newUnit)}</p>
              {!newAmountCanonical.ok && <p role="alert" className="text-xs text-danger">{newAmountCanonical.error}</p>}
            </div>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium"><T>Unit</T></span>
              <select value={newUnit} onChange={(event) => updateNewUnit(event.target.value as NutritionDisplayUnit)} className="field-input">
                {NUTRITION_DISPLAY_UNITS.map((unit) => <option key={unit.value} value={unit.value}>{unit.label}</option>)}
              </select>
            </label>
            <button type="button" className="btn-secondary px-3 py-2 text-sm" onClick={addIngredient} disabled={!newAmountCanonical.ok || !effectiveSelectedFoodId}>
              <T>Add ingredient</T>
            </button>
          </div>
        )}
        {scaleError && <p role="alert" className="text-sm text-danger">{scaleError}</p>}
        {nutrition.warnings.map((warning) => <p key={warning} className="text-xs text-muted">{warning}</p>)}
        <div className="rounded-xl border border-border p-4">
          <h3 className="font-semibold"><T>Estimated recipe nutrition</T></h3>
          <p className="mb-3 text-xs text-muted"><T>Known values only; a missing nutrient or unconvertible unit stays unknown. Display values are rounded.</T></p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {NUTRIENTS.map(({ key, label, unit }) => (
              <p key={key} className="text-sm">
                <span className="font-medium">{label}:</span> {formatNutrientAmount(nutrition.perServing[key].amount, unit)}
              </p>
            ))}
          </div>
        </div>
      </section>

      <label className="block space-y-1.5">
        <span className="text-sm font-medium"><T>Preparation and cooking instructions</T></span>
        <textarea name="instructions" maxLength={12000} rows={8} className="field-input" defaultValue={initial?.instructions ?? ""} />
      </label>
      <Field label="Dietary labels (user-entered, comma separated)" name="dietary_tags" maxLength={1000} defaultValue={initial?.dietary_tags.join(", ") ?? ""} />
      <Field
        label="Allergen statement (user-entered; blank means unknown)"
        name="allergen_statement"
        maxLength={1500}
        defaultValue={initial?.allergen_statement ?? ""}
        hint="An empty statement is unknown; it does not mean allergen-free. Ingredient labels may differ."
      />
      <FormStatus />
      <SubmitButton pendingText="Saving recipe…" className="btn-primary px-4 py-2">
        {initial ? <T>Save recipe</T> : <T>Create private recipe</T>}
      </SubmitButton>
    </ActionForm>
  );
}
