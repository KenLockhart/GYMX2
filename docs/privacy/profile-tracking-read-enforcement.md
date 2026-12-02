# Profile tracking read enforcement (Stage B)

Apply `20261202201000_profile_tracking_read_enforcement.sql` only after the Stage A profile-read preparation application is READY in production. This migration removes table-wide profile reads and grants authenticated users an explicit safe-column projection. `share_tracking`, `protein_target_g`, and `calorie_target` are available only through the existing owner and approved-trainer RPCs.

Safe profile metadata visibility keeps the current owner, admin, and public-coach branches. A member profile is visible to a coach only while that caller has both an exact current `coach_members` link and the approved `fitness_training` capability. This metadata branch does not depend on tracking sharing. Nutrition-only professionals continue to receive only current linked member IDs and display names from `list_linked_member_identities()`.

Column privileges block direct reads of the three private preferences even on rows visible to owners, admins, linked trainers, and public coaches. This also prevents `select *` and whole-row JSON projections from rebuilding those values. Owner updates remain allowed without `RETURNING`; own preferences are read through `read_my_profile_tracking_preferences()`. Trainer reads remain subject to the member's `share_tracking` setting through `read_linked_member_tracking_preferences()`.

The migration does not change `coach_profiles_public`, the explicit public Armory catalog view, private preference RPC grants, profile update grants, or trusted database-owner privileges. The focused SQL TAP test exercises ACLs, safe row boundaries, RPC behavior, role/capability changes, and link withdrawal with synthetic actors inside a rollback.

The clean schema-only local clone lacks the production `service_role` direct profile SELECT ACL. This migration does not alter `service_role`; local TAP asserts the clone's existing no-direct-SELECT state, and release verification must confirm the production ACL remains intact.
