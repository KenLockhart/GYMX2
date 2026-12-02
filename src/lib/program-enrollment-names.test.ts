import { describe, expect, it } from "vitest";
import { resolveProgramEnrollmentNames } from "./program-enrollment-names";

describe("resolveProgramEnrollmentNames", () => {
  it("keeps explicitly embedded safe names for admin-owned program rosters", () => {
    const rows = [
      { id: "enrollment-1", member_id: "member-1", member: { display_name: "Member One" } },
    ];

    expect(resolveProgramEnrollmentNames(rows, new Map())).toEqual([
      { ...rows[0], memberDisplayName: "Member One" },
    ]);
  });

  it("uses the scoped linked identity only when the embedded profile is unavailable", () => {
    const rows = [
      { id: "enrollment-1", member_id: "member-1", member: null },
    ];

    expect(
      resolveProgramEnrollmentNames(rows, new Map([["member-1", "Linked Member"]])),
    ).toEqual([{ ...rows[0], memberDisplayName: "Linked Member" }]);
  });

  it("does not invent a name for members outside both safe sources", () => {
    const rows = [
      { id: "enrollment-1", member_id: "member-1", member: null },
    ];

    expect(resolveProgramEnrollmentNames(rows, new Map())[0].memberDisplayName).toBeNull();
  });
});
