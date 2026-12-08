"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { isPillar } from "@/lib/achievements";
import { syncProgressQuietly } from "@/lib/achievements-data";
import { requireAuthenticatedAccount, requireCoachOrAdmin } from "@/lib/auth";
import { canUseProgramIntroVideo, isProgramAccessGrantCurrent } from "@/lib/programs";
import { cancelProgramSubscription, startProgramCheckout } from "@/lib/program-billing-server";
import { containsExternalProgramPaymentRequest, isProgramAudience, isProgramPricingMode, parseProgramPriceCents } from "@/lib/program-policy";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "@/lib/types";
import { idSchema } from "@/lib/validation";

function text(formData: FormData, name: string, max: number) {
  return String(formData.get(name) ?? "")
    .trim()
    .slice(0, max);
}

function introVideoId(formData: FormData) {
  const value = String(formData.get("intro_video_id") ?? "");
  if (!value) return { success: true as const, data: null };
  const parsed = idSchema.safeParse(value);
  return parsed.success
    ? { success: true as const, data: parsed.data }
    : { success: false as const };
}

async function ownedReadyProgramVideo(
  profileId: string,
  videoId: string | null,
  options: {
    exclusive?: boolean;
    requireProgramCategory?: boolean;
    legacyIntroVideoId?: string | null;
  } = {},
) {
  if (!videoId) return true;
  const supabase = await createClient();
  const { data } = await supabase
    .from("videos")
    .select("id, coach_id, status, category, paid_program_exclusive")
    .eq("id", videoId)
    .eq("coach_id", profileId)
    .eq("status", "ready")
    .maybeSingle();
  return canUseProgramIntroVideo(
    data
      ? {
          id: data.id,
          creatorId: data.coach_id,
          status: data.status,
        }
      : null,
    profileId,
  ) &&
    (!options.requireProgramCategory ||
      data?.category === "Program Videos" ||
      data?.id === options.legacyIntroVideoId) &&
    (data?.paid_program_exclusive === true) === Boolean(options.exclusive);
}

function studioOffer(formData: FormData) {
  const title = text(formData, "title", 120);
  const description = text(formData, "description", 2000);
  const intro = introVideoId(formData);
  const pricingMode = formData.get("pricing_mode");
  const priceCents = parseProgramPriceCents(formData.get("price"));
  const audience = formData.get("audience");
  const rawMemberIds = formData.getAll("member_id").map(String);
  const memberIds = [...new Set(rawMemberIds)];

  if (!title) return { error: "Name the program." } as const;
  if (containsExternalProgramPaymentRequest(`${title} ${description}`))
    return { error: "Keep checkout on GYMX2. Remove outside payment instructions or payment links." } as const;
  if (!intro.success) return { error: "Choose one of your videos." } as const;
  if (!isProgramPricingMode(pricingMode) || priceCents === null)
    return { error: "Set a supported price of at least $10.00." } as const;
  if (!isProgramAudience(audience)) return { error: "Choose who can see this program." } as const;
  if (rawMemberIds.length > 200 || rawMemberIds.length !== memberIds.length || memberIds.some((id) => !idSchema.safeParse(id).success))
    return { error: "Choose valid linked members." } as const;
  if (audience === "selected_members" && memberIds.length === 0)
    return { error: "Select at least one linked member." } as const;
  if (formData.get("on_platform_payments") !== "on")
    return { error: "Agree to collect all program payments through GYMX2." } as const;

  return { title, description, introVideoId: intro.data, pricingMode, priceCents, audience, memberIds } as const;
}

function ownsProgramForRole(
  profile: { id: string; role: string },
  program: { coach_id: string; platform_owned: boolean } | null,
) {
  if (!program || program.coach_id !== profile.id) return false;
  return profile.role === "admin"
    ? program.platform_owned
    : profile.role === "coach" && !program.platform_owned;
}

export async function createProgram(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { profile } = await requireCoachOrAdmin();
  const offer = studioOffer(formData);
  if ("error" in offer) return offer;
  if (!(await ownedReadyProgramVideo(profile.id, offer.introVideoId, {
    requireProgramCategory: true,
  }))) {
    return { error: "Choose a ready Program video you own." };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_or_update_program_studio", {
    target_program_id: null,
    target_title: offer.title,
    target_description: offer.description,
    target_intro_video_id: offer.introVideoId,
    target_pricing_mode: offer.pricingMode,
    target_price_cents: offer.priceCents,
    target_audience: offer.audience,
    target_selected_member_ids: offer.memberIds,
    target_published: false,
    payment_terms_accepted: true,
  });
  if (error || !data)
    return { error: "We couldn't create that program. Please try again." };
  redirect(`/programs/${data}`);
}

export async function updateProgram(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { profile } = await requireCoachOrAdmin();
  const id = idSchema.safeParse(formData.get("program_id"));
  const title = text(formData, "title", 120);
  if (!id.success || !title) return { error: "Name the program." };
  const supabase = await createClient();
  const { data: program } = await supabase
    .from("programs")
    .select("coach_id, platform_owned, pricing_mode, published, intro_video_id")
    .eq("id", id.data)
    .maybeSingle();
  if (!program || !ownsProgramForRole(profile, program))
    return { error: "We couldn't save that program. Please try again." };

  if (formData.has("pricing_mode")) {
    const offer = studioOffer(formData);
    if ("error" in offer) return offer;
    if (!(await ownedReadyProgramVideo(profile.id, offer.introVideoId, {
      requireProgramCategory: true,
      legacyIntroVideoId: program.intro_video_id,
    }))) {
      return { error: "Choose a ready Program video you own." };
    }
    const { error } = await supabase.rpc("create_or_update_program_studio", {
      target_program_id: id.data,
      target_title: offer.title,
      target_description: offer.description,
      target_intro_video_id: offer.introVideoId,
      target_pricing_mode: offer.pricingMode,
      target_price_cents: offer.priceCents,
      target_audience: offer.audience,
      target_selected_member_ids: offer.memberIds,
      target_published: Boolean(program.published),
      payment_terms_accepted: true,
    });
    if (error) return { error: "We couldn't save that program. Please try again." };
    revalidatePath(`/programs/${id.data}`);
    revalidatePath("/programs");
    return { message: "Saved. New purchases will use the updated offer." };
  }

  const intro = introVideoId(formData);
  if (!intro.success) return { error: "Choose one of your videos." };
  if (!(await ownedReadyProgramVideo(profile.id, intro.data, {
    requireProgramCategory: true,
    legacyIntroVideoId: program.intro_video_id,
  }))) {
    return { error: "Choose a ready Program video you own." };
  }
  const publish = formData.get("published") === "on";
  const { error } = await supabase.rpc("update_legacy_program", {
    target_program_id: id.data,
    target_title: title,
    target_description: text(formData, "description", 2000),
    target_intro_video_id: intro.data,
    target_published: publish,
  });
  if (error)
    return { error: "We couldn't save the program. Please try again." };
  revalidatePath(`/programs/${id.data}`);
  revalidatePath("/programs");
  return {
    message: publish
      ? "Saved and published. Your members can start it."
      : "Saved.",
  };
}

export async function deleteProgram(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { profile } = await requireCoachOrAdmin();
  const id = idSchema.safeParse(formData.get("program_id"));
  if (!id.success) return { error: "Choose a program." };
  const supabase = await createClient();
  const { data: program } = await supabase
    .from("programs")
    .select("coach_id, platform_owned, pricing_mode")
    .eq("id", id.data)
    .maybeSingle();
  if (!program || !ownsProgramForRole(profile, program))
    return { error: "We couldn't delete the program. Please try again." };
  const { error } = await supabase
    .from("programs")
    .delete()
    .eq("id", id.data)
    .eq("coach_id", profile.id);
  // The database keeps any program that members started or paid for (23503).
  if (error?.code === "23503")
    return { error: "Members have started or bought this program, so it can't be deleted. Unpublish it to stop new sales." };
  if (error)
    return { error: "We couldn't delete the program. Please try again." };
  revalidatePath("/programs");
  redirect("/programs");
}

export async function saveProgramDay(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { profile } = await requireCoachOrAdmin();
  const programId = idSchema.safeParse(formData.get("program_id"));
  const dayId = String(formData.get("day_id") ?? "");
  const dayNumber = Number(formData.get("day_number"));
  const title = text(formData, "title", 120);
  const pillar = formData.get("pillar");
  const videoId = String(formData.get("video_id") ?? "");
  if (!programId.success) return { error: "Choose a program." };
  if (!Number.isInteger(dayNumber) || dayNumber < 1 || dayNumber > 365)
    return { error: "Use a day from 1 to 365." };
  if (!title) return { error: "Give the day a title." };
  if (!isPillar(pillar)) return { error: "Choose Mind, Body or Spirit." };
  if (videoId && !idSchema.safeParse(videoId).success)
    return { error: "Choose one of your videos." };

  const row = {
    day_number: dayNumber,
    title,
    instructions: text(formData, "instructions", 2000),
    pillar,
    video_id: videoId || null,
  };
  const supabase = await createClient();
  const { data: program } = await supabase
    .from("programs")
    .select("coach_id, platform_owned, pricing_mode")
    .eq("id", programId.data)
    .maybeSingle();
  if (!program || !ownsProgramForRole(profile, program))
    return { error: "We couldn't save that day." };
  if (row.video_id && !(await ownedReadyProgramVideo(profile.id, row.video_id, {
    exclusive: program.pricing_mode !== null,
  }))) {
    return { error: "Choose one of your ready videos." };
  }
  const { error } = dayId
    ? await supabase
        .from("program_days")
        .update(row)
        .eq("id", dayId)
        .eq("program_id", programId.data)
    : await supabase
        .from("program_days")
        .insert({ ...row, program_id: programId.data });
  if (error) {
    return {
      error:
        error.code === "23505"
          ? `Day ${dayNumber} already exists. Pick another number.`
          : "We couldn't save that day.",
    };
  }
  revalidatePath(`/programs/${programId.data}`);
  return { message: "Saved." };
}

export async function deleteProgramDay(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { profile } = await requireCoachOrAdmin();
  const dayId = idSchema.safeParse(formData.get("day_id"));
  const programId = idSchema.safeParse(formData.get("program_id"));
  if (!dayId.success || !programId.success) return { error: "Choose a day." };
  const supabase = await createClient();
  const { data: program } = await supabase
    .from("programs")
    .select("coach_id, platform_owned")
    .eq("id", programId.data)
    .maybeSingle();
  if (!ownsProgramForRole(profile, program))
    return { error: "We couldn't remove that day." };
  const { error } = await supabase
    .from("program_days")
    .delete()
    .eq("id", dayId.data)
    .eq("program_id", programId.data);
  if (error) return { error: "We couldn't remove that day." };
  revalidatePath(`/programs/${programId.data}`);
  return {};
}

export async function startProgram(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const account = await requireAuthenticatedAccount();
  const { profile } = account;
  const id = idSchema.safeParse(formData.get("program_id"));
  if (!id.success) return { error: "Choose a program." };

  const supabase = await createClient();
  const [{ data: enrollment }, { data: program }] = await Promise.all([
    supabase
      .from("program_enrollments")
      .select("id, program_id, member_id")
      .eq("program_id", id.data)
      .eq("member_id", profile.id)
      .maybeSingle(),
    supabase
      .from("programs")
      .select("id, pricing_mode, published")
      .eq("id", id.data)
      .maybeSingle(),
  ]);
  if (!program) return { error: "This program is not available." };

  // Existing legacy enrollments remain account-owned even though legacy starts are closed.
  if (program.pricing_mode === null) {
    if (enrollment?.member_id === profile.id && enrollment.program_id === id.data)
      redirect("/programs/" + id.data);
    return { error: "This legacy program is closed to new enrollments." };
  }

  const { data: grants } = await supabase
    .from("program_access_grants")
    .select("program_id, member_id, source_type, status, paid_through")
    .eq("program_id", id.data)
    .eq("member_id", profile.id);
  const hasPaidAccess = (grants ?? []).some((grant) =>
    grant.program_id === id.data &&
    grant.member_id === profile.id &&
    isProgramAccessGrantCurrent(grant),
  );

  if (enrollment?.member_id === profile.id && enrollment.program_id === id.data) {
    if (hasPaidAccess) redirect("/programs/" + id.data);
    // An expired member subscription may be purchased again; other roles can only resume
    // while their own paid entitlement remains current. Held access stays backend-blocked.
    if (profile.role !== "member")
      return { error: "This program access is paused or unavailable." };
  }

  if (hasPaidAccess) {
    const { error } = await createAdminClient().rpc("ensure_program_enrollment", {
      target_program_id: id.data,
      target_member_id: profile.id,
    });
    if (error) return { error: "We couldn't open your program access. Please try again." };
    revalidatePath("/programs/" + id.data);
    redirect("/programs/" + id.data);
  }

  // New purchases remain limited to member accounts; role changes only preserve existing ownership.
  if (profile.role !== "member") return { error: "Only members can start a program." };
  if (!program.published) return { error: "This program is not available." };

  const result = await startProgramCheckout(
    { id: profile.id, email: account.email },
    id.data,
  );
  if (!result.url) return { error: result.error ?? "Checkout isn't available right now." };
  redirect(result.url);
}
// set_program_studio_published says which publishing rule failed; tell the creator what to fix.
function publishErrorMessage(
  error: { code?: string; message?: string },
  publishing: boolean,
) {
  if (!publishing) return "We couldn't unpublish the program. Please try again.";
  const reason = error.message ?? "";
  if (error.code === "42501" && /nutrition education/i.test(reason))
    return "Current nutrition education approval is required to publish from a Nutritionist-only workspace.";
  if (error.code === "42501") return "We couldn't update the program status.";
  if (/at least one lesson/i.test(reason)) return "Add at least one lesson before publishing this program.";
  if (/unverified lesson videos/i.test(reason))
    return "Each lesson video must be a private upload for this paid program. Replace the other videos before publishing.";
  if (/payment agreement/i.test(reason))
    return "Save the program with a price and the GYMX2 payment agreement before publishing.";
  return "Add verified paid lessons before publishing this program.";
}

export async function setProgramPublished(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { profile } = await requireCoachOrAdmin();
  const id = idSchema.safeParse(formData.get("program_id"));
  const published = formData.get("published") === "true";
  if (!id.success) return { error: "Choose a program." };
  const supabase = await createClient();
  const { data: program } = await supabase
    .from("programs")
    .select("coach_id, platform_owned")
    .eq("id", id.data)
    .maybeSingle();
  if (!ownsProgramForRole(profile, program))
    return { error: "We couldn't update the program status." };
  const { error } = await supabase.rpc("set_program_studio_published", {
    target_program_id: id.data,
    target_published: published,
  });
  if (error) return { error: publishErrorMessage(error, published) };
  revalidatePath(`/programs/${id.data}`);
  revalidatePath("/programs");
  return { message: published ? "Program published." : "Program unpublished." };
}

export async function cancelProgramSubscriptionAction(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { profile } = await requireAuthenticatedAccount();
  // Billing follows the authenticated account ID, so changing its role cannot trap its subscription.
  const id = idSchema.safeParse(formData.get("program_id"));
  if (!id.success) return { error: "Choose a program." };
  const result = await cancelProgramSubscription(profile.id, id.data);
  if (result.error) return { error: result.error };
  revalidatePath("/programs/purchases");
  return { message: result.message ?? "Subscription cancellation scheduled." };
}

export async function leaveProgram(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { profile } = await requireAuthenticatedAccount();
  const id = idSchema.safeParse(formData.get("enrollment_id"));
  if (!id.success) return { error: "Choose a program." };
  const supabase = await createClient();
  const { error } = await supabase
    .from("program_enrollments")
    .delete()
    .eq("id", id.data)
    .eq("member_id", profile.id);
  if (error)
    return { error: "We couldn't leave that program. Please try again." };
  revalidatePath("/programs");
  redirect("/programs");
}

// Marks a day done (or not). The database checks the day has unlocked.
export async function setProgramDayDone(
  _: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { profile } = await requireAuthenticatedAccount();
  // Database RLS binds progress to this account own enrollment and current Program access.
  const enrollmentId = idSchema.safeParse(formData.get("enrollment_id"));
  const dayId = idSchema.safeParse(formData.get("day_id"));
  const programId = String(formData.get("program_id") ?? "");
  if (!enrollmentId.success || !dayId.success)
    return { error: "Choose a day." };
  const isDone = formData.get("done") === "true";

  const supabase = await createClient();
  const { error } = isDone
    ? await supabase
        .from("program_day_completions")
        .insert({
          enrollment_id: enrollmentId.data,
          day_id: dayId.data,
          member_id: profile.id,
        })
    : await supabase
        .from("program_day_completions")
        .delete()
        .eq("enrollment_id", enrollmentId.data)
        .eq("day_id", dayId.data);
  if (error && error.code !== "23505") {
    return {
      error:
        error.code === "42501"
          ? "That day hasn't unlocked yet."
          : "We couldn't save that. Please try again.",
    };
  }
  if (isDone) after(() => syncProgressQuietly(profile));
  revalidatePath(`/programs/${programId}`);
  return isDone ? { message: "Nice work! +3 points." } : {};
}
