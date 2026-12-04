import type {
  NutritionAssignedPlanRead,
  NutritionLinkedMemberIdentity,
  NutritionPlanTemplateSnapshot,
} from "@/lib/nutrition-plan-assignments";

export type NutritionPlanAssignmentActionResult =
  | { ok: true; createdCount: number; existingCount: number }
  | { ok: false; error: string };

export const NUTRITION_RECIPIENT_PAGE_SIZE = 100;

export type NutritionRecipientPage = {
  items: NutritionLinkedMemberIdentity[];
  page: number;
  pageCount: number;
  total: number;
};

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function normalizedName(value: string): string {
  return value.normalize("NFKC").toLowerCase();
}

export function sortNutritionRecipients(
  members: NutritionLinkedMemberIdentity[],
): NutritionLinkedMemberIdentity[] {
  return [...members].sort((left, right) =>
    compareText(normalizedName(left.display_name), normalizedName(right.display_name)) ||
    compareText(left.display_name, right.display_name) ||
    compareText(left.id, right.id));
}

/** Add a local, deterministic ordinal only where identical display names need visual distinction. */
export function nutritionRecipientDisplayLabels(
  members: NutritionLinkedMemberIdentity[],
): Map<string, string> {
  const ordered = sortNutritionRecipients(members);
  const counts = new Map<string, number>();
  for (const member of ordered) {
    const name = normalizedName(member.display_name);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const ordinals = new Map<string, number>();
  const labels = new Map<string, string>();
  for (const member of ordered) {
    const name = normalizedName(member.display_name);
    const ordinal = (ordinals.get(name) ?? 0) + 1;
    ordinals.set(name, ordinal);
    labels.set(member.id, (counts.get(name) ?? 0) > 1
      ? `${member.display_name} · linked member ${ordinal}`
      : member.display_name);
  }
  return labels;
}

/** Filter and order the complete linked-member list deterministically before slicing a page. */
export function getNutritionRecipientPage(
  members: NutritionLinkedMemberIdentity[],
  query: string,
  requestedPage: number,
  pageSize = NUTRITION_RECIPIENT_PAGE_SIZE,
): NutritionRecipientPage {
  const search = normalizedName(query.trim());
  const matching = sortNutritionRecipients(members)
    .filter((member) => normalizedName(member.display_name).includes(search));
  const safePageSize = Number.isSafeInteger(pageSize) && pageSize > 0 ? pageSize : NUTRITION_RECIPIENT_PAGE_SIZE;
  const pageCount = Math.max(1, Math.ceil(matching.length / safePageSize));
  const page = Number.isSafeInteger(requestedPage)
    ? Math.max(0, Math.min(requestedPage, pageCount - 1))
    : 0;
  return {
    items: matching.slice(page * safePageSize, (page + 1) * safePageSize),
    page,
    pageCount,
    total: matching.length,
  };
}

export function toggleNutritionRecipientSelection(
  selectedIds: string[],
  memberId: string,
  maximum = 100,
): { selectedIds: string[]; changed: boolean; limitReached: boolean } {
  if (selectedIds.includes(memberId)) {
    return { selectedIds: selectedIds.filter((id) => id !== memberId), changed: true, limitReached: false };
  }
  if (selectedIds.length >= maximum) {
    return { selectedIds, changed: false, limitReached: true };
  }
  return { selectedIds: [...selectedIds, memberId], changed: true, limitReached: false };
}

/** Defense in depth for server-rendered recipient pages: denied states never yield a body. */
export function visibleAssignedPlanSnapshot(
  plan: NutritionAssignedPlanRead,
): NutritionPlanTemplateSnapshot | null {
  return plan.access_state === "available" && plan.country_state === "US" &&
    !plan.recalled && plan.snapshot !== null
    ? plan.snapshot
    : null;
}

/** Keep one request key across a retry; callers clear it only after success or input changes. */
export function stableNutritionAssignmentRequestId(
  current: string | null,
  createId: () => string,
): string {
  return current ?? createId();
}
