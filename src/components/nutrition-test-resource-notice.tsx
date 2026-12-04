/** Visible only for an immutable resource explicitly marked test-only by the database. */
export function NutritionTestResourceNotice({
  isTestResource,
}: {
  isTestResource: boolean;
}) {
  if (!isTestResource) return null;

  return (
    <aside
      role="note"
      aria-label="Test-only nutrition resource"
      className="rounded-xl border border-amber-500/50 bg-amber-50 p-4 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100"
    >
      <p className="font-bold uppercase tracking-wide">GYMX2 test resource</p>
      <p className="mt-1">
        This version is limited to the authorized test scope. Its review status does not verify professional credentials.
      </p>
    </aside>
  );
}
