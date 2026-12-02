import { describe, expect, it } from "vitest";
import {
  filterProgramStudioMembers,
  formatProgramStudioPrice,
  getProgramStudioMemberSubmissionIds,
  toggleProgramStudioMember,
} from "./program-studio";

const members = [
  { id: "avery", displayName: "Avery Green" },
  { id: "kai", displayName: "Kai Morgan" },
  { id: "sam", displayName: "Sam Lee" },
];

describe("program studio pure helpers", () => {
  it("formats initial USD amounts and leaves invalid input empty", () => {
    expect(formatProgramStudioPrice(1000)).toBe("10.00");
    expect(formatProgramStudioPrice(2499)).toBe("24.99");
    expect(formatProgramStudioPrice("12.5")).toBe("12.50");
    expect(formatProgramStudioPrice(undefined)).toBe("");
    expect(formatProgramStudioPrice("not a price")).toBe("");
  });

  it("filters linked names case-insensitively while keeping hidden selections in submission", () => {
    const visible = filterProgramStudioMembers(members, "  MOR ");
    expect(visible.map((member) => member.id)).toEqual(["kai"]);

    const selected = ["avery", "sam"];
    expect(visible.some((member) => selected.includes(member.id))).toBe(false);
    expect(getProgramStudioMemberSubmissionIds(selected, members)).toEqual([
      "avery",
      "sam",
    ]);
  });

  it("toggles selection without duplicates and drops unchecked members", () => {
    expect(toggleProgramStudioMember(["avery"], "avery", true)).toEqual([
      "avery",
    ]);
    expect(toggleProgramStudioMember(["avery"], "kai", true)).toEqual([
      "avery",
      "kai",
    ]);
    expect(toggleProgramStudioMember(["avery", "kai"], "avery", false)).toEqual([
      "kai",
    ]);
  });

  it("omits stale IDs that are no longer on the linked-member roster", () => {
    expect(
      getProgramStudioMemberSubmissionIds(["avery", "former-member"], members),
    ).toEqual(["avery"]);
  });
});