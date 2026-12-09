"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  addNutritionPlanMeal,
  deleteNutritionPlanMeal,
  duplicateNutritionMealPlan,
  moveNutritionPlanMeal,
  refreshNutritionPlanMeal,
  setNutritionPlanDayType,
  setNutritionPlanMealPortions,
  updateNutritionMealPlan,
  type PlanMutationResult,
} from "@/app/(app)/nutrition-meal-plans/actions";
import {
  MEAL_SLOTS,
  formatPlanQuantity,
  scalePlanIngredientAmount,
  type MealSlot,
  type PlanDayType,
} from "@/lib/nutrition-meal-plans";
import type {
  NutritionMealPlan,
  NutritionMealPlanDay,
  NutritionPlanMeal,
  NutritionPlanMealIngredient,
  OwnNutritionRecipe,
} from "@/lib/nutrition-meal-plans-server";
import { NUTRITION_TEMPLATE_STATUS_LABELS, type NutritionTemplateAuthoringAccess, type NutritionTemplateReviewStatus } from "@/lib/nutrition-plan-assignments";
import { ActionForm, FormStatus, SubmitButton } from "@/components/form-parts";
import { submitNutritionTemplateAction } from "@/app/(app)/nutrition-templates/actions";
import { NutritionTestResourceNotice } from "@/components/nutrition-test-resource-notice";
import { T } from "@/i18n/t";

type NutritionTemplateEditorVersion = {
  version_id: string;
  source_revision: number;
  review_status: NutritionTemplateReviewStatus;
  assignment_stopped: boolean;
  recalled: boolean;
  is_test_resource: boolean;
};

export function NutritionMealPlanEditor({
  plan,
  days,
  meals,
  ingredients,
  recipes,
  canAuthor,
  canSubmitTemplate,
  templateAuthoringMode,
  templateVersions,
  aiDraft = false,
}: {
  plan: NutritionMealPlan;
  days: NutritionMealPlanDay[];
  meals: NutritionPlanMeal[];
  ingredients: NutritionPlanMealIngredient[];
  recipes: OwnNutritionRecipe[];
  canAuthor: boolean;
  canSubmitTemplate: boolean;
  templateAuthoringMode: NutritionTemplateAuthoringAccess;
  templateVersions: NutritionTemplateEditorVersion[];
  /** Plans an AI agent saved need an explicit "I've reviewed this plan" before submitting. */
  aiDraft?: boolean;
}) {
  const router = useRouter();
  const [revision, setRevision] = useState(plan.revision);
  const [title, setTitle] = useState(plan.title);
  const [duration, setDuration] = useState(String(plan.duration_days));
  const [isTemplate, setIsTemplate] = useState(plan.is_template);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [draggedMealId, setDraggedMealId] = useState<string | null>(null);
  const [addRecipe, setAddRecipe] = useState(recipes[0]?.id ?? "");
  const [addDay, setAddDay] = useState("1");
  const [addSlot, setAddSlot] = useState<MealSlot>("breakfast");
  const [addPortions, setAddPortions] = useState("1");
  const ingredientMap = useMemo(() => {
    const grouped = new Map<string, NutritionPlanMealIngredient[]>();
    for (const ingredient of ingredients) {
      grouped.set(ingredient.meal_id, [...(grouped.get(ingredient.meal_id) ?? []), ingredient]);
    }
    return grouped;
  }, [ingredients]);

  async function perform(task: () => Promise<PlanMutationResult>) {
    if (busy || !canAuthor) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await task();
      if (!result.ok) {
        setError(result.error ?? "We couldn't save that change. Try again.");
        return;
      }
      if (typeof result.revision === "number") setRevision(result.revision);
      setNotice(result.message ?? "Saved.");
      router.refresh();
    } catch {
      setError("We couldn't save that change. Refresh the page and try again.");
    } finally {
      setBusy(false);
    }
  }

  function submitAdd(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const selectedRecipe = recipes.find((recipe) => recipe.id === addRecipe);
    if (!selectedRecipe) {
      setError("Save a recipe before adding meals to this plan.");
      return;
    }
    void perform(() => addNutritionPlanMeal({
      planId: plan.id,
      revision,
      recipeId: selectedRecipe.id,
      dayIndex: Number(addDay),
      slot: addSlot,
      portions: Number(addPortions),
    }));
  }

  function submitDetails(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void perform(() => updateNutritionMealPlan({
      planId: plan.id,
      revision,
      title,
      durationDays: Number(duration),
      isTemplate,
    }));
  }

  function dropInto(dayIndex: number, slot: MealSlot, position: number, event: React.DragEvent) {
    if (!canAuthor) return;
    event.preventDefault();
    event.stopPropagation();
    const mealId = draggedMealId ?? event.dataTransfer.getData("text/plain");
    setDraggedMealId(null);
    if (!mealId) return;
    void perform(() => moveNutritionPlanMeal({
      planId: plan.id,
      mealId,
      revision,
      targetDay: dayIndex,
      targetSlot: slot,
      targetPosition: position,
    }));
  }

  function moveRelative(meal: NutritionPlanMeal, delta: -1 | 1) {
    if (!canAuthor) return;
    const peers = meals.filter((item) => item.day_index === meal.day_index && item.slot === meal.slot)
      .sort((a, b) => a.position - b.position);
    const current = peers.findIndex((item) => item.id === meal.id);
    const next = current + delta;
    if (next < 0 || next >= peers.length) return;
    void perform(() => moveNutritionPlanMeal({
      planId: plan.id,
      mealId: meal.id,
      revision,
      targetDay: meal.day_index,
      targetSlot: meal.slot as MealSlot,
      targetPosition: next + 1,
    }));
  }

  return (
    <div className="space-y-8">
      <header className="space-y-3">
        <p className="text-xs font-bold uppercase tracking-widest text-accent">Private meal plan · revision {revision}</p>
        <h1 className="text-4xl sm:text-5xl">{plan.title}</h1>
        <p className="max-w-3xl text-muted">
          {canAuthor
            ? "Each meal keeps its own recipe and ingredient snapshot. Use “Refresh from recipe” only when you want to replace that saved snapshot with the current recipe."
            : "This plan is read-only. Editing its structure and recipe snapshots requires separate private nutrition authoring access; your owner-scoped grocery checklist remains available."}
        </p>
        <div className="flex flex-wrap gap-2">
          <Link className="btn-primary" href={`/nutrition-meal-plans/${plan.id}/groceries`}>Open grocery list</Link>
          <Link className="btn-secondary" href={`/nutrition-meal-plans/${plan.id}/print`}>Print plan</Link>
          <Link className="btn-secondary" href="/nutrition-meal-plans">All plans</Link>
        </div>
      </header>

      {plan.is_template && (canSubmitTemplate || templateVersions.length > 0) && (
        <section className="rounded-2xl border border-border bg-surface p-5">
          <h2 className="text-xl font-semibold">Template submission history</h2>
          {canSubmitTemplate ? (
            <p className="mt-1 text-sm text-muted">
              {templateAuthoringMode === "test_only"
                ? "This submission will be marked test-only and can be assigned only to recipients authorized for that exact version. Admin review does not verify professional credentials."
                : "Publishing freezes this exact revision and makes it ready to send to your linked members. No Admin review is needed, but an Admin can stop or recall it. The shared copy is fixed and read-only."}
            </p>
          ) : (
            <p className="mt-1 text-sm text-muted">Your source and prior submissions remain available. This account has no current permission to submit or assign a version.</p>
          )}
          {(() => {
            const currentVersion = templateVersions.find((version) => version.source_revision === revision);
            const publishForm = (
              <ActionForm action={submitNutritionTemplateAction} className="mt-4 flex flex-wrap items-end gap-3">
                <input type="hidden" name="plan_id" value={plan.id} />
                <input type="hidden" name="expected_revision" value={revision} />
                {aiDraft && (
                  <label className="flex w-full items-center gap-3 text-sm">
                    <input className="size-4 accent-accent" type="checkbox" name="reviewed_ai_draft" value="true" required />
                    <T>I&apos;ve reviewed this plan</T>
                  </label>
                )}
                {templateAuthoringMode === "approved" && (
                  <label className="flex w-full items-start gap-3 text-sm">
                    <input className="mt-0.5 size-4 accent-accent" type="checkbox" name="general_education_confirmed" value="true" required />
                    <span>This plan is general nutrition education. It isn&apos;t personal medical advice, diagnosis or treatment.</span>
                  </label>
                )}
                {templateAuthoringMode === "approved"
                  ? <SubmitButton pendingText="Publishing…" className="btn-primary">Publish current revision</SubmitButton>
                  : <SubmitButton pendingText="Submitting…" className="btn-primary">Submit current revision for review</SubmitButton>}
                <FormStatus />
              </ActionForm>
            );
            // A revision sent to Admin review before authors could publish alone can still be
            // published by a verified author; the database reuses that same version.
            const canPublishWaiting = Boolean(currentVersion) && templateAuthoringMode === "approved" &&
              currentVersion?.review_status === "submitted" && !currentVersion.is_test_resource;
            return currentVersion ? (
              <div className="mt-3 space-y-3">
                {currentVersion.is_test_resource && <NutritionTestResourceNotice isTestResource />}
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <span>Current revision status: <strong>{NUTRITION_TEMPLATE_STATUS_LABELS[currentVersion.review_status]}</strong>{currentVersion.assignment_stopped ? " · new assignments stopped" : ""}{currentVersion.recalled ? " · recalled" : ""}</span>
                  <Link className="text-link" href={`/nutrition-templates/${currentVersion.version_id}`}>Open frozen version</Link>
                </div>
                {canPublishWaiting && (
                  <>
                    <p className="text-sm text-muted">You can publish this revision yourself instead of waiting for an Admin.</p>
                    {publishForm}
                  </>
                )}
              </div>
            ) : canSubmitTemplate ? publishForm : null;
          })()}
          {templateVersions.length > 0 && (
            <ul className="mt-4 space-y-3 border-t border-border pt-4">
              {templateVersions.filter((version) => version.version_id !== templateVersions.find((item) => item.source_revision === revision)?.version_id).map((version) => (
                <li key={version.version_id} className="space-y-2 text-sm">
                  {version.is_test_resource && <NutritionTestResourceNotice isTestResource />}
                  <div className="flex flex-wrap items-center gap-3">
                    <span>Revision {version.source_revision}: <strong>{NUTRITION_TEMPLATE_STATUS_LABELS[version.review_status]}</strong></span>
                    <Link className="text-link" href={`/nutrition-templates/${version.version_id}`}>Open frozen version</Link>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {(error || notice) && (
        <p role={error ? "alert" : "status"} className={error ? "rounded-xl border border-danger/40 p-3 text-sm text-danger" : "rounded-xl border border-border p-3 text-sm text-success"}>
          {error || notice}
        </p>
      )}

      {canAuthor ? <section className="grid gap-5 lg:grid-cols-2">
        <form onSubmit={submitDetails} className="space-y-4 rounded-2xl border border-border bg-surface p-5">
          <h2 className="text-xl font-semibold">Plan details</h2>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Plan name</span>
            <input className="field-input" maxLength={120} required value={title} onChange={(event) => setTitle(event.target.value)} />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Duration in days (1–366)</span>
            <input className="field-input" type="number" min={1} max={366} required value={duration} onChange={(event) => setDuration(event.target.value)} />
          </label>
          <label className="flex items-center gap-3 text-sm">
            <input className="size-4 accent-accent" type="checkbox" checked={isTemplate} onChange={(event) => setIsTemplate(event.target.checked)} />
            Keep this plan in my private templates
          </label>
          <button className="btn-primary" type="submit" disabled={busy}>Save plan details</button>
          <p className="text-xs text-muted">Shortening a plan with meals beyond the new end day is blocked until you move or remove those meals.</p>
        </form>

        <form onSubmit={submitAdd} className="space-y-4 rounded-2xl border border-border bg-surface p-5">
          <h2 className="text-xl font-semibold">Add a saved recipe</h2>
          {recipes.length === 0 ? (
            <p className="text-sm text-muted">Save a recipe in your private Nutrition Studio first.</p>
          ) : (
            <>
              <label className="block space-y-1.5">
                <span className="text-sm font-medium">Your saved recipe</span>
                <select className="field-input" value={addRecipe} onChange={(event) => setAddRecipe(event.target.value)}>
                  {recipes.map((recipe) => <option key={recipe.id} value={recipe.id}>{recipe.title} · {recipe.servings} servings</option>)}
                </select>
              </label>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="space-y-1.5 text-sm">
                  <span className="block font-medium">Day</span>
                  <select className="field-input" value={addDay} onChange={(event) => setAddDay(event.target.value)}>
                    {days.map((day) => <option key={day.day_index} value={day.day_index}>Day {day.day_index}</option>)}
                  </select>
                </label>
                <label className="space-y-1.5 text-sm">
                  <span className="block font-medium">Meal slot</span>
                  <select className="field-input" value={addSlot} onChange={(event) => setAddSlot(event.target.value as MealSlot)}>
                    {MEAL_SLOTS.map((slot) => <option key={slot.value} value={slot.value}>{slot.label}</option>)}
                  </select>
                </label>
                <label className="space-y-1.5 text-sm">
                  <span className="block font-medium">Recipe portions</span>
                  <input className="field-input" type="number" min="0.01" max="1000" step="0.01" value={addPortions} onChange={(event) => setAddPortions(event.target.value)} />
                </label>
              </div>
              <p className="text-xs text-muted">Choose a portion count. The recipe’s saved serving count is used when scaling grocery quantities.</p>
              <button className="btn-primary" type="submit" disabled={busy}>Add meal</button>
            </>
          )}
        </form>
      </section> : <p role="status" className="rounded-xl border border-border bg-surface p-4 text-sm text-muted">
        Existing plan details and saved recipe facts can be viewed or printed. Plan edits require approved, current nutrition authoring access.
      </p>}

      <section className="space-y-5">
        <div>
          <h2 className="text-2xl">Plan days</h2>
          <p className="text-sm text-muted">{canAuthor ? "Drag a meal to another slot, or use the move and reorder controls for keyboard and touch." : "Saved meals and ingredient facts are shown below."}</p>
        </div>
        <div className="space-y-5">
          {days.map((day) => {
            const dayMeals = meals.filter((meal) => meal.day_index === day.day_index);
            return (
              <article key={day.day_index} className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
                <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-xl font-semibold">Day {day.day_index}</h3>
                  {canAuthor ? <label className="flex items-center gap-2 text-sm">
                    <span>Day type</span>
                    <select
                      className="field-input min-w-36"
                      value={day.day_type}
                      disabled={busy}
                      onChange={(event) => void perform(() => setNutritionPlanDayType({
                        planId: plan.id,
                        revision,
                        dayIndex: day.day_index,
                        dayType: event.target.value as PlanDayType,
                      }))}
                    >
                      <option value="training">Training day</option>
                      <option value="rest">Rest day</option>
                    </select>
                  </label> : <span className="text-sm text-muted">{day.day_type === "training" ? "Training day" : "Rest day"}</span>}
                </header>
                <div className="grid gap-3 xl:grid-cols-2">
                  {MEAL_SLOTS.map((slot) => {
                    const slotMeals = dayMeals.filter((meal) => meal.slot === slot.value)
                      .sort((a, b) => a.position - b.position);
                    return (
                      <section
                        key={slot.value}
                        aria-label={`Day ${day.day_index}, ${slot.label}`}
                        className="min-h-32 rounded-xl border border-dashed border-border bg-surface-muted p-3"
                        onDragOver={canAuthor ? (event) => event.preventDefault() : undefined}
                        onDrop={canAuthor ? (event) => dropInto(day.day_index, slot.value, slotMeals.length + 1, event) : undefined}
                      >
                        <h4 className="mb-2 text-sm font-semibold">{slot.label}</h4>
                        {slotMeals.length === 0 ? <p className="text-xs text-muted">Drop a meal here or add one above.</p> : (
                          <ul className="space-y-2">
                            {slotMeals.map((meal, index) => (
                              <li
                                key={`${meal.id}:${revision}`}
                                draggable={canAuthor && !busy}
                                onDragStart={canAuthor ? (event) => {
                                  setDraggedMealId(meal.id);
                                  event.dataTransfer.setData("text/plain", meal.id);
                                  event.dataTransfer.effectAllowed = "move";
                                } : undefined}
                                onDragEnd={canAuthor ? () => setDraggedMealId(null) : undefined}
                                onDragOver={canAuthor ? (event) => event.preventDefault() : undefined}
                                onDrop={canAuthor ? (event) => dropInto(day.day_index, slot.value, index + 1, event) : undefined}
                                className="rounded-xl border border-border bg-surface p-3 shadow-sm"
                              >
                                <MealCard
                                  meal={meal}
                                  canAuthor={canAuthor}
                                  index={index}
                                  count={slotMeals.length}
                                  planId={plan.id}
                                  revision={revision}
                                  busy={busy}
                                  ingredients={ingredientMap.get(meal.id) ?? []}
                                  days={days}
                                  perform={perform}
                                  onMoveRelative={moveRelative}
                                />
                              </li>
                            ))}
                          </ul>
                        )}
                      </section>
                    );
                  })}
                </div>
              </article>
            );
          })}
        </div>
      </section>
      <footer className="flex flex-wrap gap-2 border-t border-border pt-5">
        {canAuthor && <button
          type="button"
          className="btn-secondary"
          disabled={busy}
          onClick={() => {
            const copyTitle = window.prompt("Name the private copy", `${plan.title} copy`);
            if (copyTitle) void perform(() => duplicateNutritionMealPlan({ planId: plan.id, title: copyTitle, isTemplate: false }));
          }}
        >Duplicate plan</button>}
        <Link className="btn-secondary text-danger" href="/nutrition-meal-plans">Delete or manage plans</Link>
      </footer>
    </div>
  );
}

function MealCard({
  meal,
  canAuthor,
  index,
  count,
  planId,
  revision,
  busy,
  ingredients,
  days,
  perform,
  onMoveRelative,
}: {
  meal: NutritionPlanMeal;
  canAuthor: boolean;
  index: number;
  count: number;
  planId: string;
  revision: number;
  busy: boolean;
  ingredients: NutritionPlanMealIngredient[];
  days: NutritionMealPlanDay[];
  perform: (task: () => Promise<PlanMutationResult>) => Promise<void>;
  onMoveRelative: (meal: NutritionPlanMeal, delta: -1 | 1) => void;
}) {
  const [portions, setPortions] = useState(String(meal.portions));
  const [targetDay, setTargetDay] = useState(String(meal.day_index));
  const [targetSlot, setTargetSlot] = useState<MealSlot>(meal.slot as MealSlot);
  const [targetPosition, setTargetPosition] = useState(String(index + 1));
  const [detailsOpen, setDetailsOpen] = useState(false);
  function savePortions(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void perform(() => setNutritionPlanMealPortions({
      planId,
      mealId: meal.id,
      revision,
      portions: Number(portions),
    }));
  }

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-semibold">{meal.recipe_snapshot.title}</p>
          <p className="text-xs text-muted">{meal.portions} portions · snapshot based on {meal.recipe_snapshot.servings} recipe servings</p>
        </div>
        {canAuthor && <span className="cursor-grab text-xs text-muted" aria-hidden="true">↕ Drag</span>}
      </div>
      {meal.recipe_snapshot.description && <p className="text-sm text-muted">{meal.recipe_snapshot.description}</p>}
      <ul className="list-inside list-disc space-y-0.5 text-xs text-muted">
        {ingredients.map((ingredient) => (
          <li key={ingredient.id}>
            {formatPlanQuantity(scalePlanIngredientAmount(ingredient.amount, meal.portions, meal.recipe_snapshot.servings), ingredient.amount_unit)} {ingredient.food_name_snapshot}
            {ingredient.food_brand_snapshot ? ` · ${ingredient.food_brand_snapshot}` : ""}
          </li>
        ))}
      </ul>
      {meal.recipe_snapshot.allergen_statement && (
        <p className="rounded-lg bg-surface-muted p-2 text-xs">Saved allergen statement: {meal.recipe_snapshot.allergen_statement}</p>
      )}
      {canAuthor ? <>
      <form onSubmit={savePortions} className="flex flex-wrap items-end gap-2">
        <label className="space-y-1 text-xs">
          <span className="block">Recipe portions</span>
          <input className="field-input w-28" type="number" min="0.01" max="1000" step="0.01" value={portions} onChange={(event) => setPortions(event.target.value)} />
        </label>
        <button className="btn-secondary" type="submit" disabled={busy}>Save portions</button>
        <button
          className="btn-secondary"
          type="button"
          disabled={busy || index === 0}
          aria-label={`Move ${meal.recipe_snapshot.title} earlier`}
          onClick={() => onMoveRelative(meal, -1)}
        >↑</button>
        <button
          className="btn-secondary"
          type="button"
          disabled={busy || index >= count - 1}
          aria-label={`Move ${meal.recipe_snapshot.title} later`}
          onClick={() => onMoveRelative(meal, 1)}
        >↓</button>
        <button type="button" className="btn-secondary" onClick={() => setDetailsOpen(!detailsOpen)} aria-expanded={detailsOpen}>
          Move / refresh
        </button>
        <button
          className="btn-secondary text-danger"
          type="button"
          disabled={busy}
          onClick={() => {
            if (window.confirm(`Remove ${meal.recipe_snapshot.title} from this plan?`)) {
              void perform(() => deleteNutritionPlanMeal({ planId, mealId: meal.id, revision }));
            }
          }}
        >Remove</button>
      </form>
      {detailsOpen && (
        <div className="space-y-3 rounded-lg border border-border p-3">
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="space-y-1 text-xs">
              <span className="block">Target day</span>
              <select className="field-input" value={targetDay} onChange={(event) => { setTargetDay(event.target.value); setTargetPosition("1"); }}>
                {days.map((day) => <option key={day.day_index} value={day.day_index}>Day {day.day_index}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="block">Target meal slot</span>
              <select className="field-input" value={targetSlot} onChange={(event) => { setTargetSlot(event.target.value as MealSlot); setTargetPosition("1"); }}>
                {MEAL_SLOTS.map((slot) => <option key={slot.value} value={slot.value}>{slot.label}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="block">Position</span>
              <input className="field-input" type="number" min={1} max={1000} value={targetPosition} onChange={(event) => setTargetPosition(event.target.value)} />
            </label>
          </div>
          <button
            className="btn-secondary"
            type="button"
            disabled={busy}
            onClick={() => void perform(() => moveNutritionPlanMeal({
              planId,
              mealId: meal.id,
              revision,
              targetDay: Number(targetDay),
              targetSlot,
              targetPosition: Number(targetPosition),
            }))}
          >Move meal</button>
          <button
            className="btn-secondary"
            type="button"
            disabled={busy || meal.recipe_id === null}
            onClick={() => {
              if (window.confirm("Replace this meal’s saved recipe and ingredient facts with the current recipe?")) {
                void perform(() => refreshNutritionPlanMeal({ planId, mealId: meal.id, revision }));
              }
            }}
          >Refresh from recipe</button>
          {meal.recipe_id === null && <p className="text-xs text-muted">The source recipe was removed. This plan keeps its original saved snapshot.</p>}
        </div>
      )}
      </> : <p className="text-xs text-muted">{meal.portions} recipe portions · saved ingredient facts</p>}
    </div>
  );
}
