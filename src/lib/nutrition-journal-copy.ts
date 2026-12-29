import type { Locale } from "@/i18n/config";
import type { NutrientKey } from "@/lib/nutrition-studio";
import type { JournalMealSlot } from "@/lib/nutrition-journal";

type JournalCopy = {
  dateLocale: string;
  hidden: string;
  noData: string;
  about: string;
  meals: Record<JournalMealSlot, string>;
  nutrients: Record<NutrientKey, string>;
  amountMismatch: string;
  entry: {
    food: string; recipe: string; water: string; meal: string; portion: string;
    allergen: string; note: string; save: string; saving: string; remove: string;
    removing: string; removeConfirm: string;
  };
  manual: {
    name: string; brand: string; amount: string; amountHelp: string; meal: string;
    note: string; details: string; detailsHelp: string; basis: string; noFacts: string;
    per100g: string; perServing: string; labelAmount: string; servingMass: string;
    servingVolume: string; perLabelAmount: string; allergen: string; submit: string;
    submitting: string;
  };
  simple: {
    prompt: string; placeholder: string; photo: string; consent: string; disclosure: string;
    needsConsent: string; preparing: string; error: string; empty: string; tooLong: string;
    suggestion: string; useSuggestion: string; keepText: string; preview: string;
    editSuggestion: string; suggestionLength: string; help: string; submit: string; submitting: string;
  };
  repeat: { heading: string; help: string; button: string; adding: string };
  reflection: {
    heading: string; hunger: string; energy: string; hungerLabels: readonly string[];
    energyLabels: readonly string[]; note: string; privacy: string; submit: string; saving: string;
    optional: string;
  };
  page: {
    eyebrow: string; title: string; description: string; today: string; easternTime: string;
    nav: string; logFood: string; sharing: string; reminders: string; question: string;
    questionHelp: string; newChoice: string; newChoiceHelp: string; detailChoice: string;
    detailChoiceHelp: string; mode: string; simpleMode: string; detailedMode: string;
    simpleHeading: string; detailedHeading: string; composerHelp: string; detailsTitle: string;
    detailsHelp: string; savedTitle: string; savedHelp: string; savedLabel: string;
    chooseOwn: string; savedFoods: string; savedRecipes: string; noSaved: string;
    conversionHelp: string; addSaved: string; adding: string; waterTitle: string;
    waterAmount: string; addWater: string; todaySummary: string; waterTotal: string;
    noWater: string; totalsHelp: string; showCalories: string; savePreference: string;
    savingPreference: string; todayEntries: string; entriesHelp: string; noEntries: string;
    privateEmpty: string; previousDays: string; previousHelp: string; noPrevious: string;
    pageLabel: string; newer: string; older: string; incomplete: string; loadingMode: string;
    manualTitle: string; manualHelp: string; todayCount: string; hungerValue: string;
    energyValue: string; waterAmountEdit: string; todayHelp: string; pageCount: string;
    dayEntryCount: string; summaryPartial: string; entryPages: string;
  };
  actions: {
    todayOnly: string; changed: string; ownSource: string; unavailable: string; entryLimit: string;
    generic: string; dayValidation: string; daySaved: string; sourceValidation: string;
    sourceSaved: string; nutrientValidation: string; manualValidation: string; basisValidation: string;
    manualSaved: string; waterValidation: string; waterSaved: string; updateValidation: string;
    updateModeValidation: string; updateSaved: string; removed: string; preferenceError: string;
    caloriesHidden: string; caloriesShown: string; textValidation: string; textSaved: string;
  };
};

export const nutritionJournalCopy = {
  en: {
    dateLocale: "en-US",
    hidden: "Hidden",
    noData: "No data",
    about: "About",
    meals: { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snack: "Between meals" },
    nutrients: {
      energy_kcal: "Energy", protein_g: "Protein", carbohydrate_g: "Carbohydrates", fiber_g: "Fiber",
      sugar_g: "Sugars", fat_g: "Total fat", saturated_fat_g: "Saturated fat", sodium_mg: "Sodium",
    },
    amountMismatch: "These units do not match the saved amount. Choose a compatible unit or enter a new amount.",
    entry: {
      food: "Food", recipe: "Recipe", water: "Water", meal: "Meal", portion: "serving(s)",
      allergen: "Allergen text from the label", note: "Note", save: "Save", saving: "Saving…",
      remove: "Remove", removing: "Removing…", removeConfirm: "Remove this entry from today's private journal?",
    },
    manual: {
      name: "Food, drink, or supplement", brand: "Brand (optional)", amount: "Amount",
      amountHelp: "Weight and volume stay separate. Estimates may be approximate.", meal: "Meal",
      note: "Personal note (optional)", details: "Optional label details",
      detailsHelp: "These details stay with this private entry. You can leave any values blank; no library item is created.",
      basis: "Facts are listed per", noFacts: "No nutrition facts", per100g: "100 g",
      perServing: "Label serving", labelAmount: "Label amount", servingMass: "Mass per serving (if known)",
      servingVolume: "Volume per serving (if known)", perLabelAmount: "per label amount",
      allergen: "Allergen text from the label (optional)", submit: "Add to today's journal", submitting: "Adding…",
    },
    simple: {
      prompt: "What food, drink, or supplement did you have?", placeholder: "For example: yogurt with fruit, tea, or vitamin D",
      photo: "Add a photo (optional)", consent: "I agree to send this photo to prepare a description.",
      disclosure: "The photo is sent to the description service to suggest text. Review and edit the suggestion before saving; the photo is not added to this journal.",
      needsConsent: "Choose the consent box before sending a photo.", preparing: "Preparing a description…",
      error: "We couldn't prepare a description. You can type one instead.",
      empty: "No description was returned. You can type one instead.",
      tooLong: "Shorten this suggestion to 120 characters or fewer before using it.",
      suggestion: "Photo suggestion. Review it before using it.",
      useSuggestion: "Use this suggestion", keepText: "Keep my text",
      editSuggestion: "Review and edit this suggestion (up to 120 characters)",
      suggestionLength: "{current} / 120 characters",
      preview: "This description will be saved in your journal:",
      help: "Use your own words for food, drinks, and supplements. No amount is needed.",
      submit: "Save description", submitting: "Saving…",
    },
    repeat: { heading: "Your recent entries", help: "Add one again with a single tap.", button: "Add again", adding: "Adding…" },
    reflection: {
      heading: "Optional evening check-in", hunger: "How hungry do you feel?", energy: "How is your energy?",
      hungerLabels: ["Not hungry", "A little", "Somewhat", "Quite", "Very hungry"],
      energyLabels: ["Very low", "Low", "Middle", "High", "Very high"],
      note: "Personal note (optional)", privacy: "This note appears only in your private journal.",
      submit: "Save note and check-in", saving: "Saving…", optional: "optional",
    },
    page: {
      eyebrow: "Private journal", title: "Food and drink journal",
      description: "Keep a private record of food, drinks, and supplements.",
      today: "Today", easternTime: "Eastern Time", nav: "Journal options", logFood: "Log food",
      sharing: "Journal sharing", reminders: "Reminders", question: "Have you tracked what you eat before?",
      questionHelp: "Start with plain words, or open amounts and label details.",
      newChoice: "No, I'd like to keep it simple", newChoiceHelp: "Write a description or review a photo suggestion.",
      detailChoice: "Yes, show me more detail", detailChoiceHelp: "Use amounts, recipes, and label facts.",
      mode: "Mode:", simpleMode: "Simple", detailedMode: "More detail",
      simpleHeading: "Write it in your own words", detailedHeading: "Quick description or photo",
      composerHelp: "Describe food, drinks, and supplements in your own words; no amount is needed. Leave medications out.",
      detailsTitle: "Add a description or label facts",
      detailsHelp: "Details are saved only with this private entry. Estimates may be approximate.",
      savedTitle: "Use something you saved", savedHelp: "Only your saved foods and recipes appear here. Their saved facts are used.",
      savedLabel: "Food or recipe", chooseOwn: "Choose one of yours", savedFoods: "Your foods",
      savedRecipes: "Your recipes", noSaved: "No saved foods or recipes yet. You can use a description or label details.",
      conversionHelp: "Conversions use saved measurements only; no density is assumed.",
      addSaved: "Add food or recipe", adding: "Adding…", waterTitle: "Add water", waterAmount: "Amount",
      addWater: "Add water", todaySummary: "Today's overview", waterTotal: "Water:", noWater: "No water recorded",
      totalsHelp: "Totals use saved facts and label details you entered; amounts may be approximate. Missing values show as no data.",
      showCalories: "Show calorie amounts in this journal (optional)", savePreference: "Save preference",
      savingPreference: "Saving…", todayEntries: "Today's entries",
      entriesHelp: "Notes and check-ins are optional. Changes are saved only in your journal.",
      noEntries: "No entries yet today.", privateEmpty: "This journal is private to your account.",
      previousDays: "Past days", previousHelp: "Past entries are read-only. The day boundary uses Eastern Time.",
      noPrevious: "No past days yet.", pageLabel: "Page", newer: "Newer days", older: "Older days",
      incomplete: "more entries are on other pages", loadingMode: "Loading your journal preference…",
      manualTitle: "Add a food or drink",
      manualHelp: "Manual entries stay as private journal snapshots. You can also choose one of your saved items below.",
      todayCount: "{count} entries", hungerValue: "Hunger {score}/5", energyValue: "Energy {score}/5",
      waterAmountEdit: "Water amount", todayHelp: "You can change today's entries only.",
      pageCount: "Page {current} of {total}", dayEntryCount: "Showing {shown} of {count} entries",
      summaryPartial: "This summary covers the visible entries only. Use the page controls to view the rest.",
      entryPages: "Journal entry pages",
    },
    actions: {
      todayOnly: "Journal entries can only be changed for today in Eastern Time. Reload if the day has changed.",
      changed: "This journal changed in another tab. Reload and try again.",
      ownSource: "Choose one of your own saved foods or recipes.", unavailable: "That journal entry is no longer available.",
      entryLimit: "This day has reached the limit for entries with amounts.",
      generic: "We couldn't save that journal change. Please refresh and try again.",
      dayValidation: "Use a current journal revision, optional 1–5 scales, and a note under 1,000 characters.",
      daySaved: "Note and check-in saved.", sourceValidation: "Choose your own saved food or recipe, a meal, and a valid amount.",
      sourceSaved: "Entry added with the facts you saved.", nutrientValidation: "Label values must be nonnegative numbers or left blank.",
      manualValidation: "Enter a description and meal. Check any optional label details.",
      basisValidation: "Choose whether label facts are per 100 g or per label serving.",
      manualSaved: "Description added to your private journal.",
      waterValidation: "Enter a positive water amount in mL, L, or a supported volume unit, up to 10 L per entry.",
      waterSaved: "Water added to your journal.", updateValidation: "Reload today's journal and try again.",
      updateModeValidation: "Choose a valid meal and amount.", updateSaved: "Entry updated. Saved source facts were not changed.",
      removed: "Entry removed from your journal.", preferenceError: "We couldn't save this journal preference.",
      caloriesHidden: "Calorie amounts are hidden.", caloriesShown: "Calorie amounts are visible.",
      textValidation: "Enter a description under 120 characters.",
      textSaved: "Description added to your private journal.",
    },
  },
  es: {
    dateLocale: "es-419",
    hidden: "Ocultas",
    noData: "Sin datos",
    about: "Aprox.",
    meals: { breakfast: "Desayuno", lunch: "Comida", dinner: "Cena", snack: "Entre comidas" },
    nutrients: {
      energy_kcal: "Energía", protein_g: "Proteína", carbohydrate_g: "Carbohidratos", fiber_g: "Fibra",
      sugar_g: "Azúcares", fat_g: "Grasa total", saturated_fat_g: "Grasa saturada", sodium_mg: "Sodio",
    },
    amountMismatch: "Estas unidades no corresponden a la cantidad guardada. Elige una unidad compatible o escribe otra cantidad.",
    entry: {
      food: "Comida", recipe: "Receta", water: "Agua", meal: "Momento del día", portion: "porción(es)",
      allergen: "Texto de alérgenos de la etiqueta", note: "Nota", save: "Guardar", saving: "Guardando…",
      remove: "Quitar", removing: "Quitando…", removeConfirm: "¿Quitar esta entrada de tu diario privado de hoy?",
    },
    manual: {
      name: "Alimento, bebida o suplemento", brand: "Marca (opcional)", amount: "Cantidad",
      amountHelp: "El peso y el volumen se mantienen separados. Las estimaciones pueden ser aproximadas.", meal: "Momento del día",
      note: "Nota personal (opcional)", details: "Datos opcionales de la etiqueta",
      detailsHelp: "Estos datos se guardan solo en esta entrada privada. Puedes dejar cualquier valor en blanco; no se crea un alimento en tu biblioteca.",
      basis: "Los datos corresponden a", noFacts: "Sin datos de nutrición", per100g: "100 g",
      perServing: "La porción indicada", labelAmount: "Cantidad de la etiqueta", servingMass: "Peso por porción (si lo sabes)",
      servingVolume: "Volumen por porción (si lo sabes)", perLabelAmount: "por cantidad indicada",
      allergen: "Texto de alérgenos de la etiqueta (opcional)", submit: "Añadir al diario de hoy", submitting: "Añadiendo…",
    },
    simple: {
      prompt: "¿Qué alimento, bebida o suplemento consumiste?", placeholder: "Por ejemplo: yogur con fruta, té o vitamina D",
      photo: "Añadir una foto (opcional)", consent: "Acepto enviar esta foto para preparar una descripción.",
      disclosure: "La foto se envía al servicio de descripción para sugerir un texto. Revisa y edita la sugerencia antes de guardar; la foto no se añade a este diario.",
      needsConsent: "Marca la casilla de consentimiento antes de enviar una foto.", preparing: "Preparando una descripción…",
      error: "No pudimos preparar una descripción. Puedes escribirla aquí.",
      empty: "No recibimos una descripción. Puedes escribirla aquí.",
      tooLong: "Acorta esta sugerencia a 120 caracteres o menos antes de usarla.",
      suggestion: "Sugerencia de la foto. Revísala antes de usarla.",
      useSuggestion: "Usar esta sugerencia", keepText: "Conservar mi texto",
      editSuggestion: "Revisa y edita esta sugerencia (hasta 120 caracteres)",
      suggestionLength: "{current} / 120 caracteres",
      preview: "Esta descripción se guardará en tu diario:",
      help: "Anota alimentos, bebidas y suplementos con tus propias palabras. No necesitas indicar una cantidad.",
      submit: "Guardar descripción", submitting: "Guardando…",
    },
    repeat: { heading: "Entradas recientes tuyas", help: "Añade una de nuevo con un toque.", button: "Añadir de nuevo", adding: "Añadiendo…" },
    reflection: {
      heading: "Check-in opcional de la noche", hunger: "¿Cómo sientes el hambre?", energy: "¿Cómo sientes tu energía?",
      hungerLabels: ["Nada de hambre", "Poca hambre", "Intermedia", "Algo de hambre", "Mucha hambre"],
      energyLabels: ["Muy baja", "Baja", "Intermedia", "Alta", "Muy alta"],
      note: "Nota personal (opcional)", privacy: "Esta nota solo aparece en tu diario privado.",
      submit: "Guardar nota y sensaciones", saving: "Guardando…", optional: "opcional",
    },
    page: {
      eyebrow: "Diario privado", title: "Diario de comidas y bebidas",
      description: "Anota alimentos, bebidas y suplementos de forma privada.",
      today: "Hoy", easternTime: "hora del Este",
      nav: "Opciones del diario", logFood: "Anotar", sharing: "Compartir el diario", reminders: "Recordatorios",
      question: "¿Has llevado un registro de lo que comes antes?",
      questionHelp: "Puedes empezar con palabras sencillas o abrir las cantidades y los datos de las etiquetas.",
      newChoice: "No, prefiero algo sencillo", newChoiceHelp: "Escribe una descripción o revisa una sugerencia de foto.",
      detailChoice: "Sí, quiero ver más detalles", detailChoiceHelp: "Usa cantidades, recetas y datos de etiquetas.",
      mode: "Modo:", simpleMode: "Sencillo", detailedMode: "Con más detalle",
      simpleHeading: "Anota con tus propias palabras", detailedHeading: "Descripción rápida o foto",
      composerHelp: "Describe alimentos, bebidas y suplementos con tus propias palabras; no hace falta indicar cantidades. Deja los medicamentos fuera.",
      detailsTitle: "Añadir una descripción o datos de etiqueta",
      detailsHelp: "Los datos se guardan solo en esta entrada privada. Las estimaciones pueden ser aproximadas.",
      savedTitle: "Usar algo que guardaste", savedHelp: "Solo aparecen tus alimentos y recetas guardados. Se usan sus propios datos.",
      savedLabel: "Alimento o receta", chooseOwn: "Elige uno de los tuyos", savedFoods: "Tus alimentos",
      savedRecipes: "Tus recetas", noSaved: "Todavía no hay alimentos ni recetas guardados. Puedes usar una descripción o datos de etiqueta.",
      conversionHelp: "Las conversiones usan solo las medidas guardadas; no se supone una densidad.",
      addSaved: "Añadir alimento o receta", adding: "Añadiendo…", waterTitle: "Añadir agua", waterAmount: "Cantidad",
      addWater: "Añadir agua", todaySummary: "Resumen de hoy", waterTotal: "Agua:", noWater: "Sin agua anotada",
      totalsHelp: "Los totales usan datos guardados y etiquetas que añadiste; las cantidades pueden ser aproximadas. Los valores faltantes se muestran como sin datos.",
      showCalories: "Mostrar las calorías en este diario (opcional)", savePreference: "Guardar preferencia",
      savingPreference: "Guardando…", todayEntries: "Entradas de hoy",
      entriesHelp: "Tus notas y sensaciones son opcionales. Los cambios se guardan solo en tu diario.",
      noEntries: "Todavía no hay entradas de hoy.", privateEmpty: "Este diario es privado para tu cuenta.",
      previousDays: "Días anteriores", previousHelp: "Las entradas anteriores son de solo lectura. El cambio de día sigue la hora del Este.",
      noPrevious: "Todavía no hay días anteriores.", pageLabel: "Página", newer: "Días más recientes", older: "Días anteriores",
      incomplete: "hay más entradas en otras páginas", loadingMode: "Cargando la preferencia del diario…",
      manualTitle: "Añadir un alimento o bebida",
      manualHelp: "Las entradas manuales se guardan solo en tu diario privado. También puedes elegir algo que hayas guardado.",
      todayCount: "{count} entradas", hungerValue: "Hambre {score}/5", energyValue: "Energía {score}/5",
      waterAmountEdit: "Cantidad de agua", todayHelp: "Solo puedes cambiar las entradas de hoy.",
      pageCount: "Página {current} de {total}", dayEntryCount: "Se muestran {shown} de {count} entradas",
      summaryPartial: "Este resumen solo incluye las entradas visibles. Usa los controles de página para ver las demás.",
      entryPages: "Páginas de entradas del diario",
    },
    actions: {
      todayOnly: "El diario solo se puede cambiar para el día de hoy, según la hora del Este. Recarga si el día ya cambió.",
      changed: "El diario cambió en otra pestaña. Recarga e inténtalo de nuevo.",
      ownSource: "Elige un alimento o una receta que hayas guardado tú.", unavailable: "Esa entrada del diario ya no está disponible.",
      entryLimit: "Este día alcanzó el límite para entradas con cantidades.",
      generic: "No pudimos guardar ese cambio. Recarga e inténtalo de nuevo.",
      dayValidation: "Usa una versión actual del diario, escalas opcionales del 1 al 5 y una nota de hasta 1,000 caracteres.",
      daySaved: "Nota y sensaciones guardadas.", sourceValidation: "Elige un alimento o receta propios, un momento del día y una cantidad válida.",
      sourceSaved: "Entrada añadida con los datos que guardaste.", nutrientValidation: "Los valores de la etiqueta deben ser números no negativos o quedar vacíos.",
      manualValidation: "Escribe una descripción y elige un momento del día. Revisa los datos opcionales de la etiqueta.",
      basisValidation: "Indica si los datos de la etiqueta corresponden a 100 g o a una porción.",
      manualSaved: "Descripción añadida a tu diario privado.",
      waterValidation: "Escribe una cantidad de agua válida en mL, L o una unidad de volumen admitida, hasta 10 L por entrada.",
      waterSaved: "Agua añadida al diario.", updateValidation: "Recarga el diario de hoy e inténtalo de nuevo.",
      updateModeValidation: "Elige un momento del día y una cantidad válidos.", updateSaved: "Entrada actualizada. Los datos guardados de su origen no cambiaron.",
      removed: "Entrada eliminada del diario.", preferenceError: "No pudimos guardar esta preferencia del diario.",
      caloriesHidden: "Las cantidades de calorías están ocultas.", caloriesShown: "Las cantidades de calorías están visibles.",
      textValidation: "Escribe una descripción de menos de 120 caracteres.",
      textSaved: "Descripción añadida a tu diario privado.",
    },
  },
} satisfies Record<Locale, JournalCopy>;
