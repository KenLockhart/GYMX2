"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  addNutritionGroceryItem,
  deleteNutritionManualGroceryItem,
  generateNutritionGroceries,
  setNutritionGroceryItemCategory,
  setNutritionGroceryItemChecked,
  type PlanMutationResult,
} from "@/app/(app)/nutrition-meal-plans/actions";
import { formatPlanQuantity } from "@/lib/nutrition-meal-plans";
import type {
  NutritionGroceryItem,
  NutritionGroceryList,
} from "@/lib/nutrition-meal-plans-server";

const CATEGORIES = [
  ["produce", "Produce"],
  ["protein", "Protein"],
  ["dairy", "Dairy"],
  ["grains", "Grains"],
  ["pantry", "Pantry"],
  ["frozen", "Frozen"],
  ["other", "Other"],
] as const;

export function GroceryListEditor({
  plan,
  list,
  items,
  history,
}: {
  plan: { id: string; title: string; duration_days: number; revision: number };
  list: NutritionGroceryList | null;
  items: NutritionGroceryItem[];
  history: NutritionGroceryList[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function perform(task: () => Promise<PlanMutationResult>, openList = false) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const result = await task();
      if (!result.ok) {
        setError(result.error ?? "We couldn't save that change. Refresh and try again.");
        return;
      }
      setNotice(result.message ?? "Saved.");
      if (openList && result.id) router.push(`/nutrition-meal-plans/${plan.id}/groceries?listId=${encodeURIComponent(result.id)}`);
      else router.refresh();
    } catch {
      setError("We couldn't save that change. Refresh the page and try again.");
    } finally {
      setBusy(false);
    }
  }

  function generate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void perform(() => generateNutritionGroceries({
      planId: plan.id,
      revision: plan.revision,
      firstDay: Number(form.get("first_day")),
      lastDay: Number(form.get("last_day")),
      householdScale: Number(form.get("household_scale")),
    }), true);
  }

  function addManualItem(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const amountText = String(form.get("amount") ?? "").trim();
    void perform(async () => {
      const result = await addNutritionGroceryItem({
        listId: list!.id,
        planId: plan.id,
        name: String(form.get("name") ?? ""),
        amount: amountText ? Number(amountText) : null,
        unit: String(form.get("unit") ?? "") || null,
        category: String(form.get("category") ?? "other"),
      });
      if (result.ok) formElement.reset();
      return result;
    });
  }

  return (
    <div className="mx-auto max-w-6xl space-y-7">
      <header className="space-y-3">
        <p className="text-xs font-bold uppercase tracking-widest text-accent">Private grocery list</p>
        <h1 className="text-4xl sm:text-5xl">{plan.title}</h1>
        <div className="flex flex-wrap gap-2">
          <Link className="btn-secondary" href={`/nutrition-meal-plans/${plan.id}`}>Back to plan</Link>
          {list && <Link className="btn-primary" href={`/nutrition-meal-plans/${plan.id}/print?listId=${encodeURIComponent(list.id)}`}>Print list</Link>}
        </div>
      </header>

      {(error || notice) && <p role={error ? "alert" : "status"} className={error ? "rounded-xl border border-danger/40 p-3 text-sm text-danger" : "rounded-xl border border-border p-3 text-sm text-success"}>{error || notice}</p>}

      <section className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,0.7fr)]">
        <form onSubmit={generate} className="space-y-4 rounded-2xl border border-border bg-surface p-5">
          <div>
            <h2 className="text-xl font-semibold">Generate from saved plan meals</h2>
            <p className="mt-1 text-sm text-muted">Generation reads this plan’s saved ingredient snapshots and recipe portions. It does not look up current food labels.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1.5 text-sm">
              <span className="block font-medium">First day</span>
              <input className="field-input" name="first_day" type="number" min={1} max={plan.duration_days} defaultValue={list?.first_day ?? 1} required />
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="block font-medium">Last day</span>
              <input className="field-input" name="last_day" type="number" min={1} max={plan.duration_days} defaultValue={list?.last_day ?? plan.duration_days} required />
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="block font-medium">Household scale</span>
              <input className="field-input" name="household_scale" type="number" min="0.1" max="100" step="0.1" defaultValue={list?.household_scale ?? 1} required />
            </label>
          </div>
          <p className="text-xs text-muted">Different units stay separate; no density or unit conversion is assumed. Regeneration creates a new list and keeps older checked and manual items in their previous generation.</p>
          <button className="btn-primary" type="submit" disabled={busy}>Generate new grocery list</button>
        </form>

        <aside className="space-y-3 rounded-2xl border border-border bg-surface-muted p-5">
          <h2 className="text-xl font-semibold">Saved generations</h2>
          {history.length ? (
            <ul className="space-y-2">
              {history.map((entry) => (
                <li key={entry.id}>
                  <Link className="text-link text-sm" href={`/nutrition-meal-plans/${plan.id}/groceries?listId=${encodeURIComponent(entry.id)}`}>
                    List {entry.generation} · days {entry.first_day}–{entry.last_day}
                    {entry.id === list?.id ? " · current" : ""}
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">Your generated grocery lists will appear here.</p>}
        </aside>
      </section>

      {!list ? (
        <p className="rounded-2xl border border-border p-5 text-sm text-muted">Generate a list from this plan to start a saved checklist.</p>
      ) : (
        <>
          <section className="flex flex-wrap items-end justify-between gap-3 rounded-2xl border border-border bg-surface p-5">
            <div>
              <h2 className="text-2xl">List {list.generation}</h2>
              <p className="text-sm text-muted">Days {list.first_day}–{list.last_day} · household scale ×{list.household_scale} · based on plan revision {list.source_revision}</p>
            </div>
            {list.source_revision !== plan.revision && (
              <p className="max-w-xl rounded-xl border border-border bg-surface-muted p-3 text-sm">
                This list is a saved snapshot. The plan has changed since generation; create a new list when you want those changes included.
              </p>
            )}
          </section>

          <form onSubmit={addManualItem} className="grid gap-3 rounded-2xl border border-border bg-surface p-5 sm:grid-cols-2 lg:grid-cols-5">
            <label className="space-y-1 text-sm lg:col-span-2">
              <span className="block font-medium">Manual item</span>
              <input className="field-input" name="name" maxLength={160} placeholder="Add an item" required />
            </label>
            <label className="space-y-1 text-sm">
              <span className="block font-medium">Amount (optional)</span>
              <input className="field-input" name="amount" type="number" min="0.0001" max="100000000" step="any" />
            </label>
            <label className="space-y-1 text-sm">
              <span className="block font-medium">Unit</span>
              <select className="field-input" name="unit" defaultValue="">
                <option value="">No amount</option><option value="g">g</option><option value="ml">ml</option><option value="serving">serving</option>
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className="block font-medium">Category</span>
              <select className="field-input" name="category" defaultValue="other">
                {CATEGORIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <button className="btn-secondary sm:col-span-2 lg:col-span-5" type="submit" disabled={busy}>Add to saved checklist</button>
          </form>

          <section className="space-y-4">
            <h2 className="text-2xl">Checklist</h2>
            {items.length === 0 ? <p className="rounded-xl border border-border p-4 text-sm text-muted">No ingredients were included in this day range. You can add manual items above.</p> : (
              <ul className="grid gap-3 md:grid-cols-2">
                {items.map((item) => (
                  <GroceryItemCard
                    key={item.id}
                    item={item}
                    listId={list.id}
                    planId={plan.id}
                    busy={busy}
                    perform={perform}
                  />
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function GroceryItemCard({
  item,
  listId,
  planId,
  busy,
  perform,
}: {
  item: NutritionGroceryItem;
  listId: string;
  planId: string;
  busy: boolean;
  perform: (task: () => Promise<PlanMutationResult>) => Promise<void>;
}) {
  const allergenStatement = item.food_facts_snapshot?.allergen_statement;
  return (
    <li className="space-y-3 rounded-2xl border border-border bg-surface p-4">
      <div className="flex items-start gap-3">
        <input
          aria-label={`Mark ${item.name} ${item.checked ? "not done" : "done"}`}
          className="mt-1 size-5 accent-accent"
          type="checkbox"
          checked={item.checked}
          disabled={busy}
          onChange={(event) => void perform(() => setNutritionGroceryItemChecked({
            listId, itemId: item.id, checked: event.target.checked, planId,
          }))}
        />
        <div className="min-w-0 flex-1">
          <p className={item.checked ? "font-semibold line-through text-muted" : "font-semibold"}>
            {item.name}{item.brand ? <span className="font-normal text-muted"> · {item.brand}</span> : null}
          </p>
          <p className="text-sm text-muted">
            {formatPlanQuantity(item.amount, item.amount_unit ?? "")}
            {item.origin === "manual" ? " · manual" : " · from saved recipe facts"}
          </p>
          {typeof allergenStatement === "string" && allergenStatement && (
            <p className="mt-1 text-xs text-muted">Saved allergen statement: {allergenStatement}</p>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-xs">
          <span>Category</span>
          <select
            className="field-input min-w-32"
            value={item.category}
            disabled={busy}
            onChange={(event) => void perform(() => setNutritionGroceryItemCategory({
              listId, itemId: item.id, planId, category: event.target.value,
            }))}
          >
            {CATEGORIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {item.origin === "manual" && (
          <button
            className="text-sm text-danger underline"
            type="button"
            disabled={busy}
            onClick={() => void perform(() => deleteNutritionManualGroceryItem({ listId, itemId: item.id, planId }))}
          >Remove manual item</button>
        )}
      </div>
    </li>
  );
}
