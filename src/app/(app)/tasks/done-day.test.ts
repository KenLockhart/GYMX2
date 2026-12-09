import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dayKey } from "@/lib/achievements";
import { formatDate } from "@/lib/format";

describe("Task completion dates", () => {
  it("show the Eastern day a Task was finished, not the UTC day", () => {
    // 9:30pm Eastern on Monday Dec 7 is already Tuesday in UTC.
    const finished = "2026-12-08T02:30:00Z";
    expect(formatDate(finished)).toBe("Tue, Dec 8, 2026");
    expect(formatDate(dayKey(finished))).toBe("Mon, Dec 7, 2026");
  });

  it("are read through dayKey on the Tasks page", () => {
    const source = readFileSync(join(__dirname, "page.tsx"), "utf8");
    expect(source).not.toMatch(/formatDate\((?:assignment|row)\.completed_at/);
    expect(source.match(/formatDate\(dayKey\([a-z]+\.completed_at\)/g)).toHaveLength(2);
  });
});
