"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { ActionForm, Field, FormStatus, SubmitButton } from "@/components/form-parts";
import { NUTRIENTS } from "@/lib/nutrition-studio";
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
import {
  addNutritionJournalFoodOrRecipe,
  addNutritionJournalManualFood,
  addNutritionJournalWater,
  deleteNutritionJournalEntry,
  saveNutritionJournalDay,
  saveNutritionJournalPreference,
  updateNutritionJournalEntry,
} from "@/app/(app)/nutrition-journal/actions";
import {
  calculateJournalEntryNutrition,
  formatJournalNutrientAmount,
  formatJournalQuantity,
  formatJournalDay,
  journalEntryHasConvertiblePortion,
  sumJournalNutrition,
  totalJournalWaterMl,
  type JournalFoodChoice,
  type JournalMealSlot,
  type JournalRecipeChoice,
  type NutritionJournalDay,
  type NutritionJournalEntry,
} from "@/lib/nutrition-journal";

type History = {
  days: NutritionJournalDay[];
  entries: NutritionJournalEntry[];
  total: number;
  page: number;
  pageSize: number;
};

export type NutritionJournalData = {
  today: string;
  day: NutritionJournalDay | null;
  entries: NutritionJournalEntry[];
  foods: JournalFoodChoice[];
  recipes: JournalRecipeChoice[];
  hideCalorieAmounts: boolean;
  history: History;
};

const slots: { value: JournalMealSlot; label: string }[] = [
  { value: "breakfast", label: "Breakfast" },
  { value: "lunch", label: "Lunch" },
  { value: "dinner", label: "Dinner" },
  { value: "snack", label: "Snack" },
];

const MASS_UNITS: NutritionDisplayUnit[] = ["g", "oz", "lb"];
const VOLUME_UNITS: NutritionDisplayUnit[] = ["ml", "tsp", "tbsp", "fl_oz", "cup_us", "cup_label", "pt", "qt", "gal"];

function NutritionAmountInput({
  id,
  label,
  amountName,
  unitName,
  canonicalAmount,
  canonicalUnit,
  defaultAmount = "",
  defaultDisplayUnit,
  allowedUnits = NUTRITION_DISPLAY_UNITS.map((unit) => unit.value),
  required = false,
  max = 1_000_000,
  canonicalUnitValue,
}: {
  id: string;
  label: string;
  amountName: string;
  unitName?: string;
  canonicalAmount?: number | string | null;
  canonicalUnit: "g" | "ml" | "serving";
  defaultAmount?: string;
  defaultDisplayUnit?: NutritionDisplayUnit;
  allowedUnits?: NutritionDisplayUnit[];
  required?: boolean;
  max?: number;
  canonicalUnitValue?: string;
}) {
  const startingUnit = defaultDisplayUnit ?? preferredUsNutritionUnit(canonicalUnit);
  const initialConversion = canonicalAmount === null || canonicalAmount === undefined
    ? convertNutritionInputToCanonical(defaultAmount, startingUnit)
    : null;
  const [savedAmount, setSavedAmount] = useState(canonicalAmount === null || canonicalAmount === undefined
    ? initialConversion?.ok ? String(initialConversion.value.amount) : ""
    : String(canonicalAmount));
  const [savedUnit, setSavedUnit] = useState<"g" | "ml" | "serving">(
    canonicalAmount === null || canonicalAmount === undefined
      ? initialConversion?.ok ? initialConversion.value.unit : canonicalUnit
      : canonicalUnit,
  );
  const [inputUnit, setInputUnit] = useState<NutritionDisplayUnit>(startingUnit);
  const [inputAmount, setInputAmount] = useState(canonicalAmount === null || canonicalAmount === undefined
    ? defaultAmount
    : formatNutritionInputAmount(canonicalAmount, canonicalUnit, startingUnit));
  const [error, setError] = useState("");
  const unitSelectRef = useRef<HTMLSelectElement>(null);
  const amountInputRef = useRef<HTMLInputElement>(null);

  function updateAmount(value: string, input: HTMLInputElement) {
    setInputAmount(value);
    if (value === "") {
      setSavedAmount("");
      setError("");
      input.setCustomValidity("");
      return;
    }
    const converted = convertNutritionInputToCanonical(value, inputUnit);
    if (!converted.ok) {
      setError(converted.error);
      input.setCustomValidity(converted.error);
      return;
    }
    setSavedAmount(String(converted.value.amount));
    setSavedUnit(converted.value.unit);
    setError("");
    input.setCustomValidity("");
    unitSelectRef.current?.setCustomValidity("");
  }

  function updateUnit(unit: NutritionDisplayUnit, select: HTMLSelectElement) {
    setInputUnit(unit);
    if (savedAmount === "" && inputAmount === "") {
      setError("");
      select.setCustomValidity("");
      amountInputRef.current?.setCustomValidity("");
      return;
    }
    const displayed = convertCanonicalNutritionAmountToDisplay(savedAmount, savedUnit, unit);
    setInputAmount(displayed === null ? "" : formatNutritionInputAmount(savedAmount, savedUnit, unit));
    if (displayed === null) {
      const message = "This unit does not match the saved amount dimension. Enter a new amount in this unit or choose a compatible unit.";
      setError(message);
      select.setCustomValidity(message);
      amountInputRef.current?.setCustomValidity(message);
    } else {
      setError("");
      select.setCustomValidity("");
      amountInputRef.current?.setCustomValidity("");
    }
  }

  const bounds = nutritionInputDisplayBounds(inputUnit, 0.0001, max);

  return <div className="space-y-1.5">
    <input type="hidden" name={error ? undefined : amountName} value={savedAmount} />
    {unitName && <input type="hidden" name={error ? undefined : unitName} value={canonicalUnitValue ?? savedUnit} />}
    <label htmlFor={id} className="block space-y-1.5">
      <span className="text-sm font-medium">{label}</span>
      <input ref={amountInputRef} id={id} type="number" inputMode="decimal" min={bounds?.min} max={bounds?.max} step="any" required={required} value={inputAmount} onChange={(event) => updateAmount(event.target.value, event.currentTarget)} className="field-input" />
    </label>
    {allowedUnits.length > 1 && <select ref={unitSelectRef} aria-label={`${label} unit`} className="field-input" value={inputUnit} onChange={(event) => updateUnit(event.target.value as NutritionDisplayUnit, event.currentTarget)}>
      {allowedUnits.map((unit) => {
        const option = NUTRITION_DISPLAY_UNITS.find((item) => item.value === unit);
        return <option key={unit} value={unit}>{option?.label ?? unit}</option>;
      })}
    </select>}
    <p className="text-xs text-muted">{formatNutritionUnitEquivalents(savedAmount, savedUnit) ?? ""}</p>
    {error && <p role="alert" className="text-xs text-danger">{error}</p>}
  </div>;
}

function HiddenToday({ today, revision }: { today: string; revision: number }) {
  return <><input type="hidden" name="entry_date" value={today} /><input type="hidden" name="revision" value={revision} /></>;
}

function nutrientLabel(key: string): string {
  return NUTRIENTS.find((item) => item.key === key)?.label ?? key;
}

function nutrientLine(entry: NutritionJournalEntry, hideCalories: boolean) {
  const values = calculateJournalEntryNutrition(entry);
  if (!values) return null;
  const visible = NUTRIENTS.filter(({ key }) => values[key].amount !== null || key === "energy_kcal");
  return <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
    {visible.map(({ key, unit }) => {
      const amount = values[key].amount;
      const label = formatJournalNutrientAmount(amount, unit, key === "energy_kcal" && hideCalories);
      return <li key={key}>{nutrientLabel(key)}: {label}</li>;
    })}
  </ul>;
}

function EntryCard({ entry, today, revision, hideCalories, editable }: {
  entry: NutritionJournalEntry;
  today: string;
  revision: number;
  hideCalories: boolean;
  editable: boolean;
}) {
  const isWater = entry.entry_type === "water";
  const foodTitle = entry.food_snapshot?.name ?? "Food entry";
  const sourceTitle = entry.entry_type === "recipe" ? entry.recipe_snapshot?.title ?? "Recipe entry" : foodTitle;
  const slot = slots.find((item) => item.value === entry.meal_slot)?.label;
  const portionConvertible = journalEntryHasConvertiblePortion(entry);
  return <article className="rounded-xl border border-border bg-surface p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h4 className="font-semibold">{isWater ? "Water" : sourceTitle}</h4>
        <p className="text-sm text-muted">
          {isWater
            ? formatNutritionUnitEquivalents(entry.water_ml, "ml") ?? formatJournalQuantity(entry.water_ml, "mL")
            : `${slot ?? "Meal"} · ${entry.amount_unit === "serving"
              ? formatJournalQuantity(entry.amount, entry.entry_type === "recipe" ? "portion(s)" : "serving(s)")
              : formatNutritionUnitEquivalents(entry.amount, entry.amount_unit ?? "g") ?? formatJournalQuantity(entry.amount, entry.amount_unit ?? "")}`}
          {entry.food_snapshot?.brand ? ` · ${entry.food_snapshot.brand}` : ""}
        </p>
        {entry.personal_notes && <p className="mt-2 whitespace-pre-wrap text-sm">{entry.personal_notes}</p>}
        {entry.food_snapshot && <p className="mt-2 text-xs text-muted">User-entered allergen text: {entry.food_snapshot.allergenStatement || "Unknown"}</p>}
        {portionConvertible === false && <p role="status" className="mt-2 text-xs text-danger">This amount cannot be converted to the saved label basis. No food density was assumed; enter a measured mass, volume, or serving amount that matches the saved facts.</p>}
        {nutrientLine(entry, hideCalories)}
      </div>
      {editable && <div className="flex gap-2">
        <ActionForm action={updateNutritionJournalEntry} className="flex flex-wrap items-end gap-2">
          <HiddenToday today={today} revision={revision} />
          <input type="hidden" name="day_id" value={entry.day_id} />
          <input type="hidden" name="entry_id" value={entry.id} />
          <input type="hidden" name="entry_type" value={entry.entry_type} />
          {!isWater && <>
            <label className="sr-only" htmlFor={`slot-${entry.id}`}>Meal slot</label>
            <select id={`slot-${entry.id}`} name="meal_slot" defaultValue={entry.meal_slot ?? "snack"} className="field-input w-auto">
              {slots.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
            <NutritionAmountInput id={`amount-${entry.id}`} label="Amount" amountName="amount" unitName="amount_unit" canonicalAmount={entry.amount} canonicalUnit={entry.amount_unit ?? "g"} defaultDisplayUnit={entry.entry_type === "recipe" ? "serving" : undefined} allowedUnits={entry.entry_type === "recipe" ? ["serving"] : undefined} required max={entry.entry_type === "recipe" ? 1000 : 1_000_000} />
          </>}
          {isWater && <>
            <NutritionAmountInput id={`water-${entry.id}`} label="Water amount" amountName="water_amount" unitName="water_unit" canonicalAmount={entry.water_ml} canonicalUnit="ml" allowedUnits={VOLUME_UNITS} required max={10_000} canonicalUnitValue="mL" />
          </>}
          <label className="sr-only" htmlFor={`notes-${entry.id}`}>Personal note</label>
          <input id={`notes-${entry.id}`} name="personal_notes" maxLength={500} defaultValue={entry.personal_notes} className="field-input w-40" placeholder="Note" />
          <SubmitButton pendingText="Saving…" className="btn-secondary px-3 py-2 text-sm">Save</SubmitButton>
          <FormStatus />
        </ActionForm>
        <ActionForm action={deleteNutritionJournalEntry} confirmMessage="Remove this entry from today's private journal?">
          <HiddenToday today={today} revision={revision} />
          <input type="hidden" name="day_id" value={entry.day_id} />
          <input type="hidden" name="entry_id" value={entry.id} />
          <SubmitButton pendingText="Removing…" className="btn-secondary px-3 py-2 text-sm">Remove</SubmitButton>
          <FormStatus />
        </ActionForm>
      </div>}
    </div>
  </article>;
}

function ManualFoodForm({ today, revision }: { today: string; revision: number }) {
  const [labelBasis, setLabelBasis] = useState<"none" | "per_100g" | "per_label_serving">("none");
  return <ActionForm action={addNutritionJournalManualFood} className="space-y-4">
    <HiddenToday today={today} revision={revision} />
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Food or drink name" name="food_name" required maxLength={120} placeholder="For example, oatmeal" />
      <Field label="Brand (optional)" name="food_brand" maxLength={120} />
      <NutritionAmountInput id="manual-food-amount" label="Consumed amount" amountName="amount" unitName="amount_unit" canonicalUnit="g" defaultAmount="1" defaultDisplayUnit="oz" required />
      <p className="text-xs text-muted">Weight and volume stay separate unless the label provides a measured mass and volume. Unsupported nutrition conversions stay unknown.</p>
      <label className="block space-y-1.5"><span className="text-sm font-medium">Meal</span>
        <select name="meal_slot" className="field-input">{slots.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
      </label>
      <Field label="Personal note (optional)" name="personal_notes" maxLength={500} />
    </div>
    <details className="rounded-xl border border-border p-4">
      <summary className="cursor-pointer font-medium">Optional facts from a label</summary>
      <p className="mt-2 text-sm text-muted">These facts stay in this diary entry. Blank values remain unknown. No food catalog item is created.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1.5"><span className="text-sm font-medium">Facts are listed</span>
          <select name="label_basis" className="field-input" value={labelBasis} onChange={(event) => setLabelBasis(event.target.value as typeof labelBasis)}><option value="none">No nutrition facts</option><option value="per_100g">Per 100 g</option><option value="per_label_serving">Per label amount</option></select>
        </label>
        {labelBasis === "per_label_serving" ? <NutritionAmountInput key={labelBasis} id="manual-label-amount" label="Label amount" amountName="label_basis_amount" unitName="label_basis_unit" canonicalUnit="g" defaultDisplayUnit="oz" required /> : <>
          <input type="hidden" name="label_basis_amount" value={labelBasis === "per_100g" ? "100" : ""} />
          <input type="hidden" name="label_basis_unit" value="g" />
        </>}
        <NutritionAmountInput id="manual-serving-mass" label="Mass per serving (if known)" amountName="serving_mass_g" canonicalUnit="g" allowedUnits={MASS_UNITS} />
        <NutritionAmountInput id="manual-serving-volume" label="Volume per serving (if known)" amountName="serving_volume_ml" canonicalUnit="ml" allowedUnits={VOLUME_UNITS} />
        {NUTRIENTS.map(({ key, label, unit }) => <Field key={key} label={`${label} per label amount (${unit})`} name={key} type="number" min="0" max="1000000" step="any" />)}
        <Field label="Allergen text from label (optional)" name="allergen_statement" maxLength={500} />
      </div>
    </details>
    <div className="flex flex-wrap items-center gap-3"><SubmitButton pendingText="Adding…" className="btn-primary">Add to today&apos;s journal</SubmitButton><FormStatus /></div>
  </ActionForm>;
}

export function NutritionJournal({ data }: { data: NutritionJournalData }) {
  const revision = data.day?.revision ?? 0;
  const [selectedSourceType, setSelectedSourceType] = useState<"food" | "recipe" | "">("");
  const totals = sumJournalNutrition(data.entries);
  const water = totalJournalWaterMl(data.entries);
  const historyByDay = new Map<string, NutritionJournalEntry[]>();
  for (const entry of data.history.entries) historyByDay.set(entry.day_id, [...(historyByDay.get(entry.day_id) ?? []), entry]);
  const historyHref = (page: number) => `/nutrition-journal?history=${page}`;
  return <main className="mx-auto max-w-5xl space-y-8 px-4 py-8 sm:px-6">
    <header className="space-y-3">
      <p className="text-sm font-semibold uppercase tracking-wide text-lime-700">Private diary</p>
      <h1 className="text-3xl font-bold">Food and water journal</h1>
      <p className="max-w-3xl text-muted">Keep a personal record of what you ate and drank. This journal is separate from <Link href="/track" className="underline">Track</Link> and does not change its aggregate logs.</p>
      <p className="text-sm text-muted">Today · {formatJournalDay(data.today)} (Eastern Time). Only today&apos;s entries can be changed.</p>
    </header>

    <section className="grid gap-4 rounded-2xl border border-border bg-surface p-5 md:grid-cols-[1fr_auto]">
      <div>
        <h2 className="text-xl font-semibold">Today&apos;s overview</h2>
        <p className="mt-2 text-sm text-muted">Water: {water ? formatNutritionUnitEquivalents(water, "ml") ?? formatJournalQuantity(water, "mL") : "No water recorded"}</p>
        <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
          {NUTRIENTS.map(({ key, label, unit }) => {
            const value = totals[key];
            const shown = formatJournalNutrientAmount(value.amount, unit, key === "energy_kcal" && data.hideCalorieAmounts);
            return <p key={key}><span className="font-medium">{label}:</span> {shown}</p>;
          })}
        </div>
        <p className="mt-2 text-xs text-muted">Unknown nutrient facts remain unknown; totals are estimates from saved snapshots and user-entered label facts.</p>
      </div>
      <ActionForm action={saveNutritionJournalPreference} className="self-start rounded-xl border border-border p-3">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="hide_calories" defaultChecked={data.hideCalorieAmounts} /> Hide calorie amounts in this journal</label>
        <SubmitButton pendingText="Saving…" className="btn-secondary mt-3 w-full px-3 py-2 text-sm">Save preference</SubmitButton><FormStatus />
      </ActionForm>
    </section>

    <section className="grid gap-5 lg:grid-cols-2">
      <article className="rounded-2xl border border-border p-5">
        <h2 className="text-xl font-semibold">Add a food or drink</h2>
        <p className="mb-4 mt-1 text-sm text-muted">Manual entries are private diary snapshots. You can also choose one of your own saved items below.</p>
        <ManualFoodForm today={data.today} revision={revision} />
      </article>
      <div className="space-y-5">
        <article className="rounded-2xl border border-border p-5">
          <h2 className="text-xl font-semibold">Add from your saved items</h2>
          <p className="mb-4 mt-1 text-sm text-muted">Only your own saved food and recipe records appear here. This does not add or save catalog items.</p>
          {data.foods.length || data.recipes.length ? <ActionForm action={addNutritionJournalFoodOrRecipe} className="space-y-3">
            <HiddenToday today={data.today} revision={revision} />
            <label className="block space-y-1.5"><span className="text-sm font-medium">Saved food or recipe</span>
              <select name="source_id" className="field-input" required defaultValue="" onChange={(event) => setSelectedSourceType(event.target.value.startsWith("recipe:") ? "recipe" : event.target.value.startsWith("food:") ? "food" : "")}>
                <option value="" disabled>Choose one of your own</option>
                {data.foods.length > 0 && <optgroup label="Your saved foods">{data.foods.map((food) => <option key={`food:${food.id}`} value={`food:${food.id}`}>{food.name}{food.brand ? ` · ${food.brand}` : ""}</option>)}</optgroup>}
                {data.recipes.length > 0 && <optgroup label="Your saved recipes">{data.recipes.map((recipe) => <option key={`recipe:${recipe.id}`} value={`recipe:${recipe.id}`}>{recipe.title}</option>)}</optgroup>}
              </select>
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <NutritionAmountInput key={selectedSourceType} id="saved-food-amount" label="Amount" amountName="amount" unitName="amount_unit" canonicalUnit={selectedSourceType === "recipe" ? "serving" : "g"} defaultAmount="1" defaultDisplayUnit={selectedSourceType === "recipe" ? "serving" : "oz"} allowedUnits={selectedSourceType === "recipe" ? ["serving"] : undefined} required max={selectedSourceType === "recipe" ? 1000 : 1_000_000} />
              <label className="block space-y-1.5"><span className="text-sm font-medium">Meal</span><select name="meal_slot" className="field-input">{slots.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
              <Field label="Note (optional)" name="personal_notes" maxLength={500} />
            </div>
            <p className="text-xs text-muted">Weight and volume stay separate unless the saved food provides a measured mass and volume. Unsupported nutrition conversions stay unknown.</p>
            <div className="flex flex-wrap items-center gap-3"><SubmitButton pendingText="Adding…" className="btn-primary">Add saved item</SubmitButton><FormStatus /></div>
          </ActionForm> : <p className="rounded-xl bg-surface p-4 text-sm text-muted">No saved foods or recipes are available to this account. Use the manual entry form to keep a diary without creating a library item.</p>}
        </article>
        <article className="rounded-2xl border border-border p-5">
          <h2 className="text-xl font-semibold">Add water</h2>
          <ActionForm action={addNutritionJournalWater} className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <HiddenToday today={data.today} revision={revision} />
            <NutritionAmountInput id="new-water-amount" label="Amount" amountName="water_amount" unitName="water_unit" canonicalUnit="ml" defaultAmount="1" defaultDisplayUnit="cup_us" allowedUnits={VOLUME_UNITS} required max={10_000} canonicalUnitValue="mL" />
            <SubmitButton pendingText="Adding…" className="btn-primary">Add water</SubmitButton>
            <FormStatus />
          </ActionForm>
        </article>
      </div>
    </section>

    <section className="space-y-4">
      <header><h2 className="text-2xl font-semibold">Today&apos;s entries</h2><p className="text-sm text-muted">Edits keep the facts captured when you logged an item.</p></header>
      {data.day && <ActionForm action={saveNutritionJournalDay} className="grid gap-3 rounded-2xl border border-border p-4 sm:grid-cols-3">
        <HiddenToday today={data.today} revision={revision} />
        <label className="block space-y-1"><span className="text-sm font-medium">Hunger (optional, 1–5)</span><input name="hunger" type="number" min="1" max="5" className="field-input" defaultValue={data.day.hunger ?? ""} /></label>
        <label className="block space-y-1"><span className="text-sm font-medium">Energy feeling (optional, 1–5)</span><input name="energy" type="number" min="1" max="5" className="field-input" defaultValue={data.day.energy ?? ""} /></label>
        <label className="block space-y-1 sm:col-span-2"><span className="text-sm font-medium">Personal note</span><textarea name="personal_notes" maxLength={1000} className="field-input min-h-20" defaultValue={data.day.personal_notes} /></label>
        <div className="flex flex-wrap items-end gap-3"><SubmitButton pendingText="Saving…" className="btn-secondary">Save daily reflection</SubmitButton><FormStatus /></div>
      </ActionForm>}
      {data.entries.length ? <div className="space-y-3">{data.entries.map((entry) => <EntryCard key={entry.id} entry={entry} today={data.today} revision={revision} hideCalories={data.hideCalorieAmounts} editable />)}</div> : <p className="rounded-xl bg-surface p-5 text-sm text-muted">No entries yet today. Your diary is private to your account.</p>}
      {!data.day && <ActionForm action={saveNutritionJournalDay} className="grid gap-3 rounded-2xl border border-border p-4 sm:grid-cols-3">
        <HiddenToday today={data.today} revision={0} />
        <label className="block space-y-1"><span className="text-sm font-medium">Hunger (optional, 1–5)</span><input name="hunger" type="number" min="1" max="5" className="field-input" /></label>
        <label className="block space-y-1"><span className="text-sm font-medium">Energy feeling (optional, 1–5)</span><input name="energy" type="number" min="1" max="5" className="field-input" /></label>
        <label className="block space-y-1 sm:col-span-2"><span className="text-sm font-medium">Personal note</span><textarea name="personal_notes" maxLength={1000} className="field-input min-h-20" /></label>
        <div className="flex flex-wrap items-end gap-3"><SubmitButton pendingText="Saving…" className="btn-secondary">Save daily reflection</SubmitButton><FormStatus /></div>
      </ActionForm>}
    </section>

    <section className="space-y-4">
      <header><h2 className="text-2xl font-semibold">Past days</h2><p className="text-sm text-muted">Past entries are read-only. Your journal uses Eastern Time for the day boundary.</p></header>
      {data.history.days.length ? data.history.days.map((day) => {
        const entries = historyByDay.get(day.id) ?? [];
        const dayTotals = sumJournalNutrition(entries);
        return <article key={day.id} className="space-y-3 rounded-2xl border border-border p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h3 className="text-lg font-semibold">{formatJournalDay(day.entry_date)}</h3>
              {(day.hunger !== null || day.energy !== null) && <p className="text-sm text-muted">{day.hunger !== null ? `Hunger ${day.hunger}/5` : ""}{day.hunger !== null && day.energy !== null ? " · " : ""}{day.energy !== null ? `Energy feeling ${day.energy}/5` : ""}</p>}
              {day.personal_notes && <p className="mt-2 whitespace-pre-wrap text-sm">{day.personal_notes}</p>}
            </div>
            <div className="text-xs text-muted">{entries.length} entries{day.entry_count > entries.length ? " · incomplete; reload history" : ""}</div>
          </div>
          <div className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">{NUTRIENTS.map(({ key, label, unit }) => {
            const total = dayTotals[key];
            const value = formatJournalNutrientAmount(total.amount, unit, key === "energy_kcal" && data.hideCalorieAmounts);
            return <p key={key}><span className="font-medium">{label}:</span> {value}</p>;
          })}</div>
          {entries.map((entry) => <EntryCard key={entry.id} entry={entry} today={data.today} revision={0} hideCalories={data.hideCalorieAmounts} editable={false} />)}
        </article>;
      }) : <p className="rounded-xl bg-surface p-5 text-sm text-muted">No past journal days yet.</p>}
      {data.history.total > data.history.pageSize && <nav aria-label="Journal history pages" className="flex items-center justify-between">
        {data.history.page > 0 ? <Link className="btn-secondary px-4 py-2" href={historyHref(data.history.page - 1)}>Newer days</Link> : <span />}
        <span className="text-sm text-muted">Page {data.history.page + 1}</span>
        {(data.history.page + 1) * data.history.pageSize < data.history.total ? <Link className="btn-secondary px-4 py-2" href={historyHref(data.history.page + 1)}>Older days</Link> : <span />}
      </nav>}
    </section>
  </main>;
}
