"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { idSchema } from "@/lib/validation";

const schema = z.object({
  id: idSchema,
  approve: z.boolean(),
  source: z.string().trim().max(200),
  note: z.string().trim().max(500),
});

const nutritionCapabilitySchema = z.object({
  capabilityId: idSchema,
  credentialId: idSchema.nullable(),
  approve: z.boolean(),
  note: z.string().trim().max(500),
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
  revalidatePath("/admin/credentials");
  revalidatePath("/coaches");
  revalidatePath("/nutrition");
  return {};
}
