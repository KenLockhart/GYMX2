export function hasNutritionAuthoringAccess(
  role: string,
  capabilityResult: unknown,
  failed = false,
): boolean {
  return role === "coach" && !failed && capabilityResult === true;
}
