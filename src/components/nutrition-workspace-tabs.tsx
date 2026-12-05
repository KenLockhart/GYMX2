import Link from "next/link";

export type NutritionWorkspaceTab = "foods" | "recipes" | "plans";

const LABELS: Record<NutritionWorkspaceTab, string> = {
  foods: "Foods",
  recipes: "Recipes",
  plans: "Meal plans",
};

function hrefForTab(
  tab: NutritionWorkspaceTab,
  options: { query?: string; favoritesOnly?: boolean; page?: number },
) {
  if (tab === "plans") {
    return options.page && options.page > 0
      ? `/nutrition-meal-plans?page=${options.page}`
      : "/nutrition-meal-plans";
  }
  if (tab === "foods" && (options.query || options.favoritesOnly)) {
    const params = new URLSearchParams({ tab: "foods" });
    if (options.query) params.set("q", options.query);
    if (options.favoritesOnly) params.set("favorites", "1");
    return `/nutrition-studio?${params.toString()}`;
  }
  return `/nutrition-studio?tab=${tab}`;
}

export function NutritionWorkspaceTabs({
  active,
  query,
  favoritesOnly,
  page,
}: {
  active: NutritionWorkspaceTab;
  query?: string;
  favoritesOnly?: boolean;
  page?: number;
}) {
  return (
    <nav aria-label="Nutrition workspace" className="flex flex-wrap gap-2 border-b border-border pb-3" data-testid="nutrition-workspace-tabs">
      {(Object.keys(LABELS) as NutritionWorkspaceTab[]).map((tab) => (
        <Link
          key={tab}
          href={hrefForTab(tab, { query, favoritesOnly, page })}
          aria-current={tab === active ? "page" : undefined}
          className={`inline-flex min-h-11 items-center rounded-lg border px-4 py-2 text-sm font-semibold ${
            tab === active
              ? "border-accent bg-accent/10 text-foreground"
              : "border-border bg-surface text-muted hover:border-accent hover:text-foreground"
          }`}
        >
          {LABELS[tab]}
        </Link>
      ))}
    </nav>
  );
}
