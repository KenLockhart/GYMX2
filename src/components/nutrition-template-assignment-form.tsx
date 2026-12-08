"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import type { NutritionLinkedMemberIdentity } from "@/lib/nutrition-plan-assignments";
import {
  getNutritionRecipientPage,
  NUTRITION_RECIPIENT_PAGE_SIZE,
  nutritionRecipientDisplayLabels,
  stableNutritionAssignmentRequestId,
  toggleNutritionRecipientSelection,
} from "@/lib/nutrition-plan-assignment-ui";
import { assignNutritionTemplateMembers } from "@/app/(app)/nutrition-templates/actions";

export function NutritionTemplateAssignmentForm({
  versionId,
  members,
  isTestResource,
}: {
  versionId: string;
  members: NutritionLinkedMemberIdentity[];
  isTestResource: boolean;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  // Members sent this version in this visit, so "Select all" moves on to the next 100.
  const [sent, setSent] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const requestId = useRef<string | null>(null);
  const recipientPage = useMemo(
    () => getNutritionRecipientPage(members, search, page),
    [members, page, search],
  );
  const visible = recipientPage.items;
  const memberById = useMemo(() => new Map(members.map((member) => [member.id, member])), [members]);
  const labelsById = useMemo(() => nutritionRecipientDisplayLabels(members), [members]);

  function toggle(id: string) {
    const result = toggleNutritionRecipientSelection(selected, id, 100);
    if (!result.changed && result.limitReached) {
      setError("You can send one version to up to 100 linked members at a time.");
      return;
    }
    requestId.current = null;
    setError("");
    setResult("");
    setSelected(result.selectedIds);
  }

  function selectAll() {
    const next = members.filter((member) => !sent.includes(member.id)).slice(0, 100).map((member) => member.id);
    requestId.current = null;
    setError("");
    setResult("");
    setSelected(next);
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || selected.length === 0) return;
    setError("");
    setResult("");
    const key = stableNutritionAssignmentRequestId(requestId.current, () => crypto.randomUUID());
    requestId.current = key;
    startTransition(async () => {
      try {
        const response = await assignNutritionTemplateMembers(versionId, selected, key);
        if (!response.ok) {
          setError(response.error);
          return;
        }
        requestId.current = null;
        setSent((current) => [...new Set([...current, ...selected])]);
        setSelected([]);
        setResult(`${response.createdCount} new assignment${response.createdCount === 1 ? "" : "s"} saved. ${response.existingCount} already existed.`);
      } catch {
        setError("The assignment result could not be confirmed. Retry this same selection safely.");
      }
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-2xl border border-border bg-surface p-5">
      <div>
        <h3 className="text-xl font-semibold">Send this version to your members</h3>
        <p className="mt-1 text-sm text-muted">
          {isTestResource
            ? "Only recipients currently eligible for this exact test version are listed. They receive a fixed read-only copy."
            : "Only members currently linked to you can be selected. They receive a fixed read-only copy of this version."}
        </p>
      </div>
      {members.length === 0 ? (
        <p className="rounded-xl border border-border p-3 text-sm text-muted">
          {isTestResource ? "No authorized test recipients are currently available for this version." : "No linked members are currently available for assignment."}
        </p>
      ) : (
        <>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">{isTestResource ? "Find an authorized test recipient" : "Find a linked member"}</span>
            <input className="field-input" value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} maxLength={120} disabled={pending} />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn-secondary" disabled={pending || members.every((member) => sent.includes(member.id))} onClick={selectAll}>
              {members.length - sent.length > 100
                ? "Select the next 100 members"
                : isTestResource ? "Select all recipients" : "Select all my members"}
            </button>
            {selected.length > 0 && (
              <button type="button" className="text-link text-sm" disabled={pending} onClick={() => { requestId.current = null; setSelected([]); }}>
                Clear selection
              </button>
            )}
          </div>
          <fieldset className="max-h-72 space-y-2 overflow-y-auto rounded-xl border border-border p-3">
            <legend className="px-1 text-sm font-medium">Choose one or more members ({selected.length} selected)</legend>
            {visible.map((member) => (
              <label key={member.id} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 hover:bg-surface-muted">
                <input
                  className="size-4 accent-accent"
                  type="checkbox"
                  checked={selected.includes(member.id)}
                  disabled={pending || (!selected.includes(member.id) && selected.length >= 100)}
                  onChange={() => toggle(member.id)}
                />
                <span>{labelsById.get(member.id) ?? member.display_name}</span>
              </label>
            ))}
            {visible.length === 0 && <p className="text-sm text-muted">No linked members match that search.</p>}
          </fieldset>
          {recipientPage.total > NUTRITION_RECIPIENT_PAGE_SIZE && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button type="button" className="btn-secondary" disabled={pending || recipientPage.page === 0} onClick={() => setPage(Math.max(0, recipientPage.page - 1))}>
                Previous members
              </button>
              <span className="text-sm text-muted">
                Showing {recipientPage.page * NUTRITION_RECIPIENT_PAGE_SIZE + 1}–{Math.min((recipientPage.page + 1) * NUTRITION_RECIPIENT_PAGE_SIZE, recipientPage.total)} of {recipientPage.total} matches · page {recipientPage.page + 1} of {recipientPage.pageCount}
              </span>
              <button type="button" className="btn-secondary" disabled={pending || recipientPage.page + 1 >= recipientPage.pageCount} onClick={() => setPage(recipientPage.page + 1)}>
                More members
              </button>
            </div>
          )}
          {selected.length > 0 && (
            <div>
              <p className="mb-2 text-sm font-medium">Selected members</p>
              <ul className="flex flex-wrap gap-2">
                {selected.map((id) => {
                  const member = memberById.get(id);
                  return member ? <li key={id} className="rounded-full border border-border px-3 py-1 text-xs">{labelsById.get(id) ?? member.display_name}</li> : null;
                })}
              </ul>
            </div>
          )}
          <p className="text-xs text-muted">Up to 100 members per send. With more than 100, send to the first 100, then select the next 100.</p>
        </>
      )}
      {(error || result) && <p role={error ? "alert" : "status"} className={error ? "text-sm text-danger" : "text-sm text-success"}>{error || result}</p>}
      <button className="btn-primary" type="submit" disabled={pending || selected.length === 0}>
        {pending ? "Saving assignments…" : `Assign to ${selected.length || "selected"} member${selected.length === 1 ? "" : "s"}`}
      </button>
    </form>
  );
}
