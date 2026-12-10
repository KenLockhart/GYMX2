import { platformPlan } from "@/lib/platform-memberships";

export const SIGNUP_ACCOUNT_TYPES = [
  "member",
  "coach",
  "nutritionist",
  "coach_nutritionist",
] as const;

export type SignupAccountType = (typeof SIGNUP_ACCOUNT_TYPES)[number];

export type SignupMonthlyPriceKey =
  | "basic"
  | "premium"
  | "coach"
  | "nutritionist"
  | "combined";

export type SignupMonthlyPrice = {
  key: SignupMonthlyPriceKey;
  amountCents: number;
  total?: boolean;
};

export const SIGNUP_MONTHLY_PRICES: Record<
  SignupAccountType,
  readonly SignupMonthlyPrice[]
> = {
  member: [
    { key: "basic", amountCents: platformPlan("regular").priceCents },
    { key: "premium", amountCents: platformPlan("premium").priceCents },
  ],
  coach: [{ key: "coach", amountCents: platformPlan("coach").priceCents }],
  nutritionist: [{ key: "nutritionist", amountCents: platformPlan("nutritionist").priceCents }],
  coach_nutritionist: [
    { key: "combined", amountCents: platformPlan("coach_nutritionist").priceCents, total: true },
  ],
};

export function isSignupAccountType(value: unknown): value is SignupAccountType {
  return (
    typeof value === "string" &&
    SIGNUP_ACCOUNT_TYPES.some((accountType) => accountType === value)
  );
}

export function isNutritionSignupType(accountType: SignupAccountType) {
  return accountType === "nutritionist" || accountType === "coach_nutritionist";
}
