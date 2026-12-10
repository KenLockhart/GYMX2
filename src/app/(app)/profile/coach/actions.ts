"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { getCoachActivation, requireCoachOnboarding } from "@/lib/auth";
import {
  coachDraftSchema,
  profileCompletion,
  profileWarnings,
  readDraft,
} from "@/lib/coach-draft";
import { PHOTO_BUCKET } from "@/lib/coach-profile-server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const PHOTO_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

// Autosave. Row security limits the write to the coach's own draft, and only the content columns
// can be written; review status is changed only by the database functions.
export async function saveCoachDraft(
  input: unknown,
): Promise<{ error?: string; savedAt?: string }> {
  const { profile } = await requireCoachOnboarding();
  const parsed = coachDraftSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      error: `${issue.path.join(" › ") || "Profile"}: ${issue.message}`,
    };
  }
  const supabase = await createClient();
  const { data: existing } = await supabase
    .from("coach_profile_drafts")
    .select("coach_id")
    .eq("coach_id", profile.id)
    .maybeSingle();
  const { error } = existing
    ? await supabase
        .from("coach_profile_drafts")
        .update({ data: parsed.data })
        .eq("coach_id", profile.id)
    : await supabase
        .from("coach_profile_drafts")
        .insert({ coach_id: profile.id, data: parsed.data });
  if (error) return { error: "We couldn't save. Check your connection." };
  return { savedAt: new Date().toISOString() };
}

export async function prepareCoachPhoto(file: {
  name: string;
  size: number;
}): Promise<{ error?: string; path?: string; token?: string }> {
  const { profile } = await requireCoachOnboarding();
  const extension =
    String(file?.name ?? "")
      .split(".")
      .pop()
      ?.toLowerCase() ?? "";
  if (!(extension in PHOTO_TYPES))
    return { error: "Use a JPG, PNG or WebP photo." };
  if (!(file.size > 0) || file.size > MAX_PHOTO_BYTES)
    return { error: "Photos can be up to 5 MB." };
  const { data, error } = await createAdminClient()
    .storage.from(PHOTO_BUCKET)
    .createSignedUploadUrl(`${profile.id}/${randomUUID()}.${extension}`);
  if (error || !data) return { error: "We couldn't start the upload." };
  return { path: data.path, token: data.token };
}

// Points the draft at an uploaded photo (or removes it). The file must be the coach's own upload.
export async function setCoachPhoto(
  path: string | null,
): Promise<{ error?: string; url?: string | null }> {
  const { profile } = await requireCoachOnboarding();
  const admin = createAdminClient();
  if (path !== null) {
    if (
      typeof path !== "string" ||
      !new RegExp(`^${profile.id}/[0-9a-f-]{36}\\.(jpg|jpeg|png|webp)$`).test(
        path,
      )
    )
      return { error: "That photo upload didn't work." };
    const { data: files } = await admin.storage
      .from(PHOTO_BUCKET)
      .list(profile.id, { search: path.split("/")[1] });
    if (!files?.some((file) => `${profile.id}/${file.name}` === path))
      return { error: "The photo didn't finish uploading. Please try again." };
  }
  const supabase = await createClient();
  const { data: existing } = await supabase
    .from("coach_profile_drafts")
    .select("coach_id")
    .eq("coach_id", profile.id)
    .maybeSingle();
  const { data: saved, error } = existing
    ? await supabase
        .from("coach_profile_drafts")
        .update({ photo_path: path })
        .eq("coach_id", profile.id)
        .select("coach_id, photo_path")
        .maybeSingle()
    : await supabase
        .from("coach_profile_drafts")
        .insert({ coach_id: profile.id, data: {}, photo_path: path })
        .select("coach_id, photo_path")
        .maybeSingle();
  if (
    error ||
    saved?.coach_id !== profile.id ||
    saved.photo_path !== path
  )
    return { error: "We couldn't save the photo." };
  revalidatePath("/profile/coach");
  revalidatePath("/admin/coach-profiles");
  revalidatePath(`/admin/coach-profiles/${profile.id}`);
  if (!path) return { url: null };
  const { data } = await admin.storage
    .from(PHOTO_BUCKET)
    .createSignedUrl(path, 60 * 60);
  return { url: data?.signedUrl ?? null };
}

// Self-registered Coaches: the first submit finishes onboarding (activates the account and
// publishes the profile, no credential needed); later submits publish straight away. Coaches an
// Admin made before self-registration keep the Admin profile review.
export async function submitCoachProfile(): Promise<{
  error?: string;
  outcome?: "submitted" | "activated" | "published";
}> {
  const { profile } = await requireCoachOnboarding();
  const supabase = await createClient();
  const { data } = await supabase
    .from("coach_profile_drafts")
    .select("data, photo_path")
    .eq("coach_id", profile.id)
    .maybeSingle();
  if (!data) return { error: "Fill in your profile first." };
  const activation = await getCoachActivation(profile.id);
  const parsed = coachDraftSchema.safeParse(data.data);
  if (activation && !parsed.success) {
    return { error: "Review and save your profile before submitting." };
  }
  const draft = parsed.success ? parsed.data : readDraft(data.data);
  const completion = profileCompletion(draft, Boolean(data.photo_path));
  if (!completion.ready)
    return {
      error: `Still needed: ${completion.missingRequired.map((c) => c.label.toLowerCase()).join(", ")}.`,
    };
  const warnings = profileWarnings(draft);
  if (warnings.length) return { error: warnings.join(" ") };
  if (activation) {
    const rpc = activation.activated_at ? "publish_my_coach_profile" : "activate_coach_account";
    const path = data.photo_path;
    if (!path || !new RegExp(`^${profile.id}/[0-9a-f-]{36}\\.(jpg|jpeg|png|webp)$`).test(path)) {
      return { error: "Add your profile photo before submitting." };
    }
    const admin = createAdminClient();
    const name = path.slice(profile.id.length + 1);
    const { data: photos, error: photoError } = await admin.storage
      .from(PHOTO_BUCKET)
      .list(profile.id, { search: name });
    if (photoError || !photos?.some((photo) => photo.name === name)) {
      return { error: "We couldn't verify your profile photo. Upload it again before submitting." };
    }
    // Bind publication to the exact draft inspected above. Only this trusted
    // server path can invoke the publishing RPC for the signed-in Coach.
    const { error: publishError } = await admin.rpc(rpc, {
      target_coach_id: profile.id,
      expected_data: data.data,
      expected_photo_path: data.photo_path,
      validated_data: draft,
    });
    if (publishError)
      return {
        error:
          publishError.code === "P0001"
            ? `${publishError.message}.`
            : "We couldn't publish your profile. Please try again.",
      };
    revalidatePath("/profile/coach");
    revalidatePath("/coaches");
    revalidatePath(`/coaches/${profile.id}`);
    revalidatePath("/dashboard");
    revalidatePath("/", "layout");
    return { outcome: activation.activated_at ? "published" : "activated" };
  }
  const { error } = await supabase.rpc("submit_coach_profile");
  if (error)
    return {
      error:
        error.code === "P0001"
          ? `${error.message}.`
          : "We couldn't submit. Please try again.",
    };
  revalidatePath("/profile/coach");
  revalidatePath("/admin/coach-profiles");
  return { outcome: "submitted" };
}

export async function unpublishMyProfile(): Promise<{ error?: string }> {
  const { profile } = await requireCoachOnboarding();
  const supabase = await createClient();
  const { error } = await supabase.rpc("unpublish_coach_profile", {
    target_coach_id: profile.id,
  });
  if (error) return { error: "We couldn't take your profile down." };
  revalidatePath("/profile/coach");
  revalidatePath("/coaches");
  revalidatePath(`/coaches/${profile.id}`);
  return {};
}
