import type { Locale } from "@/i18n/config";
import { isLocale } from "@/i18n/config";
import { brandedEmail, type Email } from "@/lib/email-templates";
import { safeRedirectPath } from "@/lib/validation";

export const AUTH_EMAIL_ACTIONS = [
  "signup",
  "invite",
  "magiclink",
  "recovery",
  "email_change",
  "email",
  "reauthentication",
  "password_changed_notification",
  "email_changed_notification",
  "phone_changed_notification",
  "identity_linked_notification",
  "identity_unlinked_notification",
  "mfa_factor_enrolled_notification",
  "mfa_factor_unenrolled_notification",
] as const;

export type AuthEmailAction = (typeof AUTH_EMAIL_ACTIONS)[number];

export type SupabaseAuthEmailPayload = {
  user: {
    id?: string;
    email?: string;
    new_email?: string;
    phone?: string;
    app_metadata?: Record<string, unknown>;
    user_metadata?: Record<string, unknown>;
  };
  email_data: {
    email_action_type: string;
    token?: string;
    token_hash?: string;
    token_new?: string;
    token_hash_new?: string;
    redirect_to?: string;
    site_url?: string;
    old_email?: string;
    old_phone?: string;
    provider?: string;
    factor_type?: string;
  };
};

export type AuthEmailMessage = { recipient: string; email: Email };

type Copy = {
  confirmation: Record<"signup" | "invite" | "magiclink" | "recovery" | "email" | "email_change", {
    subject: string;
    heading: string;
    message: string;
    button: string;
    codeLabel: string;
  }>;
  reauthentication: { subject: string; heading: string; message: string; codeLabel: string; button: string };
  notification: Record<
    | "password_changed_notification"
    | "email_changed_notification"
    | "phone_changed_notification"
    | "identity_linked_notification"
    | "identity_unlinked_notification"
    | "mfa_factor_enrolled_notification"
    | "mfa_factor_unenrolled_notification",
    { subject: string; heading: string; message: string; button: string }
  >;
  support: string;
};

const COPY: Record<Locale, Copy> = {
  en: {
    confirmation: {
      signup: { subject: "Confirm your GYMX2 account", heading: "Confirm your email", message: "Use the secure link below to confirm your email address. You can also enter the verification code on the signup page.", button: "Confirm email", codeLabel: "Verification code" },
      invite: { subject: "Your GYMX2 invitation", heading: "Accept your invitation", message: "Use the secure link below to accept your GYMX2 invitation. You can also enter the verification code if asked.", button: "Accept invitation", codeLabel: "Invitation code" },
      magiclink: { subject: "Your GYMX2 sign-in link", heading: "Sign in to GYMX2", message: "Use the secure link below to sign in. You can also enter the one-time code on the sign-in page.", button: "Sign in", codeLabel: "One-time code" },
      recovery: { subject: "Reset your GYMX2 password", heading: "Choose a new password", message: "Use the secure link below to continue resetting your password. If you did not request this, you can ignore this email.", button: "Reset password", codeLabel: "Recovery code" },
      email: { subject: "Your GYMX2 sign-in code", heading: "Continue to GYMX2", message: "Use the secure link below or enter the one-time code on GYMX2.", button: "Continue to GYMX2", codeLabel: "One-time code" },
      email_change: { subject: "Confirm your GYMX2 email change", heading: "Confirm this email change", message: "Use the secure link below to confirm the requested change to your GYMX2 email address.", button: "Confirm email change", codeLabel: "Confirmation code" },
    },
    reauthentication: { subject: "Your GYMX2 verification code", heading: "Verify it is you", message: "Enter this one-time code in GYMX2 to confirm your identity for this sensitive action.", codeLabel: "Verification code", button: "Open GYMX2" },
    notification: {
      password_changed_notification: { subject: "Your GYMX2 password changed", heading: "Password changed", message: "The password for your GYMX2 account was recently changed. If you did not make this change, reset your password and contact support.", button: "Reset password" },
      email_changed_notification: { subject: "Your GYMX2 email changed", heading: "Email address changed", message: "The email address for your GYMX2 account was changed from {oldEmail} to {newEmail}. If you did not make this change, contact support.", button: "Review account" },
      phone_changed_notification: { subject: "Your GYMX2 phone changed", heading: "Phone number changed", message: "The phone number for your GYMX2 account was changed from {oldPhone} to {newPhone}. If you did not make this change, contact support.", button: "Review account" },
      identity_linked_notification: { subject: "A GYMX2 sign-in method was linked", heading: "Sign-in method linked", message: "A {provider} sign-in method was linked to your GYMX2 account. If you did not make this change, contact support.", button: "Review account" },
      identity_unlinked_notification: { subject: "A GYMX2 sign-in method was removed", heading: "Sign-in method removed", message: "A {provider} sign-in method was removed from your GYMX2 account. If you did not make this change, contact support.", button: "Review account" },
      mfa_factor_enrolled_notification: { subject: "A GYMX2 verification method was added", heading: "Verification method added", message: "A {factorType} verification method was added to your GYMX2 account. If you did not make this change, contact support.", button: "Review account" },
      mfa_factor_unenrolled_notification: { subject: "A GYMX2 verification method was removed", heading: "Verification method removed", message: "A {factorType} verification method was removed from your GYMX2 account. If you did not make this change, contact support.", button: "Review account" },
    },
    support: "You’re receiving this because of an authentication action on GYMX2.",
  },
  es: {
    confirmation: {
      signup: { subject: "Confirma tu cuenta de GYMX2", heading: "Confirma tu correo", message: "Usa el enlace seguro para confirmar tu correo. También puedes ingresar el código de verificación en la página de registro.", button: "Confirmar correo", codeLabel: "Código de verificación" },
      invite: { subject: "Tu invitación a GYMX2", heading: "Acepta tu invitación", message: "Usa el enlace seguro para aceptar tu invitación a GYMX2. También puedes ingresar el código si te lo piden.", button: "Aceptar invitación", codeLabel: "Código de invitación" },
      magiclink: { subject: "Tu enlace de inicio de sesión de GYMX2", heading: "Inicia sesión en GYMX2", message: "Usa el enlace seguro para iniciar sesión. También puedes ingresar el código de un solo uso en la página de inicio de sesión.", button: "Iniciar sesión", codeLabel: "Código de un solo uso" },
      recovery: { subject: "Restablece tu contraseña de GYMX2", heading: "Elige una contraseña nueva", message: "Usa el enlace seguro para continuar con el restablecimiento. Si no lo solicitaste, puedes ignorar este correo.", button: "Restablecer contraseña", codeLabel: "Código de recuperación" },
      email: { subject: "Tu código de inicio de sesión de GYMX2", heading: "Continúa a GYMX2", message: "Usa el enlace seguro o ingresa el código de un solo uso en GYMX2.", button: "Continuar a GYMX2", codeLabel: "Código de un solo uso" },
      email_change: { subject: "Confirma el cambio de correo de GYMX2", heading: "Confirma este cambio de correo", message: "Usa el enlace seguro para confirmar el cambio solicitado a tu correo de GYMX2.", button: "Confirmar cambio", codeLabel: "Código de confirmación" },
    },
    reauthentication: { subject: "Tu código de verificación de GYMX2", heading: "Confirma que eres tú", message: "Ingresa este código de un solo uso en GYMX2 para confirmar tu identidad.", codeLabel: "Código de verificación", button: "Abrir GYMX2" },
    notification: {
      password_changed_notification: { subject: "Cambió tu contraseña de GYMX2", heading: "Contraseña cambiada", message: "Hace poco cambió la contraseña de tu cuenta de GYMX2. Si no hiciste este cambio, restablece tu contraseña y contacta al soporte.", button: "Restablecer contraseña" },
      email_changed_notification: { subject: "Cambió tu correo de GYMX2", heading: "Correo cambiado", message: "El correo de tu cuenta de GYMX2 cambió de {oldEmail} a {newEmail}. Si no hiciste este cambio, contacta al soporte.", button: "Revisar cuenta" },
      phone_changed_notification: { subject: "Cambió tu teléfono de GYMX2", heading: "Teléfono cambiado", message: "El teléfono de tu cuenta de GYMX2 cambió de {oldPhone} a {newPhone}. Si no hiciste este cambio, contacta al soporte.", button: "Revisar cuenta" },
      identity_linked_notification: { subject: "Se vinculó un método de inicio de sesión", heading: "Método vinculado", message: "Se vinculó un método de inicio de sesión de {provider} a tu cuenta de GYMX2. Si no hiciste este cambio, contacta al soporte.", button: "Revisar cuenta" },
      identity_unlinked_notification: { subject: "Se quitó un método de inicio de sesión", heading: "Método quitado", message: "Se quitó un método de inicio de sesión de {provider} de tu cuenta de GYMX2. Si no hiciste este cambio, contacta al soporte.", button: "Revisar cuenta" },
      mfa_factor_enrolled_notification: { subject: "Se agregó un método de verificación", heading: "Método de verificación agregado", message: "Se agregó un método de verificación {factorType} a tu cuenta de GYMX2. Si no hiciste este cambio, contacta al soporte.", button: "Revisar cuenta" },
      mfa_factor_unenrolled_notification: { subject: "Se quitó un método de verificación", heading: "Método de verificación quitado", message: "Se quitó un método de verificación {factorType} de tu cuenta de GYMX2. Si no hiciste este cambio, contacta al soporte.", button: "Revisar cuenta" },
    },
    support: "Recibes este correo por una actividad de autenticación en GYMX2.",
  },
};

function plainValue(value: unknown, fallback = "", max = 180) {
  if (typeof value !== "string") return fallback;
  const safe = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return safe ? safe.slice(0, max) : fallback;
}

function emailAddress(value: unknown) {
  const normalized = plainValue(value, "", 320).toLowerCase();
  return /^[^\s@<>]+@[^\s@<>.]+(?:\.[^\s@<>.]+)+$/.test(normalized) ? normalized : null;
}

function localeFor(payload: SupabaseAuthEmailPayload): Locale {
  const metadata = payload.user.user_metadata;
  const preferred = metadata?.locale ?? metadata?.i18n;
  return isLocale(preferred) ? preferred : "en";
}

function safeOrigin(value: string) {
  try {
    const url = new URL(value);
    if (url.username || url.password) return null;
    if (url.protocol === "https:") return url.origin;
    if (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)) return url.origin;
  } catch {
    return null;
  }
  return null;
}

function safeNextPath(redirectTo: string | undefined, siteOrigin: string, fallback: string) {
  if (!redirectTo) return fallback;
  try {
    const target = new URL(redirectTo, siteOrigin);
    if (target.origin !== siteOrigin) return fallback;
    const candidate = target.pathname === "/auth/confirm"
      ? target.searchParams.get("next") ?? fallback
      : `${target.pathname}${target.search}${target.hash}`;
    return safeRedirectPath(candidate, fallback);
  } catch {
    return fallback;
  }
}

export function buildAuthConfirmationUrl(input: {
  siteOrigin: string;
  tokenHash: string;
  type: "email" | "recovery" | "email_change";
  next: string;
}) {
  const origin = safeOrigin(input.siteOrigin);
  if (!origin || !/^[A-Za-z0-9_-]{16,128}$/.test(input.tokenHash)) return null;
  const url = new URL("/auth/confirm", origin);
  url.searchParams.set("token_hash", input.tokenHash);
  url.searchParams.set("type", input.type);
  url.searchParams.set("next", safeRedirectPath(input.next, "/dashboard"));
  return url.toString();
}

function codeBlock(label: string, token: string | undefined) {
  if (!token || !/^\d{6,12}$/.test(token)) return [];
  return [{ kind: "p" as const, text: `${label}: ${token}` }];
}

function authEmail(input: {
  locale: Locale;
  subject: string;
  heading: string;
  message: string;
  button: string;
  url: string;
  codeLabel?: string;
  token?: string;
}): Email {
  const blocks = [
    { kind: "p" as const, text: input.message },
    ...codeBlock(input.codeLabel ?? "", input.token),
  ];
  return brandedEmail({
    locale: input.locale,
    subject: input.subject,
    heading: input.heading,
    blocks,
    button: { label: input.button, url: input.url },
    footer: COPY[input.locale].support,
  });
}

function confirmationMessages(payload: SupabaseAuthEmailPayload, origin: string, locale: Locale): AuthEmailMessage[] | null {
  const action = payload.email_data.email_action_type;
  const copy = COPY[locale].confirmation;
  const data = payload.email_data;
  const defaultNext = action === "recovery" ? "/reset-password" : "/dashboard";
  const next = action === "recovery" ? defaultNext : safeNextPath(data.redirect_to, origin, defaultNext);

  if (action === "email_change") {
    const newEmail = emailAddress(payload.user.new_email);
    const oldEmail = emailAddress(payload.user.email);
    const currentCode = plainValue(data.token, "", 24);
    const newCode = plainValue(data.token_new, "", 24);
    const currentHash = plainValue(data.token_hash_new, "", 128);
    const newHash = plainValue(data.token_hash, "", 128);
    const messages: AuthEmailMessage[] = [];
    if (newEmail && newHash && newCode) {
      const url = buildAuthConfirmationUrl({ siteOrigin: origin, tokenHash: newHash, type: "email_change", next: "/profile" });
      if (!url) return null;
      messages.push({
        recipient: newEmail,
        email: authEmail({ locale, ...copy.email_change, message: locale === "es" ? `${copy.email_change.message} Nuevo correo: ${newEmail}.` : `${copy.email_change.message} New email: ${newEmail}.`, url, token: newCode }),
      });
    } else if (newEmail && newHash && currentCode) {
      const url = buildAuthConfirmationUrl({ siteOrigin: origin, tokenHash: newHash, type: "email_change", next: "/profile" });
      if (!url) return null;
      messages.push({ recipient: newEmail, email: authEmail({ locale, ...copy.email_change, url, token: currentCode }) });
    }
    if (oldEmail && currentHash && currentCode && newEmail && newHash && newCode) {
      const url = buildAuthConfirmationUrl({ siteOrigin: origin, tokenHash: currentHash, type: "email_change", next: "/profile" });
      if (!url) return null;
      const message = locale === "es"
        ? "Se solicitó un cambio para el correo de tu cuenta. Confírmalo desde tu dirección actual para continuar."
        : "An email change was requested for your account. Confirm it from your current address to continue.";
      messages.unshift({ recipient: oldEmail, email: authEmail({ locale, ...copy.email_change, message, url, token: currentCode }) });
    }
    return messages.length ? messages : null;
  }

  const actionKey = action === "signup" || action === "invite" || action === "magiclink" || action === "recovery" || action === "email"
    ? action
    : null;
  const recipient = emailAddress(payload.user.email);
  if (!actionKey || !recipient) return null;
  const type = action === "recovery" ? "recovery" : "email";
  const url = buildAuthConfirmationUrl({
    siteOrigin: origin,
    tokenHash: plainValue(data.token_hash, "", 128),
    type,
    next,
  });
  if (!url) return null;
  const text = copy[actionKey];
  return [{ recipient, email: authEmail({ locale, ...text, url, token: plainValue(data.token, "", 24) }) }];
}

function reauthenticationMessage(payload: SupabaseAuthEmailPayload, origin: string, locale: Locale): AuthEmailMessage[] | null {
  const recipient = emailAddress(payload.user.email);
  const token = plainValue(payload.email_data.token, "", 24);
  if (!recipient || !/^\d{6,12}$/.test(token)) return null;
  const text = COPY[locale].reauthentication;
  const url = new URL("/profile", origin).toString();
  return [{ recipient, email: authEmail({ locale, ...text, message: text.message, url, token }) }];
}

function interpolate(template: string, values: Record<string, string>) {
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => values[key] ?? "");
}

function notificationMessages(payload: SupabaseAuthEmailPayload, origin: string, locale: Locale): AuthEmailMessage[] | null {
  const action = payload.email_data.email_action_type as keyof Copy["notification"];
  if (!(action in COPY[locale].notification)) return null;
  const copy = COPY[locale].notification[action];
  const email = emailAddress(payload.user.email);
  const oldEmail = emailAddress(payload.email_data.old_email);
  const recipient = action === "email_changed_notification" ? oldEmail : email;
  if (!recipient) return null;
  const oldPhone = plainValue(payload.email_data.old_phone, locale === "es" ? "no disponible" : "unavailable", 40);
  const newPhone = plainValue(payload.user.phone, locale === "es" ? "no disponible" : "unavailable", 40);
  const provider = plainValue(payload.email_data.provider, locale === "es" ? "otro proveedor" : "a sign-in provider", 60);
  const factorType = plainValue(payload.email_data.factor_type, locale === "es" ? "un método" : "a method", 60);
  const newAddress = email ?? (locale === "es" ? "no disponible" : "unavailable");
  const url = new URL(action === "password_changed_notification" ? "/reset-password" : "/profile", origin).toString();
  return [{
    recipient,
    email: authEmail({
      locale,
      subject: copy.subject,
      heading: copy.heading,
      message: interpolate(copy.message, {
        oldEmail: oldEmail ?? "",
        newEmail: newAddress,
        oldPhone,
        newPhone,
        provider,
        factorType,
      }),
      button: copy.button,
      url,
    }),
  }];
}

export function buildSupabaseAuthEmailMessages(
  payload: SupabaseAuthEmailPayload,
  siteUrl: string,
): AuthEmailMessage[] | null {
  const origin = safeOrigin(siteUrl);
  if (!origin || !payload || typeof payload !== "object" || !payload.user || !payload.email_data) return null;
  const action = payload.email_data.email_action_type;
  if (!(AUTH_EMAIL_ACTIONS as readonly string[]).includes(action)) return null;
  const locale = localeFor(payload);
  if (action === "reauthentication") return reauthenticationMessage(payload, origin, locale);
  if (action.endsWith("_notification")) return notificationMessages(payload, origin, locale);
  return confirmationMessages(payload, origin, locale);
}
