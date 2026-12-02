"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  deleteNutritionMealPlan,
  duplicateNutritionMealPlan,
  type PlanMutationResult,
} from "@/app/(app)/nutrition-meal-plans/actions";

export function PlanCatalogControls({
  planId,
  title,
  isTemplate,
  canAuthor,
}: {
  planId: string;
  title: string;
  isTemplate: boolean;
  canAuthor: boolean;
}) {
  const router = useRouter();
  const [busy, startTransition] = useTransition();
  const [notice, setNotice] = useState("");

  function duplicate(asTemplate: boolean) {
    const copyTitle = window.prompt("Name the private copy", `${title} copy`);
    if (!copyTitle) return;
    startTransition(async () => {
      const result: PlanMutationResult = await duplicateNutritionMealPlan({
        planId,
        title: copyTitle,
        isTemplate: asTemplate,
      });
      setNotice(result.error ?? (asTemplate ? "Private template saved." : "Private copy created."));
      if (result.ok) router.refresh();
    });
  }

  function remove() {
    if (!window.confirm("Delete this private plan and its grocery lists?")) return;
    startTransition(async () => {
      const result = await deleteNutritionMealPlan(planId);
      setNotice(result.error ?? "Plan deleted.");
      if (result.ok) router.refresh();
    });
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {canAuthor && <button className="btn-secondary" type="button" disabled={busy} onClick={() => duplicate(false)}>
          Duplicate
        </button>}
        {canAuthor && !isTemplate && (
          <button className="btn-secondary" type="button" disabled={busy} onClick={() => duplicate(true)}>
            Save as private template
          </button>
        )}
        <button className="btn-secondary text-danger" type="button" disabled={busy} onClick={remove}>
          Delete
        </button>
      </div>
      {notice && <p aria-live="polite" className="text-sm text-muted">{notice}</p>}
    </div>
  );
}
