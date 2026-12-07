import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CONNECTOR_MESSAGES,
  CONNECTOR_TIMEOUT_MS,
  DEFAULT_RETRY_AFTER_SECONDS,
  GENERIC_FAILURE_MESSAGE,
  MAX_MCP_REQUEST_BYTES,
  callConnector,
  errorResult,
  handleMcpHttpRequest,
  type ConnectorError,
  type ConnectorRpc,
} from "@/lib/ai-agent-connector";
import { handleRestRequest } from "@/lib/ai-agent-rest";

// Phase 8: the MCP endpoint and the REST API refuse, limit and fail the same way.

const KEY = "gx2_live_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef";
const ORIGINS = { allowedOrigins: ["https://gymx2.com"], allowLocalhostOrigins: false };

type Call = { fn: string; args: Record<string, unknown> };
type Answer = ((fn: string, args: Record<string, unknown>) => unknown) | object;

/** One fake database for both channels. `answer` decides every call, so tests can flip state between calls. */
function fakeDb(answer: Answer) {
  const calls: Call[] = [];
  const rpc: ConnectorRpc = async (fn, args) => {
    calls.push({ fn, args });
    const value = typeof answer === "function" ? (answer as (f: string, a: Record<string, unknown>) => unknown)(fn, args) : answer;
    if (value instanceof Error) throw value;
    return value;
  };
  return { rpc, calls };
}

const initialize = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "vitest", version: "1.0.0" } },
};
const whoamiCall = { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "whoami", arguments: {} } };

function mcpRequest(body: unknown, headers: Record<string, string> = {}) {
  return new Request("https://gymx2.com/api/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${KEY}`,
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function restRequest(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (!headers.has("authorization")) headers.set("authorization", `Bearer ${KEY}`);
  return new Request(`https://gymx2.com/api/v1${path}`, { ...init, headers });
}

const mcp = (rpc: ConnectorRpc, body: unknown = initialize, headers?: Record<string, string>) =>
  handleMcpHttpRequest(mcpRequest(body, headers), { rpc, ...ORIGINS });
const restMe = (rpc: ConnectorRpc) => handleRestRequest(restRequest("/me"), "me", {}, { rpc, ...ORIGINS });

const fail = (error: ConnectorError) => ({ ok: false, error });
const allowed = { ok: true, data: { user_id: "u", name: "A" } };

const DENIALS: Array<{ code: string; status: number; message: string }> = [
  { code: "invalid_key", status: 401, message: "This GYMX2 API key is missing, invalid or revoked. Create a new key on the AI Agents page in GYMX2." },
  { code: "connector_disabled", status: 403, message: "The GYMX2 AI agent connector is turned off right now. Try again later." },
  { code: "pending_approval", status: 403, message: "Your Nutritionist profile is pending approval. AI agents can connect once GYMX2 approves it." },
  { code: "not_approved", status: 403, message: "Only approved GYMX2 Nutritionists can use the AI agent connector." },
  { code: "nutritionist_disabled", status: 403, message: "AI agent access is turned off for your GYMX2 account. Contact GYMX2 support to turn it on." },
];

afterEach(() => {
  vi.useRealTimers();
});

describe("the same refusal on MCP and REST", () => {
  it.each(DENIALS)("$code is $status with the same error body on both channels", async ({ code, status, message }) => {
    const { rpc } = fakeDb(fail({ code, message }));
    const [viaMcp, viaRest] = await Promise.all([mcp(rpc), restMe(rpc)]);
    expect(viaMcp.status).toBe(status);
    expect(viaRest.status).toBe(status);
    const [mcpBody, restBody] = [await viaMcp.json(), await viaRest.json()];
    expect(mcpBody).toEqual({ error: { code, message } });
    expect(restBody).toEqual(mcpBody);
    expect(viaMcp.headers.get("www-authenticate") !== null).toBe(status === 401);
    expect(viaRest.headers.get("www-authenticate") !== null).toBe(status === 401);
  });

  it("keeps the pending-approval message word for word", async () => {
    const pending = DENIALS.find((denial) => denial.code === "pending_approval")!;
    const { rpc } = fakeDb(fail({ code: pending.code, message: pending.message }));
    expect((await (await mcp(rpc)).json()).error.message).toBe(
      "Your Nutritionist profile is pending approval. AI agents can connect once GYMX2 approves it.",
    );
  });

  it("uses one wording for a missing key, a foreign origin and an oversized body", async () => {
    const { rpc, calls } = fakeDb(allowed);
    const missingMcp = await handleMcpHttpRequest(
      new Request("https://gymx2.com/api/mcp", { method: "POST", body: "{}" }), { rpc, ...ORIGINS });
    const missingRest = await handleRestRequest(
      new Request("https://gymx2.com/api/v1/me"), "me", {}, { rpc, ...ORIGINS });
    expect((await missingMcp.json()).error).toEqual({ code: "invalid_key", message: CONNECTOR_MESSAGES.missingKey });
    expect((await missingRest.json()).error).toEqual({ code: "invalid_key", message: CONNECTOR_MESSAGES.missingKey });

    const evil = { Origin: "https://evil.example" };
    const originMcp = await mcp(rpc, initialize, evil);
    const originRest = await handleRestRequest(restRequest("/me", { headers: evil }), "me", {}, { rpc, ...ORIGINS });
    expect(originMcp.status).toBe(403);
    expect(originRest.status).toBe(403);
    expect((await originMcp.json()).error).toEqual({ code: "origin_not_allowed", message: CONNECTOR_MESSAGES.originNotAllowed });
    expect((await originRest.json()).error).toEqual({ code: "origin_not_allowed", message: CONNECTOR_MESSAGES.originNotAllowed });

    const big = { "Content-Length": String(MAX_MCP_REQUEST_BYTES + 1) };
    const bigMcp = await mcp(rpc, initialize, big);
    const bigRest = await handleRestRequest(
      restRequest("/meal-plans/validate", { method: "POST", headers: big, body: "{}" }), "meal_plans_validate", {}, { rpc, ...ORIGINS });
    expect((await bigMcp.json()).error).toEqual({ code: "payload_too_large", message: CONNECTOR_MESSAGES.payloadTooLarge });
    expect((await bigRest.json()).error).toEqual({ code: "payload_too_large", message: CONNECTOR_MESSAGES.payloadTooLarge });
    expect(calls).toHaveLength(0);
  });
});

describe("revocation fails the very next call", () => {
  const CASES = [
    { name: "a revoked key", code: "invalid_key" },
    { name: "a revoked connection", code: "invalid_key" },
    { name: "a switched-off Nutritionist", code: "nutritionist_disabled" },
    { name: "the global switch", code: "connector_disabled" },
    { name: "lost approval", code: "not_approved" },
  ];

  it.each(CASES)("$name: the next MCP request, MCP tool call and REST call all fail", async ({ code }) => {
    let denied: ConnectorError | null = null;
    const { rpc, calls } = fakeDb(() => (denied ? fail(denied) : allowed));
    expect((await mcp(rpc)).status).toBe(200);
    expect((await restMe(rpc)).status).toBe(200);

    denied = { code, message: DENIALS.find((denial) => denial.code === code)!.message };
    const before = calls.length;
    const nextMcp = await mcp(rpc);
    const nextRest = await restMe(rpc);
    expect(nextMcp.status).toBe(code === "invalid_key" ? 401 : 403);
    expect(nextRest.status).toBe(nextMcp.status);
    expect((await nextRest.json()).error.code).toBe(code);
    // Nothing is cached: each request asked the database again.
    expect(calls.length - before).toBe(2);
  });

  it("re-checks inside the tool call too, so a change between the access check and the tool still fails", async () => {
    const { rpc } = fakeDb((fn) => fn === "ai_agent_check_access"
      ? allowed
      : fail({ code: "nutritionist_disabled", message: DENIALS[4].message }));
    const response = await mcp(rpc, whoamiCall);
    const result = (await response.json()).result;
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe(DENIALS[4].message);
    expect(result.structuredContent).toEqual({ error: { code: "nutritionist_disabled", message: DENIALS[4].message } });
  });
});

describe("rate limits", () => {
  const limited = fail({
    code: "rate_limited",
    message: "You can make up to 60 AI agent tool calls a minute. Try again in 42 seconds.",
    retry_after_seconds: 42,
  });

  it("REST answers 429 with Retry-After and retry_after_seconds", async () => {
    const { rpc } = fakeDb(limited);
    const response = await restMe(rpc);
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("42");
    expect((await response.json()).error).toEqual(limited.error);
  });

  it("the MCP endpoint answers its request cap with 429 and Retry-After", async () => {
    const { rpc } = fakeDb(limited);
    const response = await mcp(rpc);
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("42");
    expect((await response.json()).error.retry_after_seconds).toBe(42);
  });

  it("an MCP tool call gets a clear tool error with the wait", async () => {
    const { rpc } = fakeDb((fn) => (fn === "ai_agent_check_access" ? allowed : limited));
    const result = (await (await mcp(rpc, whoamiCall)).json()).result;
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe("You can make up to 60 AI agent tool calls a minute. Try again in 42 seconds.");
    expect(result.structuredContent).toEqual({ error: limited.error });
  });

  it("falls back to a 60-second Retry-After when the database gives none", async () => {
    const bare = fail({ code: "rate_limited", message: "You can create up to 20 AI drafts per hour. Try again later." });
    const { rpc } = fakeDb(bare);
    const response = await restMe(rpc);
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe(String(DEFAULT_RETRY_AFTER_SECONDS));
    expect(errorResult(bare.error).structuredContent).toEqual({
      error: { ...bare.error, retry_after_seconds: DEFAULT_RETRY_AFTER_SECONDS },
    });
  });

  it("ignores a malformed retry time instead of passing it on", async () => {
    const { rpc } = fakeDb(fail({ code: "rate_limited", message: "Slow down.", retry_after_seconds: -5 }));
    const response = await restMe(rpc);
    expect(response.status).toBe(503);
    expect((await response.json()).error).toEqual({ code: "server_error", message: GENERIC_FAILURE_MESSAGE });
  });
});

describe("no database or stack details", () => {
  const leak = new Error('relation "public.ai_agent_api_keys" does not exist\n    at Object.rpc (/var/task/server.js:1:1)');

  it("a failing database is a plain 503 on both channels", async () => {
    const { rpc } = fakeDb(leak);
    for (const response of [await mcp(rpc), await restMe(rpc)]) {
      expect(response.status).toBe(503);
      const text = await response.text();
      expect(text).not.toMatch(/relation|ai_agent_api_keys|server\.js|at Object/);
      expect(JSON.parse(text).error).toEqual({ code: "server_error", message: GENERIC_FAILURE_MESSAGE });
    }
  });

  it("a failing tool call is a plain tool error", async () => {
    const { rpc } = fakeDb((fn) => (fn === "ai_agent_check_access" ? allowed : leak));
    const result = (await (await mcp(rpc, whoamiCall)).json()).result;
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/relation|server\.js/);
    expect(result.content[0].text).toBe(GENERIC_FAILURE_MESSAGE);
  });
});

describe("request limits", () => {
  it("gives up on a slow database call and aborts it", async () => {
    let signal: AbortSignal | undefined;
    const rpc: ConnectorRpc = (_fn, _args, s) => {
      signal = s;
      return new Promise(() => undefined);
    };
    const result = await callConnector(rpc, "ai_agent_whoami", {}, 20);
    expect(result).toEqual({ ok: false, error: { code: "timeout", message: CONNECTOR_MESSAGES.timeout } });
    expect(signal?.aborted).toBe(true);
  });

  it("treats an aborted call as a timeout, not a database error", async () => {
    const rpc: ConnectorRpc = (_fn, _args, s) => new Promise((_resolve, reject) => {
      s?.addEventListener("abort", () => reject(new Error("AbortError: the user aborted a request")));
    });
    const result = await callConnector(rpc, "ai_agent_whoami", {}, 20);
    expect(result.ok ? null : result.error.code).toBe("timeout");
  });

  it("answers 504 on REST and on the MCP endpoint after the connector time limit", async () => {
    vi.useFakeTimers();
    const rpc: ConnectorRpc = () => new Promise(() => undefined);
    const pendingRest = restMe(rpc);
    const pendingMcp = mcp(rpc);
    await vi.advanceTimersByTimeAsync(CONNECTOR_TIMEOUT_MS);
    const [viaRest, viaMcp] = await Promise.all([pendingRest, pendingMcp]);
    expect(viaRest.status).toBe(504);
    expect(viaMcp.status).toBe(504);
    expect((await viaRest.json()).error).toEqual({ code: "timeout", message: CONNECTOR_MESSAGES.timeout });
  });

  it("refuses an oversized body that has no Content-Length, on both channels", async () => {
    const { rpc } = fakeDb(allowed);
    const huge = JSON.stringify({ title: "x".repeat(MAX_MCP_REQUEST_BYTES + 10) });
    const viaRest = await handleRestRequest(
      restRequest("/meal-plans/validate", { method: "POST", body: huge }), "meal_plans_validate", {}, { rpc, ...ORIGINS });
    expect(viaRest.status).toBe(413);
    const viaMcp = await mcp(rpc, { jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "whoami", arguments: { pad: huge } } });
    expect(viaMcp.status).toBe(413);
  });

  it("caps every connector route at 30 seconds", () => {
    const routes = [join(process.cwd(), "src/app/api/mcp/route.ts")];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) walk(path);
        else if (entry === "route.ts" && !path.includes("openapi.json")) routes.push(path);
      }
    };
    walk(join(process.cwd(), "src/app/api/v1"));
    expect(routes.length).toBe(10);
    for (const route of routes) {
      expect(readFileSync(route, "utf8")).toMatch(/^export const maxDuration = 30;$/m);
    }
  });
});
