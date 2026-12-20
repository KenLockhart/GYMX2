import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  revalidatePath: vi.fn(),
  apply: vi.fn(),
  sendEmail: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/i18n/server", () => ({ getLocale: vi.fn(async () => "en") }));
vi.mock("@/lib/auth", () => ({ requireAdmin: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: mocks.sendEmail }));
vi.mock("@/lib/email-templates", () => ({}));
vi.mock("@/lib/free-invite-emails", () => ({
  freeInviteCompAppliedEmail: vi.fn(),
  freeInviteInvitationEmail: vi.fn(),
}));
vi.mock("@/lib/supabase/env", () => ({ getSiteUrl: () => "https://gymx2.example" }));
vi.mock("@/lib/free-invites", () => ({
  applyFreeInviteToExisting: mocks.apply,
  createFreeInvite: vi.fn(),
  endFreeInviteEarly: vi.fn(),
  lookupFreeInviteAccount: vi.fn(),
  resendFreeInvite: vi.fn(),
  revokeFreeInvite: vi.fn(),
}));

import { applyFreeInviteAction } from "./actions";

describe("applyFreeInviteAction payment-method result", () => {
  beforeEach(() => vi.clearAllMocks());

  it("passes through the durable pending result, revalidates, and sends no applied email", async () => {
    const pending = {
      ok: false as const,
      code: "invite_payment_method_required",
      error: "Comp saved. The account holder must sign in and add a card at Membership to activate it.",
    };
    mocks.apply.mockResolvedValue(pending);

    await expect(applyFreeInviteAction({
      email: "member@example.test",
      role: "member",
      duration: 3,
      personalNote: "",
    })).resolves.toEqual(pending);

    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/invites");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/revenue");
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });
});
