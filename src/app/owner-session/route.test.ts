import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { OWNER_COOKIE } from "@/lib/owner-support";
const mocks = vi.hoisted(() => ({ getUser: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createOwnerControlClient: async () => ({ auth: { getUser: mocks.getUser }, rpc: mocks.rpc }),
}));
import { POST } from "./route";

const owner = "d3c0f225-1bb8-4e78-b22e-1ff703f01ad9";
const target = "fbc26068-6dd4-4779-b0ca-e76a33dddb62";
const key = "864d1d51-ced5-4cf6-b00c-bcaefa472e33";
function request(intent: string, active = false, origin = "https://gymx2.example", extra = {}) {
  return new NextRequest("https://gymx2.example/owner-session", {
    method: "POST", headers: { origin, "content-type": "application/x-www-form-urlencoded",
      ...(active ? { cookie: OWNER_COOKIE + "=" + key } : {}) },
    body: new URLSearchParams({ intent, target, ...extra }).toString(),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getUser.mockResolvedValue({ data: { user: { id: owner } }, error: null });
  mocks.rpc.mockResolvedValue({ data: key, error: null });
});

describe("owner controls", () => {
  it("binds a secure view after database approval without changing the real login", async () => {
    const res = await POST(request("start"));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://gymx2.example/dashboard");
    expect(mocks.rpc).toHaveBeenCalledWith("gymx2_owner_switch_start", { target_user_id: target });
    expect(res.cookies.get(OWNER_COOKIE)).toMatchObject({ value: key, httpOnly: true, path: "/" });
    expect(res.cookies.getAll()).toHaveLength(1);
  });
  it("rejects other origins, self-selection and nested sessions", async () => {
    expect((await POST(request("start", false, "https://other.example"))).status).toBe(403);
    expect((await POST(request("start", true))).status).toBe(403);
    expect((await POST(request("start", false, undefined, { target: owner }))).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("never sets the support cookie when owner authorization fails", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
    const res = await POST(request("start"));
    expect(res.cookies.get(OWNER_COOKIE)).toBeUndefined();
    expect(res.headers.get("location")).toContain("support=unavailable");
  });
  it("only ends the current support view", async () => {
    const res = await POST(request("end", true));
    expect(mocks.rpc).toHaveBeenCalledWith("gymx2_owner_switch_end", { support_id: key });
    expect(res.cookies.get(OWNER_COOKIE)?.value).toBe("");
    expect(res.headers.get("location")).toBe("https://gymx2.example/admin/users");
  });
  it("saves a versioned edit against the target and blocks changes to permissions", async () => {
    const fields = { display_name: "Edited", version: "2026-12-20T00:00:00.000Z", locale: "en", bio: "",
      instagram_url: "", tiktok_url: "", x_url: "", youtube_url: "", website_url: "" };
    await POST(request("save", true, undefined, { ...fields, role: "admin" }));
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.rpc.mockResolvedValueOnce({ data: true, error: null });
    const res = await POST(request("save", true, undefined, fields));
    expect(mocks.rpc).toHaveBeenCalledWith("gymx2_owner_support_edit", expect.objectContaining({
      support_id: key, target_user_id: target, expected_updated_at: fields.version, changes: expect.objectContaining({ display_name: "Edited" }),
    }));
    expect(res.headers.get("location")).toContain("status=saved");
  });
});
