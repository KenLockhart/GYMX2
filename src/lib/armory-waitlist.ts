import { z } from "zod";

export const ARMORY_WAITLIST_ITEM_IDS = [
  "c40fc99b-48b9-4cce-8541-4cc253195a7b",
  "380965b4-ad9f-46c9-a93a-5f73ac3638e7",
] as const;

export const ARMORY_WAITLIST_SUCCESS =
  "Thank you, We will notify you once this item is available.";

export function isArmoryWaitlistItemId(value: unknown): value is (typeof ARMORY_WAITLIST_ITEM_IDS)[number] {
  return typeof value === "string" &&
    ARMORY_WAITLIST_ITEM_IDS.some((itemId) => itemId === value.toLowerCase());
}

const waitlistSubmissionSchema = z.object({
  name: z.string().max(500).transform((value) => value.trim().replace(/\s+/g, " "))
    .pipe(z.string().min(1).max(100)),
  email: z.string().max(500).trim().toLowerCase().pipe(z.email().max(254)),
  phone: z.string().max(64).trim().regex(/^\+?[0-9().\s-]+$/).transform((value) => {
    const digits = value.replace(/\D/g, "");
    return value.startsWith("+") ? `+${digits}` : digits;
  }).pipe(z.string().regex(/^\+?[1-9][0-9]{6,14}$/)),
});

export type ArmoryWaitlistSubmission = z.infer<typeof waitlistSubmissionSchema>;

export function parseArmoryWaitlistSubmission(value: {
  name: unknown;
  email: unknown;
  phone: unknown;
}) {
  return waitlistSubmissionSchema.safeParse(value);
}

