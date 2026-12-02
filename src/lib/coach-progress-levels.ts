export const COACH_PROGRESS_LEVEL_NAMES = [
  "Contender",
  "Forge",
  "Vanguard",
  "Gladiator",
  "Titan",
  "Olympian",
] as const;

export function coachProgressLevelName(levelNumber: number): string | null {
  return COACH_PROGRESS_LEVEL_NAMES[levelNumber - 1] ?? null;
}
