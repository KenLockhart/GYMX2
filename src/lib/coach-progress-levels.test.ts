import { describe, expect, it } from "vitest";
import {
  COACH_PROGRESS_LEVEL_NAMES,
  coachProgressLevelName,
} from "./coach-progress-levels";

describe("coach Progress level labels", () => {
  it("maps the existing six levels to the requested coach-only names", () => {
    expect(COACH_PROGRESS_LEVEL_NAMES).toEqual([
      "Contender",
      "Forge",
      "Vanguard",
      "Gladiator",
      "Titan",
      "Olympian",
    ]);
    expect(COACH_PROGRESS_LEVEL_NAMES.map((_, index) =>
      coachProgressLevelName(index + 1),
    )).toEqual(COACH_PROGRESS_LEVEL_NAMES);
  });

  it("does not invent labels outside the existing six levels", () => {
    expect(coachProgressLevelName(0)).toBeNull();
    expect(coachProgressLevelName(7)).toBeNull();
  });
});
