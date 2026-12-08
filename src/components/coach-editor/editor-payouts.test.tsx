import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { emptyDraft } from "@/lib/coach-draft";

vi.mock("@/app/(app)/profile/coach/actions", () => ({
  prepareCoachPhoto: vi.fn(),
  saveCoachDraft: vi.fn(),
  setCoachPhoto: vi.fn(),
  submitCoachProfile: vi.fn(),
  unpublishMyProfile: vi.fn(),
}));
vi.mock("@/lib/supabase/client", () => ({ createBrowserSupabase: vi.fn() }));

import { CoachProfileEditor } from "./editor";

function render(extra: Record<string, unknown>) {
  return renderToStaticMarkup(createElement(CoachProfileEditor, {
    coachId: "00000000-0000-4000-8000-000000000003",
    coachName: "Coach Test",
    initial: emptyDraft(),
    initialPhotoUrl: null,
    initialStatus: "draft",
    reviewNote: "",
    published: false,
    initialCredentials: [],
    ...extra,
  }));
}

describe("Coach profile Get paid step", () => {
  it("lists Get paid right after Pricing when the payout box is given", () => {
    const html = render({ payouts: createElement("div", null, "payout-box") });
    expect(html).toContain("Get paid");
    expect(html.indexOf("Pricing")).toBeLessThan(html.indexOf("Get paid"));
    expect(html.indexOf("Get paid")).toBeLessThan(html.indexOf("Video"));
    expect(html).not.toContain("payout-box");
  });

  it("opens straight on the payout box from ?tab=payouts", () => {
    const html = render({ payouts: createElement("div", null, "payout-box"), initialStep: "payouts" });
    expect(html).toContain("payout-box");
    expect(html).toContain("Connect a Stripe account so members can pay you");
  });

  it("marks the step done once Stripe can take payments", () => {
    const html = render({ payouts: createElement("div", null, "payout-box"), payoutsReady: true });
    expect(html).toMatch(/✓<\/span>Get paid<span class="sr-only"> \(done\)/);
  });

  it("hides the step when no payout box is given", () => {
    const html = render({ initialStep: "payouts" });
    expect(html).not.toContain("Get paid");
    expect(html).toContain("Your headline");
  });
});
