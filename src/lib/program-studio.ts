export type ProgramStudioPricingMode = "one_time" | "monthly";
export type ProgramStudioAudience =
  | "everyone"
  | "coach_members"
  | "selected_members";

export type ProgramStudioMember = {
  id: string;
  displayName: string;
};

export function formatProgramStudioPrice(
  value: number | string | null | undefined,
): string {
  if (typeof value === "number") {
    return Number.isFinite(value) ? (value / 100).toFixed(2) : "";
  }

  if (typeof value !== "string" || value.trim() === "") {
    return "";
  }

  const amount = Number(value);
  return Number.isFinite(amount) ? amount.toFixed(2) : "";
}

export function filterProgramStudioMembers(
  members: ProgramStudioMember[],
  query: string,
): ProgramStudioMember[] {
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized) return members;

  return members.filter((member) =>
    member.displayName.toLocaleLowerCase().includes(normalized),
  );
}

export function toggleProgramStudioMember(
  selected: string[],
  memberId: string,
  checked: boolean,
): string[] {
  if (checked) {
    return selected.includes(memberId) ? selected : [...selected, memberId];
  }

  return selected.filter((id) => id !== memberId);
}
export function getProgramStudioMemberSubmissionIds(
  selected: string[],
  members: ProgramStudioMember[],
): string[] {
  const linkedIds = new Set(members.map((member) => member.id));
  return selected.filter((id) => linkedIds.has(id));
}
