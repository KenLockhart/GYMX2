import type { Locale } from "@/i18n/config";
import { brandedEmail, type Email } from "@/lib/email-templates";
import type {
  FreeInviteDuration,
  FreeInviteListRow,
  FreeInviteRole,
} from "@/lib/free-invites";

type Words = {
  role: Record<FreeInviteRole, string>;
  duration: Record<FreeInviteDuration, string>;
  invitationSubject: string;
  invitationHeading: string;
  invited: (role: string, duration: string) => string;
  timeLimited: string;
  lifetime: string;
  scope: string;
  expires: (date: string) => string;
  expiresInFourteenDays: string;
  codeLabel: string;
  inviteButton: string;
  appliedSubject: string;
  appliedHeading: string;
  applied: (role: string, duration: string) => string;
  billingStarts: (date: string) => string;
  manageButton: string;
  reminderSubject: string;
  reminderHeading: string;
  reminder: (date: string, invoiceAmount: string, basePlanAmount: string) => string;
  cancelHint: string;
  cancelButton: string;
  earlySubject: string;
  earlyHeading: string;
  earlyNotice: () => string;
  amountAfterNotice: (amount: string) => string;
  cardNeeded: string;
  endedSubject: string;
  endedHeading: string;
  ended: string;
  regularBilling: (date: string, amount: string) => string;
  endedCardNeeded: string;
  footer: string;
};

const COPY: Record<Locale, Words> = {
  en: {
    role: {
      member: "Member",
      coach: "Coach",
      nutritionist: "Nutritionist",
      coach_nutritionist: "Coach + Nutritionist",
    },
    duration: {
      1: "1 month",
      3: "3 months",
      6: "6 months",
      12: "12 months",
      lifetime: "Lifetime",
    },
    invitationSubject: "Your GYMX2 invitation",
    invitationHeading: "You’re invited to GYMX2",
    invited: (role, duration) =>
      `You’ve been invited to create a ${role} account with a ${duration} comp on your GYMX2 subscription.`,
    timeLimited:
      "For a time-limited comp, add a card during signup. The waived GYMX2 plan will not be charged during the comp. Any separate add-ons or purchases remain payable, and the regular plan price starts after the comp ends.",
    lifetime:
      "This Lifetime comp does not require a card for signup. It covers your GYMX2 subscription for as long as the comp remains active.",
    scope:
      "The comp covers only your GYMX2 base plan subscription. Programs, meal plans, ebooks, Armory purchases, and the Affiliate program fee remain separate.",
    expires: (date) => `This invitation expires on ${date}.`,
    expiresInFourteenDays: "This invitation expires 14 days after it was sent.",
    codeLabel: "Invitation code",
    inviteButton: "Accept invitation",
    appliedSubject: "Your GYMX2 subscription has been comped",
    appliedHeading: "Your comp is active",
    applied: (role, duration) =>
      `A ${duration} comp has been applied to your existing ${role} subscription.`,
    billingStarts: (date) =>
      `The comp is scheduled to end on ${date}. The regular plan price will apply afterward.`,
    manageButton: "Manage membership",
    reminderSubject: "Your GYMX2 comp ends in 7 days",
    reminderHeading: "Your comp ends in 7 days",
    reminder: (date, invoiceAmount, basePlanAmount) =>
      `Your comp on the GYMX2 base plan ends on ${date}. Your upcoming recurring invoice is estimated at ${invoiceAmount} after credits and includes ${basePlanAmount} for the GYMX2 base plan. Add-ons billed on that invoice are included in the total; separate one-time purchases are not.`,
    cancelHint:
      "To avoid that charge, cancel your membership before the date above from your membership page.",
    cancelButton: "Review membership",
    earlySubject: "Notice: your GYMX2 comp is ending early",
    earlyHeading: "Your comp is ending early",
    earlyNotice: () =>
      "Your comp will end at least seven days after this notice. Check your Membership page for the confirmed date. Your GYMX2 base plan stays active until then.",
    amountAfterNotice: (amount) =>
      `After the notice period, your GYMX2 base plan will bill at its regular monthly price of ${amount}. Paid add-ons and purchases remain separate.`,
    cardNeeded:
      "Add a card before the end date to keep access. If no card is added by then, access will be limited until billing is set up.",
    endedSubject: "Your GYMX2 comp has ended",
    endedHeading: "Your comp has ended",
    ended: "Your GYMX2 subscription comp has ended.",
    regularBilling: (date, amount) =>
      `Regular billing for the GYMX2 base plan of ${amount} per month starts on ${date}. Paid add-ons and purchases remain separate.`,
    endedCardNeeded:
      "Add a card to continue using your GYMX2 subscription. Access may be limited until billing is set up.",
    footer: "You’re receiving this because an Admin invited you or applied a GYMX2 subscription comp.",
  },
  es: {
    role: {
      member: "Miembro",
      coach: "Coach",
      nutritionist: "Nutricionista",
      coach_nutritionist: "Coach + Nutricionista",
    },
    duration: {
      1: "1 mes",
      3: "3 meses",
      6: "6 meses",
      12: "12 meses",
      lifetime: "de por vida",
    },
    invitationSubject: "Tu invitación a GYMX2",
    invitationHeading: "Te invitaron a GYMX2",
    invited: (role, duration) =>
      `Te invitaron a crear una cuenta de ${role} con una membresía de GYMX2 gratis durante ${duration}.`,
    timeLimited:
      "Para una membresía gratis por tiempo limitado, agrega una tarjeta al registrarte. No se cobrará el plan de GYMX2 cubierto durante ese periodo. Los complementos y compras por separado siguen teniendo costo, y el precio normal del plan comienza cuando termine la membresía gratis.",
    lifetime:
      "Esta membresía gratis de por vida no requiere tarjeta para registrarte. Cubre tu suscripción de GYMX2 mientras siga activa.",
    scope:
      "La membresía gratis cubre solo la suscripción del plan base de GYMX2. Los programas, planes de comida, ebooks, compras en Armory y la cuota del programa de Afiliados se pagan por separado.",
    expires: (date) => `Esta invitación vence el ${date}.`,
    expiresInFourteenDays: "Esta invitación vence 14 días después de su envío.",
    codeLabel: "Código de invitación",
    inviteButton: "Aceptar invitación",
    appliedSubject: "Tu suscripción de GYMX2 ya está cubierta",
    appliedHeading: "Tu membresía gratis está activa",
    applied: (role, duration) =>
      `Aplicamos una membresía gratis de ${duration} a tu suscripción existente de ${role}.`,
    billingStarts: (date) =>
      `La membresía termina el ${date}. Después se aplicará el precio normal del plan.`,
    manageButton: "Administrar membresía",
    reminderSubject: "Tu membresía gratis de GYMX2 termina en 7 días",
    reminderHeading: "Tu membresía gratis termina en 7 días",
    reminder: (date, invoiceAmount, basePlanAmount) =>
      `La membresía gratis de tu plan base de GYMX2 termina el ${date}. El total estimado de tu próxima factura recurrente es de ${invoiceAmount}, después de créditos, e incluye ${basePlanAmount} del plan base de GYMX2. Los complementos facturados ahí están incluidos en el total; las compras únicas por separado no.`,
    cancelHint:
      "Para evitar ese cargo, cancela tu membresía antes de la fecha indicada desde tu página de membresía.",
    cancelButton: "Revisar membresía",
    earlySubject: "Aviso: tu membresía gratis de GYMX2 termina antes",
    earlyHeading: "Tu membresía gratis termina antes",
    earlyNotice: () =>
      "Tu membresía gratis terminará al menos siete días después de este aviso. Consulta la página de Membresía para ver la fecha confirmada. Tu plan base de GYMX2 seguirá activo hasta entonces.",
    amountAfterNotice: (amount) =>
      `Después del aviso, el plan base de GYMX2 se cobrará a su precio mensual normal de ${amount}. Los complementos y compras por separado siguen teniendo costo.`,
    cardNeeded:
      "Agrega una tarjeta antes de la fecha de fin para conservar el acceso. Si no agregas una tarjeta, el acceso se limitará hasta configurar el pago.",
    endedSubject: "Tu membresía gratis de GYMX2 terminó",
    endedHeading: "Tu membresía gratis terminó",
    ended: "Terminó la membresía gratis de tu suscripción de GYMX2.",
    regularBilling: (date, amount) =>
      `El cobro normal del plan base de GYMX2 de ${amount} al mes comienza el ${date}. Los complementos y compras por separado siguen teniendo costo.`,
    endedCardNeeded:
      "Agrega una tarjeta para seguir usando tu suscripción de GYMX2. El acceso podría limitarse hasta configurar el pago.",
    footer: "Recibes este correo porque un administrador te invitó o aplicó una membresía gratis de GYMX2.",
  },
};

function words(locale?: Locale) {
  return COPY[locale ?? "en"];
}

function planLabel(role: FreeInviteRole, duration: FreeInviteDuration, locale?: Locale) {
  const copy = words(locale);
  return `${copy.role[role]} · ${copy.duration[duration]}`;
}

function amountLabel(cents: number, locale?: Locale) {
  return new Intl.NumberFormat(locale === "es" ? "es-419" : "en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}

function membershipUrl(value?: string) {
  return value ?? "https://gymx2.com/membership";
}

export function freeInviteInvitationEmail(input: {
  invite: FreeInviteListRow;
  plaintextCode: string;
  deferred?: boolean;
  siteUrl: string;
  locale?: Locale;
  personalNote?: string | null;
}): Email {
  const copy = words(input.locale);
  const url = new URL("/signup", input.siteUrl);
  url.hash = `invite=${encodeURIComponent(input.plaintextCode)}`;
  const deferred = input.deferred && input.invite.role === "coach" && input.invite.duration === 6;
  const es = input.locale === "es";
  const subject = deferred
    ? es ? "Tu invitación a GYMX2 como entrenador por seis meses" : "Your six free months as a GYMX2 Coach"
    : copy.invitationSubject;
  const blocks = [
    {
      kind: "p" as const,
      text: deferred
        ? es ? "Te invitamos a GYMX2 como entrenador. Los seis meses gratuitos comienzan cuando verificas tu correo electrónico."
          : "You’re invited to join GYMX2 as a Coach. Your six free months start when you verify your email address."
        : copy.invited(copy.role[input.invite.role], copy.duration[input.invite.duration]),
    },
    {
      kind: "p" as const,
      text: deferred
        ? es ? "No necesitas tarjeta y no habrá cobros automáticos. Usa esta invitación para crear tu cuenta. Al terminar los seis meses, podrás elegir una suscripción de pago para continuar."
          : "No card is required and you won’t be charged automatically. Select Accept invitation, create your account with this email address, and verify it to start coaching. After six months, you can choose a paid membership to continue."
        : input.invite.duration === "lifetime" ? copy.lifetime : copy.timeLimited,
    },
    { kind: "p" as const, text: copy.scope },
    {
      kind: "p" as const,
      text: input.invite.expiresAt
        ? copy.expires(new Date(input.invite.expiresAt).toLocaleDateString(input.locale === "es" ? "es-419" : "en-US"))
        : copy.expiresInFourteenDays,
    },
    { kind: "quote" as const, text: `${copy.codeLabel}: ${input.plaintextCode}` },
    ...(input.personalNote?.trim()
      ? [{ kind: "quote" as const, text: input.personalNote.trim() }]
      : []),
  ];
  return brandedEmail({
    locale: input.locale,
    subject,
    heading: copy.invitationHeading,
    blocks,
    button: { label: copy.inviteButton, url: url.toString() },
    footer: copy.footer,
  });
}

export function freeInviteCompAppliedEmail(input: {
  invite: FreeInviteListRow;
  locale?: Locale;
  accountUrl?: string;
  personalNote?: string | null;
}): Email {
  const copy = words(input.locale);
  const blocks = [
    {
      kind: "p" as const,
      text: copy.applied(copy.role[input.invite.role], copy.duration[input.invite.duration]),
    },
    ...(input.invite.compEndsAt
      ? [{ kind: "p" as const, text: copy.billingStarts(new Date(input.invite.compEndsAt).toLocaleDateString(input.locale === "es" ? "es-419" : "en-US")) }]
      : []),
    { kind: "p" as const, text: copy.scope },
    ...(input.personalNote?.trim()
      ? [{ kind: "quote" as const, text: input.personalNote.trim() }]
      : []),
  ];
  return brandedEmail({
    locale: input.locale,
    subject: copy.appliedSubject,
    heading: copy.appliedHeading,
    blocks,
    button: { label: copy.manageButton, url: membershipUrl(input.accountUrl) },
    footer: copy.footer,
  });
}

export function freeInviteBillingReminderEmail(input: {
  locale?: Locale;
  chargeDate: string;
  amountCents: number;
  basePlanAmountCents?: number;
  cancelUrl?: string;
}): Email {
  const copy = words(input.locale);
  const amount = amountLabel(input.amountCents, input.locale);
  const basePlanAmount = amountLabel(input.basePlanAmountCents ?? input.amountCents, input.locale);
  const blocks = [
    { kind: "p" as const, text: copy.reminder(input.chargeDate, amount, basePlanAmount) },
    { kind: "p" as const, text: copy.cancelHint },
  ];
  return brandedEmail({
    locale: input.locale,
    subject: copy.reminderSubject,
    heading: copy.reminderHeading,
    blocks,
    button: { label: copy.cancelButton, url: membershipUrl(input.cancelUrl) },
    footer: copy.footer,
  });
}

export function freeInviteEndingEarlyEmail(input: {
  locale?: Locale;
  endDate?: string;
  amountCents?: number;
  requiresCard?: boolean;
  billingUrl?: string;
}): Email {
  const copy = words(input.locale);
  const blocks = [
      { kind: "p" as const, text: copy.earlyNotice() },
    ...(input.requiresCard
      ? [{ kind: "p" as const, text: copy.cardNeeded }]
      : typeof input.amountCents === "number"
        ? [{ kind: "p" as const, text: copy.amountAfterNotice(amountLabel(input.amountCents, input.locale)) }]
        : []),
  ];
  return brandedEmail({
    locale: input.locale,
    subject: copy.earlySubject,
    heading: copy.earlyHeading,
    blocks,
    button: { label: copy.manageButton, url: membershipUrl(input.billingUrl) },
    footer: copy.footer,
  });
}

export function freeInviteEndedEmail(input: {
  locale?: Locale;
  billingDate?: string;
  amountCents?: number;
  requiresCard?: boolean;
  billingUrl?: string;
}): Email {
  const copy = words(input.locale);
  const blocks = [
    { kind: "p" as const, text: copy.ended },
    ...(input.requiresCard
      ? [{ kind: "p" as const, text: copy.endedCardNeeded }]
      : input.billingDate && typeof input.amountCents === "number"
        ? [{ kind: "p" as const, text: copy.regularBilling(input.billingDate, amountLabel(input.amountCents, input.locale)) }]
        : []),
  ];
  return brandedEmail({
    locale: input.locale,
    subject: copy.endedSubject,
    heading: copy.endedHeading,
    blocks,
    button: { label: copy.manageButton, url: membershipUrl(input.billingUrl) },
    footer: copy.footer,
  });
}

export function freeInviteLabel(role: FreeInviteRole, duration: FreeInviteDuration, locale?: Locale) {
  return planLabel(role, duration, locale);
}
