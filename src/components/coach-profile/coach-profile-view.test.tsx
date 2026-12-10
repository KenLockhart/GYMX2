import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CoachProfileView } from "../../lib/coach-profile";
import { SAMPLE_COACH } from "../../lib/coach-sample";
import { CoachProfile } from "./coach-profile-view";

vi.mock("./profile-client", () => ({
  LocalDateTime: () => null,
  SaveCoachButton: () => null,
}));

function renderCoachProfile(
  photoUrl: string | null,
  overrides: Partial<CoachProfileView> = {},
) {
  return renderToStaticMarkup(
    createElement(CoachProfile, {
      profile: {
        ...SAMPLE_COACH,
        id: "coach-fixture",
        sample: false,
        name: "Coach Regression",
        firstName: "Regression",
        photoUrl,
        match: null,
        intro: null,
        ...overrides,
      },
    }),
  );
}

describe("CoachProfile server rendering", () => {
  it("renders a real coach photo with alt text from the profile", () => {
    const html = renderCoachProfile("/coach-photos/fixture.webp");

    expect(html).toContain('src="/coach-photos/fixture.webp"');
    expect(html).toContain('alt="Portrait of Coach Regression"');
  });

  it("renders the portrait placeholder when no photo is available", () => {
    const html = renderCoachProfile(null);

    expect(html).toContain(
      'aria-label="Coach Regression: portrait coming soon"',
    );
    expect(html).not.toContain("<img");
  });

  it("labels the combined account without broadening credential or education claims", () => {
    const html = renderCoachProfile(null, {
      combinedProfessional: true,
      verification: "verified",
      nutritionEducation: ["nutritionist"],
      credentials: [
        {
          title: "Certified Personal Trainer",
          organization: "Example Association",
          status: "verified",
          detail: "checked by GYMX2 in January 2026",
        },
      ],
    });

    expect(html).toContain("Coach + Nutritionist");
    expect(html).toContain("Approved for general nutrition education");
    expect(html).toContain("Has a verified credential");
    expect(html).not.toContain("Credentials verified");
    expect(html).toContain("GYMX2 verified credential");
    expect(html).toContain("every qualification the coach");
    expect(html).toContain(
      "Meal plans for medical conditions, diagnosis and medication are for doctors and registered dietitians.",
    );
  });
});
