import { describe, expect, it } from "vitest";
import { translate } from "@/i18n/phrases";
import { translateServerText } from "@/i18n/server-text";
import {
  formatProgramPrice,
  lessonCount,
  programPurchaseRows,
  programPurchaseStatus,
} from "./program-purchases-view";

const en = (text: string, vars?: Record<string, string | number>) => translate(text, "en", vars);
const es = (text: string, vars?: Record<string, string | number>) => translate(text, "es", vars);
const NOW = Date.parse("2026-12-08T12:00:00Z");
const FUTURE = "2027-01-08T12:00:00Z";
const PAST = "2026-11-08T12:00:00Z";

function attempt(overrides: Partial<Parameters<typeof programPurchaseRows>[0][number]> = {}) {
  return {
    id: "a1",
    pricing_mode: "monthly" as const,
    status: "settled",
    paid_through: FUTURE,
    subscription_state: "active",
    cancel_at_period_end: false,
    ...overrides,
  };
}

describe("programPurchaseRows", () => {
  it("leaves out checkouts that expired or failed without granting access", () => {
    const rows = programPurchaseRows(
      [
        attempt({ id: "expired", status: "expired", paid_through: null, subscription_state: null }),
        attempt({ id: "failed", status: "failed", paid_through: null, subscription_state: "incomplete_expired" }),
        attempt({ id: "open", status: "open", paid_through: null, subscription_state: null }),
        attempt({ id: "paid" }),
      ],
      [{ source_attempt_id: "paid", status: "active", paid_through: FUTURE }],
      NOW,
    );
    expect(rows.map((row) => [row.attempt.id, row.status])).toEqual([
      ["open", "pending"],
      ["paid", "renews"],
    ]);
  });

  it("shows a scheduled cancellation while access lasts", () => {
    const [row] = programPurchaseRows(
      [attempt({ cancel_at_period_end: true })],
      [{ source_attempt_id: "a1", status: "active", paid_through: FUTURE }],
      NOW,
    );
    expect(row.accessActive).toBe(true);
    expect(row.status).toBe("ending_scheduled");
    expect(programPurchaseStatus(row.status, "Jan 8, 2027", en)).toBe(
      "Cancellation scheduled · access through Jan 8, 2027",
    );
  });

  it("doesn't promise a renewal while a payment is failing", () => {
    const [row] = programPurchaseRows(
      [attempt({ subscription_state: "past_due" })],
      [{ source_attempt_id: "a1", status: "active", paid_through: FUTURE }],
      NOW,
    );
    expect(row.status).toBe("ending");
  });

  it("reports held access, one-time purchases and ended subscriptions", () => {
    const rows = programPurchaseRows(
      [
        attempt({ id: "held", status: "held" }),
        attempt({ id: "once", pricing_mode: "one_time", paid_through: null, subscription_state: null }),
        attempt({ id: "over", paid_through: PAST, subscription_state: "canceled" }),
      ],
      [
        { source_attempt_id: "held", status: "held", paid_through: FUTURE },
        { source_attempt_id: "once", status: "active", paid_through: null },
        { source_attempt_id: "over", status: "active", paid_through: PAST },
      ],
      NOW,
    );
    expect(rows.map((row) => row.status)).toEqual(["held", "purchased", "ended"]);
    expect(rows[2].hasSubscription).toBe(false);
  });
});

describe("program price and status wording", () => {
  it("formats prices and lesson counts in both languages", () => {
    expect(formatProgramPrice(1999, "monthly", en)).toBe("$19.99 / month");
    expect(formatProgramPrice(4900, "one_time", es)).toBe("$49.00 pago único");
    expect(lessonCount(1, en)).toBe("1 lesson");
    expect(lessonCount(12, es)).toBe("12 lecciones");
    expect(programPurchaseStatus("renews", "8 ene 2027", es)).toBe("Se renueva el 8 ene 2027");
  });

  it("has Spanish for the Program checkout and billing messages", () => {
    for (const message of [
      "This program is not available.",
      "Only members can start a program.",
      "We couldn't start checkout right now. Please try again later.",
      "Your subscription will end after the current paid period.",
    ]) {
      expect(translateServerText(message, "es")).not.toBe(message);
    }
  });
});
