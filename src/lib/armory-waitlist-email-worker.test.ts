import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  enabled: vi.fn(),
  build: vi.fn(),
  send: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock("./armory-waitlist-email", () => ({
  buildFrozenArmoryWaitlistEmail: mocks.build,
  isArmoryWaitlistEmailDispatchEnabled: mocks.enabled,
  sendFrozenArmoryWaitlistEmail: mocks.send,
}));

import { runArmoryWaitlistEmailTick } from "./armory-waitlist-email-worker";

const REQUEST_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ITEM_ID = "c40fc99b-48b9-4cce-8541-4cc253195a7b";
const PRODUCT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const LEASE = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const URL = "https://gymx2.com/armory/apparel?product=" + PRODUCT_ID;
const BODY = '{"from":"fixed","to":["synthetic@example.test"],"subject":"fixed","html":"fixed","text":"fixed"}';

function configureClient(claimStatus = "claimed", completion = "sent") {
  const rpc = vi.fn(async (name: string) => {
    if (name === "list_armory_waitlist_email_candidates") {
      return {
        data: [{
          request_id: REQUEST_ID, item_id: ITEM_ID, product_id: PRODUCT_ID,
          item_title: "Synthetic item", recipient_email: "synthetic@example.test", candidate_kind: "dispatch",
        }],
        error: null,
      };
    }
    if (name === "claim_armory_waitlist_email") {
      return {
        data: [{
          claim_status: claimStatus, request_id: REQUEST_ID, product_id: PRODUCT_ID,
          purchase_url: URL, provider_body: BODY,
          idempotency_key: "armory-waitlist-available/" + REQUEST_ID,
          lease_token: LEASE, attempt_count: 1,
        }],
        error: null,
      };
    }
    return { data: completion, error: null };
  });
  mocks.createAdminClient.mockReturnValue({ rpc });
  return rpc;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(crypto, "randomUUID").mockReturnValue(LEASE);
  mocks.enabled.mockReturnValue(true);
  mocks.build.mockReturnValue({
    body: BODY, purchaseUrl: URL, idempotencyKey: "armory-waitlist-available/" + REQUEST_ID,
  });
  mocks.send.mockResolvedValue({ outcome: "accepted", providerEmailId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Armory waitlist email worker", () => {
  it("does not initialize service access while production dispatch is disabled", async () => {
    mocks.enabled.mockReturnValue(false);
    expect(await runArmoryWaitlistEmailTick()).toEqual({
      status: "disabled", candidates: 0, claimed: 0, sent: 0, retry: 0, review: 0,
    });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("sends only the claimed frozen bytes and records aggregate success", async () => {
    const rpc = configureClient();
    mocks.build.mockReturnValue({
      body: '{"subject":"updated copy"}', purchaseUrl: URL,
      idempotencyKey: "armory-waitlist-available/" + REQUEST_ID,
    });
    const result = await runArmoryWaitlistEmailTick();
    expect(result).toEqual({ status: "ok", candidates: 1, claimed: 1, sent: 1, retry: 0, review: 0 });
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      "list_armory_waitlist_email_candidates",
      "claim_armory_waitlist_email",
      "complete_armory_waitlist_email",
    ]);
    expect(mocks.send).toHaveBeenCalledWith(BODY, "armory-waitlist-available/" + REQUEST_ID);
    const calls = rpc.mock.calls as unknown as Array<[string, Record<string, unknown>]>;
    expect(calls[2][1]).toMatchObject({
      target_request_id: REQUEST_ID,
      target_lease_token: LEASE,
      target_outcome: "accepted",
      target_provider_email_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    });
  });

  it("marks an unrenderable first attempt for review so it cannot starve later rows", async () => {
    const rpc = vi.fn(async (name: string, args?: Record<string, unknown>) => {
      if (name === "list_armory_waitlist_email_candidates") return {
        data: [
          { request_id: REQUEST_ID, item_id: ITEM_ID, product_id: PRODUCT_ID, item_title: "", recipient_email: "first@example.test", candidate_kind: "dispatch" },
          { request_id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", item_id: ITEM_ID, product_id: PRODUCT_ID, item_title: "Good item", recipient_email: "second@example.test", candidate_kind: "dispatch" },
        ], error: null,
      };
      if (name === "claim_armory_waitlist_email" && args?.target_request_id === REQUEST_ID) {
        expect(args?.target_provider_body).toBeNull();
        return { data: [{ claim_status: "needs_review" }], error: null };
      }
      if (name === "claim_armory_waitlist_email") return {
        data: [{
          claim_status: "claimed", request_id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          product_id: PRODUCT_ID, purchase_url: URL, provider_body: BODY,
          idempotency_key: "armory-waitlist-available/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          lease_token: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", attempt_count: 1,
        }], error: null,
      };
      return { data: "sent", error: null };
    });
    mocks.build.mockReturnValueOnce(null).mockReturnValue({
      body: BODY, purchaseUrl: URL, idempotencyKey: "armory-waitlist-available/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    });
    mocks.createAdminClient.mockReturnValue({ rpc });

    const result = await runArmoryWaitlistEmailTick();
    expect(result).toEqual({ status: "ok", candidates: 2, claimed: 1, sent: 1, retry: 0, review: 1 });
    expect(mocks.send).toHaveBeenCalledOnce();
    expect(mocks.send).toHaveBeenCalledWith(BODY, "armory-waitlist-available/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee");
  });

  it("does not send when the database denies a stale or concurrent claim", async () => {
    configureClient("not_ready");
    const result = await runArmoryWaitlistEmailTick();
    expect(result).toMatchObject({ status: "ok", candidates: 1, claimed: 0, sent: 0 });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("leaves durable lease recovery to the database when completion fails", async () => {
    const rpc = vi.fn(async (name: string) => {
      if (name === "list_armory_waitlist_email_candidates") return {
        data: [{
          request_id: REQUEST_ID, item_id: ITEM_ID, product_id: PRODUCT_ID,
          item_title: "Synthetic item", recipient_email: "synthetic@example.test", candidate_kind: "dispatch",
        }], error: null,
      };
      if (name === "claim_armory_waitlist_email") return {
        data: [{
          claim_status: "claimed", request_id: REQUEST_ID, product_id: PRODUCT_ID,
          purchase_url: URL, provider_body: BODY,
          idempotency_key: "armory-waitlist-available/" + REQUEST_ID, lease_token: LEASE, attempt_count: 1,
        }], error: null,
      };
      return { data: null, error: { message: "synthetic database error with no logging" } };
    });
    mocks.createAdminClient.mockReturnValue({ rpc });
    expect((await runArmoryWaitlistEmailTick()).status).toBe("failed");
    expect(mocks.send).toHaveBeenCalledOnce();
  });
});
