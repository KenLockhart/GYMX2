import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { isOwnedProfilePhotoPath, PROFILE_PHOTO_BUCKET } from "@/lib/profile-photo-shared";
import { loadOwnCredentials } from "@/lib/credentials-server";
import { loadCompletePages } from "@/lib/complete-pages";
import { profileCompletion, readDraft } from "@/lib/coach-draft";
import {
  calculateArmoryNetSalesCents,
  nutritionCredentialStep,
  nutritionWorkspaceReview,
  parseNutritionWorkspaceMetrics,
  professionalWorkspaceKind,
  type NutritionWorkspaceCapability,
} from "@/lib/nutritionist-workspace";
import type { WorkspaceActivity } from "@/components/workspace-dashboard-parts";
import type { WorkspaceContentItem } from "@/components/workspace-content-tabs";

type CapabilityRow = Pick<
  NutritionWorkspaceCapability,
  | "id"
  | "coach_id"
  | "capability"
  | "classification"
  | "status"
  | "jurisdiction_country"
  | "jurisdiction_region"
  | "credential_id"
  | "credential_revision"
  | "review_note"
  | "source"
  | "created_at"
>;

export async function loadNutritionistWorkspaceIdentity(role: string, coachId: string) {
  if (role !== "coach") return { nutritionProfile: false, nutritionistOnly: false, workspaceKind: "none" as const, reviewStatus: null, error: false };
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("coach_professional_capabilities")
      .select("id, coach_id, capability, classification, status, jurisdiction_country, jurisdiction_region, credential_id, credential_revision, review_note, source, created_at")
      .eq("coach_id", coachId);
    if (error || !data) return { nutritionProfile: false, nutritionistOnly: false, workspaceKind: "professional" as const, reviewStatus: null, error: true };
    const capabilities = data as unknown as CapabilityRow[];
    const workspaceKind = professionalWorkspaceKind(role, capabilities);
    const nutritionistOnly = workspaceKind === "nutritionist";
    const hasNutritionIntent = workspaceKind === "nutritionist" || workspaceKind === "joint";
    const credentials = hasNutritionIntent ? await loadOwnCredentials(coachId).catch(() => null) : null;
    const reviewStatus = hasNutritionIntent && credentials
      ? nutritionWorkspaceReview(capabilities, coachId, credentials).status
      : null;
    return {
      nutritionProfile: capabilities.some((item) => item.capability === "nutrition_education" &&
        (item.source === "nutrition_application" || item.source === "admin_role")),
      nutritionistOnly,
      workspaceKind,
      reviewStatus,
      error: false,
    };
  } catch {
    return { nutritionProfile: false, nutritionistOnly: false, workspaceKind: "professional" as const, reviewStatus: null, error: true };
  }
}

type ProgramRow = {
  id: string;
  title: string;
  description: string;
  published: boolean;
  price_cents: number | null;
  pricing_mode: "one_time" | "monthly" | null;
  updated_at: string;
  program_days: { count: number }[];
  program_enrollments: { count: number }[];
};
type DatedContentRow = { id: string; title: string; updated_at: string };
type EBookRow = { id: string; title: string; kind: string; visible_to_all: boolean; updated_at: string };

function asActivity(item: WorkspaceContentItem): WorkspaceActivity {
  return {
    id: `${item.kind}:${item.id}`,
    label: "Updated your",
    title: item.title,
    href: item.href,
    updatedAt: item.updatedAt,
  };
}

export async function loadNutritionistWorkspacePhoto(ownerId: string) {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("profile_photos")
      .select("photo_path")
      .eq("user_id", ownerId)
      .maybeSingle();
    if (error || !data || !isOwnedProfilePhotoPath(ownerId, data.photo_path)) return null;
    const { data: signed, error: signError } = await createAdminClient()
      .storage.from(PROFILE_PHOTO_BUCKET)
      .createSignedUrl(data.photo_path, 60 * 60);
    return signError ? null : (signed?.signedUrl ?? null);
  } catch {
    return null;
  }
}

export async function loadNutritionistWorkspaceDashboard(coachId: string) {
  const supabase = await createClient();
  const identity = await loadNutritionistWorkspaceIdentity("coach", coachId);
  if (!identity.nutritionistOnly) return null;

  const [capabilityResult, credentials, accountPhotoUrl, coachDraftResult, publicProfileResult, programsResult,
    draftProgramsResult, foodsResult, recipesResult, templatesResult, ebooksResult, metricsResult, payoutResult,
    draftAccessResult] = await Promise.all([
    supabase.from("coach_professional_capabilities")
      .select("id, coach_id, capability, classification, status, jurisdiction_country, jurisdiction_region, credential_id, credential_revision, review_note, source, created_at")
      .eq("coach_id", coachId).eq("capability", "nutrition_education").order("created_at", { ascending: false }),
    loadOwnCredentials(coachId).catch(() => []),
    loadNutritionistWorkspacePhoto(coachId),
    supabase.from("coach_profile_drafts").select("data, photo_path").eq("coach_id", coachId).maybeSingle(),
    supabase.from("coach_profiles_public").select("data, photo_path").eq("coach_id", coachId).maybeSingle(),
    supabase.from("programs")
      .select("id, title, description, published, price_cents, pricing_mode, updated_at, program_days(count), program_enrollments(count)", { count: "exact" })
      .eq("coach_id", coachId).order("updated_at", { ascending: false }).limit(50),
    supabase.from("programs").select("id", { count: "exact", head: true })
      .eq("coach_id", coachId).eq("published", false),
    supabase.from("nutrition_foods").select("id", { count: "exact", head: true }).eq("owner_id", coachId),
    supabase.from("nutrition_recipes").select("id, title, updated_at", { count: "exact" })
      .eq("owner_id", coachId).order("updated_at", { ascending: false }).limit(8),
    supabase.from("nutrition_meal_plans").select("id, title, updated_at, is_template", { count: "exact" })
      .eq("owner_id", coachId).eq("is_template", true).order("updated_at", { ascending: false }).limit(8),
    supabase.from("armory_items").select("id, title, kind, visible_to_all, updated_at", { count: "exact" })
      .eq("coach_id", coachId).eq("category", "ebook").order("updated_at", { ascending: false }).limit(8),
    supabase.rpc("nutritionist_workspace_metrics"),
    supabase.from("payout_accounts").select("charges_enabled, payouts_enabled").eq("coach_id", coachId).maybeSingle(),
    supabase.rpc("can_manage_private_nutrition_drafts"),
  ]);

  if (capabilityResult.error) return null;
  const capabilityRows = (capabilityResult.data ?? []) as unknown as CapabilityRow[];
  const review = nutritionWorkspaceReview(capabilityRows, coachId, credentials);
  const profileDraft = readDraft(coachDraftResult.data?.data);
  const photoUrl = accountPhotoUrl;
  const programs = (programsResult.data ?? []) as unknown as ProgramRow[];
  const recipes = (recipesResult.data ?? []) as unknown as DatedContentRow[];
  const templates = (templatesResult.data ?? []) as unknown as (DatedContentRow & { is_template: boolean })[];
  const ebooks = (ebooksResult.data ?? []) as unknown as EBookRow[];

  const content: WorkspaceContentItem[] = [
    ...programs.map((program) => ({
      id: program.id, kind: "program" as const, title: program.title,
      subtitle: `${program.program_days[0]?.count ?? 0} lessons`,
      privateDraft: !program.published,
      status: program.published ? "Published" : "Private draft",
      enrollments: program.program_enrollments[0]?.count ?? null,
      price: program.price_cents === null
        ? null
        : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(program.price_cents / 100),
      href: `/programs/${program.id}`, action: "Edit", updatedAt: program.updated_at,
    })),
    ...recipes.map((recipe) => ({
      id: recipe.id, kind: "recipe" as const, title: recipe.title,
      subtitle: "Recipe",
      privateDraft: true,
      status: "Private draft", href: `/nutrition-studio/recipes/${recipe.id}`,
      action: "Edit", updatedAt: recipe.updated_at,
    })),
    ...templates.map((template) => ({
      id: template.id, kind: "template" as const, title: template.title,
      subtitle: "Meal template",
      privateDraft: true,
      status: "Private template", href: `/nutrition-meal-plans/${template.id}`,
      action: "Open", updatedAt: template.updated_at,
    })),
    ...ebooks.map((ebook) => ({
      id: ebook.id, kind: "ebook" as const, title: ebook.title,
      subtitle: "Ebook",
      privateDraft: false,
      status: ebook.visible_to_all ? "Published" : "Members only",
      href: `/armory/${ebook.id}/edit`, action: "Edit", updatedAt: ebook.updated_at,
    })),
  ];
  const activities = content.map(asActivity)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 4);
  const metrics = parseNutritionWorkspaceMetrics(metricsResult.data);
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const armoryPurchases = await loadCompletePages(async (from, to) => {
    const result = await supabase.from("purchases")
      .select("id, amount_cents, fee_cents", { count: "exact" })
      .eq("seller_id", coachId)
      .is("refunded_at", null)
      .gte("created_at", monthStart)
      .order("id", { ascending: true })
      .range(from, to);
    return {
      data: result.data as unknown as Array<{ id: string; amount_cents: number; fee_cents: number }> | null,
      count: result.count,
      error: result.error,
    };
  }, (purchase) => purchase.id);
  const armoryNetSalesThisMonthCents = calculateArmoryNetSalesCents(
    armoryPurchases.rows,
    !armoryPurchases.error,
  );
  const payoutReady = payoutResult.error
    ? null
    : Boolean(payoutResult.data?.charges_enabled && payoutResult.data?.payouts_enabled);

  const recipeCount = recipesResult.error ? null : recipesResult.count ?? 0;
  const templateCount = templatesResult.error ? null : templatesResult.count ?? 0;
  const foodCount = foodsResult.error ? null : foodsResult.count ?? 0;
  const programCount = programsResult.error ? null : programsResult.count ?? 0;
  const ebookCount = ebooksResult.error ? null : ebooksResult.count ?? 0;
  const accountHasPhoto = Boolean(photoUrl);
  const publicSnapshot = publicProfileResult.data as { data: unknown; photo_path: string | null } | null;
  const publicProfileComplete = publicProfileResult.error || !publicSnapshot
    ? null
    : profileCompletion(readDraft(publicSnapshot.data), Boolean(publicSnapshot.photo_path)).percent;
  const publishedProfile = !publicProfileResult.error && Boolean(publicSnapshot);
  // A matching credential counts only once it has been sent for verification: one saved but
  // never sent can't be approved, and used to show this step as done.
  const credentialStep = nutritionCredentialStep(review.capability, credentials);
  const credentialsSubmitted = credentialStep === "sent";
  const credentialAction = credentialStep === "unsent"
    ? "Ask GYMX2 to verify"
    : credentialStep === "expired" || credentialStep === "rejected"
      ? "Update credential"
      : "Add credential";
  const approvalAction = review.status === "needs_info"
    ? "More information requested"
    : review.status === "rejected"
      ? "Not approved"
      : credentialsSubmitted ? "In review" : "Waiting for your credential";
  const bioAndPhotoComplete = Boolean(profileDraft.about.intro.trim()) && accountHasPhoto;
  const hasFirstProgramDraft = !draftProgramsResult.error && (draftProgramsResult.count ?? 0) > 0;

  return {
    review,
    photoUrl,
    coachId,
    canManagePrivateDrafts: !draftAccessResult.error && draftAccessResult.data === true,
    publishedProfile,
    publicProfileComplete,
    content,
    activities,
    metrics,
    armoryNetSalesThisMonthCents,
    payoutReady,
    counts: { foods: foodCount, recipes: recipeCount, templates: templateCount, programs: programCount, ebooks: ebookCount },
    setup: [
      { label: "Credentials submitted", complete: credentialsSubmitted, href: "/profile/coach?tab=credentials", action: credentialAction },
      { label: "Bio and photo added", complete: bioAndPhotoComplete, href: "/profile/coach", action: "Add bio and photo" },
      { label: "Stripe payouts connected", complete: payoutReady === true, href: "/armory/payouts", action: "Set up payouts" },
      { label: "Draft your first program", complete: hasFirstProgramDraft, href: "/programs/new", action: "Create draft" },
      { label: "Admin approval", complete: review.status === "approved", href: "/profile/coach?tab=credentials", action: approvalAction },
    ],
  };
}
