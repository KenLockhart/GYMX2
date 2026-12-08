# AI agent connector: Coach programs

Coaches can now connect their own AI agent to GYMX2. The agent turns a program the Coach built elsewhere into a GYMX2 program draft. The Coach reviews the draft in GYMX2, sets the price and payment model, and chooses who can buy it: everyone, all of the Coach's linked members, or members the Coach picks. Then the Coach publishes it. The agent never publishes, prices, chooses members, sends or deletes anything.

This is the first part of the goal: Coaches' and Nutritionists' own agents upload programs and meal plans for everyone, a group of members, or individuals. Meal plans that Nutritionists publish without Admin review come later, as a separate change.

It was built and tested on local databases only. Nothing here has been applied to the hosted database.

Migration: `supabase/migrations/20261213010000_ai_agent_coach_programs.sql`.

## What changes for security (review this)

- **Coaches can now use the connector.** Before, only approved Nutritionists could. A Coach is an account with role `coach` that isn't a Nutritionist-only workspace (`private.ai_agent_is_coach`). Every Coach still starts turned off: an Admin turns each one on, on the Admin AI agents page. The global connector switch still applies to everyone.
- **Tools are split by who may use them.** `whoami` works for every allowed account. The six program tools need a Coach (role `coach`). All other tools (foods, recipes, meal plans, members) still need an approved Nutritionist. A refused call is audited as `denied` with `coach_required` or `nutrition_approval_required`.
- **Agents still write only private drafts.** Program drafts live in their own table, `public.ai_agent_program_drafts`. Row security lets only the owner read them, and no client role can write them directly. Updating a draft saves a new version and leaves the old one as it is.
- **Agents can't choose members.** A program that names member IDs is refused with `members_chosen_in_app`. The agent may suggest `everyone`, `my_members` or `selected_members`; the Coach picks the actual members in GYMX2.
- **Agents can't take payments.** Text that asks members to pay outside GYMX2 (payment links, "pay me directly") is refused with `external_payment`, using the same check as Program Studio.
- **Publishing goes through Program Studio's rules.** Importing a draft calls the existing `create_or_update_program_studio`, so every Studio rule applies: the Coach role, a paid offer of at least $10, accepted payment terms, and selected members who are the Coach's linked members. The Program is created unpublished.

## Agent tools

| Tool | REST | What it does |
| --- | --- | --- |
| `list_my_programs` | `GET /api/v1/programs` | The Coach's own programs (not platform programs) and program drafts |
| `get_program` | `GET /api/v1/programs/{id}` | One of the Coach's programs, with its days |
| `get_program_draft` | `GET /api/v1/program-drafts/{id}` | One program draft, with its days and suggestions |
| `validate_program` | `POST /api/v1/program-drafts/validate` | Dry run: errors and warnings, saves nothing |
| `create_program_draft` | `POST /api/v1/program-drafts` | Saves a new draft |
| `update_program_draft` | `PUT /api/v1/program-drafts/{id}` | Saves a new version of a draft |

A program has a title (1–120 characters), an optional description and notes (up to 2,000 characters each), and 1–365 days. Each day has a day number, a title, optional instructions and a pillar (mind, body or spirit). Lesson videos are added by the Coach in GYMX2. Warnings: days with no instructions, and gaps in the day numbers.

Limits: 20 program drafts an hour per Coach, plus the existing per-minute limits.

`whoami` now returns `role` (`coach` or `nutritionist`), `can_build_programs` and `can_build_meal_plans`.

## In the app

- **AI Agents page** (`/ai-agents`): now shown to Coaches, and listed under Coaching in the menu. Coaches see program prompts and a list of program drafts. Accounts that are both a Coach and an approved Nutritionist see both.
- **Program draft page** (`/ai-agents/program-drafts/{id}`): shows the days and the agent's notes. The Coach chooses one-time or monthly, the price (starting from the agent's suggestion), who can buy it and the payment terms, then adds it to Programs unpublished. From there the Coach adds videos and publishes it as usual. The Coach can also discard the draft.
- **Admin AI agents page**: lists Coaches as well as Nutritionists, with a Program drafts count. The audit log filter covers the program tools.

## Tests

- pgTAP: `supabase/tests/ai_agent_coach_programs_test.sql` (99 assertions) covers access, tool rules, validation, drafts, row security, import, discard, the rate limit, the switches, grants and the audit log. The earlier AI agent suites were updated for the new rule that Coaches can connect.
- Vitest: the connector, REST, OpenAPI, docs and hardening tests cover the six tools and five routes. New tests cover the import and discard actions and the Coach prompts.

## Not done yet

- Meal plans published by Nutritionists without Admin review.
- Sign-in (OAuth) for agents; keys only, as before.
- Tests in real agents against a deployed server.
