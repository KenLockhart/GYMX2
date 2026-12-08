# GYMX2 AI-agent connector: Phase 4 (member data)

Phase 4 has two parts:

- **Part 1** (PR #128): member consent and the member-data gate.
- **Part 2** (this PR): intake sharing with Nutritionists and the agent member tools, built on the user's decisions.

## Decisions (from the user)

1. **Access needs a share.** A Nutritionist sees a member's intake only after that member explicitly shares it with that Nutritionist. This is the same model as trainers' `intake_coach_access`. A `coach_members` link alone gives nothing.
2. **The full intake.** When shared, the Nutritionist sees the full intake trainers see:
   - medical notes, exercise clearance and medication-consult interest;
   - weight history and injuries;
   - free-text answers;
   - intake history.
3. **Four gates for the agent.** A Nutritionist's AI agent reads a member's intake only when all four hold on that call:
   - the admin member-data switch is on;
   - the `coach_members` link exists;
   - the member's AI consent is on;
   - the member's intake share with that Nutritionist exists.

   Removing the share or the consent cuts access on the next call.

## Part 1 (PR #128)

Migration `20261209010000_ai_agent_member_consent.sql`:

- `set_my_ai_agent_consent`: the member turns AI access on or off.
- `list_my_ai_agent_consents`: lists the member's consents.
- `admin_set_ai_agent_member_data_enabled`: the admin switch.
- `private.ai_agent_member_access_denial`: checks the switch, the link and consent.

Tests: `supabase/tests/ai_agent_phase4_test.sql`.

## Part 2 (this PR)

Migration `20261212010000_ai_agent_member_intake_sharing.sql`.

### Sharing (app)

- **Table `member_intake_nutritionist_shares`.**
  - Columns: `coach_id`, `member_id`, `intake_id`, `shared_at`.
  - RLS is on, and no client role has table privileges.
  - It cascades from the `coach_members` link, so leaving a Nutritionist deletes the share.
  - It is **separate from `intake_coach_access`**, which keeps its trainer meaning. That table also gates a member's access to a trainer's live sessions (`private.member_has_intake_clearance_for_coach`), reminders and the trainer intake-status functions, so reusing it would widen those.
  - Trainer functions, policies and tests are unchanged.
- **`set_my_intake_nutritionist_share(coach_id, share)`** (members).
  - Sharing needs all of these:
    - a `coach_members` link;
    - an approved `nutrition_education` capability;
    - a submitted intake (completed, or a submitted version while editing).
  - Stopping always works.
- **`complete_member_intake_for_nutritionist(answers, coach_id, consent)`** (members).
  - Finishes the intake and shares it in one step, for members with no trainer booking.
  - It uses the same validation, history and injury handling as `complete_member_intake`, which is unchanged.
- **`list_my_nutritionist_sharing()`** (members). For each connected Nutritionist:
  - whether the intake is shared;
  - whether AI access is on;
  - whether the intake is ready to share;
  - whether member data is on.
- **`list_my_shared_member_intakes(member_id?)`** (Nutritionists). Members who shared, with the intake source: `current` or `last_submitted`.
- **`count_my_ai_agent_members()`** (Nutritionists). Shown on the AI Agents page: how many members allow AI access, and how many of those share their intake.
- **Read access.** Three additive RLS policies let a shared, approved Nutritionist read three things:
  - the completed intake;
  - its injuries;
  - its history.

  They use `private.has_intake_nutritionist_share`. Nothing else widens.

Screens:

- **`/intake/sharing`** (member menu: "Intake sharing").
  - One card per connected Nutritionist, with Share or Stop sharing. "Finish my intake to share it" goes to `/intake?nutritionist=<id>`.
  - Each card also has the AI toggle, using the spec's wording.
  - The toggle is hidden while the admin switch is off, unless AI access is already on, so a member can always turn it off.
- **`/nutrition/members`** and **`/nutrition/members/[id]/intake`** (Nutritionist menu: "Shared intakes").
  - They reuse `CoachIntakeSummary`, with earlier versions in collapsible sections.
  - A member who isn't shared gets a 404.
- **The intake wizard** accepts a Nutritionist when there is no trainer booking. A trainer booking always takes precedence.

### Agent tools (MCP, REST, OpenAPI, docs)

| Tool | REST | Returns |
| --- | --- | --- |
| `list_my_members` | `GET /api/v1/members` | Connected members with active AI consent: `member_id`, first name, `intake_shared`, `intake_completed_at`, and `goal` (null when not shared). |
| `get_member_context` | `GET /api/v1/members/{id}/context` | The full shared intake, only when all four gates hold. |

`goal` comes from the intake:

- `goal_weight_lbs` and `current_weight_lbs`;
- the member's `main_why`, under `written_text`.

`get_member_context` returns:

- `first_name`, from the display name's first word;
- `goal`;
- `intake.answers`: every structured answer;
- `intake.injuries`;
- `intake.written_text`: every free-text answer, trimmed and labeled as the member's own words;
- `written_text_notice`;
- `source`: `current` or `last_submitted`.

It never returns contact details, photos or payment data.

Denials, in order:

| Code | HTTP |
| --- | --- |
| `member_data_disabled` | 403 |
| `member_not_connected` | 404 |
| `member_not_opted_in` | 403 |
| `member_intake_not_shared` | 403 |

The key, connector switch, approval and rate limits run first, in `ai_agent_begin_call`.

Audit:

- Every call is audited.
- Denials record the reason, and they record the member only if that member is connected.
- Successful reads record the member and the intake source, with no health data.
- The audit summary allowlist gains three keys: `member_count`, `reason` (fixed codes) and `intake_source` (fixed words).

Rate limits are the same as for every tool (Phase 8).

## Defaults the user should confirm

- `list_my_members` lists members with active AI consent and flags whether each one's intake is shared.
- "goal" comes from the shared intake (goal weight and `main_why`); otherwise it is null.
- Free-text answers are returned under `written_text`, because the decision was the full intake.
- The member's AI toggle is hidden while the admin switch is off (unless already on).
- The agent gets the current (or last submitted) intake, not older history. Older history is only in the app view.

## Nutritionist copy

The workspace, dashboard, approval banner and approval email used to say Nutritionists get no access to member health records. That stopped being true once members can share. Each now ends: "You see a member's health information only when that member shares their intake with you." The other limits in that text (no individualized care, clinical services or meal plan assignment) are unchanged.

## Still not built

- **`member_id` on meal plans.** It is still refused, and so are the spec's member allergy errors and dislike warnings in `validate_meal_plan`. Those need a decision on how a member-targeted draft is stored, and how intake allergies map to food `allergen_tags`.

Tests: `supabase/tests/ai_agent_phase4b_test.sql` and `src/lib/ai-agent-member-tools.test.ts`.
