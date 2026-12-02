import { describe, expect, it } from "vitest";
import {
  ARMORY_WAITLIST_ITEM_IDS,
  ARMORY_WAITLIST_SUCCESS,
  isArmoryWaitlistItemId,
  parseArmoryWaitlistSubmission,
} from "./armory-waitlist";

describe("Armory waitlist validation", () => {
  it("permits exactly the two configured legacy products", () => {
    expect(ARMORY_WAITLIST_ITEM_IDS).toHaveLength(2);
    for (const itemId of ARMORY_WAITLIST_ITEM_IDS) expect(isArmoryWaitlistItemId(itemId)).toBe(true);
    expect(isArmoryWaitlistItemId("11111111-1111-4111-8111-111111111111")).toBe(false);
  });

  it("trims and normalizes the required contact fields", () => {
    const parsed = parseArmoryWaitlistSubmission({
      name: "  Ada   Lovelace ",
      email: " Ada@example.COM ",
      phone: " (202) 555-0100 ",
    });

    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data).toEqual({
      name: "Ada Lovelace",
      email: "ada@example.com",
      phone: "2025550100",
    });
  });

  it("rejects invalid email, blank/oversized name, and malformed phone characters", () => {
    for (const phone of ["abc1234567890xyz", "++12025550100", "202/555/0100"]) {
      expect(parseArmoryWaitlistSubmission({
        name: "Ada Lovelace", email: "ada@example.com", phone,
      }).success).toBe(false);
    }
    expect(parseArmoryWaitlistSubmission({
      name: "   ", email: "ada@example.com", phone: "2025550100",
    }).success).toBe(false);
    expect(parseArmoryWaitlistSubmission({
      name: "Ada Lovelace", email: "not-an-email", phone: "2025550100",
    }).success).toBe(false);
    expect(parseArmoryWaitlistSubmission({
      name: "x".repeat(101), email: "ada@example.com", phone: "2025550100",
    }).success).toBe(false);
  });

  it("defines the requested exact success copy", () => {
    expect(ARMORY_WAITLIST_SUCCESS).toBe(
      "Thank you, We will notify you once this item is available.",
    );
  });
});

