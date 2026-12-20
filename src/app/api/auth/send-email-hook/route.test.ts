import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ handle: vi.fn() }));
vi.mock("@/lib/auth-email-hook", () => ({ handleSupabaseAuthEmailHook: mocks.handle }));

import { POST } from "./route";

beforeEach(() => vi.clearAllMocks());

describe("POST /api/auth/send-email-hook", () => {
  it("passes the raw body and request headers to the signature verifier", async () => {
    mocks.handle.mockResolvedValue({ status: 200, accepted: true });
    const request = new Request("https://gymx2.example/api/auth/send-email-hook", {
      method: "POST",
      headers: { "content-type": "application/json", "webhook-id": "signed-id" },
      body: '{"token":"secret-value"}',
    });
    const response = await POST(request);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
    expect(mocks.handle).toHaveBeenCalledWith('{"token":"secret-value"}', request.headers);
  });

  it("returns the verifier failure without echoing a request body", async () => {
    mocks.handle.mockResolvedValue({ status: 403, accepted: false });
    const request = new Request("https://gymx2.example/api/auth/send-email-hook", {
      method: "POST",
      body: '{"token":"secret-value"}',
    });
    const response = await POST(request);

    expect(response.status).toBe(403);
    expect(await response.text()).toBe("");
  });

  it("rejects oversized requests before calling the hook processor", async () => {
    const request = new Request("https://gymx2.example/api/auth/send-email-hook", {
      method: "POST",
      headers: { "content-length": "64001" },
      body: "small",
    });
    const response = await POST(request);
    expect(response.status).toBe(413);
    expect(mocks.handle).not.toHaveBeenCalled();
  });
});
