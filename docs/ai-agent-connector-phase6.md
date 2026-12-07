# AI agent connector, Phase 6: screens

Phase 6 adds the screens for the connector: the AI Agents page for Nutritionists, API key management, the AI-draft badge and review panel in the meal plan builder, and an Admin page with switches and the audit log. It adds one migration, `20261210010000_ai_agent_ui.sql`, with read functions for these screens. It changes no existing table, policy or function.

**Left out until the Phase 4 intake privacy decision:** the member AI-consent toggle and every screen that shows member data. The Admin page shows the member-data switch as Off, with a note, and offers no control for it.

## Database functions

Every function is `SECURITY DEFINER`, owned by `postgres`, with `search_path = ''`. Execute is revoked from `public`, `anon` and `service_role` and granted to `authenticated` only. The private helper is revoked from everyone.

| Function | Who | What it returns |
| --- | --- | --- |
| `get_my_ai_agent_status()` | the signed-in Nutritionist | access state (`ready`, `connector_disabled`, `pending_approval`, `not_approved` or `nutritionist_disabled`), counts of active keys and food requests |
| `list_my_ai_agent_connections()` | the signed-in Nutritionist | their connections, newest first, with the key's last four characters, last use and drafts created. Never the key or its hash. |
| `list_my_ai_drafts(p_limit)` | the signed-in Nutritionist | their latest AI-made plans (1 to 20) with warning and error counts |
| `get_my_ai_draft_review(p_plan_id)` | the plan's owner | source app, version, the checker's errors and warnings, and totals per day and on average. `null` for anyone else's plan and for builder plans. |
| `admin_get_ai_agent_settings()` | Admins | the two switches and each Nutritionist's AI access, active keys, last use and drafts |
| `admin_list_ai_agent_audit(...)` | Admins | the audit log, filtered by Nutritionist, member ID, tool and dates, 1 to 100 rows at a time |
| `private.ai_agent_draft_issues(owner, plan)` | internal | re-runs the Phase 3 plan checker on the draft's saved payload |

The audit reader never returns `args_summary`, and has no free-text search. It pages with a `(created_at, id)` cursor, refuses an unknown tool name, and refuses half a cursor.

Key creation, revocation and both Admin switches reuse the Phase 2 functions. The Phase 4 member-data switch function is not called.

## Screens

**AI Agents** (`/ai-agents`, Nutritionists approved for nutrition education; a pending applicant who opens it sees a note):
- An agent picker with nine tiles, then the app and the connection method. Only API key setup works. Sign-in, one-line install and Master prompt show as "Coming soon", because OAuth and the Phase 7 kits are not built.
- Numbered steps with copy buttons: create a key, add the GYMX2 MCP URL and the `Authorization` header to the app, then try a prompt. The API / code tile shows a `curl` call and the OpenAPI link instead.
- "Having trouble?" tips, prompt ideas, and links to the Phase 7 guides, shown as placeholders.
- A list of what the agent can and can't do, the API keys panel, and recent AI drafts with a readiness badge.
- When the connector or the Nutritionist's access is off, a banner explains this and the setup steps and key creation are hidden. Revoking still works.

**API keys:** a key is named and created on the page. The full key is shown once, with a copy button, and is never stored by the page or shown again. The list shows each key's last four characters, when it was connected and last used, and how many drafts it created. Revoke asks for confirmation and takes effect on the agent's next request.

**Meal plan builder:** an AI-made plan shows an "AI draft" badge with the source app, the checker's errors and warnings, and a table of totals per day with the daily average and target. Submitting an AI draft for review needs an "I've reviewed this plan" tick. The submit action checks this on the server too.

**Admin, AI agents** (`/admin/ai-agents`, Admins only):
- The connector switch (turning it off asks for confirmation) and each Nutritionist's access switch.
- The audit log: filters for Nutritionist, member ID, tool and date range, 50 rows a page, newest first. It shows time, Nutritionist, tool, channel, result, key ending, plan and member. It never shows arguments.

Navigation shows "AI Agents" under Nutrition tools for coaches approved for nutrition education. Admins get "AI agents" under Operations. All new text has Spanish.

## Open items

- **Notifications:** the spec's in-app notification for a new AI draft needs a change to the notifications type constraint. It is not built.
- **"Pending food" draft status:** food requests are not linked to plans, so a draft can't be marked as waiting on food. The page shows the count of food requests instead.
- **Review tick:** the tick is enforced by the app (form and server action), not by the database submit function.
- **Checker messages** in the review panel come from the database in English.
- **Phase 7 placeholders:** the Add to Cursor button, the full starter prompt, and the llms.txt, Skill, Agent kit and per-agent guide links.
