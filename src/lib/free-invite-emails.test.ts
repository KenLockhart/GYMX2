import { describe, expect, it } from "vitest";
import type { FreeInviteListRow } from "@/lib/free-invites";
import {
  freeInviteBillingReminderEmail,
  freeInviteCompAppliedEmail,
  freeInviteEndedEmail,
  freeInviteEndingEarlyEmail,
  freeInviteInvitationEmail,
} from "./free-invite-emails";

const invite: FreeInviteListRow = {
  id: "invite-id",
  email: "member@example.com",
  firstName: "Casey",
  lastName: "Taylor",
  role: "member",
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

describe("free invite email templates", () => {
  it("distinguishes the approved non-renewing Coach invitation from ordinary timed invites", () => {
    const args = { invite: { ...invite, role: "coach" as const, duration: 6 as const },
      plaintextCode: "TESTCODE", siteUrl: "https://gymx2.example" };
    const special = freeInviteInvitationEmail({ ...args, deferred: true });
    expect(special.text).toContain("No card is required");
    expect(special.text).toContain("verify your email");
    expect(special.text).toContain("https://gymx2.example/signup#invite=TESTCODE");
    expect(special.text).not.toContain("add a card during signup");
    expect(freeInviteInvitationEmail(args).text).toContain("add a card during signup");
  });
  it("puts the code in a fragment link and plain text, and escapes supplied note and code", () => {
    const email = freeInviteInvitationEmail({
      invite,
      plaintextCode: "A&<CODE",
      siteUrl: "https://gymx2.example",
      personalNote: "Welcome <script>alert('x')</script> & enjoy",
    });

    expect(email.subject).toBe("Your GYMX2 invitation");
    expect(email.html).toContain("GYMX2");
    expect(email.html).toContain("#invite=A%26%3CCODE");
    expect(email.text).toContain("Invitation code: A&<CODE");
    expect(email.html).toContain("Invitation code: A&amp;&lt;CODE");
    expect(email.html).toContain("Welcome &lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt; &amp; enjoy");
    expect(email.html).not.toContain("<script>alert('x')</script>");
    expect(email.text).toContain("GYMX2 base plan subscription");
  });

  it("explains that lifetime invitations do not require a card", () => {
    const email = freeInviteInvitationEmail({
      invite: { ...invite, role: "coach", duration: "lifetime" },
      plaintextCode: "INVITE12345",
      siteUrl: "https://gymx2.example",
      locale: "es",
    });

    expect(email.subject).toBe("Tu invitación a GYMX2");
    expect(email.text).toContain("no requiere tarjeta");
    expect(email.text).toContain("Coach");
  });

  it("uses the end date for a comp applied to an existing account", () => {
    const email = freeInviteCompAppliedEmail({
      invite: { ...invite, status: "active_comp", compEndsAt: "2027-03-19T00:00:00.000Z" },
      accountUrl: "https://preview.gymx2.example/membership",
      personalNote: "Welcome <script>nope</script> & enjoy",
    });

    expect(email.text).toContain("applied to your existing Member subscription");
    expect(email.text).toContain("scheduled to end on");
    expect(email.html).toContain("Welcome &lt;script&gt;nope&lt;/script&gt; &amp; enjoy");
    expect(email.html).not.toContain("<script>nope</script>");
    expect(email.html).toContain('href="https://preview.gymx2.example/membership"');
  });

  it("distinguishes the upcoming invoice total from the base-plan line and explains how to cancel", () => {
    const email = freeInviteBillingReminderEmail({
      chargeDate: "Jan 2, 2027",
      amountCents: 2945,
      basePlanAmountCents: 800,
      cancelUrl: "https://gymx2.example/membership",
    });

    expect(email.text).toContain("estimated at $29.45 after credits");
    expect(email.text).toContain("includes $8.00 for the GYMX2 base plan");
    expect(email.text).toContain("Add-ons billed on that invoice are included in the total");
    expect(email.text).toContain("cancel your membership before the date");
  });

  it("explains the invoice estimate and included base-plan line in Spanish", () => {
    const email = freeInviteBillingReminderEmail({
      locale: "es",
      chargeDate: "2 ene 2027",
      amountCents: 2945,
      basePlanAmountCents: 800,
    });

    expect(email.text).toMatch(/USD\s*29\.45, después de créditos/);
    expect(email.text).toMatch(/incluye USD\s*8\.00 del plan base de GYMX2/);
  });

  it("does not promise a provisional early-ending date and directs members to the confirmed date", () => {
    const email = freeInviteEndingEarlyEmail({
      endDate: "Dec 26, 2026",
      requiresCard: true,
    });

    expect(email.text).toContain("at least seven days after this notice");
    expect(email.text).toContain("Check your Membership page for the confirmed date");
    expect(email.text).not.toContain("Dec 26, 2026");
    expect(email.text).toContain("Add a card before the end date");
    expect(email.text).toContain("access will be limited");

    const spanish = freeInviteEndingEarlyEmail({
      locale: "es",
      endDate: "26 dic 2026",
      requiresCard: true,
    });
    expect(spanish.text).toContain("al menos siete días después de este aviso");
    expect(spanish.text).toContain("Consulta la página de Membresía para ver la fecha confirmada");
    expect(spanish.text).not.toContain("26 dic 2026");
  });

  it("explains regular billing or adding a card after the comp ends", () => {
    const paid = freeInviteEndedEmail({
      billingDate: "Jan 2, 2027",
      amountCents: 800,
    });
    const lifetime = freeInviteEndedEmail({ requiresCard: true });

    expect(paid.text).toContain("Regular billing for the GYMX2 base plan of $8.00 per month starts on Jan 2, 2027");
    expect(lifetime.text).toContain("Add a card to continue using your GYMX2 subscription");
  });
});
