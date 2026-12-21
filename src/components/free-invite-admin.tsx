"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import {
  applyFreeInviteAction,
  createFreeInviteAction,
  endFreeInviteEarlyAction,
  lookupFreeInviteAccountAction,
  resendFreeInviteAction,
  revokeFreeInviteAction,
} from "@/app/(app)/admin/invites/actions";
import type {
  FreeInviteAccountLookup,
  FreeInviteDuration,
  FreeInviteFilters,
  FreeInviteListRow,
  FreeInviteRole,
  FreeInviteStatus,
} from "@/lib/free-invites";

const ROLES: Array<{ value: FreeInviteRole; label: string }> = [
  { value: "member", label: "Member" },
  { value: "coach", label: "Coach" },
  { value: "nutritionist", label: "Nutritionist" },
  { value: "coach_nutritionist", label: "Coach + Nutritionist" },
];

const DURATIONS: Array<{ value: Exclude<FreeInviteDuration, "lifetime">; label: string }> = [
  { value: 1, label: "1 month" },
  { value: 3, label: "3 months" },
  { value: 6, label: "6 months" },
  { value: 12, label: "12 months" },
];

const STATUSES: Array<{ value: FreeInviteStatus; label: string }> = [
  { value: "pending", label: "Pending" },
  { value: "accepted", label: "Accepted" },
  { value: "expired", label: "Expired" },
  { value: "revoked", label: "Revoked" },
  { value: "active_comp", label: "Active comp" },
  { value: "converted", label: "Converted" },
  { value: "ended", label: "Ended" },
];

function date(value: string | null, time = false) {
  if (!value) return "—";
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    ...(time ? { timeStyle: "short" as const } : {}),
  }).format(parsed);
}

function displayRole(role: FreeInviteRole) {
  return ROLES.find((option) => option.value === role)?.label ?? role;
}

function displayExistingRole(role?: string) {
  return ROLES.find((option) => option.value === role)?.label ?? role ?? "unknown role";
}

function displayDuration(duration: FreeInviteDuration) {
  return duration === "lifetime" ? "Lifetime" : `${duration} ${duration === 1 ? "month" : "months"}`;
}

function displayStatus(status: FreeInviteStatus) {
  return STATUSES.find((option) => option.value === status)?.label ?? status;
}

function canEndActiveComp(
  invite: Pick<FreeInviteListRow, "status" | "duration" | "compStartedAt">,
  isOwner: boolean,
  now: number,
) {
  if (invite.status !== "active_comp") return false;
  if (invite.duration === "lifetime") return isOwner;
  if (!invite.compStartedAt) return false;
  const startedAt = Date.parse(invite.compStartedAt);
  return Number.isFinite(startedAt) && startedAt <= now;
}
function canCreateFromLookup(lookup: FreeInviteAccountLookup | null) {
  return lookup?.kind === "not_found" ||
    (lookup?.kind === "closed_or_rejected" && !lookup.accountId);
}

function defaultLookupMessage(lookup: FreeInviteAccountLookup) {
  if (lookup.message) return lookup.message;
  switch (lookup.kind) {
    case "not_found":
      return "No account was found for this email. You can send a signup invitation.";
    case "same_role":
      return `This email already has a ${displayExistingRole(lookup.existingRole)} account. Apply the comp to that account instead of creating another one.`;
    case "can_add_role":
      return "This account can be upgraded to Coach + Nutritionist. Apply the comp to the existing account; credential review still applies to the new professional role.";
    case "unrelated_role":
      return `This email already has an unrelated account${lookup.existingRole ? ` (${displayExistingRole(lookup.existingRole)})` : ""}. Use a separate email address for this role.`;
    case "closed_or_rejected":
      return lookup.accountId
        ? "A closed or rejected account was found. After you confirm, you can reopen it and apply the comp. Its credential decisions and financial history will be preserved."
        : "A closed or rejected account record was found, but there is no account left to reopen. Confirm you reviewed its status before sending a new signup invitation.";
    case "invalid":
      return "Enter a valid email address and role before looking up an account.";
  }
}

export function isCurrentFreeInviteLookup(
  requestId: number,
  currentRequestId: number,
  requestedEmail: string,
  currentEmail: string,
  requestedRole: FreeInviteRole,
  currentRole: FreeInviteRole,
) {
  return requestId === currentRequestId &&
    requestedEmail === currentEmail &&
    requestedRole === currentRole;
}

export function settleFreeInviteMutation<T>(
  result: { ok: true; data: T } | { ok: false; error: string; code?: string },
  onSuccess: (data: T) => void,
  onError: (error: string) => void,
  refresh: () => void,
  onNotice: (message: string) => void = onError,
) {
  if (result.ok) onSuccess(result.data);
  else if (result.code === "invite_payment_method_required") onNotice(result.error);
  else onError(result.error);
  refresh();
}

export function FreeInviteAdmin({
  invites,
  filters,
  isOwner,
  loadError,
}: {
  invites: FreeInviteListRow[];
  filters: FreeInviteFilters;
  isOwner: boolean;
  loadError?: string;
}) {
  const router = useRouter();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const [pending, startTransition] = useTransition();
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [role, setRole] = useState<FreeInviteRole>("member");
  const [duration, setDuration] = useState<FreeInviteDuration>(1);
  const [personalNote, setPersonalNote] = useState("");
  const [lookup, setLookup] = useState<FreeInviteAccountLookup | null>(null);
  const [closedAccountConfirmed, setClosedAccountConfirmed] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [feedbackError, setFeedbackError] = useState(false);
  const lookupRequestId = useRef(0);
  const lookupContext = useRef<{ email: string; role: FreeInviteRole }>({ email: "", role: "member" });

  function clearLookup(nextEmail = email, nextRole = role) {
    lookupContext.current = { email: nextEmail.trim().toLowerCase(), role: nextRole };
    lookupRequestId.current += 1;
    setLookup(null);
    setClosedAccountConfirmed(false);
    setFeedback("");
  }

  function checkAccount() {
    const requestedEmail = email.trim().toLowerCase();
    const requestedRole = role;
    lookupContext.current = { email: requestedEmail, role: requestedRole };
    const requestId = ++lookupRequestId.current;
    setLookup(null);
    setClosedAccountConfirmed(false);
    setFeedback("");
    startTransition(async () => {
      const result = await lookupFreeInviteAccountAction({ email: requestedEmail, role: requestedRole });
      if (!isCurrentFreeInviteLookup(
        requestId,
        lookupRequestId.current,
        requestedEmail,
        lookupContext.current.email,
        requestedRole,
        lookupContext.current.role,
      )) return;
      if (!result.ok) {
        setFeedback(result.error);
        setFeedbackError(true);
        return;
      }
      setLookup(result.data);
      setFeedbackError(false);
    });
  }

  function runMutation(
    call: () => Promise<{ ok: true; data: { invite: FreeInviteListRow } } | { ok: false; error: string; code?: string }>,
    successMessage: string,
  ) {
    setFeedback("");
    startTransition(async () => {
      const result = await call();
      settleFreeInviteMutation(
        result,
        () => { setFeedback(successMessage); setFeedbackError(false); },
        (error) => { setFeedback(error); setFeedbackError(true); },
        () => router.refresh(),
        (message) => { setFeedback(message); setFeedbackError(false); },
      );
    });
  }

  function sendInvite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!lookup || !canCreateFromLookup(lookup)) return;
    if (lookup.kind === "closed_or_rejected" && !closedAccountConfirmed) return;
    runMutation(
      () => createFreeInviteAction({
        email,
        firstName,
        lastName,
        role,
        duration,
        personalNote,
        confirmClosedAccount: lookup.kind === "closed_or_rejected" && closedAccountConfirmed,
      }),
      "Invitation sent. The code is shown in the email and is never displayed here.",
    );
  }

  function applyToExisting() {
    runMutation(
      () => applyFreeInviteAction({
        email,
        role,
        duration,
        personalNote,
        confirmClosedAccount: lookup?.kind === "closed_or_rejected" && closedAccountConfirmed,
      }),
      lookup?.kind === "closed_or_rejected"
        ? "Account reopened and comp applied. A confirmation email was sent."
        : "Comp applied to the existing account. A confirmation email was sent.",
    );
  }

  function mutateRow(
    action: (id: string) => Promise<{ ok: true; data: { invite: FreeInviteListRow } } | { ok: false; error: string }>,
    row: FreeInviteListRow,
    message: string,
  ) {
    runMutation(() => action(row.id), message);
  }

  const canApplyExisting = lookup?.kind === "same_role" || lookup?.kind === "can_add_role" ||
    (lookup?.kind === "closed_or_rejected" && Boolean(lookup.accountId));
  const blockedByUnrelatedRole = lookup?.kind === "unrelated_role";
  const maySend = canCreateFromLookup(lookup) &&
    (lookup?.kind !== "closed_or_rejected" || closedAccountConfirmed);

  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <h1 className="text-5xl">Free Invites</h1>
        <p className="max-w-3xl text-muted">
          Comp only the GYMX2 subscription. Programs, meal plans, ebooks, Armory purchases, and the Affiliate fee stay separate.
        </p>
      </header>

      <section aria-labelledby="free-invite-create-title" className="space-y-4 rounded-xl border border-border bg-surface p-5">
        <div>
          <h2 id="free-invite-create-title" className="text-2xl font-semibold">Create a comp invitation</h2>
          <p className="mt-1 text-sm text-muted">
            Check the email first. Existing accounts get a comp applied to their current subscription instead of a signup code.
          </p>
        </div>

        <form onSubmit={sendInvite} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-1.5 sm:col-span-2">
              <span className="text-sm font-medium">Email</span>
              <input
                className="field-input"
                type="email"
                autoComplete="email"
                maxLength={254}
                value={email}
                onChange={(event) => { setEmail(event.target.value); clearLookup(event.target.value, role); }}
                required
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">First name (optional)</span>
              <input className="field-input" autoComplete="given-name" maxLength={80} value={firstName} onChange={(event) => setFirstName(event.target.value)} />
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Last name (optional)</span>
              <input className="field-input" autoComplete="family-name" maxLength={80} value={lastName} onChange={(event) => setLastName(event.target.value)} />
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Role</span>
              <select className="field-input" value={role} onChange={(event) => { const nextRole = event.target.value as FreeInviteRole; setRole(nextRole); clearLookup(email, nextRole); }}>
                {ROLES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Comp duration</span>
          <select className="field-input" value={duration} onChange={(event) => { setDuration(event.target.value === "lifetime" ? "lifetime" : Number(event.target.value) as Exclude<FreeInviteDuration, "lifetime">); clearLookup(email, role); }}>
                {DURATIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                <option value="lifetime" disabled={!isOwner}>Lifetime{isOwner ? "" : " (owner only)"}</option>
              </select>
              <span className="block text-xs text-muted">
                {isOwner ? "Lifetime comps do not require a card at signup." : "Only the owner can create a Lifetime comp."}
              </span>
            </label>
            <label className="block space-y-1.5 sm:col-span-2">
              <span className="text-sm font-medium">Personal note (optional)</span>
              <textarea className="field-input min-h-24" maxLength={1000} value={personalNote} onChange={(event) => setPersonalNote(event.target.value)} />
              <span className="block text-xs text-muted">This note will appear in the invitation email.</span>
            </label>
          </div>

          <button type="button" className="btn-secondary" disabled={pending || !email.trim()} onClick={checkAccount}>
            {pending && !lookup ? "Checking…" : "Check existing account"}
          </button>

          {lookup && (
            <div className={`space-y-3 rounded-lg border p-4 ${lookup.kind === "unrelated_role" ? "border-danger" : lookup.kind === "closed_or_rejected" ? "border-warning" : "border-border"}`} aria-live="polite">
              <p className="text-sm font-medium">{defaultLookupMessage(lookup)}</p>
              {lookup.kind === "closed_or_rejected" && (
                <label className="flex items-start gap-2 text-sm">
                  <input className="mt-1 size-4 accent-accent" type="checkbox" checked={closedAccountConfirmed} onChange={(event) => setClosedAccountConfirmed(event.target.checked)} />
                  <span>{lookup.accountId
                    ? "I reviewed this closed or rejected account and explicitly authorize reopening it and applying the comp."
                    : "I reviewed the closed or rejected account record and explicitly confirm sending a new signup invitation to this email."}</span>
                </label>
              )}
              {lookup.kind === "can_add_role" && (
                <p className="text-sm text-muted">The current account remains one account. Admin reviews the added professional capability before its tools unlock.</p>
              )}
              {canApplyExisting && (
                <button type="button" className="btn-primary" disabled={pending || (lookup?.kind === "closed_or_rejected" && !closedAccountConfirmed)} onClick={applyToExisting}>
                  {pending
                    ? "Applying…"
                    : lookup?.kind === "closed_or_rejected"
                      ? "Reopen account and apply comp"
                      : "Apply comp to existing account"}
                </button>
              )}
              {maySend && (
                <button type="submit" className="btn-primary" disabled={pending}>
                  {pending ? "Sending…" : "Send signup invitation"}
                </button>
              )}
              {blockedByUnrelatedRole && <p className="text-sm text-danger">A separate email address is required for this role.</p>}
            </div>
          )}
        </form>

        {feedback && (
          <p role={feedbackError ? "alert" : "status"} className={`text-sm ${feedbackError ? "text-danger" : "text-success"}`}>
            {feedback}
          </p>
        )}
      </section>

      <section aria-labelledby="free-invite-list-title" className="space-y-4">
        <div>
          <h2 id="free-invite-list-title" className="text-2xl font-semibold">Invitations and comps</h2>
          <p className="mt-1 text-sm text-muted">Pending codes expire after 14 days. Resending replaces the old code.</p>
        </div>

        <form method="get" className="grid gap-3 rounded-xl border border-border bg-surface p-4 sm:grid-cols-3 lg:grid-cols-6">
          <label className="block space-y-1">
            <span className="text-xs font-medium">Role</span>
            <select className="field-input" name="role" defaultValue={filters.role ?? ""}>
              <option value="">All roles</option>
              {ROLES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium">Duration</span>
            <select className="field-input" name="duration" defaultValue={filters.duration ?? ""}>
              <option value="">All durations</option>
              {DURATIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              <option value="lifetime">Lifetime</option>
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium">Status</span>
            <select className="field-input" name="status" defaultValue={filters.status ?? ""}>
              <option value="">All statuses</option>
              {STATUSES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium">Sent by</span>
            <input className="field-input" type="email" name="sentBy" maxLength={254} defaultValue={filters.sentBy ?? ""} />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium">Sent from</span>
            <input className="field-input" type="date" name="fromDate" defaultValue={filters.fromDate ?? ""} />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium">Sent through</span>
            <input className="field-input" type="date" name="toDate" defaultValue={filters.toDate ?? ""} />
          </label>
          <div className="flex gap-2 sm:col-span-3 lg:col-span-6">
            <button type="submit" className="btn-secondary">Apply filters</button>
            <a href="/admin/invites" className="btn-secondary">Clear filters</a>
          </div>
        </form>

        {loadError && <p role="alert" className="text-sm text-danger">{loadError}</p>}

        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[1100px] border-collapse text-left text-sm">
            <caption className="sr-only">Free invitations, comp status, and actions</caption>
            <thead className="bg-surface-raised text-xs uppercase tracking-wide text-muted">
              <tr>
                <th scope="col" className="p-3">Email</th>
                <th scope="col" className="p-3">Name</th>
                <th scope="col" className="p-3">Role</th>
                <th scope="col" className="p-3">Duration</th>
                <th scope="col" className="p-3">Status</th>
                <th scope="col" className="p-3">Sent by</th>
                <th scope="col" className="p-3">Sent at</th>
                <th scope="col" className="p-3">Expires at</th>
                <th scope="col" className="p-3">Comp end date</th>
                <th scope="col" className="p-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border bg-surface">
              {invites.map((invite) => (
                <tr key={invite.id}>
                  <td className="p-3 font-medium">{invite.email}</td>
                  <td className="p-3">{[invite.firstName, invite.lastName].filter(Boolean).join(" ") || "—"}</td>
                  <td className="p-3">{displayRole(invite.role)}</td>
                  <td className="p-3">{displayDuration(invite.duration)}</td>
                  <td className="p-3">{displayStatus(invite.status)}</td>
                  <td className="p-3">{invite.sentByEmail ?? "—"}</td>
                  <td className="p-3">{date(invite.sentAt, true)}</td>
                  <td className="p-3">{date(invite.expiresAt)}</td>
                  <td className="p-3">{date(invite.earlyEndAt ?? invite.compEndsAt)}</td>
                  <td className="p-3">
                    <div className="flex flex-wrap gap-2">
                      {(invite.duration !== "lifetime" || isOwner) && (invite.status === "pending" || invite.status === "expired") && (
                        <button type="button" className="btn-secondary px-3 py-1.5" disabled={pending} onClick={() => mutateRow(resendFreeInviteAction, invite, "A new invitation code was sent.")}>Resend</button>
                      )}
                      {(invite.duration !== "lifetime" || isOwner) && invite.status === "pending" && (
                        <>
                          <button type="button" className="btn-secondary px-3 py-1.5" disabled={pending} onClick={() => {
                            if (window.confirm(`Revoke the invitation for ${invite.email}? The current code will stop working.`))
                              mutateRow(revokeFreeInviteAction, invite, "Invitation revoked.");
                          }}>Revoke</button>
                        </>
                      )}
                      {canEndActiveComp(invite, isOwner, now) && (
                        <button type="button" className="btn-secondary px-3 py-1.5" disabled={pending} onClick={() => {
                          if (window.confirm(`End the comp for ${invite.email}? A seven-day billing notice will be queued.`))
                            mutateRow(endFreeInviteEarlyAction, invite, "Seven-day ending notice queued. The scheduled date appears after email delivery.");
                        }}>End comp early</button>
                      )}
                      {((invite.duration === "lifetime" && !isOwner) || (invite.status === "active_comp" && !canEndActiveComp(invite, isOwner, now)) || (invite.status !== "pending" && invite.status !== "expired" && invite.status !== "active_comp")) && <span className="text-muted">—</span>}
                    </div>
                  </td>
                </tr>
              ))}
              {invites.length === 0 && (
                <tr><td colSpan={10} className="p-8 text-center text-muted">No invitations match these filters.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
