import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAccount: vi.fn(),
  requireAuthenticatedAccount: vi.fn(),
  redirect: vi.fn(),
  loadSharing: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  requireAccount: mocks.requireAccount,
  requireAuthenticatedAccount: mocks.requireAuthenticatedAccount,
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock("@/lib/nutrition-journal-sharing-server", () => ({
  loadMyNutritionJournalSharing: mocks.loadSharing,
}));
vi.mock("./actions", () => ({ saveNutritionJournalSharingChoice: "save-consent" }));

import NutritionJournalSharingPage, { generateMetadata } from "./page";

const choices = [
  {
    professional_id: "c7300000-0000-4000-8000-000000000003",
    professional_name: "Coach Lee",
    professional_kind: "coach" as const,
    consent_status: "pending" as const,
    eligible: true,
  },
  {
    professional_id: "c7300000-0000-4000-8000-000000000004",
    professional_name: "Nutritionist Rivera",
    professional_kind: "nutritionist" as const,
    consent_status: "yes" as const,
    eligible: true,
  },
  {
    professional_id: "c7300000-0000-4000-8000-000000000005",
    professional_name: "Coach Kim",
    professional_kind: "coach" as const,
    consent_status: "no" as const,
    eligible: true,
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAuthenticatedAccount.mockResolvedValue({ profile: { id: "member-id", role: "member", locale: "en" } });
  mocks.requireAccount.mockRejectedValue(new Error("membership entitlement required"));
  mocks.redirect.mockImplementation((path: string) => { throw new Error("REDIRECT:" + path); });
  mocks.loadSharing.mockResolvedValue({ choices, feedback: [], weekStart: "2026-12-14", weekEnd: "2026-12-20" });
});

describe("nutrition journal sharing settings page", () => {
  it("renders one first-time yes/no question and collapsed editable saved choices", async () => {
    const html = renderToStaticMarkup(await NutritionJournalSharingPage({ searchParams: Promise.resolve({}) }));

    expect(html).toContain("Coach Lee");
    expect(html).toContain("Nutritionist Rivera");
    expect(html).toContain("A connected professional is waiting for your sharing choice");
    expect(html.match(/Choose yes or no for this professional\./g)).toHaveLength(1);
    expect(html.match(/Choose the updated setting for this professional\./g)).toHaveLength(2);
    expect(html.match(/<details/g)).toHaveLength(2);
    expect(html.match(/<details[^>]*>/g)?.every((tag) => !tag.includes("open"))).toBe(true);
    expect(html.match(/Change sharing/g)).toHaveLength(2);
    expect(html).toContain("Yes, share my current week&#x27;s summary with this professional now and each week until I turn sharing off");
    expect(html).toContain("Sharing the current week can show entries from earlier this week");
    expect(html).toContain('href="/nutrition-journal"');
    expect(mocks.requireAuthenticatedAccount).toHaveBeenCalledOnce();
    expect(mocks.requireAccount).not.toHaveBeenCalled();
    expect(mocks.loadSharing).toHaveBeenCalledOnce();
  });

  it("uses authenticated-only access for metadata and keeps the member role gate", async () => {
    await expect(generateMetadata()).resolves.toEqual({ title: "Journal sharing" });
    expect(mocks.requireAuthenticatedAccount).toHaveBeenCalledOnce();
    expect(mocks.requireAccount).not.toHaveBeenCalled();

    mocks.requireAuthenticatedAccount.mockResolvedValue({ profile: { id: "coach-id", role: "coach", locale: "en" } });
    await expect(NutritionJournalSharingPage({ searchParams: Promise.resolve({}) }))
      .rejects.toThrow("REDIRECT:/dashboard");
    expect(mocks.loadSharing).not.toHaveBeenCalled();
  });
});
