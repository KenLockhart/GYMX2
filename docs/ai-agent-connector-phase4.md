# GYMX2 AI-agent connector: Phase 4 (member data), partial

This phase is **stopped part way** on a member-privacy question the spec doesn't settle.
What is built records member consent and enforces it. Nothing reads member data yet.

## Built

Migration `supabase/migrations/20261209010000_ai_agent_member_consent.sql`:

- `set_my_ai_agent_consent(coach_id, allow)` (signed-in members). A member turns AI access
  on or off for one Nutritionist they are connected to. It's off by default, and turning it
  off always works. Opting in needs an existing `coach_members` link and an approved
  Nutritionist; trainer-only coaches are refused. Turning it off records `revoked_at`.
- `list_my_ai_agent_consents()` (signed-in members). The member's connected Nutritionists,
  and whether each currently has AI access.
- `admin_set_ai_agent_member_data_enabled(enabled)` (admins). The global member-data
  switch, separate from the connector switch. Default off.
- `private.ai_agent_member_access_denial(coach_id, member_id)` (revoked from every role).
  The gate every member-data tool will call on every request. It returns
  `member_data_disabled`, `member_not_connected` or `member_not_opted_in`, or null when
  all three conditions hold. The key, the connector switch and the Nutritionist's
  approval are already checked by `ai_agent_begin_call`.

Leaving a Nutritionist deletes the consent with the `coach_members` row, so re-joining
starts with AI access off.

Tests: `supabase/tests/ai_agent_phase4_test.sql` (40 assertions).

## On hold until decided

`list_my_members`, `get_member_context`, the member allergy errors and dislike warnings in
plan validation, and the member settings toggle.

**The question.** Today only trainer-capable coaches with a booking-based grant can read
a member's intake (`private.has_intake_coach_access`, tightened in
`20261202110000_nutrition_professional_capabilities.sql`). Nutritionists can't read
intakes at all. The spec has `get_member_context` return goal, activity level, dietary
restrictions, allergies, dislikes and meal schedule from the intake, gated only by the
member's AI opt-in. Building it as written would let a Nutritionist's AI agent read intake
answers that the Nutritionist can't see in GYMX2.

Options:

1. The member's AI opt-in is enough, as the spec reads. The toggle text ("see my intake
   answers and allergies") becomes the grant.
2. The opt-in plus the existing intake grant are both required. In practice that would
   return nothing to Nutritionists, who don't hold `fitness_training`.
3. Give Nutritionists intake access in the app first, as its own decision, then let the
   AI opt-in follow it.

Smaller questions under the same hold:

- `list_my_members`: should it list every connected member (the spec includes an
  `allow_ai_agent_access` field) or only members who opted in (the stricter rule from
  review)? Where does "goal" come from: `profiles.goals` or the intake?
- Free text such as `foods_avoided` and `food_allergies_other`: return it trimmed under
  `written_text`, or leave it out (it's dislikes plus free text)?
- Should the toggle stay hidden while the admin member-data switch is off?
