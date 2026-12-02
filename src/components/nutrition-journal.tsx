"use client";

import Link from "next/link";
import { ActionForm, Field, FormStatus, SubmitButton } from "@/components/form-parts";
import { NUTRIENTS } from "@/lib/nutrition-studio";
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
  return <article className="rounded-xl border border-border bg-surface p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h4 className="font-semibold">{isWater ? "Water" : sourceTitle}</h4>
        <p className="text-sm text-muted">
          {isWater
            ? formatJournalQuantity(entry.water_ml, "mL")
            : `${slot ?? "Meal"} · ${formatJournalQuantity(entry.amount, entry.amount_unit === "serving" ? (entry.entry_type === "recipe" ? "portion(s)" : "serving(s)") : entry.amount_unit ?? "")}`}
          {entry.food_snapshot?.brand ? ` · ${entry.food_snapshot.brand}` : ""}
        </p>
        {entry.personal_notes && <p className="mt-2 whitespace-pre-wrap text-sm">{entry.personal_notes}</p>}
        {entry.food_snapshot && <p className="mt-2 text-xs text-muted">User-entered allergen text: {entry.food_snapshot.allergenStatement || "Unknown"}</p>}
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
            <label className="sr-only" htmlFor={`amount-${entry.id}`}>Amount</label>
            <input id={`amount-${entry.id}`} name="amount" type="number" min="0.0001" step="any" required defaultValue={entry.amount ?? ""} className="field-input w-24" />
            <input type="hidden" name="amount_unit" value={entry.amount_unit ?? "g"} />
            <span className="self-center text-sm">{entry.amount_unit}</span>
          </>}
          {isWater && <>
            <label className="sr-only" htmlFor={`water-${entry.id}`}>Water amount in millilitres</label>
            <input id={`water-${entry.id}`} name="water_amount" type="number" min="0.0001" max="10000" step="any" required defaultValue={entry.water_ml ?? ""} className="field-input w-28" />
            <input type="hidden" name="water_unit" value="mL" />
            <span className="self-center text-sm">mL</span>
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
  return <ActionForm action={addNutritionJournalManualFood} className="space-y-4">
    <HiddenToday today={today} revision={revision} />
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Food or drink name" name="food_name" required maxLength={120} placeholder="For example, oatmeal" />
      <Field label="Brand (optional)" name="food_brand" maxLength={120} />
      <Field label="Consumed amount" name="amount" type="number" min="0.0001" max="1000000" step="any" required placeholder="1" />
      <label className="block space-y-1.5"><span className="text-sm font-medium">Amount unit</span>
        <select name="amount_unit" className="field-input"><option value="g">g</option><option value="ml">mL</option><option value="serving">serving</option></select>
      </label>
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
          <select name="label_basis" className="field-input"><option value="none">No nutrition facts</option><option value="per_100g">Per 100 g</option><option value="per_label_serving">Per label amount</option></select>
        </label>
        <Field label="Label amount (when per label amount)" name="label_basis_amount" type="number" min="0.0001" max="1000000" step="any" placeholder="1" />
        <label className="block space-y-1.5"><span className="text-sm font-medium">Label unit</span>
          <select name="label_basis_unit" className="field-input"><option value="g">g</option><option value="ml">mL</option><option value="serving">serving</option></select>
        </label>
        <Field label="Mass per serving, g (if known)" name="serving_mass_g" type="number" min="0.0001" max="1000000" step="any" />
        <Field label="Volume per serving, mL (if known)" name="serving_volume_ml" type="number" min="0.0001" max="1000000" step="any" />
        {NUTRIENTS.map(({ key, label, unit }) => <Field key={key} label={`${label} per label amount (${unit})`} name={key} type="number" min="0" max="1000000" step="any" />)}
        <Field label="Allergen text from label (optional)" name="allergen_statement" maxLength={500} />
      </div>
    </details>
    <div className="flex flex-wrap items-center gap-3"><SubmitButton pendingText="Adding…" className="btn-primary">Add to today&apos;s journal</SubmitButton><FormStatus /></div>
  </ActionForm>;
}

export function NutritionJournal({ data }: { data: NutritionJournalData }) {
  const revision = data.day?.revision ?? 0;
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
        <p className="mt-2 text-sm text-muted">Water: {water ? formatJournalQuantity(water, "mL") : "No water recorded"}</p>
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
              <select name="source_id" className="field-input" required defaultValue="">
                <option value="" disabled>Choose one of your own</option>
                {data.foods.length > 0 && <optgroup label="Your saved foods">{data.foods.map((food) => <option key={`food:${food.id}`} value={`food:${food.id}`}>{food.name}{food.brand ? ` · ${food.brand}` : ""}</option>)}</optgroup>}
                {data.recipes.length > 0 && <optgroup label="Your saved recipes">{data.recipes.map((recipe) => <option key={`recipe:${recipe.id}`} value={`recipe:${recipe.id}`}>{recipe.title}</option>)}</optgroup>}
              </select>
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Amount" name="amount" type="number" min="0.0001" max="1000000" step="any" required defaultValue="1" />
              <label className="block space-y-1.5"><span className="text-sm font-medium">Unit</span><select name="amount_unit" className="field-input"><option value="g">g</option><option value="ml">mL</option><option value="serving">serving / portion</option></select></label>
              <label className="block space-y-1.5"><span className="text-sm font-medium">Meal</span><select name="meal_slot" className="field-input">{slots.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
              <Field label="Note (optional)" name="personal_notes" maxLength={500} />
            </div>
            <div className="flex flex-wrap items-center gap-3"><SubmitButton pendingText="Adding…" className="btn-primary">Add saved item</SubmitButton><FormStatus /></div>
          </ActionForm> : <p className="rounded-xl bg-surface p-4 text-sm text-muted">No saved foods or recipes are available to this account. Use the manual entry form to keep a diary without creating a library item.</p>}
        </article>
        <article className="rounded-2xl border border-border p-5">
          <h2 className="text-xl font-semibold">Add water</h2>
          <ActionForm action={addNutritionJournalWater} className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <HiddenToday today={data.today} revision={revision} />
            <Field label="Amount" name="water_amount" type="number" min="0.0001" max="10000" step="any" required placeholder="250" />
            <label className="block space-y-1.5"><span className="text-sm font-medium">Unit</span><select name="water_unit" className="field-input"><option value="mL">mL</option><option value="L">L</option></select></label>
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
