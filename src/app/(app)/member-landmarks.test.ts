import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The app layout already wraps every page in <main>. A page that adds its own <main> nests two
// main landmarks, which screen readers announce twice and HTML doesn't allow.
const MEMBER_PAGES = [
  "library/saved/page.tsx",
  "library/saved/[videoId]/page.tsx",
  "assigned-meal-plans/page.tsx",
  "assigned-meal-plans/[assignmentId]/page.tsx",
  "assigned-meal-plans/[assignmentId]/print/page.tsx",
  "nutrition-meal-plans/[id]/page.tsx",
  "nutrition-meal-plans/[id]/print/page.tsx",
];

describe("member pages inside the app layout", () => {
  it.each(MEMBER_PAGES)("%s doesn't add a second main landmark", (page) => {
    const source = readFileSync(join(__dirname, page), "utf8");
    expect(source).not.toMatch(/<main[\s>]/);
  });
});
