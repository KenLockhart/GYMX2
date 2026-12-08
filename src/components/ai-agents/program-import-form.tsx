"use client";

import { useId, useState } from "react";
import { ActionForm, FormStatus, SubmitButton } from "@/components/form-parts";
import { T, useTr } from "@/i18n/t";
import {
  filterProgramStudioMembers,
  formatProgramStudioPrice,
  getProgramStudioMemberSubmissionIds,
  toggleProgramStudioMember,
  type ProgramStudioAudience,
  type ProgramStudioPricingMode,
} from "@/lib/program-studio";
import type { ActionState } from "@/lib/types";

type Member = { id: string; displayName: string };

const AUDIENCES: { value: ProgramStudioAudience; title: string; detail: string }[] = [
  { value: "everyone", title: "All GYMX2 members", detail: "Any signed-in member can purchase." },
  { value: "coach_members", title: "My linked members", detail: "Only members who chose or hired you." },
  { value: "selected_members", title: "Choose members", detail: "Pick one or more of your linked members." },
];

// The Coach's half of an AI program draft: the price, the payment model, who can buy it and the
// payment terms. The agent can only suggest these, so they start from its suggestion.
export function AiProgramImportForm({
  action,
  draftId,
  members,
  suggested,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  draftId: string;
  members: Member[];
  suggested: { pricingMode: ProgramStudioPricingMode | null; priceCents: number | null; audience: ProgramStudioAudience | null };
}) {
  const tr = useTr();
  const idPrefix = useId();
  const [pricingMode, setPricingMode] = useState<ProgramStudioPricingMode>(suggested.pricingMode ?? "one_time");
  const [price, setPrice] = useState(formatProgramStudioPrice(suggested.priceCents ?? undefined));
  const [audience, setAudience] = useState<ProgramStudioAudience>(suggested.audience ?? "coach_members");
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const shown = filterProgramStudioMembers(members, query);
  const submitIds = getProgramStudioMemberSubmissionIds(selected, members);

  return (
    <ActionForm action={action} className="space-y-6 rounded-2xl border border-border bg-surface p-5 sm:p-6">
      <input type="hidden" name="draft_id" value={draftId} />
      <div>
        <h2 className="text-2xl font-semibold"><T>Add it to your Programs</T></h2>
        <p className="mt-1 text-sm text-muted">
          <T>You decide the price and who can buy it. The program is saved unpublished, so you can add videos and check it before members see it.</T>
        </p>
      </div>

      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold"><T>Payment model</T></legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {(["one_time", "monthly"] as const).map((mode) => (
            <label key={mode} className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-surface-raised p-4 has-[:checked]:border-accent has-[:checked]:bg-accent/5">
              <input
                type="radio"
                name="pricing_mode"
                value={mode}
                checked={pricingMode === mode}
                onChange={() => setPricingMode(mode)}
                className="mt-1 size-4 shrink-0 accent-accent"
              />
              <span className="font-semibold">{mode === "one_time" ? <T>One-time</T> : <T>Monthly recurring</T>}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <label className="block max-w-xs space-y-1.5">
        <span className="text-sm font-semibold"><T>Price in USD</T></span>
        <input
          name="price"
          type="number"
          inputMode="decimal"
          min="10"
          max="999999.99"
          step="0.01"
          required
          value={price}
          onChange={(event) => setPrice(event.currentTarget.value)}
          className="field-input"
          aria-describedby={`${idPrefix}-price-hint`}
        />
        <span id={`${idPrefix}-price-hint`} className="block text-xs text-muted">
          {suggested.priceCents
            ? tr("Your agent suggested ${price}. Change it to anything from $10.00.", { price: formatProgramStudioPrice(suggested.priceCents) })
            : tr("At least $10.00.")}
        </span>
      </label>

      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold"><T>Who can buy it</T></legend>
        {AUDIENCES.map((option) => (
          <label key={option.value} className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-surface-raised p-4 has-[:checked]:border-accent has-[:checked]:bg-accent/5">
            <input
              type="radio"
              name="audience"
              value={option.value}
              checked={audience === option.value}
              onChange={() => setAudience(option.value)}
              className="mt-1 size-4 shrink-0 accent-accent"
            />
            <span>
              <span className="block font-semibold">{tr(option.title)}</span>
              <span className="mt-1 block text-xs text-muted">{tr(option.detail)}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {audience === "selected_members" && (
        <div className="space-y-3 rounded-xl border border-border p-4">
          {submitIds.map((id) => <input key={id} type="hidden" name="member_id" value={id} />)}
          <p className="text-sm font-semibold" aria-live="polite"><T vars={{ count: submitIds.length }}>{"{count} selected"}</T></p>
          {members.length === 0 ? (
            <p className="text-sm text-muted"><T>No linked members yet. Members who choose or hire you will appear here.</T></p>
          ) : (
            <>
              <label className="block space-y-1.5">
                <span className="text-sm font-medium"><T>Search linked members</T></span>
                <input type="search" value={query} onChange={(event) => setQuery(event.currentTarget.value)} className="field-input" />
              </label>
              <ul className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-border p-2" aria-label={tr("Linked members")}>
                {shown.map((member) => (
                  <li key={member.id}>
                    <label className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 hover:bg-surface-raised">
                      <input
                        type="checkbox"
                        checked={selected.includes(member.id)}
                        onChange={(event) => {
                          const checked = event.currentTarget.checked;
                          setSelected((current) => toggleProgramStudioMember(current, member.id, checked));
                        }}
                        className="size-4 shrink-0 accent-accent"
                      />
                      <span className="text-sm">{member.displayName}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-accent/25 bg-accent/5 p-4">
        <input type="checkbox" name="on_platform_payments" value="on" required className="mt-1 size-4 shrink-0 accent-accent" />
        <span className="text-sm"><T>I agree that all payments for this program must be collected through GYMX2.</T></span>
      </label>
      <FormStatus />
      <SubmitButton pendingText={tr("Adding…")} className="btn-primary min-h-12 w-full sm:w-auto">
        <T>Add to Programs as unpublished</T>
      </SubmitButton>
    </ActionForm>
  );
}
