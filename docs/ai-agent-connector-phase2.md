# GYMX2 AI-agent connector: Phase 2 (read-only MCP over API keys)

Stacked on Phase 1 (`codex/ai-agent-phase1-schema`, PR #123). Local only: nothing here has been
applied to hosted Supabase, and the connector stays off until an admin turns it on.

## Decisions this phase follows

- API keys first. OAuth is deferred: no OAuth tables, no authorization server, nothing enabled in
  hosted Supabase.
- Claude builds the connector.
- Later phases: AI meals become private recipes automatically; foods with unknown allergens get a
  warning, never a rejection.

## What's added

`supabase/migrations/20261207010000_ai_agent_api_key_readonly_tools.sql`

- **Key principal.** `private.ai_agent_resolve_api_key` hashes the raw key with pgcrypto SHA-256
  *inside the database*. The stored hash is never accepted as a credential. A key works only if:
  - the key and its connection aren't revoked,
  - the global `connector_enabled` switch is on,
  - the user holds an approved `nutrition_education` capability (`private.has_professional_capability`),
  - an `ai_agent_nutritionist_controls` row exists with `ai_agent_disabled = false`. A missing row
    means disabled.

  These are re-checked on every call, so revoking a key, disabling a Nutritionist or losing
  approval blocks the next request.
- **Denial messages** for each case, including "Your Nutritionist profile is pending approval…".
- **Tools.** `ai_agent_check_access`, `ai_agent_whoami`, `ai_agent_search_foods`, `ai_agent_get_food`,
  `ai_agent_search_recipes` and `ai_agent_get_recipe`. They are SECURITY DEFINER, owned by
  `postgres`, and executable by `anon` only. The API key is their only credential. They never use
  the service role and never give the caller ordinary user authority.
- **Food eligibility** is the builder's existing authoring rule: approved single-ingredient catalog
  foods with reviewed allergens, plus the Nutritionist's own private and pending foods.
  Recipes are owner-only.
- **Audit.** Every tool call by a resolved user writes one audit row: `ok`, `denied` or `error`.
  The row holds lengths and counts only, never query text. Calls with an unknown key write nothing,
  so anonymous traffic can't fill the audit log.
- **Key management (authenticated).** `create_my_ai_agent_api_key(name)` returns
  `gx2_live_` plus 32 base62 characters (about 190 bits, rejection-sampled from `gen_random_bytes`)
  exactly once. Also `list_my_ai_agent_api_keys()` and `revoke_my_ai_agent_api_key(id)`.
  Each key gets its own `api_key` connection row. A Nutritionist can have at most 10 active keys.
- **Admin switches (authenticated, `private.is_admin()`).** `admin_set_ai_agent_connector_enabled(bool)`
  and `admin_set_ai_agent_nutritionist_access(user_id, bool)`. The admin UI comes in a later phase.

App:

- `src/app/api/mcp/route.ts` is a stateless Streamable HTTP endpoint built on
  `@modelcontextprotocol/sdk` 1.32.2 (`WebStandardStreamableHTTPServerTransport`, JSON responses).
  - Missing or malformed key: 401 with `WWW-Authenticate: Bearer`.
  - Denials: 401 or 403 with the plain message.
  - GET and DELETE: 405.
  - Bodies over 256 KB: 413.
  - Browser origins other than the site: 403. Localhost origins are allowed only outside production,
    for MCP Inspector.
  - No CORS headers. No database or stack details are ever returned.
- `src/lib/ai-agent-connector.ts` holds the tools, zod inputs, server instructions and recipe
  shaping. Recipe macros are computed with the existing `calculateRecipeNutrition`. Recipe text
  goes back under `written_text`, labeled as data and trimmed.
- `src/lib/ai-agent-connector-server.ts` creates the anon Supabase client with no session.

## Try it locally

1. Apply the Phase 1 and Phase 2 migrations to a local database. As an admin, run:
   - `select admin_set_ai_agent_connector_enabled(true);`
   - `select admin_set_ai_agent_nutritionist_access('<nutritionist id>', true);`
2. As that Nutritionist, run `select create_my_ai_agent_api_key('Inspector');` and copy the key.
3. Run `npx @modelcontextprotocol/inspector`. Connect to `http://localhost:3000/api/mcp` over
   Streamable HTTP with the header `Authorization: Bearer <key>`.

## Not in this phase

- OAuth sign-in. Without it, the Claude.ai and ChatGPT custom-connector flows can't connect yet.
- Plan tools, member data, the REST API, UI and agent docs.
- Rate limits.
