"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireCoachOrAdmin } from "@/lib/auth";
import { isProgramAudience, isProgramPricingMode, parseProgramPriceCents } from "@/lib/program-policy";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "@/lib/types";
import { idSchema } from "@/lib/validation";

// The Coach turns an agent's program draft into an unpublished GYMX2 Program, choosing the price,
// the payment model and who can buy it. The agent never does any of this.

export async function importAiProgramDraft(_previous: ActionState, formData: FormData): Promise<ActionState> {
  await requireCoachOrAdmin();
  const draftId = idSchema.safeParse(formData.get("draft_id"));
  if (!draftId.success) return { error: "This draft couldn't be found. Refresh and try again." };
  const pricingMode = formData.get("pricing_mode");
  const priceCents = parseProgramPriceCents(formData.get("price"));
  const audience = formData.get("audience");
  const rawMemberIds = formData.getAll("member_id").map(String);
  const memberIds = [...new Set(rawMemberIds)];

  if (!isProgramPricingMode(pricingMode) || priceCents === null)
    return { error: "Set a supported price of at least $10.00." };
  if (!isProgramAudience(audience)) return { error: "Choose who can see this program." };
  if (rawMemberIds.length > 200 || rawMemberIds.length !== memberIds.length || memberIds.some((id) => !idSchema.safeParse(id).success))
    return { error: "Choose valid linked members." };
  if (audience === "selected_members" && memberIds.length === 0)
    return { error: "Select at least one linked member." };
  if (formData.get("on_platform_payments") !== "on")
    return { error: "Agree to collect all program payments through GYMX2." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("import_my_ai_program_draft", {
    p_draft_id: draftId.data,
    p_pricing_mode: pricingMode,
    p_price_cents: priceCents,
    p_audience: audience,
    p_selected_member_ids: audience === "selected_members" ? memberIds : [],
    p_payment_terms_accepted: true,
  });
  if (error || typeof data !== "string") {
    if (error?.code === "P0002") return { error: "This draft couldn't be found. Refresh and try again." };
    if (error?.code === "22023" && /already used or discarded/.test(error.message))
      return { error: "This draft was already added to Programs or discarded." };
    return { error: "We couldn't add this program. Check the price and who it's for, then try again." };
  }
  revalidatePath("/ai-agents");
  revalidatePath("/programs");
  redirect(`/programs/${data}`);
}

export async function discardAiProgramDraft(_previous: ActionState, formData: FormData): Promise<ActionState> {
  await requireCoachOrAdmin();
  const draftId = idSchema.safeParse(formData.get("draft_id"));
  if (!draftId.success) return { error: "This draft couldn't be found. Refresh and try again." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("discard_my_ai_program_draft", { p_draft_id: draftId.data });
  if (error) return { error: "The draft couldn't be discarded. Refresh and try again." };
  revalidatePath("/ai-agents");
  redirect("/ai-agents");
}
