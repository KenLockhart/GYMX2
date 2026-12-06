# GYMX2 AI-agent connector: Phase 1 schema foundation

**Status:** local, inactive schema proposal only. These migrations have not been applied to the hosted database. Connector access, member-data access, application writers, OAuth, and API-key issuance are all disabled or absent.

The product request is preserved verbatim in [`docs/specs/GYMX2-AI-Agent-Connector-Spec.md`](./specs/GYMX2-AI-Agent-Connector-Spec.md). This note records the current schema mapping and the intentionally narrow first phase. It is not a launch or security-approval document.

## Current schema mapping

| Product concept | Existing source of truth | Phase 1 treatment |
| --- | --- | --- |
| User and Nutritionist identity | `public.profiles` and `public.coach_professional_capabilities` | New per-Nutritionist disable row references the profile. It does not grant a capability or change approval. |
| Coach-member relationship | `public.coach_members (coach_id, member_id)` | New AI consent is separate, keyed to this exact relationship, defaults false, and cascades away when the relationship is deleted. Reconnecting creates no consent row. |
| Intake answers and existing disclosure | `public.member_intakes.answers`, `member_intakes.consent_at`, `public.intake_coach_access` | Unchanged. Intake completion/access is not AI consent. |
| Whole-food facts and approval | `public.nutrition_foods`, including `catalog_source`, `catalog_status`, USDA provenance, `allergens`, `allergen_review_status`, and revision checks | Unchanged. No category-based allergen inference or unreviewed food row is created. |
| Food request | No separate current AI request table | `public.ai_agent_food_requests` stages a requested name/category/reason and optional `requested_fdc_id`. The request identifier is not `nutrition_foods.fdc_id`; staging never creates a usable catalog food. |
| Private recipes and normalized plan contents | `public.nutrition_recipes`, `nutrition_recipe_ingredients`, `nutrition_meal_plans`, `nutrition_meal_plan_days`, `nutrition_plan_meals`, and `nutrition_plan_meal_ingredients` | Existing recipe-first builder and its required recipe/fact snapshots remain unchanged. |
| Public educational plans | `public.nutrition_plan_template_versions` and its review/assignment flows | Unchanged. These immutable reviewed snapshots remain the publication boundary; Phase 1 adds no competing published status. |
| Existing plan revision | `nutrition_meal_plans.revision` | Remains the compare-and-swap (CAS) revision. The new `version` is lineage metadata and does not replace or control CAS. |
| Connector settings and keys | No existing `platform_settings`, `api_keys`, or `ai_agent_connections` table | Separate inactive tables are added. There is no key issuer or OAuth client/code/token table. |

The native Supabase OAuth server was checked by the release owner and returned `feature_disabled`; Phase 1 neither enables it nor creates a custom OAuth server. Do not treat the reserved connection `auth_type` values as a working authentication path.

## Added schema

`20261206010000_ai_agent_inactive_foundation.sql` adds:

- `ai_agent_connector_controls`: singleton controls with `connector_enabled = false` and a distinct `member_data_enabled = false`.
- `ai_agent_nutritionist_controls`: protected per-profile disable row defaulting to disabled.
- `ai_agent_connections` and `ai_agent_api_keys`: inactive connection metadata and SHA-256 hash/last-four metadata only. Raw API keys and OAuth tokens are not stored.
- `member_ai_agent_consents`: separate versioned consent for the exact coach-member pair. It is not derived from intake consent.
- `ai_agent_food_requests`: bounded request metadata separate from nutrition facts and publication.
- `ai_agent_audit_log`: append-only events with no parent foreign keys. The summary accepts only a fixed allowlist of numeric/boolean fields; free-text values are rejected. Successful events require an actor; denied/error events may have no resolved actor.

`20261206010100_ai_agent_plan_staging.sql` adds only additive metadata to `nutrition_meal_plans`: `source`, `ai_connection_id`, `version`, and `parent_plan_id`. Owner-composite foreign keys keep connection and lineage references within the same owner; deleting a referenced connection/parent clears that metadata rather than deleting the plan. A self-parent link is rejected. Existing rows default to `source = 'builder'` and `version = 1`.

The same migration adds `ai_agent_plan_draft_payloads`, a separate staging table linked to an existing owner/plan and connection. Payloads are limited to 256 KiB and a basic top-level JSON shape. `expected_plan_revision` is a positive integer snapshot, deliberately not a foreign key to the plan's mutable `revision`. Updating a human plan revision therefore does not rewrite or block the staged snapshot; a later validator must compare it and reject stale work.

Staged JSON remains **untrusted input**. It is not validated as a complete plan, does not create food/recipe rows, is not consumed by the current builder, and does not represent computed nutrients, snapshots, member suitability, or a ready-to-publish draft. Phase 3 needs an atomic server-side validator/adapter before any plan writer can use it. No mixed-food/recipe item table or weaker legacy snapshot constraints are introduced here.

All new tables enable RLS and have no policies. Explicit table privileges are revoked from `PUBLIC`, `anon`, `authenticated`, and `service_role`; private validator/trigger functions are not executable by these roles. No connector RPC, key writer, service-role tool path, or client grant is added.

## Security and activation gates

This is an inactive storage foundation, not an authentication boundary. Ordinary `authenticated` users keep the existing nutrition RPCs and their existing authorization semantics. Phase 1 does not prove that feature flags fence a forged or ordinary authenticated JWT from any future connector call. Before any connector is enabled, Phase 2 must demonstrate a constrained connector principal/token bridge that cannot inherit ordinary user authority, plus explicit RLS and RPC privilege tests. The database has no new role or token issuer in this phase.

The spec's member-context tools are not available. A future implementation must require the new relationship-specific consent and an independently proven constrained identity for every call; it must never reuse intake consent or bypass current coach/member access checks. Nutrition functionality remains general education; no diagnosis, treatment, or clinical advice is authorized.

Audit identifiers intentionally have no foreign keys so account deletion cannot be blocked and retained events cannot be mutated by cascades. The audit is append-only, so actor UUIDs remain identifiable after account deletion. Retention/anonymization policy must be decided before adding a trusted audit writer. Food-request reason text is bounded separately and is not audit data; a future UI must discourage unnecessary member-health details and define request retention.

The current meal-plan builder and template publication flow remain authoritative. A future validator must use only approved or owner-authorized foods, confirmed nutrient facts, reviewed allergens, existing recipe access rules, and current member consent. Pending/unreviewed foods cannot become usable by being named in an AI payload. No AI plan may publish, price, assign, send, message, or delete anything.

## Database and release boundary

The release owner verified the hosted database migration ledger at 88 migrations, maximum version `1202`. Migration `20261205120100` exists in the repository but is held and was not approved or applied. Do not use a whole-repository `supabase db push` for Phase 1 review, because it could include that held migration. Any later authorized hosted rollout must stage only the reviewed AI-agent migrations with the existing isolated CLI workflow and keep `20261205120100` excluded. Production schema application and activation are held for explicit Phase 1 review.

The isolated local QA database `gymx2_ai_agent_phase1_qa_20261206` was cloned from the validated USDA catalog QA database. Four migrations were applied once with exit 0: baseline `1200`, baseline `1202`, and the two AI-agent migrations above. The target has no migration ledger. Source/target postflight confirmed the pre-existing nutrition and other baseline fingerprints/counts unchanged; the 20 selected source/target nutrition function definitions match. The target has one global controls row with both flags false, seven other AI tables empty, RLS enabled with no policies, and no table privileges for the tested client/service roles. No session remained connected. The source QA database was unchanged.

The release owner also made a separate read-only production check against Supabase project `vftmkwwqioysetghbruk`: ledger 88 / max `20261205120200`, zero of the eight Phase 1 tables present, and native OAuth discovery returned `404 feature_disabled` (“OAuth server is disabled”). No hosted database write or OAuth change occurred.

### Focused SQL evidence

`supabase/tests/ai_agent_phase1_test.sql` (SHA-256 `282EDBBE2E64FAEF9F0611D62CF9E218E02648A064F8C60971442DB90E031741`) passed **68/68** TAP assertions with explicit rollback (exit 0). It covers default-off controls; RLS/no policies/ACLs; denied authenticated reads and updates; hash-only API-key storage and owner/type binding; request-vs-catalog separation; typed audit validation and append-only behavior; relationship consent deletion/reconnect; plan lineage ownership; bounded untrusted staging; a human plan CAS update while a staging row exists; connection/parent deletion behavior; and account deletion cleanup while retained audit survives.

The first run of the existing `private_nutrition_meal_plans_test.sql` preserved five stale expected message strings. Each denied operation returned SQLSTATE `42501` with the current pre-existing message `Private Nutritionist draft access required`, while the test expected the older wording. Only those five expected message literals were corrected; the `42501` expectations and all assertions/descriptions remained unchanged. The corrected test (SHA-256 `15730804929360DF20F9F4B8E11B4C138C19246101E5B0E5DCBC6EA0BACF6B8F`) then passed **94/94** with explicit rollback (exit 0). The original failure log is retained separately.

Successful TAP commands, run by the separate local QA worker:

```sh
docker exec supabase_db_GYMX2 psql -X -v ON_ERROR_STOP=1 -U postgres -d gymx2_ai_agent_phase1_qa_20261206 -f /tmp/gymx2-ai-agent-phase1-ai_agent_phase1_test.sql
docker exec supabase_db_GYMX2 psql -X -v ON_ERROR_STOP=1 -U postgres -d gymx2_ai_agent_phase1_qa_20261206 -f /tmp/gymx2-ai-agent-phase1-private_nutrition_meal_plans_corrected_test.sql
```

Logs and postflight evidence are in `C:\Users\hfgap\.codex\tmp\gymx2-ai-agent-phase1-qa-20261206\`: `ai-agent-phase1-tap.log`, `private-nutrition-meal-plans-test.log` (first run), `corrected-private-nutrition-meal-plans-test.log`, `apply-1200.log`, `apply-1202.log`, `apply-0100.log`, `apply-0101.log`, `target-final-ai-postflight.json`, `source-final-invariants.json`, `target-final-invariants.json`, `function-definition-source.json`, and `function-definition-target.json`.

No TypeScript build, app/UI, provider, OAuth, or hosted migration test was performed; this phase contains no application changes. Production migration application, connector activation, OAuth setup, key issuance, and application integration remain held for explicit Phase 1 review.