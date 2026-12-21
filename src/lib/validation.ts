import { VIDEO_CATEGORIES } from "./video-library";
import { PROFESSIONAL_CLASSIFICATIONS, US_STATES } from "./credentials";
import { ARMORY_AUDIENCE_VALUES, ARMORY_CATEGORY_VALUES } from "./armory";
import { isNutritionSignupType, SIGNUP_ACCOUNT_TYPES } from "./signup";
import { z } from "zod";

const email = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email("Enter a valid email address."));
const password = z
  .string()
  .min(8, "Use at least 8 characters for your password.")
  .max(72, "Use 72 characters or fewer for your password.");
const displayName = z
  .string()
  .trim()
  .min(1, "Enter your name.")
  .max(80, "Use 80 characters or fewer for your name.");

function isHttpsUrl(value: string) {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

const socialLink = (label: string) =>
  z
    .string()
    .trim()
    .max(300, `The ${label} link is too long.`)
    .refine((value) => value === "" || isHttpsUrl(value), {
      error: `The ${label} link must be a full address starting with https://`,
    })
    .transform((value) => (value === "" ? null : value));

export const signInSchema = z.object({
  email,
  password: z.string().min(1, "Enter your password."),
});

const signupRegion = z
  .union([
    z.literal(""),
    z.string().trim().toUpperCase().pipe(
      z.enum(US_STATES.map((state) => state.value) as [string, ...string[]], {
        error: "Choose a valid US state.",
      }),
    ),
  ])
  .transform((value) => value || null);

export const signUpSchema = z
  .object({
    display_name: displayName,
    email,
    password,
    account_type: z.enum(SIGNUP_ACCOUNT_TYPES, {
      error: "Choose how you would like to use GYMX2.",
    }).optional(),
    requested_professional_region: signupRegion.optional(),
    // Older signup forms only sent this checkbox. Keep those requests working.
    coach_requested: z.boolean().optional().default(false),
  })
  .transform(({ account_type, coach_requested, ...values }) => {
    const selectedAccountType = account_type ?? (coach_requested ? "coach" : "member");
    return {
      ...values,
      account_type: selectedAccountType,
      coach_requested: selectedAccountType !== "member",
      requested_professional_region: isNutritionSignupType(selectedAccountType)
        ? values.requested_professional_region ?? null
        : null,
    };
  })
  .refine(
    (value) =>
      !isNutritionSignupType(value.account_type) ||
      Boolean(value.requested_professional_region),
    {
      message: "Choose the US state where you expect to practice.",
      path: ["requested_professional_region"],
    },
  );

export const emailSchema = z.object({ email });

export const newPasswordSchema = z.object({ password });

export const profileSchema = z.object({
  display_name: displayName,
  bio: z
    .string()
    .trim()
    .max(1000, "Use 1,000 characters or fewer for your bio."),
  coach_requested: z.boolean(),
  requested_professional_classification: z.enum(
    PROFESSIONAL_CLASSIFICATIONS.map((item) => item.value) as [
      (typeof PROFESSIONAL_CLASSIFICATIONS)[number]["value"],
      ...(typeof PROFESSIONAL_CLASSIFICATIONS)[number]["value"][],
    ],
  ),
  requested_professional_region: z.union([
    z.literal(""),
    z.enum(US_STATES.map((state) => state.value) as [string, ...string[]]),
  ]).transform((value) => value || null),
  instagram_url: socialLink("Instagram"),
  tiktok_url: socialLink("TikTok"),
  youtube_url: socialLink("YouTube"),
  x_url: socialLink("X"),
  website_url: socialLink("website"),
  email_updates: z.boolean(),
}).refine(
  (value) =>
    value.requested_professional_classification === "fitness_trainer" ||
    Boolean(value.requested_professional_region),
  {
    message: "Choose the US state where you expect to practice.",
    path: ["requested_professional_region"],
  },
);

export const setRoleSchema = z.object({
  user_id: z.uuid(),
  role: z.enum(["member", "coach", "moderator", "admin"]),
  professional_classification: z.enum([
    "keep",
    ...PROFESSIONAL_CLASSIFICATIONS.map((item) => item.value),
  ]),
});

export const emailLinkTypeSchema = z.enum(["email", "recovery", "email_change"]);

const taskOrVideoTitle = z
  .string()
  .trim()
  .min(1, "Enter a title.")
  .max(120, "Use 120 characters or fewer for the title.");
const isoDate = z.iso.date("Choose a valid date.");

export const videoSchema = z.object({
  title: taskOrVideoTitle,
  description: z
    .string()
    .trim()
    .max(2000, "Use 2,000 characters or fewer for the description."),
  category: z.enum(VIDEO_CATEGORIES).catch("Other"),
  visibility: z.enum(["members", "private"]).catch("members"),
});

export const taskSchema = z.object({
  video_id: z.uuid("Choose a video."),
  title: taskOrVideoTitle,
  instructions: z
    .string()
    .trim()
    .max(2000, "Use 2,000 characters or fewer for the instructions."),
  due_on: z.union([z.literal("").transform(() => null), isoDate]),
  member_ids: z.array(z.uuid()).min(1, "Choose at least one member.").max(200),
  pillar: z.enum(["mind", "body", "spirit"], {
    error: "Choose Mind, Body or Spirit.",
  }),
});

export const memoSchema = z.object({
  id: z.union([z.literal("").transform(() => null), z.uuid()]),
  memo_date: isoDate,
  body: z
    .string()
    .trim()
    .min(1, "Write a note first.")
    .max(5000, "Use 5,000 characters or fewer."),
  shared_with_coaches: z.boolean(),
});

export const idSchema = z.uuid();

// Only same-site paths are allowed, so a crafted link can't send someone to another site after login.
export function safeRedirectPath(path: unknown, fallback = "/dashboard") {
  if (typeof path !== "string" || !path.startsWith("/")) return fallback;
  if (path.startsWith("//") || path.includes("\\")) return fallback;
  return path;
}

const optionalHttpsUrl = z
  .string()
  .trim()
  .max(500, "The meeting link is too long.")
  .refine((value) => value === "" || isHttpsUrl(value), {
    error: "The meeting link must be a full address starting with https://",
  });

const MAX_SESSION_MS = 24 * 60 * 60 * 1000;

// Times arrive as full ISO moments. The browser turns the coach's local date and time into one before sending.
export const sessionSchema = z
  .object({
    id: z.union([z.literal("").transform(() => null), z.uuid()]),
    title: taskOrVideoTitle,
    notes: z
      .string()
      .trim()
      .max(2000, "Use 2,000 characters or fewer for the notes."),
    location: z
      .string()
      .trim()
      .max(200, "Use 200 characters or fewer for the location."),
    meeting_url: optionalHttpsUrl,
    starts_at: z.iso.datetime({
      offset: true,
      error: "Choose a date and start time.",
    }),
    ends_at: z.iso.datetime({ offset: true, error: "Choose an end time." }),
    member_ids: z
      .array(z.uuid())
      .min(1, "Invite at least one member.")
      .max(25, "A session can invite at most 25 members."),
  })
  .refine((value) => Date.parse(value.ends_at) > Date.parse(value.starts_at), {
    error: "The session must end after it starts.",
  })
  .refine(
    (value) =>
      Date.parse(value.ends_at) - Date.parse(value.starts_at) <= MAX_SESSION_MS,
    {
      error: "A session can last up to 24 hours.",
    },
  );

export const sessionResponseSchema = z.object({
  session_id: z.uuid(),
  response: z.enum(["going", "not_going"]),
});

export const messageSchema = z.object({
  other_user_id: z.uuid("Choose who to message."),
  body: z
    .string()
    .trim()
    .min(1, "Write a message first.")
    .max(4000, "Use 4,000 characters or fewer."),
});

// With photos attached, the text is optional.
export const messageWithPhotosSchema = z.object({
  other_user_id: z.uuid("Choose who to message."),
  body: z.string().trim().max(4000, "Use 4,000 characters or fewer."),
});

const armoryTitle = z
  .string()
  .trim()
  .min(1, "Enter a title.")
  .max(120, "Use 120 characters or fewer for the title.");
const armoryDescription = z
  .string()
  .trim()
  .max(4000, "Use 4,000 characters or fewer for the description.");
const armoryCategory = z.enum(ARMORY_CATEGORY_VALUES, {
  error: "Choose a category.",
});
const armoryAudience = z.enum(ARMORY_AUDIENCE_VALUES, {
  error: "Choose who can access this item.",
});
const blankToNull = z.literal("").transform(() => null);
const optionalDeliveryWeeks = z.union([
  blankToNull,
  z.null(),
  z.coerce.number().int().min(1).max(52),
]);
// Stored paths look like "<owner id>/<random>-<name>". The owner part is checked again by the database.
const storagePath = z
  .string()
  .regex(
    /^[0-9a-f-]{36}\/[\w.-]{1,200}$/,
    "That upload didn't work. Please try again.",
  );

export const armoryItemSchema = z
  .discriminatedUnion("kind", [
    z.object({
      kind: z.literal("link"),
      id: z.union([blankToNull, z.uuid()]),
      category: armoryCategory,
      required_membership_tier: armoryAudience,
      title: armoryTitle,
      description: armoryDescription,
      price_cents: z.number().int().min(0).max(10_000_000).nullable(),
      buy_url: z
        .string()
        .trim()
        .max(1000, "The link is too long.")
        .refine((value) => isHttpsUrl(value), {
          error: "Add the full shop link, starting with https://",
        }),
      image_path: z.union([blankToNull, storagePath]),
      visible_to_all: z.boolean(),
    }),
    z.object({
      kind: z.literal("download"),
      id: z.union([blankToNull, z.uuid()]),
      category: armoryCategory,
      required_membership_tier: armoryAudience,
      title: armoryTitle,
      description: armoryDescription,
      file_path: z
        .string()
        .min(1, "Upload the file people will download.")
        .pipe(storagePath),
      file_name: z
        .string()
        .trim()
        .min(1, "Upload the file people will download.")
        .max(200),
      image_path: z.union([blankToNull, storagePath]),
      visible_to_all: z.boolean(),
    }),
    z.object({
      kind: z.literal("paid"),
      id: z.union([blankToNull, z.uuid()]),
      category: armoryCategory,
      required_membership_tier: armoryAudience,
      title: armoryTitle,
      description: armoryDescription,
      price_cents: z
        .number({ error: "Enter a price of at least $1.00." })
        .int()
        .min(100, "Enter a price of at least $1.00.")
        .max(10_000_000, "That price is too high."),
      file_path: z
        .string()
        .min(1, "Upload the file buyers will download.")
        .pipe(storagePath),
      file_name: z
        .string()
        .trim()
        .min(1, "Upload the file buyers will download.")
        .max(200),
      image_path: z.union([blankToNull, storagePath]),
      visible_to_all: z.boolean(),
    }),
    z.object({
      kind: z.literal("product"),
      id: z.union([blankToNull, z.uuid()]),
      category: armoryCategory,
      required_membership_tier: armoryAudience,
      title: armoryTitle,
      description: armoryDescription,
      price_cents: z
        .number({ error: "Enter a price of at least $1.00." })
        .int()
        .min(100, "Enter a price of at least $1.00.")
        .max(10_000_000, "That price is too high."),
      shipping_cents: z
        .number({
          error: "Enter the shipping fee like 5.99, or 0 for free shipping.",
        })
        .int()
        .min(0)
        .max(100_000, "That shipping fee is too high."),
      sizes: z
        .array(z.string().min(1).max(20))
        .max(20, "Use 20 sizes or fewer."),
      image_path: z.union([blankToNull, storagePath]),
      visible_to_all: z.boolean(),
      made_to_order: z.boolean(),
      delivery_min_weeks: optionalDeliveryWeeks,
      delivery_max_weeks: optionalDeliveryWeeks,
    }),
    z.object({
      kind: z.literal("preview"),
      id: z.union([blankToNull, z.uuid()]),
      category: armoryCategory,
      required_membership_tier: armoryAudience,
      title: armoryTitle,
      description: armoryDescription,
      price_cents: z
        .number({ error: "Enter a price of at least $1.00." })
        .int()
        .min(100, "Enter a price of at least $1.00.")
        .max(10_000_000, "That price is too high."),
      shipping_cents: z
        .number({
          error: "Enter the shipping fee like 5.99, or 0 for free shipping.",
        })
        .int()
        .min(0)
        .max(100_000, "That shipping fee is too high."),
      sizes: z
        .array(z.string().min(1).max(20))
        .max(20, "Use 20 sizes or fewer."),
      image_path: z.union([blankToNull, storagePath]),
      visible_to_all: z.boolean(),
      made_to_order: z.boolean(),
      delivery_min_weeks: optionalDeliveryWeeks,
      delivery_max_weeks: optionalDeliveryWeeks,
    }),
  ])
  .refine(
    (item) =>
      item.kind !== "product" && item.kind !== "preview"
        ? true
        : item.made_to_order
          ? item.delivery_min_weeks !== null &&
            item.delivery_max_weeks !== null &&
            item.delivery_max_weeks >= item.delivery_min_weeks
          : item.delivery_min_weeks === null &&
            item.delivery_max_weeks === null,
    {
      error:
        "Made-to-order items need a valid delivery window; clear the window if they are not made to order.",
      path: ["delivery_min_weeks"],
    },
  )
  .refine(
    (item) =>
      !(
        item.category === "gear" &&
        (item.kind === "download" || item.kind === "paid")
      ),
    {
      // Gear is shipped, so buyers must never get a file instead. The database enforces this too.
      error:
        'Gear ships to the buyer, so it can\'t be a download. Choose "Sell gear" or "Buy it elsewhere".',
      path: ["category"],
    },
  )
  .refine((item) => item.category !== "other" || Boolean(item.id), {
    error: "Legacy / Other is only available when editing an existing item.",
    path: ["category"],
  });

export const purchaseRequestSchema = z.object({
  item_id: z.uuid(),
  size: z.string().trim().max(40),
});

export const guestPurchaseRequestSchema = purchaseRequestSchema.extend({ email });

export const shipOrderSchema = z.object({
  purchase_id: z.uuid(),
  tracking: z
    .string()
    .trim()
    .max(100, "Use 100 characters or fewer for the tracking number."),
});

export const uploadRequestSchema = z.object({
  bucket: z.enum(["armory-files", "armory-images"]),
  file_name: z.string().trim().min(1).max(200),
  size: z.number().int().positive(),
});

export const affiliateApplicationSchema = z.object({
  code: z
    .string()
    .regex(
      /^[a-z0-9][a-z0-9-]{2,23}$/,
      "Use 3 to 24 lowercase letters, numbers or dashes, starting with a letter or number.",
    ),
  application: z
    .string()
    .trim()
    .min(10, "Tell us a little about how you'll share GYMX2.")
    .max(1000, "Use 1,000 characters or fewer."),
});

const optionalPercent = z.union([
  z.literal("").transform(() => null),
  z.coerce
    .number({ error: "Enter a percentage like 10." })
    .min(0)
    .max(100, "Use a percentage up to 100."),
]);

const optionalDollars = z.union([
  z.literal("").transform(() => null),
  z.coerce
    .number({ error: "Enter an amount like 5 or 5.00." })
    .min(0)
    .max(1000, "Use an amount up to $1,000.")
    .transform((dollars) => Math.round(dollars * 100)),
]);

export const affiliateRatesSchema = z.object({
  user_id: z.uuid(),
  sale_percent: optionalPercent,
  signup_bonus: optionalDollars,
});

export const programSettingsSchema = z.object({
  sale_percent: z.coerce
    .number({ error: "Enter the sale percentage." })
    .min(0)
    .max(100),
  sale_base: z.enum(["platform_share", "sale_price"]),
  signup_bonus: z.coerce
    .number({ error: "Enter the sign-up bonus." })
    .min(0)
    .max(1000)
    .transform((dollars) => Math.round(dollars * 100)),
  hold_days: z.coerce.number().int("Use whole days.").min(0).max(365),
  attribution_months: z.coerce
    .number()
    .int("Use whole months.")
    .min(1)
    .max(120),
  cookie_days: z.coerce.number().int("Use whole days.").min(1).max(365),
  min_payout: z.coerce
    .number({ error: "Enter the minimum payout." })
    .min(1, "The minimum payout is at least $1.")
    .max(10000)
    .transform((dollars) => Math.round(dollars * 100)),
});

export const planSchema = z.object({
  id: z.union([z.literal("").transform(() => null), z.uuid()]),
  name: z
    .string()
    .trim()
    .min(1, "Name the plan.")
    .max(60, "Use 60 characters or fewer for the name."),
  description: z.string().trim().max(1000, "Use 1,000 characters or fewer."),
  price: z
    .string()
    .trim()
    .transform((value) => value.replace(/[$,\s]/g, ""))
    .refine((value) => /^\d+(\.\d{1,2})?$/.test(value), {
      error: "Enter a monthly price like 29 or 29.99.",
    })
    .transform((value) => Math.round(Number(value) * 100))
    .refine((cents) => cents >= 100 && cents <= 100000, {
      error: "Use a monthly price from $1 to $1,000.",
    }),
  trial: z.boolean(),
  active: z.boolean(),
});
