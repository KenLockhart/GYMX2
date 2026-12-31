import "server-only";

import { memberIntakeAnswersSchema, type MemberIntakeAnswers } from "@/lib/member-intake";
import {
  parseNutritionistSharingRows,
  parseSharedMemberIntakeRows,
  type NutritionistSharingRow,
  type SharedMemberIntakeRow,
} from "@/lib/intake-sharing";
import { createClient } from "@/lib/supabase/server";

// Only status and existing grants are needed on the sharing page. Keep the
// questionnaire out of this query, including when the member has a draft.
export async function loadMyCoachSharing(memberId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("member_intakes")
    .select("status, intake_coach_access(coach_id, granted_at, coach:profiles!coach_id(display_name))")
    .eq("member_id", memberId)
    .maybeSingle<{
      status: "draft" | "completed";
      intake_coach_access: {
        coach_id: string;
        granted_at: string;
        coach: { display_name: string } | null;
      }[];
    }>();
  return {
    error: Boolean(error),
    status: data?.status ?? null,
    grants: data?.intake_coach_access ?? [],
  };
}

/** The member's connected Nutritionists, with intake sharing and AI access state. */
export async function loadMyNutritionistSharing(): Promise<{
  rows: NutritionistSharingRow[];
  error: boolean;
}> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("list_my_nutritionist_sharing");
  if (error) return { rows: [], error: true };
  return { rows: parseNutritionistSharingRows(data), error: false };
}

/**
 * For a signed-in Nutritionist: members who shared their intake. Null when the caller isn't
 * an approved Nutritionist.
 */
export async function loadMySharedMemberIntakes(
  memberId?: string,
): Promise<SharedMemberIntakeRow[] | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(
    "list_my_shared_member_intakes",
    memberId ? { p_member_id: memberId } : {},
  );
  if (error) return null;
  return parseSharedMemberIntakeRows(data);
}

export type NutritionistIntakeView = {
  memberName: string;
  sharedAt: string;
  answers: MemberIntakeAnswers | null;
  completedAt: string | null;
  source: "current" | "last_submitted";
  /** Earlier submitted versions, newest first, not counting the one shown. */
  history: { completedAt: string | null; answers: MemberIntakeAnswers }[];
};

/**
 * One shared member's intake for the signed-in Nutritionist: the completed intake, or the last
 * submitted one while the member edits. Null when it isn't shared (or not with this caller).
 * Row level security enforces the same rule on the reads below.
 */
export async function loadNutritionistMemberIntake(
  memberId: string,
): Promise<NutritionistIntakeView | null> {
  const rows = await loadMySharedMemberIntakes(memberId);
  const shared = rows?.find((row) => row.memberId === memberId);
  if (!shared) return null;

  const supabase = await createClient();
  const source = shared.intakeSource;
  const query = source === "current"
    ? supabase
        .from("member_intakes")
        .select("answers, completed_at")
        .eq("member_id", memberId)
        .eq("status", "completed")
        .maybeSingle()
    : supabase
        .from("member_intake_history")
        .select("answers, completed_at")
        .eq("member_id", memberId)
        .order("snapshot_at", { ascending: false })
        .limit(1)
        .maybeSingle();
  const { data, error } = await query;
  if (error || !data) return null;
  const parsed = memberIntakeAnswersSchema.safeParse(data.answers);

  const { data: past } = await supabase
    .from("member_intake_history")
    .select("answers, completed_at")
    .eq("member_id", memberId)
    .order("snapshot_at", { ascending: false })
    .limit(11);
  const history = (past ?? [])
    .slice(source === "last_submitted" ? 1 : 0)
    .slice(0, 10)
    .flatMap((row) => {
      const answers = memberIntakeAnswersSchema.safeParse(row.answers);
      return answers.success
        ? [{ completedAt: (row.completed_at as string | null) ?? null, answers: answers.data }]
        : [];
    });

  return {
    memberName: shared.memberName,
    sharedAt: shared.sharedAt,
    answers: parsed.success ? parsed.data : null,
    completedAt: (data.completed_at as string | null) ?? null,
    source,
    history,
  };
}
