# AI agent connector, Phase 8: hardening

Phase 8 adds database rate limits, checks that every kind of revocation fails the very next call, gives MCP and REST one set of error codes and wording, and adds time limits. It was built and tested locally only. End-to-end tests in real agents need a deployed server and the Nutritionist's own accounts, so they are a manual checklist (below).

Migration: `supabase/migrations/20261211010000_ai_agent_hardening.sql`.

## Rate limits

The limits are enforced in the database, so they hold across serverless instances. They are checked only after the key resolves to an allowed Nutritionist. Revocation, the switches and approval are always checked first.

| Limit | Counted per | Applies to | Wait given |
| --- | --- | --- | --- |
| 120 requests a minute | Nutritionist, across all keys | MCP endpoint requests (initialize, tools/list, tools/call) and REST requests | Seconds to the next minute |
| 60 tool calls a minute (the spec's limit) | Nutritionist, across all keys and both channels | Every tool call | Seconds to the next minute |
| 30 calls a minute | API key and tool | Every tool call | Seconds to the next minute |
| 20 new AI drafts an hour (existing) | Nutritionist | create_meal_plan_draft, update_meal_plan_draft | Until the oldest draft in the hour drops out |
| 20 food requests a day (existing) | Nutritionist | request_food | Until the oldest request in the day drops out |

How it works:
- Per-minute counts live in `public.ai_agent_rate_counters`, one row per bucket and minute. Each hit is a single `insert ... on conflict do update ... returning`, so concurrent calls never lose a count. Earlier minutes of the same bucket are deleted on the next hit, which leaves one row per bucket. Buckets are named by user id or key id and tool, never by the raw key.
- The windows are fixed minutes, so a client can make up to twice a limit across a minute boundary. That is the usual trade for one row per bucket.
- Refused hits still count within their minute.
- The hourly and daily limits keep their existing in-function checks, which still run under an advisory lock as the race-safe backstop. The new front-door check only adds the wait time.
- The table has RLS on and no grants for any client role. The helpers are `SECURITY DEFINER`, owned by postgres, with EXECUTE revoked from every client role.

A refused call returns:

```json
{ "ok": false, "error": { "code": "rate_limited", "message": "You can make up to 60 AI agent tool calls a minute. Try again in 42 seconds.", "retry_after_seconds": 42 } }
```

Channel behavior:
- **REST** answers `429` with `Retry-After: 42` and that body. If the database gives no wait (only the backstop can do that), it sends `Retry-After: 60`.
- **MCP** answers a rate-limited endpoint request (the request cap) with HTTP `429` and `Retry-After`.
- A rate-limited **MCP tool call** is a tool error. Its text is the plain message, which names the wait, and its `structuredContent` is the same `{ error }` object REST returns.

Rate-limited tool calls of a known Nutritionist are audited as `denied`. MCP endpoint requests are still not audited, because no tool runs.

The limits are in one function, `private.ai_agent_rate_check`, plus the request cap in `public.ai_agent_check_access`, so they are easy to tune.

## Revocation

Every MCP request (`ai_agent_check_access`), every MCP tool call and every REST call resolve the key again in the database. Nothing is cached in the app. The pgTAP suite `ai_agent_phase8_test` and the vitest file `ai-agent-hardening.test.ts` check that each case below fails the very next MCP request, MCP tool call and REST call, after a call that worked just before:

| Change | Code | HTTP |
| --- | --- | --- |
| Key revoked | invalid_key | 401 |
| Connection revoked | invalid_key | 401 |
| Nutritionist switched off | nutritionist_disabled | 403 |
| Global switch off | connector_disabled | 403 |
| Approval lost | not_approved | 403 |
| Profile pending | pending_approval, with the spec's message unchanged | 403 |

## Errors

MCP and REST now share one status map (`CONNECTOR_ERROR_STATUS`), one set of messages for the checks done in the app (`CONNECTOR_MESSAGES`), and the same `{ error: { code, message } }` body. Every MCP error status now matches REST:
- An unexpected failure in the MCP transport is now `503` like REST. It was `500`.
- The origin message is now the same on both channels: "This origin can't call GYMX2. API keys are for servers and local tools, not web pages."

| Code | HTTP |
| --- | --- |
| invalid_key | 401, with WWW-Authenticate |
| connector_disabled, pending_approval, not_approved, nutritionist_disabled, origin_not_allowed | 403 |
| not_found | 404 |
| method_not_allowed | 405, with Allow |
| save_failed | 409 |
| payload_too_large | 413 |
| invalid_plan, invalid_recipe | 422 |
| rate_limited | 429, with Retry-After |
| server_error | 503 |
| timeout (new) | 504 |
| anything else (input problems) | 400 |

Database and transport errors never reach the agent:
- A thrown call becomes `server_error` with "GYMX2 couldn't complete that request. Try again in a moment."
- An envelope that doesn't match the expected shape becomes `server_error` too, including a malformed `retry_after_seconds`.

## Request limits

- **Body size:** 256 KB on both channels. Both refuse a declared `Content-Length` over the limit before reading. They also refuse a body that turns out larger: REST measures the bytes, and MCP uses the SDK's `maxRequestBodySize`.
- **Database calls:** each one gives up after 15 seconds (`CONNECTOR_TIMEOUT_MS`), aborts the Supabase request with an `AbortSignal`, and returns `timeout` (HTTP 504).
- **Routes:** `/api/mcp` and every `/api/v1` route except the static OpenAPI file export `maxDuration = 30`. This is Next's route segment option, which deployment platforms use as the function's time limit.

## Unchanged on purpose

- **Unknown, malformed and missing keys** are refused as `invalid_key` and are **not audited**: there is no actor to audit. They also write no counter rows, so the database rate limits don't apply to them. Throttling anonymous traffic would need a platform rule such as a firewall rate limit.
- The Phase 3 limits keep their exact checks. Only the front door adds the wait time.

## Test changes

`ai_agent_phase3_test` makes more than 30 calls to one tool inside one transaction, where `now()` never moves. It now clears the counters before each check. It does this with a grant and policy that are transaction-local, so they roll back with the test.

## Manual checklist for the spec's "Done when"

| Item | Status |
| --- | --- |
| An approved Nutritionist connects Claude using only the URL and their GYMX2 login, with no API key. | **Not built.** OAuth is deferred by decision. |
| The one-line install commands work as shown for Claude Code, Codex, Grok Build, Gemini CLI and OpenClaw, and the Hermes config works after /reload-mcp. | **Needs the user.** The formats for Claude Code, Gemini CLI and Grok Build are checked against official docs, and Codex uses its config file. OpenClaw, Hermes and the Codex one-liner are marked "Not verified yet". |
| Add to Cursor opens Cursor with GYMX2 filled in, and Cursor connects with an API key. | **Needs the user.** The link format is tested, but opening Cursor needs a deployed server. |
| The curl command on the API / code tile returns the Nutritionist's profile from /api/v1/me. | **Needs the user** on a deployed server. The route and its body are covered by unit tests and pgTAP. |
| A revoked API key is rejected on the next MCP and REST request. | **Automated:** pgTAP phase 2, 5, 6 and 8; vitest. |
| A Nutritionist whose profile is pending gets a clear "pending approval" message. | **Automated:** pgTAP phase 2 and 8; vitest. |
| Asking Claude for a 7-day plan produces a draft in the builder that uses only catalog foods and has server-computed macros. | **Partly automated**, because the save path and server totals are in pgTAP phase 3. **Needs the user** for the real Claude run. |
| A plan with a made-up food_id is rejected with a message telling the agent to use search_foods. | **Automated:** pgTAP phase 3 checks the message; vitest checks it reaches the agent unchanged. |
