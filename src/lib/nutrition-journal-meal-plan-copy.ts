const copy = {
  en: {
    assignedHeading: "Log a meal from this assigned plan",
    personalHeading: "Log a meal from your plan",
    intro: "Logging a meal adds its title to today's journal without estimating nutrient amounts.",
    day: "Day",
    eaten: "Ate it",
    pending: "Saving…",
    logged: "Added to today's journal.",
    alreadyLogged: "This meal is already in today's journal.",
    completed: "Already in today's journal.",
    other: "Had something else? Log it in your food journal.",
    errors: {
      invalid_meal: "We couldn't identify that meal. Refresh the page and try again.",
      plan_changed: "The plan changed. Refresh the page and try again.",
      unavailable: "This meal isn't available with your current access.",
      not_found: "That meal isn't in the plan anymore. Refresh the page.",
      journal_limit: "Today's journal has reached its entry limit.",
      today_only: "Meals can only be added to today's journal. Refresh the page.",
      save_failed: "We couldn't save the meal. Refresh the page and try again.",
    } as Record<string, string>,
  },
  es: {
    assignedHeading: "Registra una comida de este plan asignado",
    personalHeading: "Registra una comida de tu plan",
    intro: "El registro añade el nombre de la comida al diario de hoy, sin estimar nutrientes.",
    day: "Día",
    eaten: "Lo comí",
    pending: "Guardando…",
    logged: "Se añadió al diario de hoy.",
    alreadyLogged: "Esta comida ya está en el diario de hoy.",
    completed: "Ya está en el diario de hoy.",
    other: "¿Comiste otra cosa? Regístrala en tu diario de alimentos.",
    errors: {
      invalid_meal: "No pudimos identificar esa comida. Recarga la página e inténtalo de nuevo.",
      plan_changed: "El plan cambió. Recarga la página e inténtalo de nuevo.",
      unavailable: "Esta comida no está disponible con el acceso actual.",
      not_found: "Esa comida ya no está en el plan. Recarga la página.",
      journal_limit: "El diario de hoy alcanzó su límite de entradas.",
      today_only: "Solo puedes añadir comidas al diario de hoy. Recarga la página.",
      save_failed: "No pudimos guardar la comida. Recarga la página e inténtalo de nuevo.",
    } as Record<string, string>,
  },
};

export type NutritionJournalMealPlanCopy = typeof copy.en;

export function nutritionJournalMealPlanCopy(locale: string): NutritionJournalMealPlanCopy {
  return locale.toLowerCase().startsWith("es") ? copy.es : copy.en;
}
