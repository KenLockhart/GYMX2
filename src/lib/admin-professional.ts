import { PROFESSIONAL_CLASSIFICATIONS, US_STATES } from "@/lib/credentials";
import type { AdminUser } from "@/lib/types";

export type ProfessionalCapabilityName = "fitness_training" | "nutrition_education";
export type ProfessionalCapabilityStatus =
  | "requested"
  | "approved"
  | "needs_info"
  | "rejected"
  | "revoked";

export type AdminProfessionalCapability = {
  coach_id: string;
  capability: ProfessionalCapabilityName;
  classification: (typeof PROFESSIONAL_CLASSIFICATIONS)[number]["value"];
  status: ProfessionalCapabilityStatus;
  jurisdiction_country: string | null;
  jurisdiction_region: string | null;
};

export type ProfessionalCapabilityRead = {
  status: "available" | "unavailable";
  byUser: Map<string, AdminProfessionalCapability[]>;
};

export type AdminProfessionalUser = AdminUser & {
  professionalCapabilityStatus: ProfessionalCapabilityRead["status"];
  professionalCapabilities: AdminProfessionalCapability[];
};

export type AdminRosterFilter =
  | "all"
  | "requests"
  | "member"
  | "coach"
  | "nutritionist"
  | "moderator"
  | "admin";

export const PROFESSIONAL_CAPABILITY_PAGE_SIZE = 500;

type CapabilityPage = {
  data: unknown[] | null;
  error: unknown | null;
  count: number | null;
};

type CapabilityPageReader = (from: number, to: number) => Promise<CapabilityPage>;

const CLASSIFICATION_VALUES = new Set(
  PROFESSIONAL_CLASSIFICATIONS.map((item) => item.value),
);

function parseCapability(value: unknown): AdminProfessionalCapability | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const validCapability =
    row.capability === "fitness_training" ||
    row.capability === "nutrition_education";
  const validStatus =
    row.status === "requested" ||
    row.status === "approved" ||
    row.status === "needs_info" ||
    row.status === "rejected" ||
    row.status === "revoked";
  const validClassification =
    typeof row.classification === "string" &&
    CLASSIFICATION_VALUES.has(row.classification as AdminProfessionalCapability["classification"]);
  const validPair =
    (row.capability === "fitness_training" && row.classification === "fitness_trainer") ||
    (row.capability === "nutrition_education" && row.classification !== "fitness_trainer");
  const validCountry = row.jurisdiction_country === null || typeof row.jurisdiction_country === "string";
  const validRegion = row.jurisdiction_region === null || typeof row.jurisdiction_region === "string";
  const validJurisdiction =
    row.capability === "fitness_training"
      ? row.jurisdiction_country === null && row.jurisdiction_region === "US"
      : row.jurisdiction_country === "US" &&
        typeof row.jurisdiction_region === "string" &&
        US_STATES.some((state) => state.value === row.jurisdiction_region);

  if (
    typeof row.coach_id !== "string" ||
    !validCapability ||
    !validStatus ||
    !validClassification ||
    !validPair ||
    !validCountry ||
    !validRegion ||
    !validJurisdiction
  ) {
    return null;
  }

  return {
    coach_id: row.coach_id,
    capability: row.capability as ProfessionalCapabilityName,
    classification: row.classification as AdminProfessionalCapability["classification"],
    status: row.status as ProfessionalCapabilityStatus,
    jurisdiction_country: row.jurisdiction_country as string | null,
    jurisdiction_region: row.jurisdiction_region as string | null,
  };
}

function unavailableCapabilities(): ProfessionalCapabilityRead {
  return { status: "unavailable", byUser: new Map() };
}

/** Reads every page and rejects partial, changing, malformed, or failed results as unknown. */
export async function readCompleteProfessionalCapabilities(
  readPage: CapabilityPageReader,
): Promise<ProfessionalCapabilityRead> {
  const rows: unknown[] = [];
  let expectedCount: number | null = null;

  for (let offset = 0; ; offset += PROFESSIONAL_CAPABILITY_PAGE_SIZE) {
    let page: CapabilityPage;
    try {
      page = await readPage(offset, offset + PROFESSIONAL_CAPABILITY_PAGE_SIZE - 1);
    } catch {
      return unavailableCapabilities();
    }

    if (
      page.error ||
      !Array.isArray(page.data) ||
      typeof page.count !== "number" ||
      !Number.isSafeInteger(page.count) ||
      page.count < 0
    ) {
      return unavailableCapabilities();
    }
    if (expectedCount === null) expectedCount = page.count;
    if (page.count !== expectedCount || page.data.length > PROFESSIONAL_CAPABILITY_PAGE_SIZE) {
      return unavailableCapabilities();
    }

    rows.push(...page.data);
    if (rows.length > expectedCount) return unavailableCapabilities();
    if (rows.length === expectedCount) break;
    if (page.data.length !== PROFESSIONAL_CAPABILITY_PAGE_SIZE) {
      return unavailableCapabilities();
    }
  }

  if (expectedCount === null || rows.length !== expectedCount) {
    return unavailableCapabilities();
  }

  const capabilities = rows.map(parseCapability);
  if (capabilities.some((item) => item === null)) return unavailableCapabilities();

  const byUser = new Map<string, AdminProfessionalCapability[]>();
  for (const capability of capabilities as AdminProfessionalCapability[]) {
    const userCapabilities = byUser.get(capability.coach_id) ?? [];
    userCapabilities.push(capability);
    byUser.set(capability.coach_id, userCapabilities);
  }

  return { status: "available", byUser };
}

export function getClassificationLabel(classification: string) {
  return (
    PROFESSIONAL_CLASSIFICATIONS.find((item) => item.value === classification)?.label ??
    classification
  );
}

function activeCapabilities(user: AdminProfessionalUser) {
  return user.professionalCapabilities.filter((capability) => capability.status !== "revoked");
}

export function getProfessionalRoleLabel(user: AdminProfessionalUser) {
  if (user.role !== "coach") {
    return { member: "Member", moderator: "Moderator", admin: "Admin" }[user.role];
  }
  if (user.professionalCapabilityStatus === "unavailable") return "Coach · Status unavailable";

  const capabilities = activeCapabilities(user);
  const labels = new Set<string>();
  if (capabilities.some((capability) => capability.capability === "fitness_training")) {
    labels.add("Coach");
  }
  for (const capability of capabilities) {
    if (capability.capability === "nutrition_education") {
      labels.add(getClassificationLabel(capability.classification));
    }
  }
  if (labels.size === 0) return "Coach · Unclassified";
  return [...labels].join(" + ");
}

export function getCapabilityChipLabel(capability: AdminProfessionalCapability) {
  const classification =
    capability.capability === "fitness_training"
      ? "Fitness trainer"
      : getClassificationLabel(capability.classification);
  const region =
    capability.capability === "nutrition_education" && capability.jurisdiction_region
      ? ` · ${capability.jurisdiction_region}`
      : "";
  const status = capability.status === "needs_info"
    ? "Needs info"
    : capability.status[0].toUpperCase() + capability.status.slice(1);
  return `${classification} · ${status}${region}`;
}

export function getRoleFormSelection(user: AdminProfessionalUser) {
  if (user.role !== "coach") {
    return user.coach_requested
      ? user.requested_professional_classification
      : "fitness_trainer";
  }
  if (user.professionalCapabilityStatus === "unavailable") return "keep";

  const classifications = new Set(
    user.professionalCapabilities
      .filter(
        (capability) =>
          capability.status === "requested" ||
          capability.status === "approved" ||
          capability.status === "needs_info",
      )
      .map((capability) => capability.classification),
  );
  return classifications.size === 1 ? [...classifications][0] : "keep";
}

export function getKeepCapabilitiesLabel(user: AdminProfessionalUser) {
  if (user.professionalCapabilityStatus === "unavailable") {
    return "Keep current capabilities (status unavailable)";
  }
  const active = activeCapabilities(user);
  const classifications = new Set(active.map((capability) => capability.classification));
  const hasFitness = active.some((capability) => capability.capability === "fitness_training");
  const hasNutrition = active.some((capability) => capability.capability === "nutrition_education");
  if (hasFitness && hasNutrition) {
    return `Coach + ${[...classifications]
      .filter((classification) => classification !== "fitness_trainer")
      .map(getClassificationLabel)
      .join(" + ")} — keep current`;
  }
  if (classifications.size > 1) {
    return `Keep current capabilities (${[...classifications].map(getClassificationLabel).join(" + ")})`;
  }
  return "Keep current capabilities";
}

export function matchesProfessionalFilter(
  user: AdminProfessionalUser,
  filter: "coach" | "nutritionist",
) {
  if (user.role !== "coach" || user.professionalCapabilityStatus === "unavailable") {
    return false;
  }
  if (filter === "nutritionist") {
    return user.professionalCapabilities.some(
      (capability) => capability.capability === "nutrition_education",
    );
  }
  return (
    user.professionalCapabilities.length === 0 ||
    user.professionalCapabilities.some(
      (capability) => capability.capability === "fitness_training",
    )
  );
}

export function getProfessionalFilterCounts(users: AdminProfessionalUser[]) {
  if (users.some((user) => user.professionalCapabilityStatus === "unavailable")) {
    return { coach: null, nutritionist: null };
  }
  return {
    coach: users.filter((user) => matchesProfessionalFilter(user, "coach")).length,
    nutritionist: users.filter((user) => matchesProfessionalFilter(user, "nutritionist")).length,
  };
}

export function matchesAdminRosterFilter(
  user: AdminProfessionalUser,
  filter: AdminRosterFilter,
) {
  if (filter === "all") return true;
  if (filter === "requests") return user.coach_requested && user.role === "member";
  if (filter === "coach" || filter === "nutritionist") {
    return matchesProfessionalFilter(user, filter);
  }
  return user.role === filter;
}

export function getProfessionalCapabilityKey(user: AdminProfessionalUser) {
  const capabilities = user.professionalCapabilities
    .map(
      (capability) =>
        `${capability.capability}:${capability.classification}:${capability.status}:${capability.jurisdiction_region ?? ""}`,
    )
    .sort()
    .join("|");
  return [
    user.role,
    user.professionalCapabilityStatus,
    user.coach_requested,
    user.requested_professional_classification,
    user.requested_professional_region ?? "",
    capabilities,
  ].join(":");
}
