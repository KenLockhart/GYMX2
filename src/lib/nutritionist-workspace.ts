import { isCurrentNutritionCapability } from "@/lib/credentials";
import type { OwnCredential } from "@/lib/credentials-server";

export type NutritionCapabilityStatus =
  | "requested"
  | "needs_info"
  | "approved"
  | "rejected"
  | "revoked";

export type NutritionWorkspaceCapability = {
  id: string;
  coach_id: string;
  capability: "fitness_training" | "nutrition_education";
  classification: string;
  status: NutritionCapabilityStatus;
  jurisdiction_country: string | null;
  jurisdiction_region: string;
  credential_id: string | null;
  credential_revision: number | null;
  review_note: string;
  source: string;
  created_at: string;
};

export type NutritionWorkspaceStatus =
  | "pending"
  | "needs_info"
  | "rejected"
  | "suspended"
  | "authorization_unavailable"
  | "approved";

export type NutritionWorkspaceReview = {
  status: NutritionWorkspaceStatus;
  capability: NutritionWorkspaceCapability | null;
  current: boolean;
  credentialOutOfDate: boolean;
  additionalPendingApplications: number;
};

export type ArmoryNetPurchase = {
  amount_cents: number;
  fee_cents: number;
};

export function calculateArmoryNetSalesCents(
  purchases: readonly ArmoryNetPurchase[],
  complete: boolean,
): number | null {
  if (!complete) return null;
  let total = 0;
  for (const purchase of purchases) {
    if (!Number.isSafeInteger(purchase.amount_cents) || purchase.amount_cents < 0 ||
        !Number.isSafeInteger(purchase.fee_cents) || purchase.fee_cents < 0) return null;
    total += Math.max(0, purchase.amount_cents - purchase.fee_cents);
    if (!Number.isSafeInteger(total)) return null;
  }
  return total;
}

export type ProfessionalWorkspaceKind = "nutritionist" | "coach" | "joint" | "professional" | "none";

export function professionalWorkspaceKind(
  role: string,
  capabilities: readonly Pick<NutritionWorkspaceCapability, "capability" | "source">[],
): ProfessionalWorkspaceKind {
  if (role !== "coach") return "none";
  const hasNutritionIntent = capabilities.some(isRecognizedNutritionIntent);
  const hasFitnessIntent = capabilities.some(
    (capability) => capability.capability === "fitness_training",
  );
  if (hasFitnessIntent && hasNutritionIntent) return "joint";
  if (hasFitnessIntent) return "coach";
  if (hasNutritionIntent) return "nutritionist";
  return "professional";
}

function isRecognizedNutritionIntent(
  capability: Pick<NutritionWorkspaceCapability, "capability" | "source">,
) {
  return capability.capability === "nutrition_education" &&
    (capability.source === "nutrition_application" || capability.source === "admin_role");
}

// A Nutritionist workspace is an explicit nutrition application with no fitness capability
// intent row. An inactive, revoked, or suspended trainer still has fitness role intent, so it
// never qualifies for the Nutritionist-only route.
export function isNutritionistOnlyWorkspace(
  role: string,
  capabilities: readonly Pick<NutritionWorkspaceCapability, "capability" | "source">[],
) {
  return professionalWorkspaceKind(role, capabilities) === "nutritionist";
}

export function nutritionWorkspaceReview(
  capabilities: readonly NutritionWorkspaceCapability[],
  coachId: string,
  credentials: readonly OwnCredential[],
  today = new Date().toISOString().slice(0, 10),
): NutritionWorkspaceReview {
  const applications = capabilities
    .filter(isRecognizedNutritionIntent)
    .sort((left, right) =>
      right.created_at.localeCompare(left.created_at) || right.id.localeCompare(left.id),
    );
  const currentApproval = applications.find((candidate) => {
    if (candidate.status !== "approved") return false;
    const credential = candidate.credential_id
      ? credentials.find((item) => item.id === candidate.credential_id)
      : undefined;
    return isCurrentNutritionCapability(
      {
        coachId: candidate.coach_id,
        classification: candidate.classification,
        status: candidate.status,
        jurisdictionCountry: candidate.jurisdiction_country,
        jurisdictionRegion: candidate.jurisdiction_region,
        credentialId: candidate.credential_id,
        credentialRevision: candidate.credential_revision,
      },
      credential && {
        id: credential.id,
        coachId,
        professionalClassification: credential.professionalClassification,
        jurisdictionCountry: credential.jurisdictionCountry,
        jurisdictionRegion: credential.jurisdictionRegion,
        authorizationRevision: credential.authorizationRevision,
        status: credential.status,
        expiresOn: credential.expiresOn,
      },
      today,
    );
  });
  const capability = currentApproval ?? applications[0] ?? null;
  const additionalPendingApplications = applications.filter(
    (candidate) => candidate.id !== capability?.id &&
      (candidate.status === "requested" || candidate.status === "needs_info"),
  ).length;
  if (!capability) {
    return {
      status: "pending",
      capability: null,
      current: false,
      credentialOutOfDate: false,
      additionalPendingApplications,
    };
  }

  const credential = capability.credential_id
    ? credentials.find((item) => item.id === capability.credential_id)
    : undefined;
  const current = isCurrentNutritionCapability(
    {
      coachId: capability.coach_id,
      classification: capability.classification,
      status: capability.status,
      jurisdictionCountry: capability.jurisdiction_country,
      jurisdictionRegion: capability.jurisdiction_region,
      credentialId: capability.credential_id,
      credentialRevision: capability.credential_revision,
    },
    credential && {
      id: credential.id,
      coachId,
      professionalClassification: credential.professionalClassification,
      jurisdictionCountry: credential.jurisdictionCountry,
      jurisdictionRegion: credential.jurisdictionRegion,
      authorizationRevision: credential.authorizationRevision,
      status: credential.status,
      expiresOn: credential.expiresOn,
    },
    today,
  );

  if (current) {
    return {
      status: "approved",
      capability,
      current: true,
      credentialOutOfDate: false,
      additionalPendingApplications,
    };
  }
  if (capability.status === "revoked") {
    return { status: "suspended", capability, current: false, credentialOutOfDate: false, additionalPendingApplications };
  }
  if (capability.status === "needs_info") {
    return { status: "needs_info", capability, current: false, credentialOutOfDate: false, additionalPendingApplications };
  }
  if (capability.status === "rejected") {
    return { status: "rejected", capability, current: false, credentialOutOfDate: false, additionalPendingApplications };
  }
  if (capability.status === "approved") {
    return {
      status: "authorization_unavailable",
      capability,
      current: false,
      credentialOutOfDate: true,
      additionalPendingApplications,
    };
  }
  return {
    status: "pending",
    capability,
    current: false,
    credentialOutOfDate: false,
    additionalPendingApplications,
  };
}

type CredentialForStep = Pick<
  OwnCredential,
  "professionalClassification" | "jurisdictionCountry" | "jurisdictionRegion" | "status" | "expiresOn"
>;

// Where the Nutritionist's matching credential stands for the application GYMX2 is reviewing.
// "unsent" means it matches but was never sent for verification, so no Admin can approve it yet.
export type NutritionCredentialStep = "no_application" | "missing" | "unsent" | "rejected" | "expired" | "sent";

export function nutritionCredentialStep(
  application: Pick<NutritionWorkspaceCapability, "classification" | "jurisdiction_region"> | null,
  credentials: readonly CredentialForStep[],
  today = new Date().toISOString().slice(0, 10),
): NutritionCredentialStep {
  if (!application) return "no_application";
  const matching = credentials.filter((credential) =>
    credential.professionalClassification === application.classification &&
    credential.jurisdictionCountry === "US" &&
    credential.jurisdictionRegion === application.jurisdiction_region,
  );
  if (matching.length === 0) return "missing";
  const current = matching.filter((credential) => !credential.expiresOn || credential.expiresOn >= today);
  if (current.length === 0) return "expired";
  if (current.some((credential) => credential.status === "pending" || credential.status === "verified")) return "sent";
  if (current.some((credential) => credential.status === "unverified")) return "unsent";
  return "rejected";
}

export function parseNutritionWorkspaceMetrics(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const metrics = value as Record<string, unknown>;
  const activeProgramEnrollments = metrics.active_program_enrollments;
  const followers = metrics.followers;
  if (
    typeof activeProgramEnrollments !== "number" ||
    !Number.isSafeInteger(activeProgramEnrollments) ||
    activeProgramEnrollments < 0 ||
    typeof followers !== "number" ||
    !Number.isSafeInteger(followers) ||
    followers < 0
  )
    return null;
  return {
    activeProgramEnrollments,
    followers,
  };
}
