"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "@/lib/types";
import { setRoleSchema } from "@/lib/validation";

export async function setUserRole(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const parsed = setRoleSchema.safeParse({
    user_id: formData.get("user_id"),
    role: formData.get("role"),
    professional_classification: formData.get("professional_classification"),
  });
  if (!parsed.success) return { error: "Choose a valid role." };

  const supabase = await createClient();
  let requestedClassification = parsed.data.professional_classification;
  if (parsed.data.role === "coach" && requestedClassification !== "keep") {
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", parsed.data.user_id)
      .maybeSingle();
    if (profileError || !profile) {
      return {
        error:
          "We couldn't check the saved professional classification. Please refresh and try again.",
      };
    }

    if (profile.role === "coach") {
      const capability =
        requestedClassification === "fitness_trainer"
          ? "fitness_training"
          : "nutrition_education";
      const keepStatuses =
        requestedClassification === "fitness_trainer"
          ? ["approved"]
          : ["requested", "approved", "needs_info"];
      const { data: existingCapabilities, error: capabilityError } = await supabase
        .from("coach_professional_capabilities")
        .select("status")
        .eq("coach_id", parsed.data.user_id)
        .eq("capability", capability)
        .eq("classification", requestedClassification)
        .in("status", keepStatuses)
        .limit(1);
      if (capabilityError) {
        return {
          error:
            "We couldn't check the saved professional classification. Please refresh and try again.",
        };
      }
      if (existingCapabilities?.length) requestedClassification = "keep";
    }
  }

  const { error } = await supabase.rpc("admin_set_user_role_with_classification", {
    target_user_id: parsed.data.user_id,
    new_role: parsed.data.role,
    requested_classification: requestedClassification,
  });
  if (error) {
    return {
      error:
        error.code === "P0001"
          ? error.message
          : "We couldn't change that role. Please try again.",
    };
  }

  revalidatePath("/", "layout");
  return { message: "Saved." };
}
