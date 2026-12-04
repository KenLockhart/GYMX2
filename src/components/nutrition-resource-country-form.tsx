import { ActionForm, FormStatus, SubmitButton } from "@/components/form-parts";
import { declareNutritionResourceCountryAction } from "@/app/(app)/assigned-meal-plans/actions";
import type { NutritionAssignedPlanRead } from "@/lib/nutrition-plan-assignments";

export function NutritionResourceCountryForm({
  assignmentId,
  currentCountry,
}: {
  assignmentId: string;
  currentCountry: NutritionAssignedPlanRead["country_state"];
}) {
  const current = currentCountry === "US" || currentCountry === "other" ? currentCountry : "";
  return (
    <ActionForm key={`${assignmentId}:${currentCountry}`} action={declareNutritionResourceCountryAction.bind(null, assignmentId)} className="space-y-4 rounded-2xl border border-border bg-surface p-5">
      <div>
        <h2 className="text-xl font-semibold">{current ? "Update resource availability" : "Set resource availability"}</h2>
        <p className="mt-1 text-sm text-muted">This is your self-declared country choice for resource availability. You can update it later if your circumstances change; it does not verify your location.</p>
      </div>
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">Your country</span>
        <select className="field-input" name="country" defaultValue={current} required>
          <option value="" disabled>Choose one</option>
          <option value="US">United States</option>
          <option value="other">Outside the United States</option>
        </select>
      </label>
      <SubmitButton pendingText="Saving…" className="btn-primary">{current ? "Update availability choice" : "Save availability choice"}</SubmitButton>
      <FormStatus />
    </ActionForm>
  );
}
