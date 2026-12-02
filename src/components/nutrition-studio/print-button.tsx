"use client";

import { T } from "@/i18n/t";

export function PrintRecipeButton() {
  return (
    <button type="button" onClick={() => window.print()} className="btn-primary px-4 py-2 print:hidden">
      <T>Print recipe</T>
    </button>
  );
}
