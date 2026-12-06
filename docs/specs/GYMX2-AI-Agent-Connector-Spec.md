# GYMX2 AI Agent Connector (MCP) — Codex Build Spec

Dec 6, 2026

## Instructions to Codex

Build a remote MCP server for GYMX2 so approved Nutritionists can connect Claude, ChatGPT or another MCP-capable AI agent, build meal plans in conversation, and save them into GYMX2 as drafts they review and publish.

Before writing any code:

1. Inspect the repo and the Supabase schema. Map every table and column named in this spec to what already exists (meal plans, foods catalog, recipes, nutritionist profiles, member–nutritionist connections, intake questionnaire). Reuse existing tables; only add what is missing.
2. Post the mapping and the list of planned migrations for approval before running any migration. Never drop or rename existing columns.
3. Do not remove or alter any existing Coach or Nutritionist feature. A user can hold both roles.
4. All new UI follows GYMX2's existing branding, components and palette.
5. Check current docs before relying on details that change often: the MCP TypeScript SDK, MCP authorization (OAuth 2.1), Supabase Auth's OAuth server support, and how Claude and ChatGPT add custom connectors (including their OAuth redirect URIs).
6. Work in the phases in the last section. Stop after each phase with a short summary and what to test.

## Goal and scope

A Nutritionist types a request such as "Build a 7-day, 2,200-calorie high-protein plan for a dairy-free member who dislikes fish" into their AI agent. The agent uses GYMX2's tools, picking only whole foods from the GYMX2 catalog, and saves the result as a meal plan draft in that Nutritionist's builder.

**In scope for v1**

- MCP server at `https://gymx2.com/api/mcp`
- Sign-in with a GYMX2 account (OAuth), limited to admin-approved Nutritionists
- API keys as a second way in, for agents and code that don't use sign-in (Cursor, API / code), with exactly the same limits
- A small REST API at `https://gymx2.com/api/v1` that mirrors the MCP tools
- Tools for foods, recipes, the Nutritionist's own members and meal plan drafts
- Server-side validation and macro calculation
- "AI Agents" connect page in the Nutritionist dashboard, with setup steps for nine agent choices
- Agent docs: `llms.txt`, a downloadable skill, an agent kit, an "every agent" setup page, a Master prompt and a starter prompt
- AI-draft review in the existing meal plan builder
- Member opt-in for sharing intake and allergy data with their Nutritionist's AI agent
- Audit log, admin kill switch and per-Nutritionist disable

**Out of scope for v1**

- The agent publishing, pricing, selling or deleting plans
- The agent messaging members or assigning plans to them
- Coach workout-program tools (planned for v2, using the same server)

## Architecture

One remote MCP endpoint, built with the official MCP TypeScript SDK (`@modelcontextprotocol/sdk`) over the Streamable HTTP transport. It calls the same Supabase functions the meal plan builder already uses.

- **Endpoint:** `https://gymx2.com/api/mcp`. Host it wherever the repo already serves API routes (Vercel route or Supabase Edge Function). Keep it stateless.
- **Validation:** every tool input is validated with zod before it touches the database.
- **Server instructions:** set the MCP server `instructions` field to explain GYMX2's rules to the agent: whole foods only, food IDs only from `search_foods`, call `validate_meal_plan` before saving, drafts only.

**Sign-in flow (OAuth 2.1 with PKCE, per the MCP authorization spec)**

1. The Nutritionist adds the URL as a custom connector in their AI app.
2. The app calls the endpoint, gets `401` with a `WWW-Authenticate` header, and reads `/.well-known/oauth-protected-resource` and the authorization server metadata.
3. The app registers itself through dynamic client registration.
4. The Nutritionist is sent to a GYMX2 sign-in page (existing Supabase Auth login), then a GYMX2-branded consent screen: "Allow \[app name\] to read the GYMX2 food catalog and your members' shared nutrition info, and save meal plan drafts to your account."
5. GYMX2 issues a short-lived access token and a refresh token, both tied to the user and the connection.
6. Every request checks that the token is valid and not revoked, and that the user is an approved Nutritionist. Otherwise it returns `403` with a plain message (for example "Your Nutritionist profile is pending approval").

Use Supabase Auth's OAuth 2.1 server feature if it is available on our project. If not, build a minimal authorization server with the tables in the next section. Database reads run as the signed-in user so existing RLS policies apply. Do not use the service role key for tool calls.

**API keys (second way in)**

- Format: `gx2_live_` plus 32 random characters. Shown once when created; stored as a hash, with the last 4 characters kept for display.
- Sent as `Authorization: Bearer <key>` to both the MCP endpoint and the REST API. The MCP endpoint accepts either an OAuth token or an API key.
- A key acts as the Nutritionist who created it, with exactly the same tools, limits and RLS as sign-in. Keys only work while the Nutritionist is approved and not disabled.
- Nutritionists create, name, list and revoke keys on the AI Agents page. Keys don't expire on their own; track created\_at and last\_used\_at.
- Use the env var name `GYMX2_API_KEY` everywhere in docs and setup steps.

## Data model changes

Add only what the schema review shows is missing. Every new table gets RLS.

| Table | Change | Key columns |
| --- | --- | --- |
| `ai_agent_connections` | New | id, user\_id, client\_id, client\_name (e.g. "Claude"), auth\_type (oauth / api\_key), created\_at, last\_used\_at, revoked\_at |
| `api_keys` | New | id, user\_id, name, key\_hash, last\_four, created\_at, last\_used\_at, revoked\_at |
| `ai_agent_audit_log` | New, insert-only | id, user\_id, connection\_id, api\_key\_id, channel (mcp / rest), tool\_name, target\_member\_id, target\_plan\_id, status (ok / denied / error), args\_summary jsonb (no free-text health data), created\_at |
| `mcp_oauth_clients`, `mcp_oauth_codes`, `mcp_oauth_tokens` | New, only if Supabase OAuth server is unavailable | Tokens stored as hashes, with expiry, scope and connection\_id |
| `meal_plans` | Add columns | status (draft / published / archived) if missing, source (builder / ai\_agent), ai\_connection\_id, version, parent\_plan\_id |
| `foods` | Add column if missing | allergen\_tags text\[\] (milk, egg, fish, shellfish, tree\_nut, peanut, wheat, soy, sesame) |
| `food_requests` | Reuse existing pending-food flow | Add source = ai\_agent |
| Member–Nutritionist connection | Add column | allow\_ai\_agent\_access boolean, default false, plus consented\_at |
| `platform_settings` | Add flags | ai\_agent\_connector\_enabled (global); per-Nutritionist ai\_agent\_disabled on their profile |

Backfill `allergen_tags` for the seeded USDA catalog by food category, then let admins correct it.

## MCP tools

Fourteen tools, all scoped to the signed-in Nutritionist. Tool descriptions are what the agent reads, so write them clearly and include the rules (for example: "Never invent a food\_id. Use only IDs returned by search\_foods."). Mark read-only tools with `readOnlyHint: true`.

| Tool | Inputs | Returns / behavior |
| --- | --- | --- |
| `whoami` | none | Nutritionist name, credentials, approval status, unit preference |
| `search_foods` | query, category?, limit (max 25) | food\_id, name, category, allergen\_tags, per-100 g kcal / protein / carbs / fat / fiber, common portions in grams. Includes the Nutritionist's own pending foods, flagged private |
| `get_food` | food\_id | Full nutrient detail for one food |
| `request_food` | name, category, usda\_fdc\_id?, reason | Creates a pending food. Usable at once in this Nutritionist's plans; public use needs admin approval |
| `search_recipes` | query, tags?, max\_kcal\_per\_serving? | Recipe Library matches the Nutritionist can use |
| `get_recipe` | recipe\_id | Ingredients (food\_id + grams), steps, servings, computed macros |
| `create_recipe` | name, servings, ingredients \[{food\_id, grams}\], steps \[\], prep\_minutes, cook\_minutes, tags | Saves a private recipe owned by the Nutritionist |
| `list_my_members` | none | Only members connected to this Nutritionist: member\_id, first name, goal, allow\_ai\_agent\_access |
| `get_member_context` | member\_id | Only if allow\_ai\_agent\_access is true. Goal, activity level, dietary restrictions, allergies, dislikes, meal schedule from the intake. Never contact info, photos or payment data. Every call is logged |
| `list_my_meal_plans` | status?, limit | The Nutritionist's own plans with id, title, status, updated\_at |
| `get_meal_plan` | plan\_id | Full plan in the schema below |
| `validate_meal_plan` | plan | Dry run: returns computed totals, errors and warnings. Saves nothing |
| `create_meal_plan_draft` | plan | Validates, then saves as a draft with source = ai\_agent. Returns plan\_id, computed totals and a link to review it in GYMX2 |
| `update_meal_plan_draft` | plan\_id, plan | Drafts only. For a published plan, creates a new draft version linked by parent\_plan\_id; the live plan is untouched |

No tool can publish, set a price, assign or send a plan, message a member, or delete anything.

## REST API (v1)

The REST API is a thin layer over the same functions as the MCP tools, for the API / code option. It takes API keys only and enforces the same validation, limits and audit logging.

| Method and path | Same as tool |
| --- | --- |
| `GET /api/v1/me` | `whoami` |
| `GET /api/v1/foods?q=` / `GET /api/v1/foods/{id}` | `search_foods` / `get_food` |
| `POST /api/v1/food-requests` | `request_food` |
| `GET /api/v1/recipes?q=` / `GET /api/v1/recipes/{id}` / `POST /api/v1/recipes` | `search_recipes` / `get_recipe` / `create_recipe` |
| `GET /api/v1/members` / `GET /api/v1/members/{id}/context` | `list_my_members` / `get_member_context` |
| `GET /api/v1/meal-plans` / `GET /api/v1/meal-plans/{id}` | `list_my_meal_plans` / `get_meal_plan` |
| `POST /api/v1/meal-plans/validate` | `validate_meal_plan` |
| `POST /api/v1/meal-plans` / `PUT /api/v1/meal-plans/{id}` | `create_meal_plan_draft` / `update_meal_plan_draft` |

JSON in and out, errors as `{"error":{"code","message"}}` with matching HTTP status. Publish an OpenAPI file at `/api/v1/openapi.json`. As with MCP, no endpoint publishes, prices, sends or deletes.

## Meal plan schema and validation

The agent sends structure only: foods, amounts and instructions. GYMX2 calculates every calorie and macro number from USDA data and ignores any nutrition numbers the agent sends.

```json
{
  "title": "string, 3-100 chars",
  "description": "string, max 1000",
  "goal": "fat_loss | maintenance | muscle_gain | performance | general_health",
  "target_kcal_per_day": 2200,
  "target_macros": { "protein_g": 180, "carbs_g": 220, "fat_g": 70 },
  "duration_days": 7,
  "dietary_tags": ["dairy_free", "high_protein"],
  "member_id": "optional uuid, for a custom plan for one connected member",
  "days": [
    {
      "day_number": 1,
      "meals": [
        {
          "meal_type": "breakfast | lunch | dinner | snack | pre_workout | post_workout",
          "name": "Turkey and sweet potato hash",
          "time_hint": "7:00 AM",
          "items": [
            { "food_id": "uuid", "grams": 150 },
            { "recipe_id": "uuid", "servings": 1 }
          ],
          "prep_instructions": "string",
          "cooking_instructions": "string"
        }
      ]
    }
  ],
  "notes": "string, max 2000"
}
```

**Errors (plan is rejected)**

- A food\_id that does not exist, or is neither approved nor owned by this Nutritionist
- A recipe\_id the Nutritionist cannot use
- grams outside 1–2,000 per item, or servings outside 0.25–10
- duration\_days outside 1–28, or day numbers missing or repeated
- A day with no meals, or a meal with no items
- member\_id not connected to this Nutritionist
- Any food whose allergen\_tags match an allergy in the member's intake (only when member\_id is set and sharing is on)

**Warnings (plan saves, warnings returned to the agent and shown in review)**

- A day's calories more than 10% off target\_kcal\_per\_day
- Protein, carbs or fat more than 15% off target\_macros
- A food the member listed as a dislike
- Pending (not yet public) foods in the plan

The response always includes computed totals per meal, per day and for the plan, so the agent can adjust and re-validate before saving.

## User interface

**Nutritionist dashboard: new "AI Agents" page**

Layout follows the attached reference (Merchant Solutions connect page), restyled in GYMX2 branding.

- Header: "AI Agents" with the line "Build meal plans by chatting with Claude, ChatGPT or another AI assistant. They land in your Meal Plans as drafts, and nothing goes live until you publish it."
- Nine agent tiles: Claude, ChatGPT, Grok, Gemini, Cursor, OpenClaw, Hermes, Other app, API / code. Use each company's official logo per its brand guidelines, or a text mark.
- Under the tiles: "Which app?" cards (only for agents with more than one app; Other app shows a "Your app" dropdown instead) and "How to connect" cards, the first marked Recommended. Changing the tile resets the app and method to the first option.
- Three numbered steps for the chosen agent, app and method (two for API / code), each copy field with a copy button. Exact content is in the table below.
- "Having trouble?" row that expands to tips: sign-in page didn't open, "pending approval" message, agent can't see a member, contact support.
- "Once connected, just ask" card: one line naming the chosen app, a dark sample-prompt box with Copy, three prompt chips, an expandable "full starter prompt", and links to llms.txt, Skill (zip), Agent kit and Every agent, in full.
- "What your agent can do" card (can / cannot lists, plus how many members allow AI access).
- Connected agents list: app name, sign-in or key, connected date, last used, drafts created, Revoke button. API keys are listed here too.
- Recent AI drafts list with status (ready, warnings, pending food) and a Review button.
- Hidden until the Nutritionist is approved; disabled with a message if an admin turned it off.

**Connect options by agent** (`URL` = `https://gymx2.com/api/mcp`; every flow ends with a "Try it" prompt to copy, except API / code)

| Agent | App | How to connect (first = Recommended) | Steps for the recommended option |
| --- | --- | --- | --- |
| Claude | Claude (web & desktop) | Sign in, API key | Customize → Connectors → Add custom connector; paste Name `GYMX2` and the URL; sign in and click Allow |
| Claude | Claude Code (terminal) | One-line install, Master prompt, API key | `claude mcp add --transport http gymx2 URL`; run /mcp, pick gymx2, sign in |
| ChatGPT | ChatGPT | Sign in, API key | Settings → Connectors; paste Name and URL; sign in |
| ChatGPT | Codex (terminal) | One-line install, Master prompt, API key | `codex mcp add gymx2 --url URL && codex mcp login gymx2`; sign in when the browser opens |
| Grok | Grok (web) | Sign in, API key | Connectors; paste Name and URL; sign in |
| Grok | Grok Build (terminal) | One-line install, Master prompt, API key | `grok mcp add --transport http gymx2 URL`; sign in when the browser opens |
| Gemini | Gemini CLI | One-line install, Master prompt, API key | `gemini mcp add --transport http gymx2 URL`; in Gemini CLI run `/mcp auth gymx2`, sign in |
| Gemini | Antigravity | Sign in, API key | MCP Servers; paste Name and URL; sign in |
| Cursor | (none) | API key only, URL shown under it | `export GYMX2_API_KEY=gx2_live_…` plus Create an API key button; "Add to Cursor" install-link button that opens Cursor with GYMX2 filled in |
| OpenClaw | (none) | One-line install, Master prompt, API key | `openclaw mcp set gymx2 '{"url":"URL","transport":"streamable-http","auth":"oauth"}' && openclaw mcp login gymx2` |
| Hermes | (none) | Sign in, Master prompt, API key | Add `mcp_servers: gymx2: url: "URL", auth: oauth` to `~/.hermes/config.yaml`; run `hermes mcp login gymx2`, sign in, then `/reload-mcp` |
| Other app | "Your app" dropdown (Any MCP client, plus named clients) | Sign in, Master prompt, API key | Add a remote MCP server (Streamable HTTP) with the URL; sign in and click Allow |
| API / code | (none) | API key only | `export GYMX2_API_KEY=gx2_live_…` plus Create an API key button; `curl https://gymx2.com/api/v1/me -H "Authorization: Bearer $GYMX2_API_KEY"` |

Master prompt steps: copy the Master prompt, paste it into the agent (it adds the server and opens sign-in), try it. API key steps for agents that also offer sign-in: create a key, point the client at the URL with the Authorization header, try it. Verify every command and menu name against each tool's current docs before launch.

**Meal plan builder: AI drafts**

- "AI draft" badge and the source app name on plans with source = ai\_agent.
- Review panel showing validation warnings and computed totals per day.
- The existing Publish and pricing flow is unchanged. Publishing an AI draft requires the Nutritionist to tick "I've reviewed this plan".
- In-app notification when a new AI draft arrives.

**Member settings**

- Toggle per connected Nutritionist: "Let \[Nutritionist\]'s AI assistant see my intake answers and allergies to build my plans." Default off.
- Help text: the data goes to the AI app the Nutritionist uses (for example Claude or ChatGPT) only while building plans; the member can turn it off at any time.

**Admin portal**

- Global on/off switch for the connector.
- Per-Nutritionist disable.
- Audit log viewer with filters by Nutritionist, member, tool and date.

## Agent docs and prompts

Agents read these files to learn GYMX2's tools and rules; the connect page links to all of them. Keep them in sync with the tool definitions.

| File | Where | What it holds |
| --- | --- | --- |
| `llms.txt` | `https://gymx2.com/llms.txt` | Plain-text overview for AI agents: what GYMX2 is, the MCP URL, sign-in vs API key, every tool with inputs, the whole-foods and drafts-only rules, REST API link, links to the files below |
| Skill (zip) | `https://gymx2.com/agents/gymx2-skill.zip` | A `SKILL.md` folder agents can install: when to use GYMX2, the step-by-step plan-building workflow from the starter prompt, the meal plan JSON schema and an example plan |
| Agent kit | `https://gymx2.com/agents/kit` | Page with the MCP URL, the Master prompt, the starter prompt, the skill, the OpenAPI file and sample code (curl and TypeScript) |
| Every agent, in full | `https://gymx2.com/agents/setup` | Public page with the full setup steps from the table above for every agent and app, so people can follow along outside the dashboard |

**Master prompt** (shown for the Master prompt option):

```text
Add the GYMX2 MCP server (https://gymx2.com/api/mcp), help me sign in, then read its instructions before building any meal plan.
```

**Full starter prompt** (expandable on the connect page):

```text
Use the GYMX2 MCP server (https://gymx2.com/api/mcp) to build meal plans with me. First call whoami and confirm my Nutritionist profile is approved. Ask me whether this is a plan to sell or a custom plan for one of my members. If it's for a member, call list_my_members and get_member_context, use only what they've shared, and respect every allergy and dislike. Then ask me one question at a time: calories, macros, number of days, meals per day and prep time. Build from whole foods only: find every food with search_foods or my Recipe Library, and never invent one. If a food I want isn't in the catalog, use request_food and tell me it needs approval. Run validate_meal_plan and fix every error before saving, and tell me about any warnings. Save with create_meal_plan_draft, then show me the daily totals and the review link. Never try to publish, price or send a plan, or message a member: I'll do that myself in GYMX2. Never ask me for a member's contact details or medical records in the chat. Docs: https://gymx2.com/llms.txt
```

**Sample prompt and chips:** "Use GYMX2 to build a 7-day, 2,200-calorie high-protein, dairy-free plan from whole foods only, and save it as a draft for me to review." Chips: "Show my members who allow AI access", "Find whole-food swaps for salmon", "List my meal plan drafts". "Try it" prompt in the steps: "Show my GYMX2 members who allow AI access."

## Security and guardrails

- **Tokens:** PKCE with S256 only. Access tokens expire in 1 hour; refresh tokens rotate on use and expire after 30 days unused. Store hashes, never raw tokens.
- **Redirect URIs:** HTTPS only. Allow the official callback URLs for Claude and ChatGPT, plus `localhost` for MCP Inspector in development only.
- **Scope:** a Nutritionist only ever sees their own plans, recipes and connected members. Enforce this in RLS, not only in tool code.
- **Member data:** `get_member_context` returns data only with the member's opt-in, and returns the fewest fields needed. Revoking the opt-in takes effect on the next call.
- **Prompt injection:** member intake text and recipe text written by others go back as clearly labeled data fields. Never put them in tool descriptions or server instructions. Trim to set lengths.
- **Limits:** 60 tool calls per minute and 20 new drafts per hour per Nutritionist. Plan payloads max 256 KB. Return clear error messages the agent can act on.
- **Audit:** log every tool call, including denials. Never log full intake answers.
- **Revocation:** revoking a connection, disabling a Nutritionist, or a profile losing approval blocks the next call immediately.
- **Errors:** never return stack traces or SQL errors to the agent.

**API key rules**

- Generate keys with a cryptographically secure random source; show the full key once, never again.
- Never log full keys or put them in URLs. Compare hashes in constant time.
- Rate limits apply per Nutritionist across sign-in and keys combined, so a key can't be used to get around them.
- Revoking a key, or the Nutritionist losing approval, blocks the next request on both the MCP endpoint and the REST API.
- The REST API sends no CORS headers for browsers by default; keys are for servers and local tools, not web pages.

## Build phases and acceptance criteria

Stop after each phase and report what to test.

1. **Schema:** mapping report, then approved migrations (including `api_keys`), RLS policies and the allergen backfill.
2. **MCP server, read-only:** endpoint, OAuth sign-in, API key auth, `whoami`, `search_foods`, `get_food`, `search_recipes`, `get_recipe`. Test with MCP Inspector (`npx @modelcontextprotocol/inspector`), then as a custom connector in Claude and with `claude mcp add` in Claude Code.
3. **Plan tools:** `validate_meal_plan`, `create_meal_plan_draft`, `update_meal_plan_draft`, `list_my_meal_plans`, `get_meal_plan`, `create_recipe`, `request_food`.
4. **Member data:** member opt-in toggle, `list_my_members`, `get_member_context`, allergen errors.
5. **REST API v1:** the endpoints above, OpenAPI file, same validation and logging.
6. **UI:** AI Agents page (all nine tiles and flows from the table), API key management, AI-draft badge and review panel, admin switches and audit log viewer.
7. **Agent docs:** `llms.txt`, skill zip, agent kit page, every-agent setup page, Master and starter prompts, Add to Cursor install link.
8. **Hardening:** rate limits, revocation, error messages, end-to-end tests in each agent listed on the page.

**Done when**

- [ ] An approved Nutritionist connects Claude using only the URL and their GYMX2 login, with no API key.
- [ ] The one-line install commands on the page work as shown for Claude Code, Codex, Grok Build, Gemini CLI and OpenClaw, and the Hermes config works after `/reload-mcp`.
- [ ] Add to Cursor opens Cursor with GYMX2 filled in, and Cursor connects with an API key.
- [ ] The curl command on the API / code tile returns the Nutritionist's profile from `/api/v1/me`.
- [ ] A revoked API key is rejected on the next MCP and REST request.
- [ ] A Nutritionist whose profile is pending gets a clear "pending approval" message.
- [ ] Asking Claude for a 7-day plan produces a draft in the builder that uses only catalog foods and has server-computed macros.
- [ ] A plan with a made-up food\_id is rejected with a message telling the agent to use `search_foods`.
- [ ] A plan containing a food that matches a member's allergy is rejected.
- [ ] `get_member_context` is denied when the member has not opted in, and the denial is logged.
- [ ] A Nutritionist cannot read another Nutritionist's members or plans, even by guessing IDs.
- [ ] The agent cannot publish, price, send or delete anything, through MCP or REST.
- [ ] Updating a published plan creates a new draft version and leaves the live plan unchanged.
- [ ] `https://gymx2.com/llms.txt`, the skill zip, the agent kit and the every-agent page load and match the live tools.
- [ ] Every existing Coach and Nutritionist feature still works.
