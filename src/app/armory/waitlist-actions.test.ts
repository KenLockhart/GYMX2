import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  headers: vi.fn(),
  rpc: vi.fn(),
  adminClient: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: mocks.headers }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.adminClient }));

import { submitArmoryWaitlist } from "./waitlist-actions";
import { ARMORY_WAITLIST_SUCCESS } from "@/lib/armory-waitlist";

const ITEM_ID = "c40fc99b-48b9-4cce-8541-4cc253195a7b";

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

function validForm(overrides: Record<string, string> = {}) {
  return form({
    item_id: ITEM_ID,
    name: " Ada Lovelace ",
    email: " Ada@example.com ",
    phone: "(202) 555-0100",
    ...overrides,
  });
}

describe("submitArmoryWaitlist", () => {
  afterEach(() => vi.unstubAllEnvs());

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("SUPABASE_SECRET_KEY", "synthetic-test-key");
    mocks.headers.mockResolvedValue({
      get: (name: string) => name === "x-vercel-forwarded-for" ? "203.0.113.15" : null,
    });
    mocks.rpc.mockResolvedValue({ data: "saved", error: null });
    mocks.adminClient.mockReturnValue({ rpc: mocks.rpc });
  });

  it("saves a valid request with normalized fields and HMACed Vercel client IP", async () => {
    const result = await submitArmoryWaitlist({}, validForm());

    expect(result).toEqual({ message: ARMORY_WAITLIST_SUCCESS });
    expect(mocks.rpc).toHaveBeenCalledWith("submit_armory_waitlist_request", expect.objectContaining({
      target_item_id: ITEM_ID,
      target_contact_name: "Ada Lovelace",
      target_email: "ada@example.com",
      target_phone: "2025550100",
      target_ip_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
    }));
    expect(JSON.stringify(mocks.rpc.mock.calls)).not.toContain("203.0.113.15");
  });

  it("uses the same success for a duplicate without replacing contact data", async () => {
    mocks.rpc.mockResolvedValue({ data: "duplicate", error: null });
    expect(await submitArmoryWaitlist({}, validForm({
      name: "A Different Name",
      phone: "+1 202 555 0100",
    }))).toEqual({ message: ARMORY_WAITLIST_SUCCESS });
    expect(mocks.rpc).toHaveBeenCalledOnce();
  });

  it("rejects unsupported IDs and malformed phone strings before writing", async () => {
    for (const phone of ["abc1234567890xyz", "++12025550100"]) {
      const result = await submitArmoryWaitlist({}, validForm({ phone }));
      expect(result.error).toMatch(/valid mobile phone/i);
    }
    const unsupported = await submitArmoryWaitlist({}, validForm({
      item_id: "11111111-1111-4111-8111-111111111111",
    }));
    expect(unsupported.error).toMatch(/not available/i);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("fails closed when the trusted Vercel client IP is missing or contains a forwarded chain", async () => {
    for (const ip of [null, "203.0.113.1, 198.51.100.2"]) {
      mocks.headers.mockResolvedValue({ get: () => ip });
      const result = await submitArmoryWaitlist({}, validForm());
      expect(result.error).toMatch(/temporarily unavailable/i);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("does not show success for a failed database write or unavailable item", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: "sensitive synthetic detail" } });
    const failed = await submitArmoryWaitlist({}, validForm());
    expect(failed).toEqual({ error: "Waitlist sign-up is temporarily unavailable. Please try again later." });
    expect(JSON.stringify(failed)).not.toContain("sensitive synthetic detail");

    mocks.rpc.mockResolvedValueOnce({ data: "unavailable", error: null });
    const unavailable = await submitArmoryWaitlist({}, validForm());
    expect(unavailable.error).toMatch(/not available/i);
    expect(unavailable.message).toBeUndefined();
  });

  it("surfaces the database abuse limit without exposing contact details", async () => {
    mocks.rpc.mockResolvedValue({ data: "limited", error: null });
    const result = await submitArmoryWaitlist({}, validForm());
    expect(result.error).toMatch(/too many/i);
    expect(result.message).toBeUndefined();
  });
});

