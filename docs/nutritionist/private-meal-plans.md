# Private meal plans and grocery lists

The `/nutrition-meal-plans` workspace lets approved nutrition professionals create private daily, weekly, monthly (30-day), or custom plans. Custom plans support 1–366 days. Plans support breakfast, lunch, dinner, snack, pre-workout, and post-workout slots, plus a training/rest tag for each day. A plan supports up to 1,000 meals.

## Privacy and saved facts

Meal plans, saved meal snapshots, and grocery lists belong to the signed-in profile. Row-level security and owner-checked database functions enforce this boundary; coach, moderator, and administrator roles do not grant access to another account's plans. Plan and grocery pages require an authenticated request and are rendered from the current owner's rows. These private source plans are not made public or shared with members. A separate reviewed educational assignment flow publishes an immutable, Admin-reviewed snapshot; it does not expose or copy the owner's editable private plan. That assignment slice is described in `assigned-meal-plans.md` and remains unreleased until its review and release process completes.

Adding a meal copies the current recipe header and ingredient labels/facts inside one database transaction after the database checks that the recipe belongs to the caller. Editing a plan title, meal portions, day tag, or meal order leaves that snapshot in place. Duplicating a plan copies its saved facts into new meal rows. Deleting or editing the source recipe does not rewrite saved plan content. “Refresh from recipe” is explicit and replaces one meal's saved header and ingredient facts from the current owned recipe. A refresh is unavailable after the source recipe has been deleted.

Each plan write checks the editor revision and advances it. A stale editor must reload rather than overwrite a newer plan. A shorter duration is rejected if it would remove a day that still has meals. The supported upper bound is 366 days and 1,000 meals; the editor renders all days, while database reads use exact-count pagination and stable ID ordering. If a read changes during pagination, the page asks the owner to reload instead of presenting partial results.

## Grocery lists

An owner generates a list from selected plan days and a household scale. The database derives it from persisted meal ingredient snapshots and recipe portions. It groups only matching saved food identity, facts, name/brand, and unit. It keeps different units separate and does not infer density or convert units. Missing nutrient or allergen facts remain unknown; the list does not present them as zero or safe.

Each generated list records the plan revision and has its own saved checklist revision. Checking an item, changing its category, or adding/removing a manual item is persisted. Regenerating creates a new list generation: the earlier generation, its checked state, and its manual items remain available in history. The new generated list starts without those prior checklist changes. If the plan has changed since a list was generated, the page labels that list as an older snapshot.

Plan and grocery print views are authenticated owner-only pages. Print output shows the saved plan/list and does not use public caching. No meal budget estimates are currently provided. Grocery amounts are ingredient quantities, not nutrition targets or a clinical prescription; current packaging and labels still need to be checked by the user.

## Local verification

The feature is covered by `supabase/tests/private_nutrition_meal_plans_test.sql` and the pure tests in `src/lib/nutrition-meal-plans.test.ts`. The local isolated run completed 80 pgTAP assertions and 11 Vitest tests. Interactive browser QA was not run. Run database TAP against a clean local schema using the repository's normal Supabase test setup; do not run the SQL fixture against hosted or customer data.

The local candidate replayed all 71 timestamp-ordered migrations on the disposable clean-infrastructure clone and passed 80 SQL/TAP assertions with rollback. Thirteen focused Vitest tests passed, including 1,001 equal-name rows, incomplete/duplicate pagination, mid-read revision changes, fractional portions and positive quantities through 1e-9. Next type generation, full TypeScript, scoped ESLint and bounded adversarial review passed. The local calculator merge and both Studio links are included. The final combined production build passed after integrating the Program role-continuity fix; browser/device checks were not run. No provider calls, hosted database changes or production deployment were performed.

Ingredient reads use at most 100 parent meal IDs per request, with complete exact-count pagination inside each chunk and duplicate detection across chunks. A fake-transport regression collects 2,400 ingredients through 12 bounded filters and 24 pages; failures reject the entire read. The helper test exceeds the app's 1,000-meal limit to exercise chunking; it does not imply a higher supported plan size.

Final combined source `cd42cf1731537468197066396a6512b85d2400f9` passed the isolated production build with 857/857 source hashes matching and no environment files. The final schema check included all 72 ordered migrations; Program/role-continuity/Meal TAP passed 68/20/80 assertions, with rollback. The disposable clone was dropped after verification. The protected source database was unchanged. These are local engineering checks, not production approval or interactive browser verification.
## Professional authoring

Food, Recipe and Meal Plan creation and structural editing require the current approved nutrition capability. Members and admins cannot create, edit, duplicate, template or refresh plans through the UI or direct RPC. Owners retain read/delete access to existing private records and their own grocery checklists; credential expiry does not grant access to anyone else's source plans. The separate reviewed-version assignment workflow shares only immutable general-education snapshots and does not authorize access to member journals or other health data. The calculator and manual personal food journal do not create professional catalog content.
