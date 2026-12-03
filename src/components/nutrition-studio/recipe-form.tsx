"use client";

import { useMemo, useState } from "react";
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
  amount: string;
  unit: NutritionUnit;
  foodSnapshot: FoodNutritionSnapshot;
};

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
  const [newAmount, setNewAmount] = useState("1");
  const [newUnit, setNewUnit] = useState<NutritionUnit>("serving");
  const [scaleError, setScaleError] = useState("");
  const [lines, setLines] = useState<DraftIngredient[]>(() =>
    (initial?.ingredients ?? []).map((item) => ({
      key: item.id,
      id: item.id,
      foodId: item.food_id,
      amount: String(item.amount),
      unit: item.amount_unit,
      foodSnapshot: snapshotFromSavedIngredient(item),
    })),
  );
  const foodsById = useMemo(() => new Map(foods.map((item) => [item.id, item])), [foods]);

  const previewIngredients = useMemo<RecipeIngredientAmount[]>(() =>
    lines.flatMap((line) => {
      const amount = parsePositivePortion(line.amount);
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
    amount: line.amount,
    unit: line.unit,
  })));

  function updateLine(key: string, updates: Partial<DraftIngredient>) {
    setLines((current) => current.map((line) => {
      if (line.key !== key) return line;
      if (updates.foodId !== undefined && updates.foodId !== line.foodId) {
        const food = updates.foodId ? foodsById.get(updates.foodId) : undefined;
        return {
          ...line,
          ...updates,
          foodSnapshot: food ? snapshotFromFood(food) : line.foodSnapshot,
        };
      }
      return { ...line, ...updates };
    }));
  }

  function addIngredient() {
    const food = foodsById.get(effectiveSelectedFoodId);
    const amount = parsePositivePortion(newAmount);
    if (!food || amount === null) return;
    setLines((current) => [...current, {
      key: crypto.randomUUID(),
      id: null,
      foodId: food.id,
      amount: String(amount),
      unit: newUnit,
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
    setLines((current) => current.map((line) => ({
      ...line,
      amount: String(amountByKey.get(line.key) ?? line.amount),
    })));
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
                <Field label="Amount" type="number" min="0.0001" max="1000000" step="any" value={line.amount} onChange={(event) => updateLine(line.key, { amount: event.target.value })} />
                <label className="block space-y-1.5">
                  <span className="text-sm font-medium"><T>Unit</T></span>
                  <select value={line.unit} onChange={(event) => updateLine(line.key, { unit: event.target.value as NutritionUnit })} className="field-input">
                    <option value="g">g</option><option value="ml">ml</option><option value="serving"><T>serving</T></option>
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
            <Field label="Amount" type="number" min="0.0001" max="1000000" step="any" value={newAmount} onChange={(event) => setNewAmount(event.target.value)} />
            <label className="block space-y-1.5">
              <span className="text-sm font-medium"><T>Unit</T></span>
              <select value={newUnit} onChange={(event) => setNewUnit(event.target.value as NutritionUnit)} className="field-input">
                <option value="g">g</option><option value="ml">ml</option><option value="serving"><T>serving</T></option>
              </select>
            </label>
            <button type="button" className="btn-secondary px-3 py-2 text-sm" onClick={addIngredient}>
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
