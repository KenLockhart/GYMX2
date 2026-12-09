import { describe, expect, it } from "vitest";
import { messages } from "@/i18n/messages";
import { allDestinations, menuGroups } from "@/lib/nav";
import { navLabel } from "@/lib/nav-labels";

const nutritionist = {
  nutritionProfile: true,
  trainerProfile: false,
  nutritionAuthor: true,
  nutritionistOnly: true,
  aiAgents: true,
};

describe("Nutritionist menu names", () => {
  it("has Spanish for every link and group in the Nutritionist workspace", () => {
    const es = messages.es.nav;
    for (const entry of allDestinations("coach", nutritionist)) {
      if (entry.href === "/messages") continue; // named by messagesLabel
      expect(es.nutritionistLinks[entry.href] ?? es.links[entry.href], entry.href).toBeTruthy();
    }
    // These fell back to English before.
    const entry = (href: string, label: string) => ({ href, label, icon: "profile" as const });
    expect(navLabel(entry("/memos", "Memos"), "coach", true, es)).toBe("Notas");
    expect(navLabel(entry("/nutrition", "Nutrition profile"), "coach", true, es)).toBe("Perfil de nutrición");
    expect(navLabel(entry("/nutrition-meal-plans", "Meal plans and groceries"), "coach", true, es))
      .toBe("Planes de comidas y compras");
    for (const group of menuGroups("coach", nutritionist))
      expect(es.groups[group.title], group.title).toBeTruthy();
  });

  it("keeps the workspace's own names and the Coach community name", () => {
    const es = messages.es.nav;
    const entry = (href: string, label: string) => ({ href, label, icon: "profile" as const });
    expect(navLabel(entry("/profile/coach", "My profile"), "coach", true, es)).toBe("Mi perfil");
    expect(navLabel(entry("/profile/coach", "Coach profile"), "coach", false, es)).toBe("Perfil de coach");
    expect(navLabel(entry("/groups", "My community"), "coach", true, es)).toBe(es.coachGroups);
    expect(navLabel(entry("/nutrition-templates", "Template workspace"), "coach", true, es))
      .toBe(es.links["/nutrition-templates"]);
    expect(navLabel(entry("/admin", "Admin Console"), "admin", false, es)).toBe("Admin Console");
    expect(navLabel(entry("/profile", "Account settings"), "coach", true, es)).toBe(es.nutritionistLinks["/profile"]);
    expect(navLabel(entry("/profile", "Account settings"), "coach", false, es)).toBe(es.coachAccount);
    expect(navLabel(entry("/profile", "Profile and settings"), "member", false, es)).toBe(es.links["/profile"]);
  });
});
