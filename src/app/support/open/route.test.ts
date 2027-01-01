import { generateKeyPairSync, verify } from "node:crypto";
import { autoImplementMethods } from "next/dist/server/route-modules/app-route/helpers/auto-implement-methods";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OWNER_COOKIE } from "@/lib/owner-support";
import { requiresSignIn, updateSession } from "@/lib/supabase/proxy";
import * as support from "@/lib/support-pass";
import * as route from "./route";

const db = vi.hoisted(() => ({
  getUser: vi.fn(), rpc: vi.fn(), from: vi.fn(), select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: db.getUser }, rpc: db.rpc, from: db.from }),
}));

const site = "https://gymx2.example";
const url = site + "/support/open";
const fallback = site + "/help?issue=unavailable";
const pending = site + "/pending-payment?support=unavailable";
const user = { id: "test-user", email: "verified@example.invalid", email_confirmed_at: "2026-12-01T00:00:00Z" };
const { privateKey, publicKey } = generateKeyPairSync("ed25519");

function open(origin: string | null = site) {
  return route.POST(new Request(url + "?next=https://elsewhere.invalid&role=Admin", {
    method: "POST",
    headers: origin === null ? {} : { Origin: origin },
    body: new URLSearchParams({ sub: "someone-else", role: "Admin", email: "wrong@example.invalid", name: "Other" }),
  }));
}

function location(response: Response) {
  expect(response.status).toBe(303);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  return new URL(response.headers.get("location")!);
}

function claims(response: Response) {
  const target = location(response);
  expect(target.origin + target.pathname).toBe("https://gymx2.customer-support.app/enter");
  expect(target.search).toBe("");
  expect(target.hash.startsWith("#pass=")).toBe(true);
  const [header, payload, signature] = target.hash.slice(6).split(".");
  expect(verify(null, Buffer.from(header + "." + payload), publicKey, Buffer.from(signature, "base64url"))).toBe(true);
  return JSON.parse(Buffer.from(payload, "base64url").toString());
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", site);
  vi.stubEnv("SUPPORT_CHAT_ENABLED", "true");
  vi.stubEnv("SUPPORT_CHAT_SIGNING_KEY", JSON.stringify(privateKey.export({ format: "jwk" })));
  vi.spyOn(support, "makeSupportPass");
  db.getUser.mockResolvedValue({ data: { user } });
  db.rpc.mockResolvedValue({ data: { state: "paid", plan: "regular" } });
  db.from.mockReturnValue(db);
  db.select.mockReturnValue(db);
  db.eq.mockReturnValue(db);
  db.maybeSingle.mockResolvedValue({ data: { display_name: "  Test Member  " } });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("POST /support/open", () => {
  it("protects Help but lets the POST run its own registration check", () => {
    expect(requiresSignIn("/help")).toBe(true);
    expect(requiresSignIn("/support/open")).toBe(false);
  });

  it("returns 405 for GET without creating a pass", async () => {
    const response = await autoImplementMethods(route).GET(new NextRequest(url), {});
    expect(response).toMatchObject({ status: 405 });
    expect(db.getUser).not.toHaveBeenCalled();
    expect(support.makeSupportPass).not.toHaveBeenCalled();
  });

  it.each([undefined, "false", "TRUE", "1", "true "])("requires the exact switch value, rejecting %s", async (flag) => {
    vi.stubEnv("SUPPORT_CHAT_ENABLED", flag);
    expect(location(await open()).href).toBe(fallback);
    expect(db.from).not.toHaveBeenCalled();
    expect(support.makeSupportPass).not.toHaveBeenCalled();
  });

  it("rejects a missing or unreadable key and keeps the payment fallback reachable", async () => {
    vi.stubEnv("SUPPORT_CHAT_SIGNING_KEY", undefined);
    expect(location(await open()).href).toBe(fallback);
    db.rpc.mockResolvedValue({ data: { state: "pending", plan: "coach" } });
    vi.stubEnv("SUPPORT_CHAT_SIGNING_KEY", "bad-key");
    expect(location(await open()).href).toBe(pending);
    expect(support.makeSupportPass).not.toHaveBeenCalled();
  });

  it.each([null, "null", "http://gymx2.example", site + ".evil.invalid", site + ":8080"])(
    "rejects an absent or foreign origin (%s)", async (origin) => {
      expect(location(await open(origin)).href).toBe(fallback);
      expect(db.from).not.toHaveBeenCalled();
      expect(support.makeSupportPass).not.toHaveBeenCalled();
    },
  );

  it("does not trust a matching request host and Origin on another site", async () => {
    const other = "https://elsewhere.invalid";
    const request = new Request(other + "/support/open", { method: "POST", headers: { origin: other } });
    expect(location(await route.POST(request)).pathname).toBe("/help");
    expect(support.makeSupportPass).not.toHaveBeenCalled();
  });

  it("does not issue passes to signed-out or closed accounts", async () => {
    db.getUser.mockResolvedValueOnce({ data: { user: null } });
    expect(location(await open()).href).toBe(site + "/login?next=/help");
    db.rpc.mockResolvedValue({ data: { state: "closed", plan: "regular" } });
    expect(location(await open()).href).toBe(site + "/login?next=/help");
    expect(support.makeSupportPass).not.toHaveBeenCalled();
  });

  it("blocks owner support at the proxy and independently in the handler", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.invalid");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test-placeholder");
    const id = "11111111-1111-4111-8111-111111111111";
    const request = new NextRequest(url, { method: "POST", headers: { cookie: OWNER_COOKIE + "=" + id } });
    expect((await updateSession(request)).status).toBe(403);
    db.rpc.mockResolvedValue({ data: {
      state: "paid", plan: "regular",
      support: { id, role: "member", email: "target@example.invalid", expires_at: new Date(Date.now() + 60_000).toISOString() },
    } });
    expect(location(await open()).href).toBe(fallback);
    expect(db.from).not.toHaveBeenCalled();
    expect(support.makeSupportPass).not.toHaveBeenCalled();
  });

  it("requires a verified email and rejects the verification state independently", async () => {
    db.getUser.mockResolvedValueOnce({ data: { user: { ...user, email_confirmed_at: "" } } });
    expect(location(await open()).href).toBe(fallback);
    db.getUser.mockResolvedValueOnce({ data: { user: { ...user, email: "" } } });
    expect(location(await open()).href).toBe(fallback);
    db.rpc.mockResolvedValue({ data: { state: "verify", plan: "regular" } });
    expect(location(await open()).href).toBe(pending);
    expect(support.makeSupportPass).not.toHaveBeenCalled();
  });

  it.each([
    ["paid", "regular", "Member"], ["retry", "premium", "Member"],
    ["pending", "coach", "Coach"], ["house", "nutritionist", "Nutritionist"],
    ["invite", "coach_nutritionist", "Coach + Nutritionist"], ["admin", "coach", "Admin"],
  ])("uses only the server identity for %s / %s", async (state, plan, role) => {
    db.rpc.mockResolvedValue({ data: { state, plan } });
    expect(claims(await open())).toMatchObject({ sub: user.id, email: user.email, name: "Test Member", role });
    expect(db.rpc).toHaveBeenCalledWith("my_gymx2_access");
    expect(db.from).toHaveBeenCalledWith("profiles");
    expect(db.select).toHaveBeenCalledWith("display_name");
    expect(db.eq).toHaveBeenCalledWith("id", user.id);
  });

  it("uses verified email when a profile is blank, denied or unavailable", async () => {
    db.rpc.mockResolvedValue({ data: { state: "pending", plan: "regular" } });
    db.maybeSingle.mockResolvedValueOnce({ data: { display_name: " " } })
      .mockResolvedValueOnce({ data: null, error: { message: "locked" } })
      .mockRejectedValueOnce(new Error("offline"));
    for (let i = 0; i < 3; i++) expect(claims(await open()).name).toBe(user.email);
  });

  it("keeps successful handoffs and failures out of logs", async () => {
    const logs = (["log", "info", "warn", "debug", "error"] as const).map(
      (method) => vi.spyOn(console, method).mockImplementation(() => {}),
    );
    claims(await open());
    vi.mocked(support.makeSupportPass).mockImplementationOnce(() => { throw new Error("private details"); });
    expect(location(await open()).href).toBe(fallback);
    db.rpc.mockResolvedValueOnce({ error: { message: "private details" } });
    expect(location(await open()).href).toBe(fallback);
    vi.stubEnv("SUPPORT_CHAT_SIGNING_KEY", "unreadable-private-text");
    expect(location(await open()).href).toBe(fallback);
    for (const log of logs) expect(log).not.toHaveBeenCalled();
  });
});
