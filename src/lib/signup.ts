export const SIGNUP_ACCOUNT_TYPES = [
  "member",
  "coach",
  "nutritionist",
  "coach_nutritionist",
] as const;

export type SignupAccountType = (typeof SIGNUP_ACCOUNT_TYPES)[number];

export function isSignupAccountType(value: unknown): value is SignupAccountType {
  return (
    typeof value === "string" &&
    SIGNUP_ACCOUNT_TYPES.some((accountType) => accountType === value)
  );
}

export function isNutritionSignupType(accountType: SignupAccountType) {
  return accountType === "nutritionist" || accountType === "coach_nutritionist";
}
