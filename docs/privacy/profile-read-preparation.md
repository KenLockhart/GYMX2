# Profile read preparation: Stage A

Migration `20261202200000_profile_read_preparation.sql` adds three authenticated RPCs:

- `read_my_profile_tracking_preferences()` returns only the caller's three tracking preference fields.
- `read_linked_member_tracking_preferences(target_member_id)` uses the existing approved-trainer tracking boundary. The target must still be linked and sharing must be enabled.
- `list_linked_member_identities()` returns only `id` and `display_name` for the caller's current links, and only when the caller has an active approved fitness or nutrition capability.

The application uses explicit profile columns and merges the owner's preference RPC result. A failed or missing own preference result is an error; it is never replaced by false, zero, or null defaults. Member tracking reads are skipped when the scoped preference RPC fails or returns no authorized row. Export includes the exact owner values and does not query the protected columns directly.

**Stage A is compatibility preparation, not closure.** It does not change `profiles` SELECT grants or policies. The existing direct-read exposure remains until a separately reviewed Stage B migration. Apply this additive migration before deploying the Stage A application code. Deploy and verify Stage A in production before authorizing Stage B; do not include Stage B in this migration or its rollout.
