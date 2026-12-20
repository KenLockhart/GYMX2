"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { loadRecipient, sendEmail } from "@/lib/email";
import { nutritionEducationApprovalEmail } from "@/lib/email-templates";
import { getSiteUrl } from "@/lib/supabase/env";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { closeRejectedFreeInviteNutritionistAccount } from "@/lib/free-invite-lifecycle";
import { idSchema } from "@/lib/validation";

const schema = z.object({
  id: idSchema,
  approve: z.boolean(),
  source: z.string().trim().max(200),
  note: z.string().trim().max(500),
});

const reviewSchema = z.object({
  id: idSchema,
  decision: z.enum(["approve", "reject", "request_info", "revoke", "note"]),
  source: z.string().trim().max(200),
  coachNote: z.string().trim().max(500),
  internalNote: z.string().trim().max(500),
});

// One decision on one credential. It never changes the Coach's role, membership, activation or
// other credentials: approving publishes it, rejecting or revoking only keeps it off the profile.
// The database checks Admin rights, records the audit history and notifies the Coach.
export async function reviewCredential(input: unknown): Promise<{ error?: string }> {
  await requireAdmin();
  const parsed = reviewSchema.safeParse(input);
  if (!parsed.success) return { error: "Something's missing." };
  const { id, decision, source, coachNote, internalNote } = parsed.data;
  if (decision === "approve" && !source)
    return { error: "Say where you checked it (for example, the issuer's online lookup)." };
  if ((decision === "reject" || decision === "request_info" || decision === "revoke") && !coachNote)
    return { error: "Write a note to the coach explaining the decision." };
  if (decision === "note" && !internalNote) return { error: "Write the internal note first." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("review_credential", {
    target_credential_id: id,
    decision,
    source,
    coach_note: coachNote,
    internal_note: internalNote,
  });
  if (error)
    return {
      error: error.code === "P0001" ? `${error.message}.` : "That didn't work.",
    };
  revalidatePath("/admin/credentials");
  revalidatePath("/coaches");
  return {};
}

const nutritionCapabilitySchema = z.object({
  capabilityId: idSchema,
  credentialId: idSchema.nullable(),
  approve: z.boolean(),
  note: z.string().trim().max(500),
});

const requestInfoSchema = z.object({
  capabilityId: idSchema,
  note: z.string().trim().min(1).max(500),
});

// The database checks admin rights, requires a source for approvals and records the history.
export async function decideCredential(
  input: unknown,
): Promise<{ error?: string }> {
  await requireAdmin();
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { error: "Something's missing." };
  if (parsed.data.approve && !parsed.data.source)
    return {
      error:
        "Say where you checked it (for example, the issuer's online lookup).",
    };
  if (!parsed.data.approve && !parsed.data.note)
    return { error: "Tell the coach why it couldn't be verified." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("verify_credential", {
    target_credential_id: parsed.data.id,
    approve: parsed.data.approve,
    source: parsed.data.source,
    note: parsed.data.note,
  });
  if (error)
    return {
      error: error.code === "P0001" ? `${error.message}.` : "That didn't work.",
    };
  revalidatePath("/admin/credentials");
  return {};
}

export async function reviewNutritionEducationCapability(
  input: unknown,
): Promise<{ error?: string }> {
  await requireAdmin();
  const parsed = nutritionCapabilitySchema.safeParse(input);
  if (!parsed.success) return { error: "Choose a current credential and review note." };
  if (parsed.data.approve && !parsed.data.credentialId)
    return { error: "Choose a verified credential for this exact qualification and state." };
  if (!parsed.data.approve && !parsed.data.note)
    return { error: "Add a note explaining why this application was declined." };

  const supabase = await createClient();
  const { data: target } = await supabase
    .from("coach_professional_capabilities")
    .select("coach_id")
    .eq("id", parsed.data.capabilityId)
    .eq("capability", "nutrition_education")
    .in("source", ["nutrition_application", "admin_role"])
    .maybeSingle();
  if (!target?.coach_id) return { error: "That application could not be found." };
  const { error } = await supabase.rpc("review_nutrition_education_capability", {
    p_capability_id: parsed.data.capabilityId,
    p_credential_id: parsed.data.credentialId,
    p_approve: parsed.data.approve,
    p_note: parsed.data.note,
  });
  if (error)
    return {
      error:
        error.code === "P0001" || error.code === "22023"
          ? error.message
          : "That review could not be saved.",
    };
  if (!parsed.data.approve) {
    const closure = await closeRejectedFreeInviteNutritionistAccount(target.coach_id);
    if (!closure.ok) {
      revalidatePath("/admin/credentials");
      return { error: "The rejection was saved, but account closure is still retrying." };
    }
  }
  revalidatePath("/admin/credentials");
  revalidatePath("/coaches");
  revalidatePath("/nutrition");
  revalidatePath("/profile/coach");
  if (parsed.data.approve) {
    const { data: approved } = await supabase
      .from("coach_professional_capabilities")
      .select("credential_revision")
      .eq("id", parsed.data.capabilityId)
      .eq("status", "approved")
      .maybeSingle();
    if (Number.isSafeInteger(approved?.credential_revision)) {
      const credentialRevision = Number(approved?.credential_revision);
      after(async () => {
        const recipient = await loadRecipient(target.coach_id as string).catch(() => null);
        if (!recipient) return;
        await sendEmail(
          recipient.email,
          nutritionEducationApprovalEmail({
            locale: recipient.locale,
            siteUrl: getSiteUrl(),
            name: recipient.name,
          }),
          { idempotencyKey: `nutrition-education-approved:${parsed.data.capabilityId}:${credentialRevision}` },
        );
      });
    }
  }
  return {};
}

export async function requestNutritionEducationInfo(input: unknown): Promise<{ error?: string }> {
  await requireAdmin();
  const parsed = requestInfoSchema.safeParse(input);
  if (!parsed.success) return { error: "Add a note explaining what information is needed." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("request_nutrition_education_info", {
    p_capability_id: parsed.data.capabilityId,
    p_note: parsed.data.note,
  });
  if (error)
    return {
      error: error.code === "P0001" || error.code === "22023"
        ? error.message
        : "That request could not be saved.",
    };
  revalidatePath("/admin/credentials");
  revalidatePath("/nutrition");
  revalidatePath("/profile/coach");
  return {};
}
