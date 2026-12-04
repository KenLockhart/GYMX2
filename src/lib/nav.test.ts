import { describe, expect, it } from "vitest";
import {
  ADMIN_NAV,
  allDestinations,
  initials,
  isActive,
  menuGroups,
  primaryNav,
  type Role,
} from "./nav";

const roles: Role[] = ["member", "coach", "moderator", "admin"];

describe("primaryNav", () => {
  it("keeps the top bar short for every role", () => {
    for (const role of roles)
      expect(primaryNav(role).length).toBeLessThanOrEqual(8);
  });
  it("matches the design for admins and adds Coaches or Members by role", () => {
    expect(primaryNav("admin").map((i) => i.label)).toEqual([
      "Dashboard",
      "Tasks",
      "Calendar",
      "Library",
      "Armory",
      "Community",
      "Programs",
    ]);
    expect(primaryNav("member").some((i) => i.href === "/coaches")).toBe(true);
    expect(primaryNav("coach").some((i) => i.href === "/members")).toBe(true);
  });
});

describe("menus", () => {
  it("never lists a page twice for a role", () => {
    for (const role of roles) {
      const hrefs = [
        ...primaryNav(role),
        ...menuGroups(role).flatMap((g) => g.items),
      ].map((i) => i.href);
      expect(new Set(hrefs).size).toBe(hrefs.length);
    }
  });
  it("shows admin and moderation links only to the right roles", () => {
    const has = (role: Role, href: string) =>
      allDestinations(role).some((i) => i.href === href);
    expect(has("member", "/admin")).toBe(false);
    expect(has("member", "/moderation")).toBe(false);
    expect(has("moderator", "/moderation")).toBe(true);
    expect(has("coach", "/moderation")).toBe(true);
    expect(has("admin", "/admin/users")).toBe(true);
    expect(has("admin", "/admin/daily-content")).toBe(true);
    expect(has("admin", "/admin/nutrition-templates")).toBe(true);
    expect(has("coach", "/admin/users")).toBe(false);
    expect(has("coach", "/library/daily-content")).toBe(true);
    expect(has("member", "/library/daily-content")).toBe(false);
    expect(has("moderator", "/library/daily-content")).toBe(false);
  });
  it("shows nutrition authoring only to an approved nutrition coach", () => {
    for (const role of roles) {
      expect(allDestinations(role).some((entry) => entry.href === "/nutrition-studio"), role).toBe(false);
      const destinations = allDestinations(role, false, true, true);
      expect(destinations.some((entry) => entry.href === "/nutrition-studio"), role).toBe(role === "coach");
      expect(destinations.some((entry) => entry.href === "/nutrition-templates"), role).toBe(role === "coach");
      expect(destinations.some((entry) => entry.href === "/admin/nutrition-templates"), role).toBe(role === "admin");
    }
  });
  it("makes assigned meal plans searchable only for members", () => {
    for (const role of roles) {
      const links = allDestinations(role).filter((entry) => entry.href === "/assigned-meal-plans");
      expect(links, role).toHaveLength(role === "member" ? 1 : 0);
    }
    expect(allDestinations("member").find((entry) => entry.href === "/assigned-meal-plans")?.label)
      .toBe("Assigned meal plans");
  });
  it("makes the personal journal searchable and visible only to members", () => {
    for (const role of roles) {
      const journalLinks = allDestinations(role).filter((entry) => entry.href === "/nutrition-journal");
      expect(journalLinks, role).toHaveLength(role === "member" ? 1 : 0);
    }
    expect(allDestinations("member").find((entry) => entry.href === "/nutrition-journal")?.label)
      .toBe("Food and water journal");
    expect(allDestinations("coach", false, true, true).some((entry) => entry.href === "/nutrition-journal")).toBe(false);
  });
  it("keeps private plan and grocery access discoverable for every role", () => {
    for (const role of roles) {
      expect(allDestinations(role).some((entry) => entry.href === "/nutrition-meal-plans"), role).toBe(true);
    }
  });
  it("adds Nutrition profile only for a coach with an application", () => {
    for (const role of roles) {
      const hasNutrition = allDestinations(role, true).some(
        (entry) => entry.href === "/nutrition",
      );
      expect(hasNutrition, role).toBe(role === "coach");
    }
    expect(
      allDestinations("coach", false).some((entry) => entry.href === "/nutrition"),
    ).toBe(false);
    expect(
      allDestinations("coach", true).filter((entry) => entry.href === "/nutrition"),
    ).toHaveLength(1);
  });
  it("keeps nutrition-only coaches out of trainer and consultation destinations", () => {
    const destinations = allDestinations("coach", true, false).map((item) => item.href);
    expect(destinations).toContain("/nutrition");
    expect(destinations).not.toContain("/members");
    expect(destinations).not.toContain("/tasks");
    expect(destinations).not.toContain("/calendar");
    expect(destinations).not.toContain("/plans");
    expect(destinations).not.toContain("/checkins");
    expect(destinations).not.toContain("/insights");
    expect(destinations).not.toContain("/track");
    expect(destinations).toContain("/progress");
    expect(allDestinations("coach", true, false).some((item) => item.href === "/programs")).toBe(true);
  });
  it("keeps Track for members but removes it from trainer and nutrition coach menus", () => {
    const has = (role: Role, href: string) =>
      allDestinations(role).some((i) => i.href === href);
    expect(has("coach", "/track")).toBe(false);
    expect(allDestinations("coach", false, true).some((item) => item.href === "/track")).toBe(false);
    expect(allDestinations("coach", true, false).some((item) => item.href === "/track")).toBe(false);
    expect(has("coach", "/progress")).toBe(true);
    expect(has("member", "/track")).toBe(true);
    expect(has("member", "/progress")).toBe(true);
  });
  it("puts every admin page in the sidebar once", () => {
    const hrefs = [
      ADMIN_NAV.overview,
      ...ADMIN_NAV.groups.flatMap((g) => g.items),
    ].map((i) => i.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });
});

describe("isActive", () => {
  it("matches sections but not roots too eagerly", () => {
    expect(isActive("/calendar/intros", "/calendar")).toBe(true);
    expect(isActive("/calendarx", "/calendar")).toBe(false);
    expect(isActive("/admin/users", "/admin")).toBe(false);
    expect(isActive("/profile/coach", "/profile")).toBe(false);
    expect(isActive("/admin", "/admin")).toBe(true);
  });
});

describe("initials", () => {
  it("takes first and last initials and drops a Coach prefix", () => {
    expect(initials("James Hart")).toBe("JH");
    expect(initials("Coach Jasmine")).toBe("J");
    expect(initials("  ")).toBe("?");
  });
});
