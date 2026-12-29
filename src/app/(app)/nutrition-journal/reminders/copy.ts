import type { Locale } from "@/i18n/config";

const en = {
  title: "Daily journal reminder",
  eyebrow: "Nutrition journal",
  description: "You can receive at most one email in the evening if you have not added an entry to today's journal.",
  privacy: "The email contains no foods or journal details. This setting only changes reminders; your journal and its history are not changed.",
  enabled: "Reminder is on",
  disabled: "Reminder is off",
  enable: "Turn on reminder",
  disable: "Turn off reminder",
  updated: "Your reminder setting has been updated.",
  error: "We could not save that change. Please try again.",
  back: "Back to journal",
} as const;

const es = {
  title: "Recordatorio diario del diario",
  eyebrow: "Diario de alimentación",
  description: "Puedes recibir como máximo un correo por la tarde si aún no agregaste ninguna entrada al diario de hoy.",
  privacy: "El correo no incluye alimentos ni detalles del diario. Esta opción solo cambia los recordatorios; tu diario y su historial no se modifican.",
  enabled: "El recordatorio está activado",
  disabled: "El recordatorio está desactivado",
  enable: "Activar recordatorio",
  disable: "Desactivar recordatorio",
  updated: "Se actualizó la opción del recordatorio.",
  error: "No se pudo guardar el cambio. Inténtalo de nuevo.",
  back: "Volver al diario",
} as const;

export function nutritionJournalReminderCopy(locale: Locale | string | null | undefined) {
  return locale === "es" ? es : en;
}