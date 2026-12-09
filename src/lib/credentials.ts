// Coach credentials: the kinds, form validation and how statuses show. Shared by server and browser.
import { z } from "zod";

export const CREDENTIAL_KINDS = [
  { value: "certification", label: "Certification" },
  { value: "cpr_aed", label: "CPR/AED" },
  { value: "education", label: "Education" },
  { value: "license", label: "Professional license" },
  { value: "insurance", label: "Liability insurance" },
  { value: "continuing_ed", label: "Continuing education" },
] as const;
export type CredentialKind = (typeof CREDENTIAL_KINDS)[number]["value"];

export const PROFESSIONAL_CLASSIFICATIONS = [
  { value: "fitness_trainer", label: "Fitness trainer" },
  { value: "nutritionist", label: "Nutritionist" },
  { value: "certified_nutrition_coach", label: "Certified nutrition coach" },
  { value: "registered_dietitian", label: "Registered dietitian (RD/RDN)" },
  {
    value: "licensed_dietitian_nutritionist",
    label: "Licensed dietitian/nutrition professional",
  },
  { value: "sports_nutrition", label: "Sports nutrition professional" },
] as const;
export type ProfessionalClassification =
  (typeof PROFESSIONAL_CLASSIFICATIONS)[number]["value"];
export const NUTRITION_CLASSIFICATIONS = PROFESSIONAL_CLASSIFICATIONS.filter(
  (item) => item.value !== "fitness_trainer",
);

export const US_STATES = [
  { value: "AL", label: "Alabama" }, { value: "AK", label: "Alaska" },
  { value: "AZ", label: "Arizona" }, { value: "AR", label: "Arkansas" },
  { value: "CA", label: "California" }, { value: "CO", label: "Colorado" },
  { value: "CT", label: "Connecticut" }, { value: "DE", label: "Delaware" },
  { value: "FL", label: "Florida" }, { value: "GA", label: "Georgia" },
  { value: "HI", label: "Hawaii" }, { value: "ID", label: "Idaho" },
  { value: "IL", label: "Illinois" }, { value: "IN", label: "Indiana" },
  { value: "IA", label: "Iowa" }, { value: "KS", label: "Kansas" },
  { value: "KY", label: "Kentucky" }, { value: "LA", label: "Louisiana" },
  { value: "ME", label: "Maine" }, { value: "MD", label: "Maryland" },
  { value: "MA", label: "Massachusetts" }, { value: "MI", label: "Michigan" },
  { value: "MN", label: "Minnesota" }, { value: "MS", label: "Mississippi" },
  { value: "MO", label: "Missouri" }, { value: "MT", label: "Montana" },
  { value: "NE", label: "Nebraska" }, { value: "NV", label: "Nevada" },
  { value: "NH", label: "New Hampshire" }, { value: "NJ", label: "New Jersey" },
  { value: "NM", label: "New Mexico" }, { value: "NY", label: "New York" },
  { value: "NC", label: "North Carolina" }, { value: "ND", label: "North Dakota" },
  { value: "OH", label: "Ohio" }, { value: "OK", label: "Oklahoma" },
  { value: "OR", label: "Oregon" }, { value: "PA", label: "Pennsylvania" },
  { value: "RI", label: "Rhode Island" }, { value: "SC", label: "South Carolina" },
  { value: "SD", label: "South Dakota" }, { value: "TN", label: "Tennessee" },
  { value: "TX", label: "Texas" }, { value: "UT", label: "Utah" },
  { value: "VT", label: "Vermont" }, { value: "VA", label: "Virginia" },
  { value: "WA", label: "Washington" }, { value: "WV", label: "West Virginia" },
  { value: "WI", label: "Wisconsin" }, { value: "WY", label: "Wyoming" },
  { value: "DC", label: "District of Columbia" },
] as const;

// Suggestions only: coaches can type any legitimate organization.
export const KNOWN_ORGANIZATIONS = [
  "NASM",
  "ACE",
  "ACSM",
  "NSCA",
  "ISSA",
  "NCCPT",
  "NESTA",
  "Precision Nutrition",
  "American Red Cross",
  "American Heart Association",
] as const;

// One review status per credential (spec: Not submitted, Pending verification, Approved, Rejected,
// Additional information required, Revoked; Expired is worked out from the expiry date).
export type CredentialRowStatus =
  | "unverified"
  | "pending"
  | "verified"
  | "rejected"
  | "info_requested"
  | "revoked";
export type DisplayStatus =
  | "verified"
  | "pending"
  | "unverified"
  | "expired"
  | "info_requested"
  | "revoked";

export const DISPLAY_LABEL: Record<DisplayStatus, string> = {
  verified: "Approved",
  pending: "Pending verification",
  unverified: "Not submitted",
  expired: "Expired",
  info_requested: "Additional information required",
  revoked: "Revoked",
};

// Statuses a Coach can send (again) for review once a document is attached.
export function canRequestReview(status: CredentialRowStatus) {
  return status === "unverified" || status === "rejected" || status === "info_requested" || status === "revoked";
}

// Only approved, unexpired credentials are ever shown to members.
export function isPubliclyVisibleCredential(
  status: CredentialRowStatus,
  expiresOn: string | null,
  today = new Date().toISOString().slice(0, 10),
) {
  return status === "verified" && !(expiresOn && expiresOn < today);
}

const optionalDate = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a full date")
  .nullable()
  .or(z.literal("").transform(() => null));

export const credentialInputSchema = z
  .object({
    kind: z.enum(
      CREDENTIAL_KINDS.map((k) => k.value) as [
        CredentialKind,
        ...CredentialKind[],
      ],
    ),
    organization: z.string().trim().min(1, "Add the organization").max(100),
    title: z.string().trim().min(1, "Add the credential name").max(120),
    credentialNumber: z.string().trim().max(80).default(""),
    issuedOn: optionalDate.default(null),
    expiresOn: optionalDate.default(null),
    professionalClassification: z.enum(
      PROFESSIONAL_CLASSIFICATIONS.map((item) => item.value) as [
        ProfessionalClassification,
        ...ProfessionalClassification[],
      ],
    ).default("fitness_trainer"),
    jurisdictionCountry: z.literal("US").default("US"),
    jurisdictionRegion: z.string().trim().default(""),
  })
  .refine((c) => !c.issuedOn || !c.expiresOn || c.expiresOn >= c.issuedOn, {
    message: "The expiry date is before the issue date",
    path: ["expiresOn"],
  })
  .refine(
    (c) =>
      c.professionalClassification === "fitness_trainer" ||
      US_STATES.some((state) => state.value === c.jurisdictionRegion),
    { message: "Choose the US state where this qualification applies", path: ["jurisdictionRegion"] },
  );
export type CredentialInput = z.infer<typeof credentialInputSchema>;

// Renewing a credential: new dates for the same certificate. Changing a date sends it back to
// "Not submitted" (the database does that), so the Coach asks GYMX2 to check the new one.
export const credentialRenewalSchema = z
  .object({
    issuedOn: optionalDate.default(null),
    expiresOn: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Add the new expiry date"),
  })
  .refine((c) => !c.issuedOn || c.expiresOn >= c.issuedOn, {
    message: "The expiry date is before the issue date",
    path: ["expiresOn"],
  });

export type NutritionCapabilityProof = {
  coachId: string;
  classification: string;
  status: string;
  jurisdictionCountry: string | null;
  jurisdictionRegion: string;
  credentialId: string | null;
  credentialRevision: number | null;
};

export type NutritionCredentialProof = {
  id: string;
  coachId: string;
  professionalClassification: string;
  jurisdictionCountry: string;
  jurisdictionRegion: string | null;
  authorizationRevision: number;
  status: CredentialRowStatus;
  expiresOn: string | null;
};

// Match the same credential, qualification and state binding used by the database capability
// verifier. A generally verified credential is not sufficient nutrition authorization.
export function isCurrentNutritionCapability(
  capability: NutritionCapabilityProof,
  credential: NutritionCredentialProof | undefined,
  today = new Date().toISOString().slice(0, 10),
) {
  return Boolean(
    capability.status === "approved" &&
      capability.jurisdictionCountry === "US" &&
      US_STATES.some((state) => state.value === capability.jurisdictionRegion) &&
      capability.credentialId &&
      capability.credentialRevision &&
      credential &&
      credential.id === capability.credentialId &&
      credential.coachId === capability.coachId &&
      credential.professionalClassification === capability.classification &&
      credential.jurisdictionCountry === capability.jurisdictionCountry &&
      credential.jurisdictionRegion === capability.jurisdictionRegion &&
      credential.authorizationRevision === capability.credentialRevision &&
      credential.status === "verified" &&
      (!credential.expiresOn || credential.expiresOn >= today),
  );
}

// What a credential shows as today: an expired one is never "verified".
export function displayStatus(
  status: CredentialRowStatus,
  expiresOn: string | null,
  today = new Date().toISOString().slice(0, 10),
): DisplayStatus | null {
  if (status === "rejected") return null;
  if (status !== "revoked" && expiresOn && expiresOn < today) return "expired";
  return status;
}

// The badge under a coach's name: verified when at least one current certification or license is
// verified; pending while one is being checked; otherwise unverified.
export function overallVerification(
  items: { kind: string; status: DisplayStatus }[],
): "verified" | "pending" | "unverified" {
  const core = items.filter(
    (c) => c.kind === "certification" || c.kind === "license",
  );
  if (core.some((c) => c.status === "verified")) return "verified";
  if (items.some((c) => c.status === "pending")) return "pending";
  return "unverified";
}

export function kindLabel(kind: string) {
  return CREDENTIAL_KINDS.find((k) => k.value === kind)?.label ?? "Credential";
}

/** The professional credential an Admin is comparing against a nutrition education application. */
export type CredentialForApplication = {
  status: CredentialRowStatus;
  professionalClassification: string;
  jurisdictionRegion: string | null;
  expiresOn: string | null;
  hasDocument: boolean;
};

function classificationLabel(value: string) {
  return PROFESSIONAL_CLASSIFICATIONS.find((item) => item.value === value)?.label ?? value;
}

/**
 * Why a credential can't be used to approve a nutrition education application. An empty list
 * means it matches: verified, current, and the exact qualification and state applied for.
 */
export function credentialMismatchReasons(
  credential: CredentialForApplication,
  application: { classification: string; jurisdictionRegion: string },
  today: string,
): string[] {
  const reasons: string[] = [];
  if (credential.professionalClassification !== application.classification) {
    reasons.push(
      `Qualification is "${classificationLabel(credential.professionalClassification)}"; this application needs "${classificationLabel(application.classification)}".`,
    );
  }
  if (credential.jurisdictionRegion !== application.jurisdictionRegion) {
    reasons.push(
      credential.jurisdictionRegion
        ? `State is ${credential.jurisdictionRegion}; this application needs ${application.jurisdictionRegion}.`
        : `No state is set; this application needs ${application.jurisdictionRegion}.`,
    );
  }
  if (credential.expiresOn && credential.expiresOn < today) {
    reasons.push(`Expired on ${credential.expiresOn}.`);
  }
  if (credential.status === "unverified") {
    reasons.push(
      credential.hasDocument
        ? "Not sent for verification yet. The professional needs to press Ask GYMX2 to verify."
        : "Not sent for verification yet, and no document is attached.",
    );
  } else if (credential.status === "pending") {
    reasons.push("Waiting for your verification in the credentials queue above.");
  } else if (credential.status === "rejected") {
    reasons.push("Rejected. The professional needs to update it and ask again.");
  }
  return reasons;
}
