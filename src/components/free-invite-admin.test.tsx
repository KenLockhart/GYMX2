import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { FreeInviteListRow } from "@/lib/free-invites";

const mocks = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/app/(app)/admin/invites/actions", () => ({
  applyFreeInviteAction: vi.fn(),
  createFreeInviteAction: vi.fn(),
  endFreeInviteEarlyAction: vi.fn(),
  lookupFreeInviteAccountAction: vi.fn(),
  resendFreeInviteAction: vi.fn(),
  revokeFreeInviteAction: vi.fn(),
}));

import { FreeInviteAdmin } from "./free-invite-admin";
import {
  isCurrentFreeInviteLookup,
  settleFreeInviteMutation,
} from "./free-invite-admin";

const pending: FreeInviteListRow = {
  id: "pending-id",
  email: "pending@example.com",
  firstName: "Pending",
  lastName: "Invite",
  role: "coach_nutritionist",
  duration: 3,
  status: "pending",
  sentByEmail: "admin@example.com",
  sentAt: "2026-12-19T12:00:00.000Z",
  expiresAt: "2027-01-02T12:00:00.000Z",
  compStartedAt: null,
  compEndsAt: null,
  earlyEndAt: null,
  createdAt: "2026-12-19T12:00:00.000Z",
  updatedAt: "2026-12-19T12:00:00.000Z",
};

const active: FreeInviteListRow = {
  ...pending,
  id: "active-id",
  email: "active@example.com",
  status: "active_comp",
  duration: "lifetime",
  compStartedAt: "2026-12-20T12:00:00.000Z",
  compEndsAt: null,
};

const expired: FreeInviteListRow = {
  ...pending,
  id: "expired-id",
  email: "expired@example.com",
  status: "expired",
  expiresAt: "2026-12-18T12:00:00.000Z",
};

function markup(isOwner: boolean, invites: FreeInviteListRow[] = [pending, active, expired]) {
  return renderToStaticMarkup(
    <FreeInviteAdmin
      invites={invites}
      filters={{ role: "coach_nutritionist", status: "pending" }}
      isOwner={isOwner}
    />,
  );
}

function rowMarkup(html: string, email: string) {
  const index = html.indexOf(email);
  const start = html.lastIndexOf("<tr", index);
  const end = html.indexOf("</tr>", index);
  if (index < 0 || start < 0 || end < 0) throw new Error(`Missing rendered row for ${email}`);
  return html.slice(start, end);
}

describe("Free Invite admin UI", () => {
  it("shows the account lookup, invite fields, and requested filters", () => {
    const html = markup(true);

    for (const label of [
      "Email",
      "First name (optional)",
      "Last name (optional)",
      "Role",
      "Comp duration",
      "Personal note (optional)",
      "Check existing account",
      "Sent by",
      "Sent from",
      "Sent through",
    ]) expect(html).toContain(label);
    expect(html).toContain("Apply filters");
    expect(html).toContain('value="coach_nutritionist" selected=""');
    expect(html).toContain('value="pending" selected=""');
  });

  it("shows all invite columns and status-appropriate row actions", () => {
    const html = markup(true);

    for (const label of [
      "Email",
      "Name",
      "Role",
      "Duration",
      "Status",
      "Sent by",
      "Sent at",
      "Expires at",
      "Comp end date",
      "Actions",
    ]) expect(html).toContain(label);
    expect(html).toContain("pending@example.com");
    expect(html).toContain("Coach + Nutritionist");
    expect(html).toContain("Active comp");
    expect(html).toContain("Resend");
    expect(html).toContain("Revoke");
    expect(html).toContain("End comp early");

    const expiredIndex = html.indexOf("expired@example.com");
    const expiredRow = html.slice(html.lastIndexOf("<tr", expiredIndex), html.indexOf("</tr>", expiredIndex));
    expect(expiredRow).toContain("Resend");
    expect(expiredRow).not.toContain("Revoke");
  });

  it("hides Lifetime mutations from non-owner admins while retaining finite actions", () => {
    const pendingLifetime = { ...pending, id: "pending-lifetime", email: "pending-lifetime@example.com", duration: "lifetime" as const };
    const expiredLifetime = { ...expired, id: "expired-lifetime", email: "expired-lifetime@example.com", duration: "lifetime" as const };
    const activeFinite = { ...active, id: "active-finite", email: "active-finite@example.com", duration: 3 as const, compEndsAt: "2027-03-20T12:00:00.000Z" };
    const html = markup(false, [pendingLifetime, expiredLifetime, active, pending, expired, activeFinite]);

    expect(rowMarkup(html, pendingLifetime.email)).not.toContain(">Resend</button>");
    expect(rowMarkup(html, pendingLifetime.email)).not.toContain(">Revoke</button>");
    expect(rowMarkup(html, expiredLifetime.email)).not.toContain(">Resend</button>");
    expect(rowMarkup(html, expiredLifetime.email)).not.toContain(">Revoke</button>");
    expect(rowMarkup(html, active.email)).not.toContain(">End comp early</button>");

    expect(rowMarkup(html, pending.email)).toContain(">Resend</button>");
    expect(rowMarkup(html, pending.email)).toContain(">Revoke</button>");
    expect(rowMarkup(html, expired.email)).toContain(">Resend</button>");
    expect(rowMarkup(html, expired.email)).not.toContain(">Revoke</button>");
    expect(rowMarkup(html, activeFinite.email)).toContain(">End comp early</button>");
  });

  it("keeps available Lifetime actions for the owner", () => {
    const pendingLifetime = { ...pending, id: "pending-lifetime", email: "pending-lifetime@example.com", duration: "lifetime" as const };
    const expiredLifetime = { ...expired, id: "expired-lifetime", email: "expired-lifetime@example.com", duration: "lifetime" as const };
    const lifetimeWithoutStart = { ...active, compStartedAt: null };
    const html = markup(true, [pendingLifetime, expiredLifetime, lifetimeWithoutStart]);

    expect(rowMarkup(html, pendingLifetime.email)).toContain(">Resend</button>");
    expect(rowMarkup(html, pendingLifetime.email)).toContain(">Revoke</button>");
    expect(rowMarkup(html, expiredLifetime.email)).toContain(">Resend</button>");
    expect(rowMarkup(html, expiredLifetime.email)).not.toContain(">Revoke</button>");
    expect(rowMarkup(html, lifetimeWithoutStart.email)).toContain(">End comp early</button>");
  });
  it("offers finite early-end only after a valid comp start", () => {
    const now = new Date("2026-12-21T12:00:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);
    try {
      const activeFinite = { ...active, duration: 3 as const, compEndsAt: "2027-03-21T12:00:00.000Z" };
      const pastStart = { ...activeFinite, id: "past-start", email: "past-start@example.com", compStartedAt: "2026-12-20T12:00:00.000Z" };
      const startAtNow = { ...activeFinite, id: "start-at-now", email: "start-at-now@example.com", compStartedAt: now.toISOString() };
      const futureStart = { ...activeFinite, id: "future-start", email: "future-start@example.com", compStartedAt: "2027-01-10T12:00:00.000Z" };
      const invalidStart = { ...activeFinite, id: "invalid-start", email: "invalid-start@example.com", compStartedAt: "not-a-date" };
      const missingStart = { ...activeFinite, id: "missing-start", email: "missing-start@example.com", compStartedAt: null };
      const html = markup(false, [pastStart, startAtNow, futureStart, invalidStart, missingStart]);

      expect(rowMarkup(html, pastStart.email)).toContain(">End comp early</button>");
      expect(rowMarkup(html, startAtNow.email)).toContain(">End comp early</button>");
      expect(rowMarkup(html, futureStart.email)).not.toContain(">End comp early</button>");
      expect(rowMarkup(html, invalidStart.email)).not.toContain(">End comp early</button>");
      expect(rowMarkup(html, missingStart.email)).not.toContain(">End comp early</button>");
    } finally {
      vi.useRealTimers();
    }
  });
  it("does not apply a delayed lookup result after the email or role changes", async () => {
    let resolveLookup!: (value: { ok: true; data: { kind: "not_found" } }) => void;
    const delayed = new Promise<{ ok: true; data: { kind: "not_found" } }>((resolve) => { resolveLookup = resolve; });
    let currentRequestId = 1;
    const currentEmail = "second@example.com";
    const currentRole: FreeInviteListRow["role"] = "coach";
    let applied = false;
    const applyWhenCurrent = delayed.then((result) => {
      if (isCurrentFreeInviteLookup(1, currentRequestId, "first@example.com", currentEmail, "member", currentRole)) {
        applied = result.ok;
      }
    });

    currentRequestId += 1;
    resolveLookup({ ok: true, data: { kind: "not_found" } });
    await applyWhenCurrent;

    expect(applied).toBe(false);
  });

  it("refreshes after email failure and renders the persisted invite from refreshed props", () => {
    const onError = vi.fn();
    const onSuccess = vi.fn();
    const refresh = vi.fn();
    settleFreeInviteMutation({ ok: false, error: "Invite created, but email delivery failed." }, onSuccess, onError, refresh);

    expect(onError).toHaveBeenCalledWith("Invite created, but email delivery failed.");
    expect(onSuccess).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledOnce();

    const created = { ...pending, id: "email-failed-id", email: "created@example.com" };
    const refreshedMarkup = markup(true, [created]);
    expect(refreshedMarkup).toContain("created@example.com");
    expect(refreshedMarkup).toContain("Resend");
  });

  it("shows payment setup required as a status, not a false active-comp success", () => {
    const onError = vi.fn();
    const onNotice = vi.fn();
    const onSuccess = vi.fn();
    const refresh = vi.fn();
    settleFreeInviteMutation(
      {
        ok: false,
        code: "invite_payment_method_required",
        error: "Comp saved. The account holder must sign in and add a card at Membership to activate it.",
      },
      onSuccess,
      onError,
      refresh,
      onNotice,
    );
    expect(onNotice).toHaveBeenCalledWith("Comp saved. The account holder must sign in and add a card at Membership to activate it.");
    expect(onError).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("enables Lifetime selection only for the owner", () => {
    const owner = markup(true);
    const admin = markup(false);

    expect(owner).toContain('<option value="lifetime">Lifetime</option>');
    expect(admin).toContain('<option value="lifetime" disabled="">Lifetime (owner only)</option>');
    expect(admin).toContain("Only the owner can create a Lifetime comp.");
  });
});
