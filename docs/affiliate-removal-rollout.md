# Affiliate removal rollout

This rollout uses an expand/contract sequence so an older server version can continue recording a single commission while the atomic RPC is deployed. It does not make the old separate sale and signup writes atomic.

## Expand: migration 20261205120000

1. Review and apply only `20261205120000_affiliate_removal.sql`.
2. Keep the existing `service_role` INSERT grant on `public.commissions`. The migration adds a private `SECURITY DEFINER` BEFORE INSERT trigger that locks the referenced affiliate row and permits a direct legacy insert only while that affiliate exists, is approved, and has not been removed. Direct callers cannot execute the trigger function.
3. Run `supabase/tests/affiliate_removal_test.sql` on an isolated database. It covers guarded legacy insert compatibility, rejection for paused/missing/removed affiliates, and the atomic commission RPC's existing retry/removal/refund/payout behavior.
4. Deploy PR121 so all new commission writes use `record_affiliate_commissions(...)`, which handles its sale/signup batch atomically.

Do not remove affiliates during the schema/application cutover. Use synthetic affiliates for rehearsal and race tests.

## Drain old writers before contraction

Before considering migration `20261205120100_affiliate_commission_insert_contraction.sql`, positively establish that every old writer has drained: old application instances, workers, scheduled jobs, queued/retried work, and in-flight requests. Confirm the deployed version and all writer paths use the RPC. A quiet interval or elapsed time alone is not evidence of drain.

If any old writer may still issue direct INSERTs, do not apply 1201. Leave the compatibility grant and trigger in place. The trigger continues to reject writes for paused or removed affiliates.

## Contract: migration 20261205120100

After the drain is proven, review and apply 1201 as a separate migration. Do not bundle it with 1200 or apply it automatically as part of a blanket migration push. It revokes only the `service_role` table INSERT privilege. The SECURITY DEFINER commission RPC remains executable by `service_role` and retains its owner-level INSERT authority.

Run `supabase/tests/affiliate_removal_contract_test.sql` against the contracted schema. Verify raw service-role INSERT fails, the RPC can create a commission and safely replay it, and new commission creation is rejected after removal. If old application code must be restored after contraction, first use a separately reviewed compensating migration to restore the guarded compatibility grant; never serve old direct-write code while the grant is revoked.

## Two-session race rehearsal

Before production cutover, use two independent sessions and synthetic rows to verify both lock orderings. Do not infer concurrency safety from sequential TAP calls.

- **Insert locks first:** session A begins a direct service-role INSERT for an approved affiliate and holds the transaction open. Session B starts affiliate removal and waits on the affiliate row. Commit A; B must then complete removal. The commission predates removal.
- **Removal locks first:** session B begins removal and holds the transaction open. Session A starts a direct INSERT and waits on the same affiliate row. Commit B; A must fail with the trigger's check-violation code and leave no commission row.

Repeat the ordering against the RPC as needed to verify its row lock composes with the trigger. These are planned QA cases, not evidence that this source checkpoint has run them. Legacy sale and signup writes remain separate statements until every writer uses the batch RPC.