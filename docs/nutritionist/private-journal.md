# Private nutrition journal

The food and water journal at `/nutrition-journal` is a private diary for the signed-in account. Entries are separate from `/track` and do not update the legacy aggregate `nutrition_logs` data.

Owners may enter food or drink names, consumed quantities, optional label facts, water amounts, meal slots, hunger or energy feelings, and personal notes. Food and recipe entries copy facts into an immutable journal snapshot. Editing an amount or note does not refresh those facts. A manual entry stays only in the journal; it cannot create or save a Food Library or Recipe Studio item. Those catalog authoring tools are reserved for approved Nutrition professionals. Existing saved foods and recipes are offered only when they belong to the current owner, for continuity with existing personal records. Assigned-plan meals are not imported automatically; a member can explicitly choose “Ate it” to log a meal, as described in [Published Nutrition Meal Plans](assigned-meal-plans.md).

Only the current America/New_York day can be changed. Older days are read-only. The day boundary is enforced in both the server action and the database. The base journal rows remain owner-only for every role, including administrators, coaches, and moderators. Account removal cascades the private journal data.

Separately, a member may explicitly share a projected summary with each eligible connected coach or nutritionist. Professionals can see only the current America/New_York week; that week can include earlier days from the same week, even days before permission was enabled. Older weeks are not included. The projection shows logged food, drink, and supplement names, meal slots and amounts when available, and water totals. It excludes calories, the member’s private reflections and notes, and original photo files. If the member reviews a photo estimate and saves it as a journal food entry, its text may appear as an ordinary logged item name. A professional may leave a separate reaction or brief day note, which the member can read; this does not expose the member’s private notes. The member can turn sharing off at any time.

Nutrients or allergens that were not provided remain unknown; the journal does not infer a density, allergen status, goal, or recommended intake. The optional calorie-amount setting hides energy amounts in this journal. Water supports mL and L with an exact unit conversion and no intake target.

Optional photo analysis requires the member to accept the privacy notice before upload. After acceptance, the photo is sent to the configured OpenAI or OpenAI-compatible provider for a food-and-portion estimate and is not stored by GYMX2; the member reviews the suggested text before adding it to the journal. Original photo files are not part of the professional summary. See [Photo analysis configuration](../nutrition-journal-photo.md) for provider setup, quotas, and the endpoint contract.

## Initial release verification (historical, 2026-12-02)

The journal and member dashboard/navigation integration passed 35 focused Vitest tests, Next type generation, the full TypeScript check, and scoped ESLint. The database test passed 50 TAP assertions against an isolated zero-fixture clone of the 73-migration baseline plus `20261202190000_private_nutrition_journal.sql`; its fixture changes rolled back.

An isolated production build passed with dummy loopback configuration and physical dependency copies. The source and build-copy manifests matched across 680 TS/TSX files (SHA-256 `6610F1BD2657E0AB8D4BDF448B5C271B8E1953349DA8E2F23741BD3A997B948B`). Evidence is saved under `C:/Users/hfgap/.codex/tmp/gymx2-nutrition-journal-20261202/`.

No interactive browser or physical-device check was performed. Identity-key tests cover account/day/revision changes, not dirty-DOM interactions; the large pagination test covers the shared helper rather than the complete route loader. At that initial release, nutrition-professional plan assignments and professional access to member journals had not yet been implemented; the current sharing and meal-logging behavior is described above and in the assigned-plan guide.
