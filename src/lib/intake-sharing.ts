// Shapes for intake sharing between members and Nutritionists. Parsing is defensive: a row
// that doesn't match is dropped instead of reaching the page.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type NutritionistSharingRow = {
  coachId: string;
  coachName: string;
  intakeShared: boolean;
  sharedAt: string | null;
  aiAgentAccess: boolean;
  intakeReady: boolean;
  memberDataEnabled: boolean;
};

export type SharedMemberIntakeRow = {
  memberId: string;
  memberName: string;
  sharedAt: string;
  completedAt: string | null;
  intakeSource: "current" | "last_submitted";
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function parseNutritionistSharingRows(data: unknown): NutritionistSharingRow[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((item) => {
    const row = record(item);
    const coachId = text(row?.coach_id);
    if (!row || !coachId || !UUID.test(coachId)) return [];
    return [{
      coachId,
      coachName: text(row.coach_display_name) ?? "Your Nutritionist",
      intakeShared: row.intake_shared === true,
      sharedAt: text(row.shared_at),
      aiAgentAccess: row.ai_agent_access === true,
      intakeReady: row.intake_ready === true,
      memberDataEnabled: row.member_data_enabled === true,
    }];
  });
}

export function parseSharedMemberIntakeRows(data: unknown): SharedMemberIntakeRow[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((item) => {
    const row = record(item);
    const memberId = text(row?.member_id);
    const sharedAt = text(row?.shared_at);
    const source = row?.intake_source;
    if (!row || !memberId || !UUID.test(memberId) || !sharedAt) return [];
    if (source !== "current" && source !== "last_submitted") return [];
    return [{
      memberId,
      memberName: text(row.member_display_name) ?? "A member",
      sharedAt,
      completedAt: text(row.completed_at),
      intakeSource: source,
    }];
  });
}

