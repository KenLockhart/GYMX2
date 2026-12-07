# GYMX2 AI-agent connector: Phase 3 (plan tools)

Phase 3 adds seven MCP tools on top of the Phase 2 read-only connector. Write tools only
create drafts and private items for the Nutritionist who owns the API key. Nothing
publishes, prices, assigns, sends or deletes.

## Decisions this phase follows

- Meals an agent sends as foods become private recipes automatically. Plans keep the
  existing recipe-based model (`nutrition_meal_plans` → days → meals → ingredient
  snapshots), and the existing builder writers do every insert.
- GYMX2 computes every calorie and macro from its own food facts. Nutrition numbers an
  agent sends are ignored, and the result warns that they were ignored.
- Unknown allergens are never a rejection. A Nutritionist's own food with unknown
  allergens is accepted, with a "private food" warning. The rule that catalog foods must
  be allergen-reviewed before authoring is existing behavior and is unchanged: an
  unreviewed USDA food is not usable, exactly as in the Nutrition Studio.
- Member data is not part of this phase. A plan that sets `member_id` is rejected with
  `member_data_unavailable`. Member-aware checks (allergy errors, dislike warnings) come
  with Phase 4.
- Writers are SECURITY DEFINER functions owned by postgres. The Phase 1 CHECK functions
  keep EXECUTE revoked.

## What's added

Migration `supabase/migrations/20261208010000_ai_agent_plan_tools.sql`.

| Tool | Database function (anon only) | What it does |
| --- | --- | --- |
| `validate_meal_plan` | `ai_agent_validate_meal_plan` | Dry run: errors, warnings, totals per meal, per day, for the plan and per-day average. Saves nothing (it writes one audit row). |
| `create_meal_plan_draft` | `ai_agent_create_meal_plan_draft` | Validates, then saves a private draft with `source = ai_agent`, `version = 1`. Returns `plan_id`, totals, warnings and `review_path` (`review_url` over MCP). A plan with errors is not saved. |
| `update_meal_plan_draft` | `ai_agent_update_meal_plan_draft` | Saves the plan as a **new** draft version with `parent_plan_id` set and `version + 1`. The named plan is never edited. |
| `list_my_meal_plans` | `ai_agent_list_my_meal_plans` | Own plans only. Status is derived: `published` (approved template version, not recalled), `in_review` (submitted), else `draft`. |
| `get_meal_plan` | `ai_agent_get_meal_plan` | One own plan with days, meals, items and recomputed totals. Recipe text, plan notes, goal and description come back under `written_text`, labeled as data. |
| `create_recipe` | `ai_agent_create_recipe` | Saves a private recipe from `{food_id, grams}` ingredients and numbered steps. |
| `request_food` | `ai_agent_request_food` | Stores a row in `ai_agent_food_requests`. It does not create a food. |

Which foods can be used: approved, allergen-reviewed, single-ingredient USDA catalog foods
(copied privately on save through the existing `copy_approved_usda_food_to_private`, which
reuses an existing copy), and the Nutritionist's own private or pending foods. Approved
catalog foods from other sources (admin or published nutritionist foods) are rejected with
`food_not_supported`, because the builder has no way to put them in a recipe either.

Limits: 1–28 days, every day listed once, 1–12 meals a day, 1–40 items a meal, 1–2000 g
per item, 0.25–10 servings, 256 KB per plan, 20 new AI drafts per hour per Nutritionist
(across keys and channels), 20 food requests a day. Errors and warnings each carry
`path`, `code` and `message`; at most 50 of each are returned.

### How writes reach the builder writers

The builder writers and the `nutrition_foods` guard identify their caller with
`auth.uid()`. Connector calls arrive as the anon role with no user session. So after the
tool function has re-checked the key, the global switch, the Nutritionist's approval and
their per-account switch, a private writer sets the key owner's JWT claims
(`private.ai_agent_set_claims`), calls the existing writers, and restores the caller's
claims before returning. If the save fails, the surrounding exception block rolls the
claims back with the rest of the write. Only private, revoked helpers do this; pgTAP
checks that the anon caller is still anon after a save.

### Audit

Every call writes one audit row with a typed summary only (`item_count`,
`duration_days`, `has_member_id`, `limit`, `result_count`, `has_food_request`). No plan
text, notes or food names are logged. Saves record `target_plan_id`.

## Tests

- `supabase/tests/ai_agent_phase3_test.sql`: privileges, nutrition math, validation errors
  and warnings, saves, version links, isolation between Nutritionists, switches,
  rate limit, audit.
- `src/lib/ai-agent-connector.test.ts`: tool list and annotations, input mapping, error
  results for rejected saves, review links.

## Not in this phase

Member data (Phase 4), REST v1 (Phase 5), the AI Agents page, draft badge and review panel
(Phase 6), and the 60 calls per minute limit (Phase 8).
