# AI agent connector, Phase 5: REST API v1

Phase 5 adds a plain HTTPS JSON API next to the MCP connector, for Nutritionists who build plans from their own code. It adds no database objects. Each route calls the same anon connector function as the matching MCP tool, with `p_channel = 'rest'`. Key checks, switches, ownership, validation, rate limits and audit are therefore the same as MCP. No route uses the service role.

## Endpoints

All paths are under `/api/v1`. Every request needs `Authorization: Bearer gx2_live_...`, using the same API keys as MCP. OAuth is still deferred.

| Method and path | Connector function |
| --- | --- |
| `GET /me` | `ai_agent_whoami` |
| `GET /foods?q=&category=&limit=` | `ai_agent_search_foods` |
| `GET /foods/{id}` | `ai_agent_get_food` |
| `POST /food-requests` | `ai_agent_request_food` (records a request only) |
| `GET /recipes?q=&tags=a,b&tag=c&max_kcal_per_serving=&limit=` | `ai_agent_search_recipes` |
| `POST /recipes` | `ai_agent_create_recipe` (saves a private recipe) |
| `GET /recipes/{id}` | `ai_agent_get_recipe` |
| `GET /meal-plans?status=&limit=` | `ai_agent_list_my_meal_plans` |
| `POST /meal-plans` | `ai_agent_create_meal_plan_draft` |
| `POST /meal-plans/validate` | `ai_agent_validate_meal_plan` |
| `GET /meal-plans/{id}` | `ai_agent_get_meal_plan` |
| `PUT /meal-plans/{id}` | `ai_agent_update_meal_plan_draft` (always a new draft linked by `parent_plan_id`) |
| `GET /openapi.json` | Public OpenAPI 3.1 file. It needs no key and holds no data. |

**Left out:** the member endpoints, `list_my_members` and `get_member_context`. They wait on the Phase 4 intake privacy decision (see `ai-agent-connector-phase4.md`). No REST route reads member data. A plan that sends `member_id` is still refused with `member_data_unavailable`.

**Nothing publishes, prices, assigns, sends or deletes.**
- Every route answers unsupported methods, `DELETE` and `PATCH` included, with 405 and an `Allow` header. The database is never called for them.
- The only write calls are draft-plan saves, private-recipe saves and food requests.
- Recipe and food-request bodies are strict, so unknown fields such as `price` or `publish` are refused with 400.
- Plan bodies pass through to the database unchanged (as in MCP), and the database ignores fields it doesn't know.

## HTTP behaviour

The handler lives in `src/lib/ai-agent-rest.ts`, and each `src/app/api/v1/**/route.ts` file is a thin wrapper around it.

| Status | Error codes and cases |
| --- | --- |
| 401 | `invalid_key`, with `WWW-Authenticate: Bearer`. A missing or malformed key gets 401 before any database call. A revoked key gets 401 on the next request, because nothing is cached. |
| 403 | `connector_disabled`, `pending_approval`, `not_approved`, `nutritionist_disabled`, `origin_not_allowed` |
| 404 | `not_found`. This covers other Nutritionists' IDs and IDs that aren't UUIDs; the latter are refused without a database call. |
| 405 | Wrong method. There is no CORS: keys are for servers and local tools, and browsers from other origins are refused. |
| 409 | `save_failed` |
| 413 | Body over 256 KB |
| 422 | `invalid_plan` / `invalid_recipe`. A save the database refused; `error.details` holds every error and warning. |
| 429 | `rate_limited` |
| 503 | `server_error`, with a generic message |
| 400 | Anything else, including `invalid_input` with `details` [{path, message}] |

A successful save returns 201. Plans and recipes also get a `Location` header, and a plan gets a `review_url` when the site URL is configured.

Error bodies are `{ "error": { "code", "message", "details"? } }`. Every response is JSON with `Cache-Control: no-store`, `Referrer-Policy: no-referrer` and `X-Content-Type-Options: nosniff`.

The OpenAPI request schemas are generated from the same zod schemas the routes validate with (`src/lib/ai-agent-openapi.ts`).

## Tests

- `src/lib/ai-agent-rest.test.ts` has 25 tests. They cover:
  - status mapping
  - 401 without a database call
  - a revoked key refused on the next request
  - other Nutritionists' IDs refused with 404, including PUT
  - channel `rest` on every call
  - 405 for DELETE, PATCH and OPTIONS
  - strict bodies, 413, 422 and 201 with `Location`
  - the OpenAPI file (no member paths, no delete or publish operations)
  - the route files' wiring
- `supabase/tests/ai_agent_phase5_test.sql` has 42 assertions. It calls the real connector functions with channel `rest` as the anon role and checks:
  - the key, switch and revocation checks
  - B's plan, recipe and food refused, and B's plan untouched
  - nothing published
  - every audit row for A has channel `rest`
