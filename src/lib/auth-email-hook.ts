import "server-only";

import { createHash } from "node:crypto";
import { Webhook } from "standardwebhooks";
import { buildSupabaseAuthEmailMessages, AUTH_EMAIL_ACTIONS, type SupabaseAuthEmailPayload } from "@/lib/auth-email-templates";
import { sendEmail } from "@/lib/email";
import { createAdminClient } from "@/lib/supabase/admin";

const REGISTRATION_MARKER = "gymx2_member_registration_id";
const MAX_HOOK_BODY_CHARS = 64_000;
const SUPPORTED_ACTIONS = new Set<string>(AUTH_EMAIL_ACTIONS);

export type AuthEmailHookResult = { status: number; accepted: boolean };

function hookSecret() {
  const value = process.env.SEND_EMAIL_HOOK_SECRET?.trim();
  if (!value || !/^v1,whsec_[A-Za-z0-9+/=]{16,}$/.test(value)) return null;
  // standardwebhooks@1.0.0 strips the `whsec_` prefix and base64-decodes the secret.
  return value.slice("v1,".length);
}

function headerRecord(headers: Headers) {
  const result: Record<string, string> = {};
  headers.forEach((value, key) => { result[key] = value; });
  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePayload(value: unknown): SupabaseAuthEmailPayload | null {
  if (!isRecord(value) || !isRecord(value.user) || !isRecord(value.email_data)) return null;
  const user = value.user;
  const emailData = value.email_data;
  if (typeof emailData.email_action_type !== "string" || !SUPPORTED_ACTIONS.has(emailData.email_action_type)) return null;
  if (user.app_metadata !== undefined && !isRecord(user.app_metadata)) return null;
  if (user.user_metadata !== undefined && !isRecord(user.user_metadata)) return null;
  return {
    user: {
      ...(typeof user.id === "string" ? { id: user.id } : {}),
      ...(typeof user.email === "string" ? { email: user.email } : {}),
      ...(typeof user.new_email === "string" ? { new_email: user.new_email } : {}),
      ...(typeof user.phone === "string" ? { phone: user.phone } : {}),
      ...(isRecord(user.app_metadata) ? { app_metadata: user.app_metadata } : {}),
      ...(isRecord(user.user_metadata) ? { user_metadata: user.user_metadata } : {}),
    },
    email_data: {
      email_action_type: emailData.email_action_type,
      ...(typeof emailData.token === "string" ? { token: emailData.token } : {}),
      ...(typeof emailData.token_hash === "string" ? { token_hash: emailData.token_hash } : {}),
      ...(typeof emailData.token_new === "string" ? { token_new: emailData.token_new } : {}),
      ...(typeof emailData.token_hash_new === "string" ? { token_hash_new: emailData.token_hash_new } : {}),
      ...(typeof emailData.redirect_to === "string" ? { redirect_to: emailData.redirect_to } : {}),
      ...(typeof emailData.old_email === "string" ? { old_email: emailData.old_email } : {}),
      ...(typeof emailData.old_phone === "string" ? { old_phone: emailData.old_phone } : {}),
      ...(typeof emailData.provider === "string" ? { provider: emailData.provider } : {}),
      ...(typeof emailData.factor_type === "string" ? { factor_type: emailData.factor_type } : {}),
    },
  };
}

function normalizedEmail(value: string | undefined) {
  const email = value?.trim().toLowerCase() ?? "";
  return /^[^\s@<>]+@[^\s@<>.]+(?:\.[^\s@<>.]+)+$/.test(email) ? email : null;
}

async function memberSignupStatus(email: string): Promise<"paid" | "payment_pending" | "not_registration" | null> {
  try {
    const { data, error } = await createAdminClient().rpc(
      "service_member_signup_verification_status",
      { target_email: email },
    );
    if (error || (data !== "paid" && data !== "payment_pending" && data !== "not_registration")) return null;
    return data;
  } catch {
    return null;
  }
}

function recipientIdempotencyKey(hookId: string, recipient: string) {
  const digest = createHash("sha256")
    .update(`${hookId}\n${recipient.trim().toLowerCase()}`, "utf8")
    .digest("hex");
  return `auth-hook-${digest}`;
}

export async function handleSupabaseAuthEmailHook(
  rawBody: string,
  headers: Headers,
): Promise<AuthEmailHookResult> {
  if (rawBody.length > MAX_HOOK_BODY_CHARS) return { status: 413, accepted: false };
  const secret = hookSecret();
  if (!secret) return { status: 503, accepted: false };

  let verified: unknown;
  try {
    verified = new Webhook(secret).verify(rawBody, headerRecord(headers));
  } catch {
    return { status: 401, accepted: false };
  }

  const payload = parsePayload(verified);
  if (!payload) return { status: 400, accepted: false };

  const marker = payload.user.app_metadata;
  if (payload.email_data.email_action_type === "signup") {
    const email = normalizedEmail(payload.user.email);
    if (!email) return { status: 400, accepted: false };
    const status = await memberSignupStatus(email);
    if (status === "payment_pending") return { status: 403, accepted: false };
    if (status === "not_registration" && Object.hasOwn(marker ?? {}, REGISTRATION_MARKER)) {
      return { status: 403, accepted: false };
    }
    if (status === null) return { status: 503, accepted: false };
  }

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!siteUrl || !process.env.RESEND_API_KEY?.trim()) return { status: 503, accepted: false };
  const messages = buildSupabaseAuthEmailMessages(payload, siteUrl);
  if (!messages?.length) return { status: 400, accepted: false };

  const hookId = headers.get("webhook-id");
  if (!hookId) return { status: 401, accepted: false };
  for (const message of messages) {
    const sent = await sendEmail(message.recipient, message.email, {
      sensitive: true,
      idempotencyKey: recipientIdempotencyKey(hookId, message.recipient),
    }).catch(() => false);
    if (!sent) return { status: 503, accepted: false };
  }
  return { status: 200, accepted: true };
}
