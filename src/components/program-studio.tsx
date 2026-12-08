"use client";

import Link from "next/link";
import { useId, useMemo, useState } from "react";
import {
  ActionForm,
  FormStatus,
  SubmitButton,
} from "@/components/form-parts";
import { ProgramArtwork } from "@/components/program-artwork";
import {
  filterProgramStudioMembers,
  getProgramStudioMemberSubmissionIds,
  formatProgramStudioPrice,
  toggleProgramStudioMember,
  type ProgramStudioAudience,
  type ProgramStudioPricingMode,
} from "@/lib/program-studio";
import type { ActionState } from "@/lib/types";

type StudioMember = { id: string; displayName: string };
type StudioVideo = { id: string; title: string; thumbnailRevision?: string };

export type ProgramStudioFormProps = {
  action: (
    state: ActionState,
    formData: FormData,
  ) => Promise<ActionState>;
  members: StudioMember[];
  introVideos: StudioVideo[];
  initial?: {
    id?: string;
    title: string;
    description: string;
    introVideoId: string | null;
    pricingMode: ProgramStudioPricingMode;
    priceCents: number;
    audience: ProgramStudioAudience;
    selectedMemberIds: string[];
    /** A saved program that members can already see; the preview badge says so. */
    published?: boolean;
  };
  locked?: boolean;
};

const audienceOptions: {
  value: ProgramStudioAudience;
  title: string;
  detail: string;
}[] = [
  {
    value: "everyone",
    title: "All GYMX2 members",
    detail: "Any signed-in member can purchase.",
  },
  {
    value: "coach_members",
    title: "My linked members",
    detail: "Only members on your coaching roster.",
  },
  {
    value: "selected_members",
    title: "Choose members",
    detail: "Select one or more people from your roster.",
  },
];

export function ProgramStudioForm({
  action,
  members,
  introVideos,
  initial,
  locked = false,
}: ProgramStudioFormProps) {
  const idPrefix = useId();
  const [title, setTitle] = useState(initial?.title ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [introVideoId, setIntroVideoId] = useState(() =>
    introVideos.some((video) => video.id === initial?.introVideoId)
      ? initial?.introVideoId ?? ""
      : "",
  );
  const [price, setPrice] = useState(
    formatProgramStudioPrice(initial?.priceCents),
  );
  const [pricingMode, setPricingMode] = useState<ProgramStudioPricingMode>(
    initial?.pricingMode ?? "one_time",
  );
  const [audience, setAudience] = useState<ProgramStudioAudience>(
    initial?.audience ?? "everyone",
  );
  const validMemberIds = useMemo(
    () => new Set(members.map((member) => member.id)),
    [members],
  );
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>(
    () =>
      (initial?.selectedMemberIds ?? []).filter((id) => validMemberIds.has(id)),
  );
  const [memberQuery, setMemberQuery] = useState("");
  const filteredMembers = filterProgramStudioMembers(members, memberQuery);
  const selectedMemberSubmissionIds = getProgramStudioMemberSubmissionIds(
    selectedMemberIds,
    members,
  );
  const selectedVideo = introVideos.find((video) => video.id === introVideoId);
  const formattedPrice = formatProgramStudioPrice(price);
  const audienceSummary =
    audience === "everyone"
      ? "All GYMX2 members"
      : audience === "coach_members"
        ? "Your linked members"
        : selectedMemberSubmissionIds.length > 0
          ? selectedMemberSubmissionIds.length + " selected member" +
            (selectedMemberSubmissionIds.length === 1 ? "" : "s")
          : "Choose at least one member";
  const hasNoMembers = members.length === 0;

  return (
    <ActionForm
      action={action}
      className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(18rem,0.7fr)] xl:items-start"
    >
      {initial?.id ? (
        <input type="hidden" name="program_id" value={initial.id} />
      ) : null}

      <div className="min-w-0 space-y-6">
        <header className="relative isolate overflow-hidden rounded-3xl border border-accent/25 bg-gradient-to-br from-accent/10 via-surface-raised to-surface p-5 sm:p-8">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-12 -top-14 -z-10 size-52 rounded-full border-[28px] border-accent/10"
          />
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-accent">
            Creator studio <span aria-hidden="true">·</span> Program offer
          </p>
          <h1 className="mt-3 max-w-2xl text-4xl leading-[0.95] sm:text-5xl">
            Turn your coaching into a program.
          </h1>
          <p className="mt-4 max-w-2xl text-sm leading-relaxed text-muted sm:text-base">
            Shape a clear paid offer, choose who it serves, and preview how it
            will read to members before you save it as a draft.
          </p>
          <div className="mt-6 flex flex-wrap gap-2 text-xs font-semibold">
            <span className="rounded-full border border-accent/30 bg-background/50 px-3 py-1.5 text-accent">
              One-time or monthly
            </span>
            <span className="rounded-full border border-border bg-background/40 px-3 py-1.5 text-foreground/80">
              Always at least $10
            </span>
            <span className="rounded-full border border-border bg-background/40 px-3 py-1.5 text-foreground/80">
              Checkout on GYMX2
            </span>
          </div>
        </header>

        {locked ? (
          <p
            role="status"
            className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-muted"
          >
            This program is locked while its details are being reviewed.
          </p>
        ) : null}

        <fieldset
          disabled={locked}
          className="min-w-0 space-y-6 border-0 p-0"
        >
          <legend className="sr-only">Program offer details</legend>

          <section
            aria-labelledby={idPrefix + "-details-heading"}
            className="space-y-5 rounded-2xl border border-border bg-surface p-4 sm:p-6"
          >
            <div className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-accent/10 font-mono text-xs font-bold text-accent"
              >
                01
              </span>
              <div className="min-w-0">
                <h2
                  id={idPrefix + "-details-heading"}
                  className="text-2xl leading-none"
                >
                  Program details
                </h2>
                <p className="mt-1 text-sm text-muted">
                  Give members a name and a clear reason to join.
                </p>
              </div>
            </div>

            <label className="block space-y-1.5">
              <span className="text-sm font-semibold">Program title</span>
              <input
                id={idPrefix + "-title"}
                name="title"
                type="text"
                autoComplete="off"
                required
                maxLength={120}
                value={title}
                onChange={(event) => setTitle(event.currentTarget.value)}
                placeholder="Example: Stronger in 8 Weeks"
                className="field-input"
              />
              <span className="block text-xs text-muted">
                Keep it specific so members know what they are choosing.
              </span>
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-semibold">Program description</span>
              <textarea
                id={idPrefix + "-description"}
                name="description"
                rows={4}
                maxLength={2000}
                value={description}
                onChange={(event) =>
                  setDescription(event.currentTarget.value)
                }
                placeholder="What will members work on, and what is included?"
                className="field-input min-h-28 resize-y"
              />
              <span className="block text-xs text-muted">
                A short overview helps members decide if it fits their goals.
              </span>
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-semibold">
                Ready intro video <span className="font-normal text-muted">· optional</span>
              </span>
              <select
                id={idPrefix + "-intro-video"}
                name="intro_video_id"
                value={introVideoId}
                onChange={(event) => setIntroVideoId(event.currentTarget.value)}
                className="field-input"
              >
                <option value="">No intro video</option>
                {introVideos.map((video) => (
                  <option key={video.id} value={video.id}>
                    {video.title}
                  </option>
                ))}
              </select>
              <span className="block text-xs text-muted">
                {introVideos.length > 0
                  ? "Choose a ready Program video you own to introduce this program."
                  : "Ready Program videos you upload will appear here after processing."}
              </span>
              <Link
                href="/library/upload?category=Program%20Videos"
                className="text-link text-sm"
              >
                Upload a Program video
              </Link>
            </label>
          </section>

          <section
            aria-labelledby={idPrefix + "-pricing-heading"}
            className="space-y-5 rounded-2xl border border-border bg-surface p-4 sm:p-6"
          >
            <div className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-accent/10 font-mono text-xs font-bold text-accent"
              >
                02
              </span>
              <div>
                <h2
                  id={idPrefix + "-pricing-heading"}
                  className="text-2xl leading-none"
                >
                  Price your program
                </h2>
                <p className="mt-1 text-sm text-muted">
                  Set a paid offer of at least $10. The program price is separate from GYMX2 platform membership; checkout stays on GYMX2.
                </p>
              </div>
            </div>

            <fieldset className="space-y-3">
              <legend className="text-sm font-semibold">Payment model</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex min-w-0 cursor-pointer items-start gap-3 rounded-xl border border-border bg-surface-raised p-4 has-[:checked]:border-accent has-[:checked]:bg-accent/5">
                  <input
                    type="radio"
                    name="pricing_mode"
                    value="one_time"
                    checked={pricingMode === "one_time"}
                    onChange={() => setPricingMode("one_time")}
                    className="mt-1 size-4 shrink-0 accent-accent"
                  />
                  <span className="min-w-0">
                    <span className="block font-semibold">One-time</span>
                    <span className="mt-1 block text-xs leading-relaxed text-muted">
                      One payment for this program.
                    </span>
                  </span>
                </label>
                <label className="flex min-w-0 cursor-pointer items-start gap-3 rounded-xl border border-border bg-surface-raised p-4 has-[:checked]:border-accent has-[:checked]:bg-accent/5">
                  <input
                    type="radio"
                    name="pricing_mode"
                    value="monthly"
                    checked={pricingMode === "monthly"}
                    onChange={() => setPricingMode("monthly")}
                    className="mt-1 size-4 shrink-0 accent-accent"
                  />
                  <span className="min-w-0">
                    <span className="block font-semibold">Monthly recurring</span>
                    <span className="mt-1 block text-xs leading-relaxed text-muted">
                      Renews monthly until canceled.
                    </span>
                  </span>
                </label>
              </div>
            </fieldset>

            <label className="block max-w-xs space-y-1.5">
              <span className="text-sm font-semibold">Price in USD</span>
              <div className="relative">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
                >
                  $
                </span>
                <input
                  id={idPrefix + "-price"}
                  name="price"
                  type="number"
                  inputMode="decimal"
                  min="10"
                  max="999999.99"
                  step="0.01"
                  required
                  value={price}
                  onChange={(event) => setPrice(event.currentTarget.value)}
                  className="field-input pl-7"
                  aria-describedby={idPrefix + "-price-hint"}
                />
              </div>
              <span
                id={idPrefix + "-price-hint"}
                className="block text-xs text-muted"
              >
                Minimum $10.00 one-time or $10.00 per month for a recurring program.
              </span>
            </label>
          </section>

          <section
            aria-labelledby={idPrefix + "-audience-heading"}
            className="space-y-5 rounded-2xl border border-border bg-surface p-4 sm:p-6"
          >
            <div className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-accent/10 font-mono text-xs font-bold text-accent"
              >
                03
              </span>
              <div>
                <h2
                  id={idPrefix + "-audience-heading"}
                  className="text-2xl leading-none"
                >
                  Choose your audience
                </h2>
                <p className="mt-1 text-sm text-muted">
                  Decide which members can see and purchase the program.
                </p>
              </div>
            </div>

            <fieldset className="space-y-3">
              <legend className="sr-only">Program audience</legend>
              {audienceOptions.map((option) => (
                <label
                  key={option.value}
                  className="flex min-w-0 cursor-pointer items-start gap-3 rounded-xl border border-border bg-surface-raised p-4 has-[:checked]:border-accent has-[:checked]:bg-accent/5"
                >
                  <input
                    type="radio"
                    name="audience"
                    value={option.value}
                    checked={audience === option.value}
                    onChange={() => setAudience(option.value)}
                    className="mt-1 size-4 shrink-0 accent-accent"
                  />
                  <span className="min-w-0">
                    <span className="block font-semibold">{option.title}</span>
                    <span className="mt-1 block text-xs leading-relaxed text-muted">
                      {option.detail}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>

            {audience === "selected_members" ? (
              <div
                className="space-y-3 rounded-xl border border-border bg-background/45 p-3 sm:p-4"
                aria-describedby={idPrefix + "-member-help"}
              >
                {selectedMemberSubmissionIds.map((memberId) => (
                  <input
                    key={memberId}
                    type="hidden"
                    name="member_id"
                    value={memberId}
                  />
                ))}
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <p className="font-semibold">Select linked members</p>
                    <p
                      id={idPrefix + "-member-help"}
                      className="mt-1 text-xs text-muted"
                    >
                      Pick one or more current linked members.
                    </p>
                  </div>
                  <p
                    className="rounded-full border border-accent/30 px-2.5 py-1 text-xs font-semibold text-accent"
                    aria-live="polite"
                  >
                    {selectedMemberSubmissionIds.length} selected
                  </p>
                </div>

                {hasNoMembers ? (
                  <p className="rounded-lg border border-dashed border-border p-4 text-sm leading-relaxed text-muted">
                    No linked members yet. When someone joins your coaching
                    roster, they will appear here. Find your members from your
                    coach dashboard, then return to choose who can purchase.
                  </p>
                ) : (
                  <>
                    <label className="block space-y-1.5">
                      <span className="text-sm font-medium">Search linked members</span>
                      <input
                        id={idPrefix + "-member-search"}
                        type="search"
                        value={memberQuery}
                        onChange={(event) =>
                          setMemberQuery(event.currentTarget.value)
                        }
                        placeholder="Search by name"
                        className="field-input"
                        aria-controls={idPrefix + "-member-list"}
                      />
                    </label>

                    {filteredMembers.length > 0 ? (
                      <ul
                        id={idPrefix + "-member-list"}
                        className="max-h-64 space-y-1 overflow-y-auto overscroll-contain rounded-lg border border-border p-2"
                        aria-label="Linked members"
                      >
                        {filteredMembers.map((member, index) => {
                          const checked = selectedMemberIds.includes(member.id);
                          const inputId =
                            idPrefix + "-member-" + index.toString();
                          return (
                            <li key={member.id}>
                              <label
                                htmlFor={inputId}
                                className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 hover:bg-surface-raised focus-within:outline-2 focus-within:outline-accent"
                              >
                                <input
                                  id={inputId}
                                  type="checkbox"
                                  value={member.id}
                                  checked={checked}
                                  onChange={(event) => {
                                    const checked = event.currentTarget.checked;
                                    setSelectedMemberIds((current) =>
                                      toggleProgramStudioMember(
                                        current,
                                        member.id,
                                        checked,
                                      ),
                                    );
                                  }}
                                  disabled={audience !== "selected_members"}
                                  className="size-4 shrink-0 accent-accent"
                                />
                                <span className="min-w-0 break-words text-sm">
                                  {member.displayName}
                                </span>
                              </label>
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted">
                        No linked members match “{memberQuery.trim()}”.
                      </p>
                    )}
                  </>
                )}
              </div>
            ) : null}
          </section>

          <section className="space-y-4 rounded-2xl border border-accent/25 bg-accent/5 p-4 sm:p-5">
            <label className="flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                name="on_platform_payments"
                value="on"
                required
                className="mt-1 size-4 shrink-0 accent-accent"
              />
              <span className="text-sm leading-relaxed">
                I agree that all payments for this program must be collected through GYMX2.
              </span>
            </label>
            <FormStatus />
            <SubmitButton
              pendingText={initial?.id ? "Saving program..." : "Saving draft..."}
              className="btn-primary min-h-12 w-full sm:w-auto"
            >
              {initial?.id ? "Save program" : "Save draft"}
            </SubmitButton>
            <p className="text-xs text-muted">
              {initial?.id
                ? "Changes apply to this program. Existing purchases keep their agreed payment terms."
                : "This saves a draft. You can review the full program before publishing."}
            </p>
          </section>
        </fieldset>
      </div>

      <aside
        aria-labelledby={idPrefix + "-preview-heading"}
        className="min-w-0 rounded-2xl border border-accent/25 bg-surface p-4 shadow-xl shadow-black/10 sm:p-6 xl:sticky xl:top-6"
      >
        <div className="flex items-start justify-between gap-3 border-b border-border pb-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-accent">
              Member view
            </p>
            <h2
              id={idPrefix + "-preview-heading"}
              className="mt-2 text-2xl leading-none"
            >
              Your offer preview
            </h2>
          </div>
          <span className="rounded-full border border-border px-2.5 py-1 text-[0.65rem] font-semibold uppercase tracking-wide text-muted">
            {initial?.published ? "Published" : "Draft"}
          </span>
        </div>

        <article className="mt-4 overflow-hidden rounded-xl border border-border bg-surface-raised">
          <ProgramArtwork
            key={`${selectedVideo?.id ?? "no-intro-video"}:${selectedVideo?.thumbnailRevision ?? "automatic"}`}
            src={selectedVideo ? `/api/videos/${selectedVideo.id}/thumbnail?revision=${encodeURIComponent(selectedVideo.thumbnailRevision ?? "automatic")}` : null}
            className="rounded-none"
          />
          <div className="space-y-3 p-4 sm:p-5">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-accent">
              Coaching program
            </p>
            <h3 className="break-words text-2xl font-bold leading-tight">
              {title.trim() || "Your program title"}
            </h3>
            <p className="whitespace-pre-line break-words text-sm leading-relaxed text-muted">
              {description.trim() ||
                "A clear description helps members understand what the program includes."}
            </p>

            <div className="flex flex-wrap items-end justify-between gap-3 border-t border-border pt-4">
              <div>
                <p className="text-[0.65rem] font-bold uppercase tracking-[0.14em] text-muted">
                  Your price
                </p>
                <p className="mt-1 text-2xl font-bold text-foreground">
                  {formattedPrice ? "$" + formattedPrice : "Set a price"}
                </p>
                <p className="text-xs text-muted">
                  {pricingMode === "monthly" ? "per month" : "one-time"}
                </p>
              </div>
              <span className="rounded-full border border-border bg-background/60 px-3 py-1.5 text-xs text-muted">
                {audienceSummary}
              </span>
            </div>

            {selectedVideo ? (
              <p className="rounded-lg border border-border bg-background/50 px-3 py-2 text-xs text-muted">
                Intro video: <span className="font-medium text-foreground">{selectedVideo.title}</span>
              </p>
            ) : null}

            <button
              type="button"
              disabled
              className="btn-primary min-h-11 w-full opacity-80"
            >
              {formattedPrice ? "Purchase button preview" : "Offer preview"}
            </button>
          </div>
        </article>
        <p className="mt-3 text-xs leading-relaxed text-muted">
          Preview only. Payment and access rules are handled by GYMX2.
        </p>
      </aside>
    </ActionForm>
  );
}
