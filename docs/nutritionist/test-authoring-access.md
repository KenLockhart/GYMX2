# Private nutrition authoring test access

The optional test-authoring grant permits only private Food, Recipe, and meal-plan authoring for an explicitly approved unpublished coach account. It does not create or approve a credential or `nutrition_education` capability, change discovery or public badges, or grant member/trainer data access. The grant check requires the stored coach role, `public_page = false`, and no published coach-profile snapshot on each authoring request.

There is no client grant UI, table access, or callable grant/revoke API. A trusted database operator can record a grant or revoke through the private operator functions using a current Admin actor ID and a required reason. Grant/revoke events are append-only. No account is granted by the migration; access requires a separate, audited operator action. Deleting a target account removes its current grant while retaining the private audit event.
