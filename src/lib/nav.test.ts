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

  it("uses the nutrition workspace links only for the explicitly classified nutrition-only coach", () => {
    expect(primaryNav("coach", { trainerProfile: false, nutritionistOnly: true }).map(({ href, label }) => [href, label])).toEqual([
      ["/dashboard", "Dashboard"],
      ["/programs", "My programs"],
      ["/nutrition-studio", "Food library"],
      ["/community", "Community"],
      ["/armory/payouts", "Earnings"],
    ]);
    expect(primaryNav("coach").map((entry) => entry.href)).toContain("/members");
    expect(primaryNav("coach", { trainerProfile: true, nutritionistOnly: false }).map((entry) => entry.href)).toContain("/members");
    expect(primaryNav("member", { trainerProfile: true, nutritionistOnly: true }).map((entry) => entry.href)).toEqual(
      primaryNav("member").map((entry) => entry.href),
    );
    expect(primaryNav("admin", { trainerProfile: true, nutritionistOnly: true }).map((entry) => entry.href)).toEqual(
      primaryNav("admin").map((entry) => entry.href),
    );
  });
});

describe("menus", () => {
  it("lists Free Invites and operational comps for admins", () => {
    const adminLinks = ADMIN_NAV.groups.flatMap((group) => group.items).map((entry) => entry.href);
    expect(adminLinks).toContain("/admin/invites");
    expect(adminLinks).toContain("/admin/revenue");
  });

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
      const destinations = allDestinations(role, { trainerProfile: true, nutritionAuthor: true });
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
    expect(allDestinations("coach", { trainerProfile: true, nutritionAuthor: true }).some((entry) => entry.href === "/nutrition-journal")).toBe(false);
  });
  it("shows journal sharing to members and shared review to approved professionals", () => {
    expect(allDestinations("member").some((entry) => entry.href === "/nutrition-journal/sharing")).toBe(true);
    expect(allDestinations("coach", { trainerProfile: true }).some((entry) => entry.href === "/nutrition-journal/shared")).toBe(true);
    expect(allDestinations("coach", { nutritionProfile: true, trainerProfile: false, nutritionAuthor: true, nutritionistOnly: true })
      .some((entry) => entry.href === "/nutrition-journal/shared")).toBe(true);
    expect(allDestinations("coach", { trainerProfile: false, nutritionAuthor: false })
      .some((entry) => entry.href === "/nutrition-journal/shared")).toBe(false);
    expect(allDestinations("admin").some((entry) => entry.href === "/nutrition-journal/shared")).toBe(false);
  });
  it("keeps private plan and grocery access discoverable for every role", () => {
    for (const role of roles) {
      expect(allDestinations(role).some((entry) => entry.href === "/nutrition-meal-plans"), role).toBe(true);
    }
  });
  it("adds Nutrition profile only for a coach with an application", () => {
    for (const role of roles) {
      const hasNutrition = allDestinations(role, { nutritionProfile: true }).some(
        (entry) => entry.href === "/nutrition",
      );
      expect(hasNutrition, role).toBe(role === "coach");
    }
    expect(
      allDestinations("coach").some((entry) => entry.href === "/nutrition"),
    ).toBe(false);
    expect(
      allDestinations("coach", { nutritionProfile: true }).filter((entry) => entry.href === "/nutrition"),
    ).toHaveLength(1);
  });
  it("keeps nutrition-only coaches out of trainer and consultation destinations", () => {
    const destinations = allDestinations("coach", { nutritionProfile: true, trainerProfile: false, nutritionistOnly: true }).map((item) => item.href);
    // Their credentials and application are a tab of My profile; /nutrition redirects there.
    expect(destinations).not.toContain("/nutrition");
    expect(destinations).toContain("/profile/coach");
    expect(destinations).not.toContain("/members");
    expect(destinations).not.toContain("/tasks");
    expect(destinations).not.toContain("/calendar");
    expect(destinations).not.toContain("/plans");
    expect(destinations).not.toContain("/checkins");
    expect(destinations).not.toContain("/insights");
    expect(destinations).not.toContain("/track");
    expect(destinations).toContain("/progress");
    expect(allDestinations("coach", { nutritionProfile: true, trainerProfile: false, nutritionistOnly: true }).some((item) => item.href === "/programs")).toBe(true);
  });
  it("keeps existing library, Armory, community and account destinations reachable for Nutritionists", () => {
    const options = { nutritionProfile: true, trainerProfile: false, nutritionistOnly: true };
    const nutritionMenu = menuGroups("coach", options)
      .flatMap((group) => group.items.map((entry) => entry.href));
    expect(nutritionMenu).toEqual(expect.arrayContaining([
      "/library",
      "/armory",
      "/profile/coach",
      "/groups",
      "/moderation",
      "/memos",
      "/progress",
      "/profile",
      "/notifications",
      "/nutrition-meal-plans",
      "/affiliate",
      "/membership",
      "/armory/purchases",
    ]));
    expect(menuGroups("coach", { nutritionProfile: true, trainerProfile: false }).flatMap((group) => group.items.map((entry) => entry.href)))
      .toContain("/nutrition");
    for (const role of ["member", "moderator", "admin"] as const) {
      expect(allDestinations(role, { nutritionProfile: true, trainerProfile: false, nutritionAuthor: true, nutritionistOnly: true }).map((entry) => entry.href))
        .toEqual(allDestinations(role).map((entry) => entry.href));
    }
    expect(allDestinations("coach", { nutritionProfile: true, trainerProfile: true, nutritionAuthor: true, nutritionistOnly: true })).not.toContainEqual(
      expect.objectContaining({ href: "/nutrition-journal" }),
    );
    const all = allDestinations("coach", options).map((entry) => entry.href);
    expect(all).toContain("/library");
    expect(all).toContain("/armory");
    expect(all).toContain("/groups");
    expect(all).toContain("/memos");
    expect(all).toContain("/progress");
    expect(all).toContain("/notifications");
    expect(all).toContain("/nutrition-meal-plans");
    expect(allDestinations("coach", { ...options, nutritionAuthor: true }).map((entry) => entry.href))
      .toContain("/nutrition-templates");
  });
  it("keeps Track for members but removes it from trainer and nutrition coach menus", () => {
    const has = (role: Role, href: string) =>
      allDestinations(role).some((i) => i.href === href);
    expect(has("coach", "/track")).toBe(false);
    expect(allDestinations("coach", { trainerProfile: true }).some((item) => item.href === "/track")).toBe(false);
    expect(allDestinations("coach", { nutritionProfile: true, trainerProfile: false, nutritionistOnly: true }).some((item) => item.href === "/track")).toBe(false);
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
    expect(hrefs).toContain("/admin/food-catalog");
  });

  it("keeps baseline Coach and dual-role navigation and gates member tools on active trainer eligibility", () => {
    const activeCoach = allDestinations("coach", { trainerProfile: true, nutritionProfile: true, nutritionAuthor: true });
    expect(primaryNav("coach", { trainerProfile: true }).map((item) => item.href)).toEqual([
      "/dashboard", "/tasks", "/calendar", "/library", "/members", "/armory", "/community", "/programs",
    ]);
    expect(activeCoach.map((item) => item.href)).toContain("/library/daily-content");
    expect(primaryNav("coach", { trainerProfile: false }).map((item) => item.href)).toEqual([
      "/dashboard", "/library", "/armory", "/community", "/programs",
    ]);
    const inactiveDual = allDestinations("coach", {
      trainerProfile: false,
      nutritionProfile: true,
      nutritionistOnly: false,
    }).map((item) => item.href);
    expect(inactiveDual).toContain("/nutrition");
    expect(inactiveDual).toContain("/library");
    expect(inactiveDual).toContain("/armory");
    expect(inactiveDual).not.toContain("/members");
    expect(inactiveDual).not.toContain("/library/daily-content");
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
  it("uses the first two word initials, drops Coach prefixes and role suffixes", () => {
    expect(initials("James Hart")).toBe("JH");
    expect(initials("Coach Jasmine")).toBe("J");
    expect(initials("Nutritionist (Test)")).toBe("NT");
    expect(initials("Nutritionist(Test)")).toBe("N");
    expect(initials("Jasmine - Ai Coach")).toBe("J");
    expect(initials("Jasmine — AI    Coach")).toBe("J");
    expect(initials("Jasmine . — (Ai Coach)")).toBe("J");
    expect(initials("Jasmine - (AI Coach)")).toBe("J");
    expect(initials("Élodie García")).toBe("ÉG");
    expect(initials("  ")).toBe("?");
  });
  it("gives Nutritionists one profile and one account settings link", () => {
    const options = { nutritionProfile: true, trainerProfile: false, nutritionistOnly: true };
    const items = menuGroups("coach", options).flatMap((group) => group.items);
    const profileLinks = items.filter((entry) => entry.href.startsWith("/profile") || entry.href === "/nutrition");
    expect(profileLinks.map((entry) => [entry.href, entry.label])).toEqual([
      ["/profile/coach", "My profile"],
      ["/profile", "Account settings"],
    ]);
    // Nothing is lost: notifications and every other account page stay in the menu.
    expect(items.map((entry) => entry.href)).toContain("/notifications");
  });
  it("calls /profile Account settings only for coaches, who have a separate public profile", () => {
    const label = (role: (typeof roles)[number]) =>
      allDestinations(role).find((entry) => entry.href === "/profile")?.label;
    expect(label("coach")).toBe("Account settings");
    expect(label("member")).toBe("Profile and settings");
    expect(label("admin")).toBe("Profile and settings");
  });
});
