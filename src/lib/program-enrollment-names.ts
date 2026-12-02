type ProgramEnrollmentNameRow<T> = T & {
  member_id: string;
  member: { display_name: string } | null;
};

/** Prefer the existing safe enrollment embed; use the scoped RPC when RLS hides it. */
export function resolveProgramEnrollmentNames<
  T extends {
    member_id: string;
    member: { display_name: string } | null;
  },
>(
  rows: ProgramEnrollmentNameRow<T>[],
  linkedNames: ReadonlyMap<string, string>,
): (T & { memberDisplayName: string | null })[] {
  return rows.map((row) => ({
    ...row,
    memberDisplayName:
      (typeof row.member?.display_name === "string" && row.member.display_name) ||
      linkedNames.get(row.member_id) ||
      null,
  }));
}
