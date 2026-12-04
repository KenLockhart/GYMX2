import { describe, expect, it, vi } from "vitest";
import {
  getNutritionRecipientPage,
  NUTRITION_RECIPIENT_PAGE_SIZE,
  nutritionRecipientDisplayLabels,
  stableNutritionAssignmentRequestId,
  toggleNutritionRecipientSelection,
  visibleAssignedPlanSnapshot,
} from "@/lib/nutrition-plan-assignment-ui";

describe("nutrition assignment idempotency key", () => {
  it("reuses a key on retry and creates a new key only after the caller resets it", () => {
    const createId = vi.fn(() => "request-one");
    const first = stableNutritionAssignmentRequestId(null, createId);
    const retry = stableNutritionAssignmentRequestId(first, createId);
    expect(first).toBe("request-one");
    expect(retry).toBe(first);
    expect(createId).toHaveBeenCalledOnce();

    const afterSuccess = stableNutritionAssignmentRequestId(null, () => "request-two");
    expect(afterSuccess).toBe("request-two");
  });
});

describe("linked recipient pagination and selection helpers", () => {
  const equalNameMembers = Array.from({ length: 1_001 }, (_, index) => ({
    id: `b4000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    display_name: "Alex Example",
    total_count: 1_001,
  }));

  it("makes equal-name recipients after the first 1,000 reachable in deterministic ID order", () => {
    const first = getNutritionRecipientPage(equalNameMembers, "alex", 0);
    const second = getNutritionRecipientPage(equalNameMembers, "alex", 1);
    const eleventh = getNutritionRecipientPage(equalNameMembers, "alex", 10);

    expect(first.total).toBe(1_001);
    expect(first.pageCount).toBe(11);
    expect(first.items).toHaveLength(NUTRITION_RECIPIENT_PAGE_SIZE);
    expect(first.items[0].id).toBe("b4000000-0000-4000-8000-000000000001");
    expect(second.items[0].id).toBe("b4000000-0000-4000-8000-000000000101");
    expect(eleventh.items).toHaveLength(1);
    expect(eleventh.items[0].id).toBe("b4000000-0000-4000-8000-000000001001");
    const labels = nutritionRecipientDisplayLabels(equalNameMembers);
    expect(labels.get(first.items[0].id)).toBe("Alex Example · linked member 1");
    expect(labels.get(eleventh.items[0].id)).toBe("Alex Example · linked member 1001");
  });

  it("keeps selected IDs and the retry key through search/page changes, then resets the key on a selection change", () => {
    let selected: string[] = [];
    let requestKey: string | null = null;
    let sequence = 0;
    const makeId = () => `request-${++sequence}`;

    const addition = toggleNutritionRecipientSelection(selected, equalNameMembers[0].id);
    selected = addition.selectedIds;
    if (addition.changed) requestKey = null;
    requestKey = stableNutritionAssignmentRequestId(requestKey, makeId);

    const selectionBeforePaging = [...selected];
    getNutritionRecipientPage(equalNameMembers, "alex", 1);
    getNutritionRecipientPage(equalNameMembers, "alex", 10);
    expect(selected).toEqual(selectionBeforePaging);
    expect(stableNutritionAssignmentRequestId(requestKey, makeId)).toBe(requestKey);
    expect(sequence).toBe(1);

    const nextAddition = toggleNutritionRecipientSelection(selected, equalNameMembers[100].id);
    selected = nextAddition.selectedIds;
    if (nextAddition.changed) requestKey = null;
    requestKey = stableNutritionAssignmentRequestId(requestKey, makeId);
    expect(selected).toHaveLength(2);
    expect(requestKey).toBe("request-2");
  });

  it("limits only the selected batch to 100 while allowing recipients to be browsed beyond the limit", () => {
    const selected = equalNameMembers.slice(0, 100).map((member) => member.id);
    const blocked = toggleNutritionRecipientSelection(selected, equalNameMembers[100].id, 100);
    expect(blocked).toEqual({ selectedIds: selected, changed: false, limitReached: true });

    const unselectedFirstPage = getNutritionRecipientPage(equalNameMembers, "", 0);
    const laterPage = getNutritionRecipientPage(equalNameMembers, "", 10);
    expect(unselectedFirstPage.items[99].id).toBe(selected[99]);
    expect(laterPage.items[0].id).toBe(equalNameMembers[1000].id);
  });
});

describe("member assignment body gate", () => {
  const snapshot = { title: "Private educational body", duration_days: 1, days: [] };
  const plan = {
    assignment_id: "assignment-id",
    title: "Plan title",
    duration_days: 1,
    author_attribution: "Coach",
    assigned_at: "2026-12-02T00:00:00Z",
    recalled: false,
    is_test_resource: false,
    country_state: "US" as const,
    access_state: "available" as const,
    snapshot,
  };

  it("returns the fixed snapshot only for available, US, non-recalled content", () => {
    expect(visibleAssignedPlanSnapshot(plan)).toBe(snapshot);
  });

  it.each([
    { access_state: "country_required" as const, country_state: "not_set" as const, recalled: false },
    { access_state: "country_unavailable" as const, country_state: "other" as const, recalled: false },
    { access_state: "membership_required" as const, country_state: "US" as const, recalled: false },
    { access_state: "recalled" as const, country_state: "US" as const, recalled: true },
    { access_state: "available" as const, country_state: "other" as const, recalled: false },
    { access_state: "available" as const, country_state: "not_set" as const, recalled: false },
  ])("never returns a body for denied state $access_state/$country_state", (denied) => {
    expect(visibleAssignedPlanSnapshot({ ...plan, ...denied })).toBeNull();
  });
});
