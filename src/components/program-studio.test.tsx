import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ProgramStudioFormProps } from "./program-studio";

vi.mock("@/components/form-parts", () => ({
  ActionForm: ({ children, className }: { children: ReactNode; className?: string }) =>
    createElement("form", { className }, children),
  FormStatus: () => null,
  SubmitButton: ({ children }: { children: ReactNode }) =>
    createElement("button", { type: "submit" }, children),
}));

import { ProgramStudioForm } from "./program-studio";

const memberA = "member-avery";
const memberB = "member-kai";

function renderForm(overrides: Partial<ProgramStudioFormProps> = {}) {
  const props: ProgramStudioFormProps = {
    action: async () => ({}),
    members: [
      { id: memberA, displayName: "Avery Green" },
      { id: memberB, displayName: "Kai Morgan" },
    ],
    introVideos: [{ id: "video-ready", title: "Welcome and what to expect", thumbnailRevision: "poster-rev-a" }],
    ...overrides,
  };

  return renderToStaticMarkup(createElement(ProgramStudioForm, props));
}

describe("ProgramStudioForm", () => {
  it("renders paid one-time/monthly choices, GYMX2 payment agreement, and draft CTA", () => {
    const html = renderForm();

    expect(html).toContain('name="pricing_mode"');
    expect(html).toContain('value="one_time"');
    expect(html).toContain('value="monthly"');
    expect(html).toContain('name="price"');
    expect(html).toContain('min="10"');
    expect(html).toContain('max="999999.99"');
    expect(html).toContain('step="0.01"');
    expect(html).toContain('name="on_platform_payments"');
    expect(html).toContain('value="on"');
    expect(html).toContain("I agree that all payments for this program must be collected through GYMX2.");
    expect(html).toContain("Save draft");
    expect(html).not.toContain(">Publish<");
    expect(html).toContain("Your offer preview");
  });

  it("renders existing edit values without a publish action and previews the chosen intro video", () => {
    const html = renderForm({
      initial: {
        id: "program-existing",
        title: "Foundations of Strength",
        description: "A steady plan for building strength.",
        introVideoId: "video-ready",
        pricingMode: "monthly",
        priceCents: 2499,
        audience: "everyone",
        selectedMemberIds: [],
      },
    });

    expect(html).toContain('name="program_id" value="program-existing"');
    expect(html).toContain('name="title"');
    expect(html).toContain('value="Foundations of Strength"');
    expect(html).toContain('value="24.99"');
    expect(html).toContain("Renews monthly until canceled.");
    expect(html).toContain("separate from GYMX2 platform membership");
    expect(html).toContain("Intro video:");
    expect(html).toContain("Welcome and what to expect");
    expect(html).toContain('src="/api/videos/video-ready/thumbnail?revision=poster-rev-a"');
    expect(html).not.toContain("video-thumbnails/");
    expect(html).toContain("Save program");
    expect(html).toContain("Existing purchases keep their agreed payment terms.");
    expect(html).not.toContain(">Publish<");
  });

  it("changes the preview URL when the approved intro poster is replaced", () => {
    const html = renderForm({
      introVideos: [{
        id: "video-ready",
        title: "Welcome and what to expect",
        thumbnailRevision: "poster-rev-b",
      }],
      initial: {
        id: "program-existing",
        title: "Foundations of Strength",
        description: "",
        introVideoId: "video-ready",
        pricingMode: "one_time",
        priceCents: 1000,
        audience: "everyone",
        selectedMemberIds: [],
      },
    });

    expect(html).toContain('src="/api/videos/video-ready/thumbnail?revision=poster-rev-b"');
  });

  it("keeps the gradient artwork when no intro video is selected", () => {
    const html = renderForm();

    expect(html).toContain("bg-gradient-to-br from-accent/15");
    expect(html).not.toContain("/api/videos/");
  });

  it("submits selected linked member IDs in repeated fields and explains an empty roster", () => {
    const html = renderForm({
      initial: {
        title: "Avery's strength plan",
        description: "",
        introVideoId: null,
        pricingMode: "one_time",
        priceCents: 1000,
        audience: "selected_members",
        selectedMemberIds: [memberA, memberB],
      },
    });

    expect(html).toContain('name="audience"');
    expect(html).toContain('value="selected_members"');
    expect(html).toContain('type="hidden" name="member_id" value="member-avery"');
    expect(html).toContain('type="hidden" name="member_id" value="member-kai"');
    expect(html).toContain("2 selected");
    expect(html).toContain("Search linked members");
    expect([...html.matchAll(/name="member_id"/g)]).toHaveLength(2);
    expect(html).toContain('type="search"');

    const emptyRoster = renderForm({
      members: [],
      initial: {
        title: "",
        description: "",
        introVideoId: null,
        pricingMode: "one_time",
        priceCents: 1000,
        audience: "selected_members",
        selectedMemberIds: [],
      },
    });
    expect(emptyRoster).toContain("No linked members yet.");
    expect(emptyRoster).toContain("Find your members from your coach dashboard");
    expect(emptyRoster).not.toContain('name="member_id"');
  });

  it("labels the preview of a published program as published, not as a draft", () => {
    const initial = {
      id: "program-live",
      title: "Live program",
      description: "",
      introVideoId: null,
      pricingMode: "one_time" as const,
      priceCents: 1500,
      audience: "everyone" as const,
      selectedMemberIds: [],
    };
    expect(renderForm({ initial: { ...initial, published: true } })).toMatch(/>Published<\/span>/);
    expect(renderForm({ initial: { ...initial, published: true } })).not.toMatch(/>Draft<\/span>/);
    expect(renderForm({ initial })).toMatch(/>Draft<\/span>/);
  });
});
