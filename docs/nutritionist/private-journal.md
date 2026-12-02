# Private nutrition journal

The food and water journal at `/nutrition-journal` is a private diary for the signed-in account. Entries are separate from `/track` and do not update the legacy aggregate `nutrition_logs` data.

Owners may enter food or drink names, consumed quantities, optional label facts, water amounts, meal slots, hunger or energy feelings, and personal notes. Food and recipe entries copy facts into an immutable journal snapshot. Editing an amount or note does not refresh those facts. A manual entry stays only in the journal; it cannot create or save a Food Library or Recipe Studio item. Those catalog authoring tools are reserved for approved Nutrition professionals. Existing saved foods and recipes are offered only when they belong to the current owner, for continuity with existing personal records. There is no professional sharing or assignment in this feature.

Only the current America/New_York day can be changed. Older days are read-only. The day boundary is enforced in both the server action and the database. Journal rows are owner-scoped for every role, including administrators, coaches, and moderators. Account removal cascades the private journal data.

Nutrients or allergens that were not provided remain unknown; the journal does not infer a density, allergen status, goal, or recommended intake. The optional calorie-amount setting hides energy amounts in this journal. Water supports mL and L with an exact unit conversion and no intake target.

The first version does not support meal photos. Photos and any future sharing model need a separate privacy and authorization design.

## Verification for the initial release

The journal and member dashboard/navigation integration passed 35 focused Vitest tests, Next type generation, the full TypeScript check, and scoped ESLint. The database test passed 50 TAP assertions against an isolated zero-fixture clone of the 73-migration baseline plus `20261202190000_private_nutrition_journal.sql`; its fixture changes rolled back.

An isolated production build passed with dummy loopback configuration and physical dependency copies. The source and build-copy manifests matched across 680 TS/TSX files (SHA-256 `6610F1BD2657E0AB8D4BDF448B5C271B8E1953349DA8E2F23741BD3A997B948B`). Evidence is saved under `C:/Users/hfgap/.codex/tmp/gymx2-nutrition-journal-20261202/`.

No interactive browser or physical-device check was performed. Identity-key tests cover account/day/revision changes, not dirty-DOM interactions; the large pagination test covers the shared helper rather than the complete route loader. This release does not implement nutrition-professional plan assignments or access to member journals.
