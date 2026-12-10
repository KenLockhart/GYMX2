import { describe, expect, it } from "vitest";
import {
  PROFESSIONAL_JOIN_PATH,
  COACH_LAPSE_GRACE_DAYS,
  coachJoinStep,
  coachMembershipNotice,
  coachProfileHiddenFrom,
  applicantPlan,
  signupNextPath,
} from "./coach-registration";

const applicant = {
  role: "member",
  coach_requested: true,
  requested_professional_classification: "fitness_trainer",
};
const activated = {
  activated_at: "2026-12-01T00:00:00Z",
  onboarding_completed_at: "2026-12-01T00:00:00Z",
  membership_lapsed_at: null,
};
const notActivated = { activated_at: null, onboarding_completed_at: null, membership_lapsed_at: null };

const fitness = { capability: "fitness_training", source: "signup" };
const nutrition = { capability: "nutrition_education", source: "nutrition_application" };
const nutritionApplicant = {
  ...applicant,
  requested_professional_classification: "nutritionist",
};

describe("Professional applicants", () => {
  it("derives the plan from the disciplines requested at signup", () => {
    expect(applicantPlan(applicant, [fitness])).toBe("coach");
    expect(applicantPlan(nutritionApplicant, [nutrition])).toBe("nutritionist");
    expect(applicantPlan(nutritionApplicant, [fitness, nutrition])).toBe("coach_nutritionist");
  });

  it("treats a profile Coach request without signup rows as the Coach plan", () => {
    expect(applicantPlan(applicant, [])).toBe("coach");
    // A nutrition request without an application stays on the Admin-reviewed path.
    expect(applicantPlan(nutritionApplicant, [])).toBeNull();
  });

  it("ignores capabilities an Admin or activation added, and non-applicants", () => {
    expect(applicantPlan(nutritionApplicant, [{ capability: "nutrition_education", source: "admin_role" }])).toBeNull();
    expect(applicantPlan({ ...applicant, coach_requested: false }, [fitness])).toBeNull();
    expect(applicantPlan({ ...applicant, role: "coach" }, [fitness])).toBeNull();
  });

  it("always continues a professional signup to registration, never the Member plan page", () => {
    expect(signupNextPath("coach", "/membership?issue=required")).toBe(PROFESSIONAL_JOIN_PATH);
    expect(signupNextPath("coach", "/dashboard")).toBe("/join");
    expect(signupNextPath("nutritionist", "/profile")).toBe("/join");
    expect(signupNextPath("coach_nutritionist", "/profile")).toBe("/join");
    expect(signupNextPath("member", "/dashboard")).toBe("/dashboard");
  });
});

describe("Coach registration steps", () => {
  it("starts signed-out visitors at signup unless this browser registered", () => {
    expect(coachJoinStep({ signedIn: false, paid: false })).toBe("signup");
    expect(coachJoinStep({ signedIn: false, hasRegistrationClaim: true, paid: false })).toBe("payment");
    // Pay before verifying: once paid, the next step is the email code.
    expect(coachJoinStep({ signedIn: false, hasRegistrationClaim: true, paid: true })).toBe("verify_email");
  });

  it("takes a paid, verified applicant to registration and an unpaid one to Coach payment", () => {
    expect(coachJoinStep({ signedIn: true, role: "member", applicant: true, paid: false })).toBe("payment");
    expect(coachJoinStep({ signedIn: true, role: "member", applicant: true, paid: true })).toBe("register");
    expect(coachJoinStep({ signedIn: true, role: "member", applicant: false, paid: false })).toBe("not_applicant");
  });

  it("moves a registered Coach through onboarding to done, without any credential step", () => {
    expect(coachJoinStep({ signedIn: true, role: "coach", activation: notActivated, paid: true })).toBe("onboarding");
    expect(coachJoinStep({ signedIn: true, role: "coach", activation: notActivated, paid: false })).toBe("payment");
    expect(coachJoinStep({ signedIn: true, role: "coach", activation: activated, paid: true })).toBe("done");
    expect(coachJoinStep({ signedIn: true, role: "coach", activation: activated, paid: false })).toBe("billing");
  });

  it("leaves Admin-made Coaches, Admins and Members alone", () => {
    expect(coachJoinStep({ signedIn: true, role: "coach", activation: null, paid: false })).toBe("not_applicant");
    expect(coachJoinStep({ signedIn: true, role: "admin", paid: false })).toBe("not_applicant");
  });
});

describe("Coach membership lapse", () => {
  it("hides the profile 30 days after the membership lapsed", () => {
    expect(COACH_LAPSE_GRACE_DAYS).toBe(30);
    expect(coachProfileHiddenFrom("2026-12-01T00:00:00.000Z")).toBe("2026-12-31T00:00:00.000Z");
    expect(coachProfileHiddenFrom(null)).toBeNull();
    expect(coachProfileHiddenFrom("not-a-date")).toBeNull();
  });

  it("warns during the grace period and reports the profile hidden from day 31", () => {
    const lapsed = { membership_lapsed_at: "2026-12-01T00:00:00.000Z" };
    expect(coachMembershipNotice(lapsed, new Date("2026-12-30T23:59:59.000Z"))).toEqual({
      hiddenFrom: "2026-12-31T00:00:00.000Z",
      hidden: false,
    });
    expect(coachMembershipNotice(lapsed, new Date("2026-12-31T00:00:00.000Z"))?.hidden).toBe(true);
    expect(coachMembershipNotice({ membership_lapsed_at: null })).toBeNull();
    expect(coachMembershipNotice(null)).toBeNull();
  });
});
