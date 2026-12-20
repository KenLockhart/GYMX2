"use client";

import { useState } from "react";
import { ActionForm, FormStatus, SubmitButton } from "@/components/form-parts";
import { T, useTr } from "@/i18n/t";
import { NUTRITION_CLASSIFICATIONS, US_STATES } from "@/lib/credentials";
import { applyForNutritionEducation } from "@/app/(app)/nutrition/actions";
import type { ActionState } from "@/lib/types";

type ApplicationAction = (
  state: ActionState,
  formData: FormData,
) => Promise<ActionState>;

export function NutritionEducationApplicationForm({
  action = applyForNutritionEducation,
}: {
  action?: ApplicationAction;
}) {
  const tr = useTr();
  const [classification, setClassification] = useState<string>(NUTRITION_CLASSIFICATIONS[0].value);
  return (
    <ActionForm action={action} className="space-y-4">
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">{tr("Nutrition professional classification")}</span>
        <select
          name="classification"
          value={classification}
          onChange={(event) => setClassification(event.target.value)}
          className="field-input"
        >
          {NUTRITION_CLASSIFICATIONS.map((item) => (
            <option key={item.value} value={item.value}>{item.label}</option>
          ))}
        </select>
      </label>
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">{tr("US state for this professional service")}</span>
        <select name="region" className="field-input" defaultValue="" required>
          <option value=""><T>Choose a state</T></option>
          {US_STATES.map((state) => (
            <option key={state.value} value={state.value}>{state.label}</option>
          ))}
        </select>
      </label>
      <p className="text-sm text-muted">
        <T>This application covers general nutrition education, including general meal plans you send to your own linked members once approved. Personalized meal plans built from a member&apos;s data and clinical nutrition services are not included.</T>
      </p>
      <FormStatus />
      <SubmitButton className="btn-primary" pendingText={tr("Sending...")}>
        <T>Apply for education profile review</T>
      </SubmitButton>
    </ActionForm>
  );
}
