"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAccount } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { idSchema } from "@/lib/validation";

type Result = "shared" | "unshared" | "ai_on" | "ai_off" | "not_ready" | "not_allowed" | "failed";

function done(result: Result): never {
  redirect(`/intake/sharing?result=${result}`);
}

function readForm(formData: FormData) {
  const coach = idSchema.safeParse(formData.get("coach_id"));
  const value = formData.get("value");
  return {
    coachId: coach.success ? coach.data : null,
    on: value === "on" ? true : value === "off" ? false : null,
  };
}

function failure(code: string | undefined): Result {
  if (code === "P0001") return "not_ready";
  if (code === "42501") return "not_allowed";
  return "failed";
}

/** Share or stop sharing the member's submitted intake with one connected Nutritionist. */
export async function setIntakeShare(formData: FormData) {
  const { profile } = await requireAccount();
  if (profile.role !== "member") redirect("/dashboard");
  const { coachId, on } = readForm(formData);
  if (!coachId || on === null) done("failed");

  const supabase = await createClient();
  const { error } = await supabase.rpc("set_my_intake_nutritionist_share", {
    p_coach_id: coachId,
    p_share: on,
  });
  if (error) done(failure(error.code));
  revalidatePath("/intake/sharing");
  done(on ? "shared" : "unshared");
}

/** Turn a Nutritionist's AI assistant access to the shared intake on or off. */
export async function setAiAgentAccess(formData: FormData) {
  const { profile } = await requireAccount();
  if (profile.role !== "member") redirect("/dashboard");
  const { coachId, on } = readForm(formData);
  if (!coachId || on === null) done("failed");

  const supabase = await createClient();
  const { error } = await supabase.rpc("set_my_ai_agent_consent", {
    p_coach_id: coachId,
    p_allow: on,
  });
  if (error) done(failure(error.code));
  revalidatePath("/intake/sharing");
  done(on ? "ai_on" : "ai_off");
}
