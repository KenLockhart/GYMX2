"use client";

import Link from "next/link";
import { useLocale } from "@/i18n/client";
import { useRef, useState, useSyncExternalStore } from "react";
import { ActionForm, Field, FormStatus as SharedFormStatus, SubmitButton } from "@/components/form-parts";
import { NUTRIENTS } from "@/lib/nutrition-studio";
import { nutritionJournalCopy } from "@/lib/nutrition-journal-copy";
import { nutritionJournalPhotoCopy } from "@/lib/nutrition-journal-photo-copy";
import {
  canUseNutritionJournalPhotoSuggestion,
  NUTRITION_JOURNAL_PHOTO_CLIENT_MAX_BYTES,
  nutritionJournalPhotoRequestId,
  nutritionJournalPhotoRetryIdentity,
  nutritionJournalPhotoRetryAfterResponse,
  nutritionJournalPhotoResponseIsInProgress,
  reviewableNutritionJournalPhotoSuggestion,
} from "@/lib/nutrition-journal-photo-client";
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
  addNutritionJournalTextDescription,
  addNutritionJournalWater,
  deleteNutritionJournalEntry,
  saveNutritionJournalDay,
  saveNutritionJournalPreference,
  updateNutritionJournalEntry,
} from "@/app/(app)/nutrition-journal/actions";
import {
  calculateJournalEntryNutrition,
  formatJournalQuantity,
  formatJournalNutrientAmount,
  formatJournalDay,
  journalEntryHasConvertiblePortion,
  journalEntryIsPlainText,
  journalPageCount,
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
  entriesTotal: number;
  entryPage: number;
  entryPageSize: number;
};

export type NutritionJournalData = {
  memberId: string;
  today: string;
  day: NutritionJournalDay | null;
  entries: NutritionJournalEntry[];
  todayEntryPage: { page: number; pageSize: number; total: number };
  foods: JournalFoodChoice[];
  recipes: JournalRecipeChoice[];
  hideCalorieAmounts: boolean;
  history: History;
};

function FormStatus() {
  return <div className="[&_p.text-danger]:text-muted [&_p.text-danger]:font-normal"><SharedFormStatus /></div>;
}

function mealSlots(locale: "en" | "es"): { value: JournalMealSlot; label: string }[] {
  const labels = nutritionJournalCopy[locale].meals;
  return [
    { value: "breakfast", label: labels.breakfast },
    { value: "lunch", label: labels.lunch },
    { value: "dinner", label: labels.dinner },
    { value: "snack", label: labels.snack },
  ];
}

type JournalMode = "simple" | "detailed";
const journalModeCache = new Map<string, JournalMode>();
const journalModeListeners = new Set<() => void>();

function journalModeStorageKey(memberId: string) {
  return `gymx2:nutrition-journal-mode:${memberId}`;
}

function subscribeJournalMode(listener: () => void) {
  journalModeListeners.add(listener);
  return () => { journalModeListeners.delete(listener); };
}

function readJournalMode(memberId: string): JournalMode | null {
  const cached = journalModeCache.get(memberId);
  if (cached) return cached;
  if (typeof window === "undefined") return null;
  try {
    const stored = window.localStorage.getItem(journalModeStorageKey(memberId));
    if (stored === "simple" || stored === "detailed") {
      journalModeCache.set(memberId, stored);
      return stored;
    }
  } catch {
    // Browser storage can be unavailable; the member can still choose a mode.
  }
  return null;
}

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
  const locale = useLocale();
  const copy = nutritionJournalCopy[locale];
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
      const message = copy.amountMismatch;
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
    {error && <p role="alert" className="text-xs text-muted">{error}</p>}
  </div>;
}

function HiddenToday({ today, revision }: { today: string; revision: number }) {
  return <><input type="hidden" name="entry_date" value={today} /><input type="hidden" name="revision" value={revision} /></>;
}

function nutrientLabel(key: string, locale: "en" | "es"): string {
  return nutritionJournalCopy[locale].nutrients[key as keyof typeof nutritionJournalCopy.en.nutrients] ?? key;
}

function journalNutrientAmount(value: number | null, unit: string, hidden = false, locale: "en" | "es" = "en"): string {
  const copy = nutritionJournalCopy[locale];
  return formatJournalNutrientAmount(value, unit, hidden, {
    locale: copy.dateLocale,
    hiddenLabel: copy.hidden,
    noDataLabel: copy.noData,
    aboutLabel: copy.about,
    approximate: true,
  });
}

function nutrientLine(entry: NutritionJournalEntry, hideCalories: boolean, locale: "en" | "es") {
  const values = calculateJournalEntryNutrition(entry);
  if (!values) return null;
  const visible = NUTRIENTS.filter(({ key }) => values[key].amount !== null || key === "energy_kcal");
  return <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
    {visible.map(({ key, unit }) => {
      const amount = values[key].amount;
      const label = journalNutrientAmount(amount, unit, key === "energy_kcal" && hideCalories, locale);
      return <li key={key}>{nutrientLabel(key, locale)}: {label}</li>;
    })}
  </ul>;
}

function EntryCard({ entry, today, revision, hideCalories, editable, showDetails }: {
  entry: NutritionJournalEntry;
  today: string;
  revision: number;
  hideCalories: boolean;
  editable: boolean;
  showDetails: boolean;
}) {
  const locale = useLocale();
  const copy = nutritionJournalCopy[locale];
  const slots = mealSlots(locale);
  const isWater = entry.entry_type === "water";
  const textOnly = journalEntryIsPlainText(entry);
  const foodTitle = entry.food_snapshot?.name ?? copy.entry.food;
  const sourceTitle = entry.entry_type === "recipe" ? entry.recipe_snapshot?.title ?? copy.entry.recipe : foodTitle;
  const slot = slots.find((item) => item.value === entry.meal_slot)?.label;
  const portionConvertible = journalEntryHasConvertiblePortion(entry);
  return <article className="rounded-xl border border-border bg-surface p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h4 className="font-semibold">{isWater ? copy.entry.water : sourceTitle}</h4>
        {showDetails && !textOnly && <p className="text-sm text-muted">
          {isWater
            ? formatNutritionUnitEquivalents(entry.water_ml, "ml") ?? formatJournalQuantity(entry.water_ml, "mL")
            : `${slot ?? copy.entry.meal} · ${entry.amount_unit === "serving"
              ? formatJournalQuantity(entry.amount, copy.entry.portion)
              : formatNutritionUnitEquivalents(entry.amount, entry.amount_unit ?? "g") ?? formatJournalQuantity(entry.amount, entry.amount_unit ?? "")}`}
          {entry.food_snapshot?.brand ? ` · ${entry.food_snapshot.brand}` : ""}
        </p>}
        {entry.personal_notes && <p className="mt-2 whitespace-pre-wrap text-sm">{entry.personal_notes}</p>}
        {showDetails && !textOnly && entry.food_snapshot?.allergenStatement && <p className="mt-2 text-xs text-muted">{copy.entry.allergen}: {entry.food_snapshot.allergenStatement}</p>}
        {showDetails && !textOnly && portionConvertible === false && <p role="status" className="mt-2 text-xs text-muted">{copy.page.conversionHelp}</p>}
        {showDetails && !textOnly && nutrientLine(entry, hideCalories, locale)}
      </div>
      {editable && <div className="flex gap-2">
        <ActionForm action={updateNutritionJournalEntry} className="flex flex-wrap items-end gap-2">
          <HiddenToday today={today} revision={revision} />
          <input type="hidden" name="day_id" value={entry.day_id} />
          <input type="hidden" name="entry_id" value={entry.id} />
          <input type="hidden" name="entry_type" value={entry.entry_type} />
          {!isWater && <>
            {textOnly ? <>
              <input type="hidden" name="meal_slot" value={entry.meal_slot ?? "snack"} />
              <input type="hidden" name="amount" value="1" />
              <input type="hidden" name="amount_unit" value="serving" />
            </> : !showDetails ? <>
              <input type="hidden" name="meal_slot" value={entry.meal_slot ?? "snack"} />
              <input type="hidden" name="amount" value={String(entry.amount ?? 1)} />
              <input type="hidden" name="amount_unit" value={entry.amount_unit ?? "serving"} />
            </> : <>
              <label className="sr-only" htmlFor={`slot-${entry.id}`}>{copy.entry.meal}</label>
              <select id={`slot-${entry.id}`} name="meal_slot" defaultValue={entry.meal_slot ?? "snack"} className="field-input w-auto">
                {slots.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
              <NutritionAmountInput id={`amount-${entry.id}`} label={copy.manual.amount} amountName="amount" unitName="amount_unit" canonicalAmount={entry.amount} canonicalUnit={entry.amount_unit ?? "g"} defaultDisplayUnit={entry.entry_type === "recipe" ? "serving" : undefined} allowedUnits={entry.entry_type === "recipe" ? ["serving"] : undefined} required max={entry.entry_type === "recipe" ? 1000 : 1_000_000} />
            </>}
          </>}
          {isWater && <>
            <NutritionAmountInput id={`water-${entry.id}`} label={copy.page.waterAmountEdit} amountName="water_amount" unitName="water_unit" canonicalAmount={entry.water_ml} canonicalUnit="ml" allowedUnits={VOLUME_UNITS} required max={10_000} canonicalUnitValue="mL" />
          </>}
          <label className="sr-only" htmlFor={`notes-${entry.id}`}>{copy.manual.note}</label>
          <input id={`notes-${entry.id}`} name="personal_notes" maxLength={500} defaultValue={entry.personal_notes} className="field-input w-40" placeholder={copy.entry.note} />
          <SubmitButton pendingText={copy.entry.saving} className="btn-secondary px-3 py-2 text-sm">{copy.entry.save}</SubmitButton>
          <FormStatus />
        </ActionForm>
        <ActionForm action={deleteNutritionJournalEntry} confirmMessage={copy.entry.removeConfirm}>
          <HiddenToday today={today} revision={revision} />
          <input type="hidden" name="day_id" value={entry.day_id} />
          <input type="hidden" name="entry_id" value={entry.id} />
          <SubmitButton pendingText={copy.entry.removing} className="btn-secondary px-3 py-2 text-sm">{copy.entry.remove}</SubmitButton>
          <FormStatus />
        </ActionForm>
      </div>}
    </div>
  </article>;
}

function ManualFoodForm({ today, revision }: { today: string; revision: number }) {
  const locale = useLocale();
  const copy = nutritionJournalCopy[locale];
  const slots = mealSlots(locale);
  const [labelBasis, setLabelBasis] = useState<"none" | "per_100g" | "per_label_serving">("none");
  return <ActionForm action={addNutritionJournalManualFood} className="space-y-4">
    <HiddenToday today={today} revision={revision} />
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label={copy.manual.name} name="food_name" required maxLength={120} placeholder={locale === "es" ? "Por ejemplo, avena" : "For example, oatmeal"} />
      <Field label={copy.manual.brand} name="food_brand" maxLength={120} />
      <NutritionAmountInput id="manual-food-amount" label={copy.manual.amount} amountName="amount" unitName="amount_unit" canonicalUnit="g" defaultAmount="1" defaultDisplayUnit="oz" required />
      <p className="text-xs text-muted">{copy.manual.amountHelp}</p>
      <label className="block space-y-1.5"><span className="text-sm font-medium">{copy.manual.meal}</span>
        <select name="meal_slot" className="field-input">{slots.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
      </label>
      <Field label={copy.manual.note} name="personal_notes" maxLength={500} />
    </div>
    <details className="rounded-xl border border-border p-4">
      <summary className="cursor-pointer font-medium">{copy.manual.details}</summary>
      <p className="mt-2 text-sm text-muted">{copy.manual.detailsHelp}</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1.5"><span className="text-sm font-medium">{copy.manual.basis}</span>
          <select name="label_basis" className="field-input" value={labelBasis} onChange={(event) => setLabelBasis(event.target.value as typeof labelBasis)}><option value="none">{copy.manual.noFacts}</option><option value="per_100g">{copy.manual.per100g}</option><option value="per_label_serving">{copy.manual.perServing}</option></select>
        </label>
        {labelBasis === "per_label_serving" ? <NutritionAmountInput key={labelBasis} id="manual-label-amount" label={copy.manual.labelAmount} amountName="label_basis_amount" unitName="label_basis_unit" canonicalUnit="g" defaultDisplayUnit="oz" required /> : <>
          <input type="hidden" name="label_basis_amount" value={labelBasis === "per_100g" ? "100" : ""} />
          <input type="hidden" name="label_basis_unit" value="g" />
        </>}
        <NutritionAmountInput id="manual-serving-mass" label={copy.manual.servingMass} amountName="serving_mass_g" canonicalUnit="g" allowedUnits={MASS_UNITS} />
        <NutritionAmountInput id="manual-serving-volume" label={copy.manual.servingVolume} amountName="serving_volume_ml" canonicalUnit="ml" allowedUnits={VOLUME_UNITS} />
        {NUTRIENTS.map(({ key, unit }) => <Field key={key} label={`${nutrientLabel(key, locale)} ${copy.manual.perLabelAmount} (${unit})`} name={key} type="number" min="0" max="1000000" step="any" />)}
        <Field label={copy.manual.allergen} name="allergen_statement" maxLength={500} />
      </div>
    </details>
    <div className="flex flex-wrap items-center gap-3"><SubmitButton pendingText={copy.manual.submitting} className="btn-primary">{copy.manual.submit}</SubmitButton><FormStatus /></div>
  </ActionForm>;
}

const PHOTO_UPLOAD_LIMIT = NUTRITION_JOURNAL_PHOTO_CLIENT_MAX_BYTES;

async function photoWithinUploadLimit(file: File): Promise<File | null> {
  if (file.size <= PHOTO_UPLOAD_LIMIT) return file;
  if (!file.type.startsWith("image/") || typeof createImageBitmap !== "function") return null;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const longestSide = Math.max(bitmap.width, bitmap.height);
    if (!longestSide) return null;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) return null;
    for (const maxSide of [2048, 1600, 1280]) {
      const scale = Math.min(1, maxSide / longestSide);
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.84, 0.72, 0.6]) {
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
        if (blob && blob.size <= PHOTO_UPLOAD_LIMIT) {
          const name = `${file.name.replace(/\.[^.]+$/, "") || "journal-photo"}.jpg`;
          return new File([blob], name, { type: "image/jpeg", lastModified: Date.now() });
        }
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}

function SimpleFoodForm({ today, revision }: { today: string; revision: number }) {
  const locale = useLocale();
  const copy = nutritionJournalCopy[locale];
  const photoCopy = nutritionJournalPhotoCopy(locale);
  const [description, setDescription] = useState("");
  const [photoConsent, setPhotoConsent] = useState(false);
  const [photoSuggestion, setPhotoSuggestion] = useState<string | null>(null);
  const [photoPending, setPhotoPending] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const photoRetryRef = useRef<{ identity: string; requestId: string } | null>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);

  async function describePhoto(file: File, input: HTMLInputElement) {
    if (!photoConsent) {
      setPhotoError(copy.simple.needsConsent);
      input.value = "";
      return;
    }
    const previousRetry = photoRetryRef.current;
    photoRetryRef.current = null;
    setPhotoSuggestion(null);
    setPhotoPending(true);
    setPhotoError("");
    try {
      const upload = await photoWithinUploadLimit(file);
      if (!upload) {
        setPhotoError(copy.simple.error);
        return;
      }
      const fileIdentity = await nutritionJournalPhotoRetryIdentity(upload);
      const requestId = nutritionJournalPhotoRequestId(fileIdentity, previousRetry, () => crypto.randomUUID());
      const photo = new FormData();
      photo.append("photo", upload);
      photo.append("photo_consent", "accepted");
      photo.append("request_id", requestId);
      let response: Response;
      try {
        response = await fetch("/api/nutrition-journal/photo", { method: "POST", body: photo });
      } catch {
        photoRetryRef.current = nutritionJournalPhotoRetryAfterResponse(fileIdentity, requestId, false);
        setPhotoError(copy.simple.error);
        return;
      }
      let payload: { description?: unknown; error?: unknown } | null;
      try {
        payload = await response.json() as { description?: unknown; error?: unknown } | null;
      } catch {
        photoRetryRef.current = nutritionJournalPhotoRetryAfterResponse(fileIdentity, requestId, false);
        setPhotoError(copy.simple.error);
        return;
      }
      const inProgress = nutritionJournalPhotoResponseIsInProgress(response.status, payload?.error);
      photoRetryRef.current = nutritionJournalPhotoRetryAfterResponse(fileIdentity, requestId, true, inProgress);
      if (!response.ok || !payload || typeof payload.description !== "string") {
        setPhotoError(payload && typeof payload.error === "string" ? payload.error : copy.simple.error);
        return;
      }
      const suggestion = reviewableNutritionJournalPhotoSuggestion(payload.description);
      if (!suggestion) {
        setPhotoError(copy.simple.empty);
        return;
      }
      setPhotoSuggestion(suggestion);
    } catch {
      setPhotoError(copy.simple.error);
    } finally {
      setPhotoPending(false);
      input.value = "";
    }
  }

  return <ActionForm action={addNutritionJournalTextDescription} className="space-y-4">
    <HiddenToday today={today} revision={revision} />
    <label htmlFor="simple-food-description" className="block space-y-2">
      <span className="text-base font-medium">{copy.simple.prompt}</span>
      <textarea
        ref={descriptionRef}
        id="simple-food-description"
        name="description"
        required
        maxLength={120}
        value={description}
        onChange={(event) => setDescription(event.target.value)}
        className="field-input min-h-24"
        placeholder={copy.simple.placeholder}
      />
    </label>
    {photoSuggestion !== null && <div className="space-y-2 rounded-xl border border-border p-3 text-sm">
      <p>{copy.simple.suggestion}</p>
      <label htmlFor="photo-suggestion-review" className="block space-y-1.5">
        <span className="font-medium">{copy.simple.editSuggestion}</span>
        <textarea
          id="photo-suggestion-review"
          value={photoSuggestion}
          maxLength={Math.max(120, photoSuggestion.length)}
          onChange={(event) => setPhotoSuggestion(event.target.value)}
          className="field-input min-h-24"
        />
      </label>
      <p className="text-xs text-muted">{copy.simple.suggestionLength.replace("{current}", String(photoSuggestion.length))}</p>
      {photoSuggestion.trim().length > 120 && <p role="status" className="text-sm text-muted">{copy.simple.tooLong}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary px-3 py-2" disabled={!canUseNutritionJournalPhotoSuggestion(photoSuggestion)} onClick={() => {
          setDescription(photoSuggestion.trim());
          setPhotoSuggestion(null);
          descriptionRef.current?.focus({ preventScroll: true });
        }}>{copy.simple.useSuggestion}</button>
        <button type="button" className="btn-secondary px-3 py-2" onClick={() => setPhotoSuggestion(null)}>{copy.simple.keepText}</button>
      </div>
    </div>}
    <div className="space-y-2">
      <p className="text-sm text-muted">{photoCopy.disclosure}</p>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={photoConsent} onChange={(event) => setPhotoConsent(event.target.checked)} /><span>{photoCopy.consent}</span></label>
      <label htmlFor="journal-photo" className="block text-sm font-medium">{copy.simple.photo}</label>
      <input
        id="journal-photo"
        type="file"
        accept="image/*"
        capture="environment"
        disabled={!photoConsent || photoPending}
        className="field-input max-w-full text-sm"
        onChange={(event) => {
          const input = event.currentTarget;
          const file = input.files?.[0];
          if (file) void describePhoto(file, input);
        }}
      />
      {photoPending && <p role="status" className="text-sm text-muted">{copy.simple.preparing}</p>}
      {photoError && <p role="alert" className="text-sm text-muted">{photoError}</p>}
    </div>
    {description.trim() && <p role="status" className="rounded-xl bg-surface p-3 text-sm">{copy.simple.preview} <span className="font-medium">{description.trim()}</span></p>}
    <p className="text-xs text-muted">{copy.simple.help}</p>
    <div className="flex flex-wrap items-center gap-3">
      <SubmitButton pendingText={copy.simple.submitting} className="btn-primary">{copy.simple.submit}</SubmitButton>
      <FormStatus />
    </div>
  </ActionForm>;
}

function RecentRepeatForm({ entry, today, revision }: {
  entry: NutritionJournalEntry;
  today: string;
  revision: number;
}) {
  const locale = useLocale();
  const copy = nutritionJournalCopy[locale];
  if (entry.entry_type === "food" || entry.entry_type === "recipe") {
    const sourceId = entry.entry_type === "food" ? entry.source_food_id : entry.source_recipe_id;
    if (!sourceId) return null;
    return <ActionForm action={addNutritionJournalFoodOrRecipe} className="flex items-center justify-between gap-3 rounded-xl border border-border p-3">
      <HiddenToday today={today} revision={revision} />
      <input type="hidden" name="source_id" value={`${entry.entry_type}:${sourceId}`} />
      <input type="hidden" name="amount" value={String(entry.amount ?? 1)} />
      <input type="hidden" name="amount_unit" value={entry.amount_unit ?? (entry.entry_type === "recipe" ? "serving" : "g")} />
      <input type="hidden" name="meal_slot" value={entry.meal_slot ?? "snack"} />
      <input type="hidden" name="personal_notes" value="" />
      <span className="min-w-0 truncate text-sm font-medium">{entry.entry_type === "recipe" ? entry.recipe_snapshot?.title : entry.food_snapshot?.name}</span>
      <SubmitButton pendingText={copy.repeat.adding} className="btn-secondary shrink-0 px-3 py-2 text-sm">{copy.repeat.button}</SubmitButton>
      <FormStatus />
    </ActionForm>;
  }

  const snapshot = entry.food_snapshot;
  if (entry.entry_type !== "manual_food" || !snapshot) return null;
  const textOnly = journalEntryIsPlainText(entry);
  if (textOnly) return <ActionForm action={addNutritionJournalTextDescription} className="flex items-center justify-between gap-3 rounded-xl border border-border p-3">
    <HiddenToday today={today} revision={revision} />
    <input type="hidden" name="description" value={snapshot.name} />
    <span className="min-w-0 truncate text-sm font-medium">{snapshot.name}</span>
    <SubmitButton pendingText={copy.repeat.adding} className="btn-secondary shrink-0 px-3 py-2 text-sm">{copy.repeat.button}</SubmitButton>
    <FormStatus />
  </ActionForm>;
  const basis = textOnly ? "none" : snapshot.basis;
  return <ActionForm action={addNutritionJournalManualFood} className="flex items-center justify-between gap-3 rounded-xl border border-border p-3">
    <HiddenToday today={today} revision={revision} />
    <input type="hidden" name="food_name" value={snapshot.name} />
    <input type="hidden" name="food_brand" value={snapshot.brand} />
    <input type="hidden" name="amount" value={String(textOnly ? 1 : entry.amount ?? 1)} />
    <input type="hidden" name="amount_unit" value={textOnly ? "serving" : entry.amount_unit ?? "serving"} />
    <input type="hidden" name="meal_slot" value={entry.meal_slot ?? "snack"} />
    <input type="hidden" name="personal_notes" value="" />
    <input type="hidden" name="label_basis" value={basis} />
    <input type="hidden" name="label_basis_amount" value={basis === "per_100g" ? "100" : basis === "per_label_serving" ? String(snapshot.basisAmount) : ""} />
    <input type="hidden" name="label_basis_unit" value={basis === "none" ? "g" : snapshot.basisUnit} />
    <input type="hidden" name="serving_mass_g" value={snapshot.servingMassG === null ? "" : String(snapshot.servingMassG)} />
    <input type="hidden" name="serving_volume_ml" value={snapshot.servingVolumeMl === null ? "" : String(snapshot.servingVolumeMl)} />
    {NUTRIENTS.map(({ key }) => <input key={key} type="hidden" name={key} value={textOnly ? "" : String(snapshot.nutrients[key] ?? "")} />)}
    <input type="hidden" name="allergen_statement" value={textOnly ? "" : snapshot.allergenStatement} />
    <span className="min-w-0 truncate text-sm font-medium">{snapshot.name}</span>
    <SubmitButton pendingText={copy.repeat.adding} className="btn-secondary shrink-0 px-3 py-2 text-sm">{copy.repeat.button}</SubmitButton>
    <FormStatus />
  </ActionForm>;
}

function recentOwnEntries(data: NutritionJournalData): NutritionJournalEntry[] {
  const savedFoods = new Set(data.foods.map((food) => food.id));
  const savedRecipes = new Set(data.recipes.map((recipe) => recipe.id));
  const seen = new Set<string>();
  return [...data.entries, ...data.history.entries]
    .filter((entry) => entry.entry_type !== "water")
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .filter((entry) => {
      if (entry.entry_type === "food" && (!entry.source_food_id || !savedFoods.has(entry.source_food_id))) return false;
      if (entry.entry_type === "recipe" && (!entry.source_recipe_id || !savedRecipes.has(entry.source_recipe_id))) return false;
      if (entry.entry_type === "manual_food" && !entry.food_snapshot) return false;
      const key = entry.entry_type === "food" ? `food:${entry.source_food_id}`
        : entry.entry_type === "recipe" ? `recipe:${entry.source_recipe_id}`
          : `text:${entry.food_snapshot?.name.toLocaleLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 6);
}

const hungerFaces = ["😶", "😐", "😕", "😣", "😫"] as const;
const energyFaces = ["😣", "🙁", "😐", "🙂", "😊"] as const;

function FeelingScale({ name, label, labels, initialValue }: {
  name: "hunger" | "energy";
  label: string;
  labels: readonly string[];
  initialValue: number | null;
}) {
  const locale = useLocale();
  const optional = nutritionJournalCopy[locale].reflection.optional;
  const faces = name === "hunger" ? hungerFaces : energyFaces;
  const [value, setValue] = useState<number | null>(initialValue);
  return <fieldset className="space-y-2">
    <legend className="text-sm font-medium">{label} ({optional})</legend>
    <input type="hidden" name={name} value={value ?? ""} />
    <div className="flex flex-wrap gap-2">
      {faces.map((face, index) => {
        const score = index + 1;
        const selected = value === score;
        return <button
          key={score}
          type="button"
          aria-label={`${label}: ${score}/5, ${labels[index]}`}
          aria-pressed={selected}
          onClick={() => setValue(selected ? null : score)}
          className={`grid min-h-12 min-w-12 place-items-center rounded-full border text-xl ${selected ? "border-primary bg-primary/10" : "border-border bg-surface"}`}
        >{face}</button>;
      })}
    </div>
    {value !== null && <p className="text-xs text-muted">{value}/5 · {labels[value - 1]}</p>}
  </fieldset>;
}

function DailyReflection({ today, revision, day, pages, saved }: {
  today: string;
  revision: number;
  day: NutritionJournalDay | null;
  pages: { history: number; historyEntries: number; todayEntries: number };
  saved: boolean;
}) {
  const locale = useLocale();
  const copy = nutritionJournalCopy[locale].reflection;
  const savedMessage = nutritionJournalCopy[locale].actions.daySaved;
  return <ActionForm action={saveNutritionJournalDay} className="grid gap-4 rounded-2xl border border-border p-5 sm:grid-cols-2">
    <h3 className="text-lg font-semibold sm:col-span-2">{copy.heading}</h3>
    <HiddenToday today={today} revision={revision} />
    <input type="hidden" name="history" value={pages.history} />
    <input type="hidden" name="historyEntries" value={pages.historyEntries} />
    <input type="hidden" name="todayEntries" value={pages.todayEntries} />
    <FeelingScale name="hunger" label={copy.hunger} labels={copy.hungerLabels} initialValue={day?.hunger ?? null} />
    <FeelingScale name="energy" label={copy.energy} labels={copy.energyLabels} initialValue={day?.energy ?? null} />
    <label className="block space-y-1.5 sm:col-span-2">
      <span className="text-sm font-medium">{copy.note}</span>
      <textarea name="personal_notes" maxLength={1000} className="field-input min-h-20" defaultValue={day?.personal_notes ?? ""} />
      <span className="block text-xs text-muted">{copy.privacy}</span>
    </label>
    <div className="flex flex-wrap items-end gap-3 sm:col-span-2"><SubmitButton pendingText={copy.saving} className="btn-secondary">{copy.submit}</SubmitButton><FormStatus /></div>
    {saved && <p role="status" className="rounded-xl border border-border bg-surface p-3 text-sm sm:col-span-2">{savedMessage}</p>}
  </ActionForm>;
}

export function NutritionJournal({ data, checkInSaved = false }: { data: NutritionJournalData; checkInSaved?: boolean }) {
  const locale = useLocale();
  const copy = nutritionJournalCopy[locale];
  const slots = mealSlots(locale);
  const revision = data.day?.revision ?? 0;
  const [selectedSourceType, setSelectedSourceType] = useState<"food" | "recipe" | "">("");
  const savedMode = useSyncExternalStore(
    subscribeJournalMode,
    () => readJournalMode(data.memberId),
    () => null,
  );
  const mode = savedMode ?? "simple";
  const showModeQuestion = savedMode === null;
  const totals = sumJournalNutrition(data.entries);
  const water = totalJournalWaterMl(data.entries);
  const historyByDay = new Map<string, NutritionJournalEntry[]>();
  for (const entry of data.history.entries) historyByDay.set(entry.day_id, [...(historyByDay.get(entry.day_id) ?? []), entry]);
  const recentEntries = recentOwnEntries(data);
  const historyHref = (page: number) => `/nutrition-journal?history=${page}&historyEntries=0&todayEntries=${data.todayEntryPage.page}`;
  const historyEntriesHref = (page: number) => `/nutrition-journal?history=${data.history.page}&historyEntries=${page}&todayEntries=${data.todayEntryPage.page}`;
  const todayEntriesHref = (page: number) => `/nutrition-journal?history=${data.history.page}&historyEntries=${data.history.entryPage}&todayEntries=${page}`;
  const pageCountLabel = (page: number, total: number, pageSize: number) => copy.page.pageCount
    .replace("{current}", String(page + 1))
    .replace("{total}", String(journalPageCount(total, pageSize)));

  function chooseMode(nextMode: JournalMode) {
    journalModeCache.set(data.memberId, nextMode);
    try {
      window.localStorage.setItem(journalModeStorageKey(data.memberId), nextMode);
    } catch {
      // Keep the selected mode for this session when browser storage is unavailable.
    }
    for (const listener of journalModeListeners) listener();
  }
  return <div className="mx-auto max-w-5xl space-y-8 px-4 py-8 sm:px-6">
    <header className="space-y-3">
      <p className="text-sm font-semibold uppercase tracking-wide text-lime-700">{copy.page.eyebrow}</p>
      <h1 className="text-3xl font-bold">{copy.page.title}</h1>
      <p className="max-w-3xl text-muted">{copy.page.description}</p>
      <p className="text-sm text-muted">{copy.page.today} · {formatJournalDay(data.today, copy.dateLocale)} ({copy.page.easternTime}). {copy.page.todayHelp}</p>
      <nav aria-label={copy.page.nav} className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        <Link href="#log-food" className="underline">{copy.page.logFood}</Link>
        <Link href="/nutrition-journal/sharing" className="underline">{copy.page.sharing}</Link>
        <Link href="/nutrition-journal/reminders" className="underline">{copy.page.reminders}</Link>
      </nav>
    </header>

    {showModeQuestion && <section className="rounded-2xl border border-border bg-surface p-5" aria-labelledby="journal-mode-question">
      <h2 id="journal-mode-question" className="text-xl font-semibold">{copy.page.question}</h2>
      <p className="mt-2 text-sm text-muted">{copy.page.questionHelp}</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <button type="button" onClick={() => chooseMode("simple")} className="btn-secondary px-4 py-3 text-left"><span className="block font-semibold">{copy.page.newChoice}</span><span className="mt-1 block text-sm text-muted">{copy.page.newChoiceHelp}</span></button>
        <button type="button" onClick={() => chooseMode("detailed")} className="btn-secondary px-4 py-3 text-left"><span className="block font-semibold">{copy.page.detailChoice}</span><span className="mt-1 block text-sm text-muted">{copy.page.detailChoiceHelp}</span></button>
      </div>
    </section>}

    {!showModeQuestion && <nav aria-label={copy.page.mode} className="flex flex-wrap items-center gap-2">
      <span className="mr-1 text-sm text-muted">{copy.page.mode}</span>
      <button type="button" aria-pressed={mode === "simple"} onClick={() => chooseMode("simple")} className={`rounded-full border px-4 py-2 text-sm ${mode === "simple" ? "border-primary bg-primary/10" : "border-border"}`}>{copy.page.simpleMode}</button>
      <button type="button" aria-pressed={mode === "detailed"} onClick={() => chooseMode("detailed")} className={`rounded-full border px-4 py-2 text-sm ${mode === "detailed" ? "border-primary bg-primary/10" : "border-border"}`}>{copy.page.detailedMode}</button>
    </nav>}

    <section id="log-food" className="space-y-5 rounded-2xl border border-border p-5">
      <header><h2 className="text-2xl font-semibold">{mode === "simple" ? copy.page.simpleHeading : copy.page.detailedHeading}</h2><p className="mt-1 text-sm text-muted">{copy.page.composerHelp}</p></header>
      <div className="space-y-5">
        <SimpleFoodForm today={data.today} revision={revision} />
        {recentEntries.length > 0 && <section className="space-y-3" aria-labelledby="recent-own-entries"><h3 id="recent-own-entries" className="text-lg font-semibold">{copy.repeat.heading}</h3><p className="text-sm text-muted">{copy.repeat.help}</p><div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{recentEntries.map((entry) => <RecentRepeatForm key={entry.id} entry={entry} today={data.today} revision={revision} />)}</div></section>}
      </div>
    </section>

    <section hidden={mode !== "detailed"} className="grid gap-5 lg:grid-cols-2">
      <article className="rounded-2xl border border-border p-5">
        <h2 className="text-xl font-semibold">{copy.page.manualTitle}</h2>
        <p className="mb-4 mt-1 text-sm text-muted">{copy.page.manualHelp}</p>
        <ManualFoodForm today={data.today} revision={revision} />
      </article>
      <div className="space-y-5">
        <article className="rounded-2xl border border-border p-5">
          <h2 className="text-xl font-semibold">{copy.page.savedTitle}</h2>
          <p className="mb-4 mt-1 text-sm text-muted">{copy.page.savedHelp}</p>
          {data.foods.length || data.recipes.length ? <ActionForm action={addNutritionJournalFoodOrRecipe} className="space-y-3">
            <HiddenToday today={data.today} revision={revision} />
            <label className="block space-y-1.5"><span className="text-sm font-medium">{copy.page.savedLabel}</span>
              <select name="source_id" className="field-input" required defaultValue="" onChange={(event) => setSelectedSourceType(event.target.value.startsWith("recipe:") ? "recipe" : event.target.value.startsWith("food:") ? "food" : "")}>
                <option value="" disabled>{copy.page.chooseOwn}</option>
                {data.foods.length > 0 && <optgroup label={copy.page.savedFoods}>{data.foods.map((food) => <option key={`food:${food.id}`} value={`food:${food.id}`}>{food.name}{food.brand ? ` · ${food.brand}` : ""}</option>)}</optgroup>}
                {data.recipes.length > 0 && <optgroup label={copy.page.savedRecipes}>{data.recipes.map((recipe) => <option key={`recipe:${recipe.id}`} value={`recipe:${recipe.id}`}>{recipe.title}</option>)}</optgroup>}
              </select>
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <NutritionAmountInput key={selectedSourceType} id="saved-food-amount" label={copy.manual.amount} amountName="amount" unitName="amount_unit" canonicalUnit={selectedSourceType === "recipe" ? "serving" : "g"} defaultAmount="1" defaultDisplayUnit={selectedSourceType === "recipe" ? "serving" : "oz"} allowedUnits={selectedSourceType === "recipe" ? ["serving"] : undefined} required max={selectedSourceType === "recipe" ? 1000 : 1_000_000} />
              <label className="block space-y-1.5"><span className="text-sm font-medium">{copy.manual.meal}</span><select name="meal_slot" className="field-input">{slots.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
              <Field label={copy.manual.note} name="personal_notes" maxLength={500} />
            </div>
            <p className="text-xs text-muted">{copy.page.conversionHelp}</p>
            <div className="flex flex-wrap items-center gap-3"><SubmitButton pendingText={copy.page.adding} className="btn-primary">{copy.page.addSaved}</SubmitButton><FormStatus /></div>
          </ActionForm> : <p className="rounded-xl bg-surface p-4 text-sm text-muted">{copy.page.noSaved}</p>}
        </article>
        <article className="rounded-2xl border border-border p-5">
          <h2 className="text-xl font-semibold">{copy.page.waterTitle}</h2>
          <ActionForm action={addNutritionJournalWater} className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <HiddenToday today={data.today} revision={revision} />
            <NutritionAmountInput id="new-water-amount" label={copy.page.waterAmount} amountName="water_amount" unitName="water_unit" canonicalUnit="ml" defaultAmount="1" defaultDisplayUnit="cup_us" allowedUnits={VOLUME_UNITS} required max={10_000} canonicalUnitValue="mL" />
            <SubmitButton pendingText={copy.page.adding} className="btn-primary">{copy.page.addWater}</SubmitButton>
            <FormStatus />
          </ActionForm>
        </article>
      </div>
    </section>

    <section hidden={mode !== "detailed"} className="grid gap-4 rounded-2xl border border-border bg-surface p-5 md:grid-cols-[1fr_auto]">
      <div>
        <h2 className="text-xl font-semibold">{copy.page.todaySummary}</h2>
        <p className="mt-2 text-sm text-muted">{copy.page.waterTotal} {water ? formatNutritionUnitEquivalents(water, "ml") ?? formatJournalQuantity(water, "mL", copy.dateLocale) : copy.page.noWater}</p>
        <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
          {NUTRIENTS.map(({ key, unit }) => {
            const value = totals[key];
            const shown = journalNutrientAmount(value.amount, unit, key === "energy_kcal" && data.hideCalorieAmounts, locale);
            return <p key={key}><span className="font-medium">{nutrientLabel(key, locale)}:</span> {shown}</p>;
          })}
        </div>
        <p className="mt-2 text-xs text-muted">{copy.page.totalsHelp}</p>
        {data.todayEntryPage.total > data.entries.length && <p className="mt-1 text-xs text-muted">{copy.page.summaryPartial}</p>}
      </div>
      <ActionForm action={saveNutritionJournalPreference} className="self-start rounded-xl border border-border p-3">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="show_calories" defaultChecked={!data.hideCalorieAmounts} /> {copy.page.showCalories}</label>
        <SubmitButton pendingText={copy.page.savingPreference} className="btn-secondary mt-3 w-full px-3 py-2 text-sm">{copy.page.savePreference}</SubmitButton><FormStatus />
      </ActionForm>
    </section>

    <section id="check-in" className="space-y-4">
      <header><h2 className="text-2xl font-semibold">{copy.page.todayEntries}</h2><p className="text-sm text-muted">{copy.page.entriesHelp}</p></header>
      <DailyReflection today={data.today} revision={revision} day={data.day} saved={checkInSaved} pages={{
        history: data.history.page,
        historyEntries: data.history.entryPage,
        todayEntries: data.todayEntryPage.page,
      }} />
      {data.entries.length ? <div className="space-y-3">{data.entries.map((entry) => <EntryCard key={entry.id} entry={entry} today={data.today} revision={revision} hideCalories={data.hideCalorieAmounts} editable showDetails={mode === "detailed"} />)}</div> : <p className="rounded-xl bg-surface p-5 text-sm text-muted">{copy.page.noEntries} {copy.page.privateEmpty}</p>}
      {data.todayEntryPage.total > data.todayEntryPage.pageSize && <nav aria-label={copy.page.entryPages} className="flex items-center justify-between">
        {data.todayEntryPage.page > 0 ? <Link className="btn-secondary px-4 py-2" href={todayEntriesHref(data.todayEntryPage.page - 1)}>{copy.page.newer}</Link> : <span />}
        <span className="text-sm text-muted">{pageCountLabel(data.todayEntryPage.page, data.todayEntryPage.total, data.todayEntryPage.pageSize)}</span>
        {(data.todayEntryPage.page + 1) * data.todayEntryPage.pageSize < data.todayEntryPage.total ? <Link className="btn-secondary px-4 py-2" href={todayEntriesHref(data.todayEntryPage.page + 1)}>{copy.page.older}</Link> : <span />}
      </nav>}
    </section>

    <section className="space-y-4">
      <header><h2 className="text-2xl font-semibold">{copy.page.previousDays}</h2><p className="text-sm text-muted">{copy.page.previousHelp}</p></header>
      {data.history.days.length ? data.history.days.map((day) => {
        const entries = historyByDay.get(day.id) ?? [];
        const dayTotals = sumJournalNutrition(entries);
        return <article key={day.id} className="space-y-3 rounded-2xl border border-border p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h3 className="text-lg font-semibold">{formatJournalDay(day.entry_date, copy.dateLocale)}</h3>
              {(day.hunger !== null || day.energy !== null) && <p className="text-sm text-muted">{day.hunger !== null ? copy.page.hungerValue.replace("{score}", String(day.hunger)) : ""}{day.hunger !== null && day.energy !== null ? " · " : ""}{day.energy !== null ? copy.page.energyValue.replace("{score}", String(day.energy)) : ""}</p>}
              {day.personal_notes && <p className="mt-2 whitespace-pre-wrap text-sm">{day.personal_notes}</p>}
            </div>
            <div className="text-xs text-muted">{copy.page.dayEntryCount.replace("{shown}", String(entries.length)).replace("{count}", String(day.entry_count))}{day.entry_count > entries.length ? ` · ${copy.page.incomplete}` : ""}</div>
          </div>
          {mode === "detailed" && <div className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">{NUTRIENTS.map(({ key, unit }) => {
            const total = dayTotals[key];
            const value = journalNutrientAmount(total.amount, unit, key === "energy_kcal" && data.hideCalorieAmounts, locale);
            return <p key={key}><span className="font-medium">{nutrientLabel(key, locale)}:</span> {value}</p>;
          })}</div>}
          {mode === "detailed" && day.entry_count > entries.length && <p className="text-xs text-muted">{copy.page.summaryPartial}</p>}
          {entries.map((entry) => <EntryCard key={entry.id} entry={entry} today={data.today} revision={0} hideCalories={data.hideCalorieAmounts} editable={false} showDetails={mode === "detailed"} />)}
        </article>;
      }) : <p className="rounded-xl bg-surface p-5 text-sm text-muted">{copy.page.noPrevious}</p>}
      {data.history.entriesTotal > data.history.entryPageSize && <nav aria-label={copy.page.entryPages} className="flex items-center justify-between">
        {data.history.entryPage > 0 ? <Link className="btn-secondary px-4 py-2" href={historyEntriesHref(data.history.entryPage - 1)}>{copy.page.newer}</Link> : <span />}
        <span className="text-sm text-muted">{pageCountLabel(data.history.entryPage, data.history.entriesTotal, data.history.entryPageSize)}</span>
        {(data.history.entryPage + 1) * data.history.entryPageSize < data.history.entriesTotal ? <Link className="btn-secondary px-4 py-2" href={historyEntriesHref(data.history.entryPage + 1)}>{copy.page.older}</Link> : <span />}
      </nav>}
      {data.history.total > data.history.pageSize && <nav aria-label={copy.page.previousDays} className="flex items-center justify-between">
        {data.history.page > 0 ? <Link className="btn-secondary px-4 py-2" href={historyHref(data.history.page - 1)}>{copy.page.newer}</Link> : <span />}
        <span className="text-sm text-muted">{copy.page.pageLabel} {data.history.page + 1}</span>
        {(data.history.page + 1) * data.history.pageSize < data.history.total ? <Link className="btn-secondary px-4 py-2" href={historyHref(data.history.page + 1)}>{copy.page.older}</Link> : <span />}
      </nav>}
    </section>
  </div>;
}
