# PR 2 production migration and deployment approval plan

Status: preparation only. No permission to execute production operations is granted by this document. The owner authorized local implementation/testing, a draft PR and preparation of this plan. Hosted Supabase access, including read-only inspection, requires explicit approval for each operation. No production command has been run to prepare this plan.

## Release boundaries

- Keep PR 2 a draft until reviewed. Do not merge or mark ready under the current authorization.
- Keep Git deployments disabled for `main` and `codex/finance-payment-adapters`. Existing production keeps running its existing version. No Vercel project settings or external integration is created.
- Apply no hosted migration or historical backfill. Never apply held migration `20261205120100_affiliate_commission_insert_contraction.sql`.
- Migrations create inactive capture configuration and grant no finance role to any user. They do not bootstrap an Owner, choose an activation date or approve accounts/mappings.
- No adapter or recovery worker initiates a charge, refund, transfer, payout, subscription change or supplier order. Do not test release readiness with live money movement or a new production test account.
- Automatic journal posting remains outside PR 2. Captured cash is not automatically recognized revenue. Unclassified funds and missing policy decisions remain visible holds.

## Concrete release manifest

The release contains, in order, `20261220000000_finance_capture_v2.sql`, `20261220010000_finance_capture_core.sql` and `20261220020000_finance_capture_sources.sql`. The final PR report supplies their SHA-256 manifest, the application revision identified by the draft PR head, RPC/trigger/endpoint inventory, test evidence and deployment guard checks. A change to any reviewed migration, callback coverage, required permission or activation behavior invalidates the corresponding approval until reviewed again.

The security review covers 15 new private forced-RLS tables, revoked direct table/sequence/helper access, nine service-only public capture RPCs and two audited human read RPCs using existing finance permissions. Eight source triggers affect purchases, program payment records, program checkout attempts, commissions, affiliate payouts, private payout attempts, private payout claims and private apparel orders. The existing Stripe webhook is modified and `/api/cron/finance-capture` is added at a five-minute cadence. Review the exact function signatures and controls in the implementation report and migration diff before approving shipping; no human finance grants are included.

SHA-256 below identifies the exact committed Git file bytes (LF), not a Windows checkout with CRLF conversion. Reconstruct the approved Git contents in scratch and verify these byte hashes before any separately approved operation. Do not normalize or modify historical migrations in the repository.

| Order | Migration | SHA-256 of Git contents |
|---|---|---|
| 1 | `20261220000000_finance_capture_v2.sql` | `c9f30726e4114bb10de5b304e0f1f1f34e24fe832266daac37923fa8bb6a2b42` |
| 2 | `20261220010000_finance_capture_core.sql` | `b9a67b73476ba672706c34f4bd4a0a0ff3bbf08ea963d3d60fc94b715031cc33` |
| 3 | `20261220020000_finance_capture_sources.sql` | `a6f6277b071dc93ba921c4303b3299abe7438a7aff3ff91fc6a6d64251faf18d` |

The exact application revision is the draft PR's head commit. Any later commit requires rechecking this manifest and the verification report before requesting execution approval.

Dependencies include foundation migrations `20261218010000_finance_core.sql` and `20261218020000_finance_ledger.sql`, and the current application baseline including `20261219010000_combined_membership_upgrade.sql`. Their hosted installation state is **not verified**. Do not infer it from Git merges or local tests. The migration runner must not quietly apply unrelated pending migrations to satisfy the new release.

The requested owner decisions at activation are: verified provider account/environment, forward-capture timestamp and provider/source watermarks, reviewed application revision, recovery cadence and operational owner. These are release configuration, not fabricated transaction history. No production values or secrets are embedded in this repository.

## Approval A: scoped hosted inspection

Before any hosted read, present the exact read-only inspection and obtain approval. Inspect only the approved migration history, finance schema/function/grant/trigger definitions, capture configuration and required operational schema compatibility. Prefer schema/metadata and counts; do not fetch customer, health, address, card or bank records.

Record which foundation/registration migrations are installed, whether any capture schema/configuration already exists, and whether hosted permissions match the reviewed boundary. Confirm existing writer deployments and scheduled jobs relevant to the cutover. Do not change data, role assignments, configuration, project settings or subscriptions in this step.

If the hosted schema differs, stop and revise the manifest/plan. Do not repair production opportunistically or report an uninspected installation as ready.

## Approval B: migration dry-run

Obtain separate approval for the exact dry-run operation and its hosted reads. Use the owner's prescribed scratch procedure:

1. Copy the reviewed checkout's `supabase/` into an isolated scratch directory. Copy the main checkout's existing `supabase/.temp` only into that scratch directory; never print or commit its contents.
2. Verify the resolved scratch path is the intended release workspace before changing it. Remove held 1201 **from scratch only**. Keep repository and other worktrees unchanged.
3. Compare every proposed pending migration with the approved manifest, in dependency order. Check unique migration versions. Exclude held 1201 and stop on any unrelated pending migration or missing dependency.
4. Run only the expressly approved dry-run against the approved project. Save sanitized output privately and compare the exact planned operations with the manifest. A dry-run is not authorization for the following push.
5. Require owner review of differences, dependency installations and the security inventory before proceeding.

No dry-run has been performed locally against hosted Supabase for this PR.

## Approval C: apply the reviewed migration manifest

After the dry-run is accepted, obtain explicit approval for the exact hosted migration operation. Recheck hashes, target identity, version order and held migration exclusion immediately before it. Use the reviewed scratch copy; do not run a blanket migration push from the working checkout.

Expected controls are private finance tables with forced RLS and revoked direct application access, service-only capture execution, fixed search paths, immutable evidence, fenced jobs and audited existing-permission human reads. Existing human payout, approval and role permissions remain unchanged. Configuration remains inactive; no source-row replay, user role grants or journal posting occurs.

Treat a partially failed or ambiguously committed migration as an incident requiring approved inspection. Never retry an unknown production operation blindly. Do not delete financial history or weaken guards to force completion. Postflight schema/configuration reads also require approval and must confirm the actual manifest and inactive state.

## Approval D: deploy the reviewed application with capture inactive

Only after schema compatibility is verified, obtain explicit approval for the exact application revision and deployment action. Removing a Git deployment guard is part of that approval, not a routine PR cleanup. Preserve existing cron definitions and review the additional capture-recovery route/schedule.

Confirm existing Stripe/cron secrets are provisioned through the established secret store without reading them into logs or documentation. Verify the configured account/environment belongs to the approved source system; do not infer identity from a metadata field, missing account field or secret-key prefix.

Deploy with capture inactive, then perform only the approved nonfinancial smoke checks: route availability, authorization denial, compatible existing handlers and configuration visibility. A missing RPC must fail closed rather than masquerade as inactive configuration. Do not manufacture a production payment to exercise the pipeline.

Verify the provider's configured webhook event coverage in a separately approved read. Any provider subscription/configuration write needs separate authorization. Required coverage and recovery must include payment discovery, individual refunds, dispute movements/reinstatements, transfers/reversals, platform payouts, application fees and fee refunds, including the approved no-movement lifecycle paths. Do not assume local handler support means the provider sends those events.

## Approval E: activate forward capture

Present a concrete activation record with account/environment, deployment revision, timestamp, source/provider watermarks, old-writer drain/recovery evidence and an operational contact. Obtain approval for the exact privileged configuration operation. The operator template requires explicit values and reason; it is not an application bootstrap or permission grant.

Before activation, verify that the owner's explicitly designated financial operator can read capture attention, component evidence and audit records using the approved finance permissions. If no appropriate role has been assigned, obtain separate authorization for the foundation's manual bootstrap/role assignment. Do not grant roles automatically, give an ordinary Admin implicit access or expose a service key in a browser to work around missing oversight.

Demonstrate locally beforehand that inactive migrations are compatible with old writers and that the selected cutover captures authorized new activity without scanning old rows. At activation, account for already running application instances, in-flight callbacks, delayed events, existing outboxes and external queues. Elapsed time or a quiet period alone does not prove drain.

Keep capture activation distinct from processing enablement. Capturing evidence can remain active while materialization is paused. Delayed pre-boundary operations enter historical review; new refunds/reversals after the boundary may link to an older payment without backfilling that payment. Neither case permits inventing missing history.

Historical migration or repair remains a separate owner-approved reconciliation/backfill plan with source evidence and dry-run totals. Activation does not approve it.

## Approval F: scoped post-activation verification

Obtain approval for each scoped hosted read. Observe only genuinely occurring approved forward activity or existing owner-authorized evidence. Verify receipt stage outcomes, outbox lag, expired-lease recovery, one canonical movement per account/environment, immutable replay and visible attention states. Check that approved accounting holds are distinct from capture failures and that the worker invokes no payment-write APIs.

A successful HTTP response, empty queue or test command exit is not proof of complete financial capture. Check required domain/evidence/materialization results, collection completeness, source links, exception records and coverage boundaries. Never sum all movement families as sales or equate unclassified captured funds with recognized revenue.

Produce a sanitized activation report with the exact deployed/migrated versions and remaining exceptions. Do not claim reconciliation, subledger balances, revenue recognition or infrastructure restore guarantees that were not tested.

## Containment and rollback

Prefer pausing processing while leaving evidence capture active. Preserve immutable source snapshots, receipts, attempts, accepted payloads and pending jobs. Keep the current forward boundary and failure evidence; stale workers must not complete or release replacement leases.

If an application rollback is necessary, review compatibility and approve the exact revision/deployment separately. Do not restore a writer that bypasses required source capture or financial restrictions. Never roll back by dropping tables, deleting financial events, editing posted journals or reapplying modified historical migrations.

Disabling capture after activation creates a coverage gap and is not routine containment. It requires an explicit incident decision, recorded start/end boundary and a separately approved recovery/reconciliation plan. If safe capture itself prevents a source write, retain provider retry evidence and escalate; do not silently acknowledge missing facts or weaken validation.

The current operator function rejects deactivation and scope changes after activation. It supports pausing processing while capture stays active. An incident requiring capture deactivation therefore needs a separately reviewed and approved change; this plan does not authorize direct configuration updates or trigger removal.

Recovery retries are financial observations and idempotent database work only. An uncertain transfer/refund/payout remains unresolved until authoritative evidence or authorized review establishes it; the finance worker must not retry the money movement.

## Approval checklist

Before requesting approval for any execution stage, attach the final draft PR/report, exact manifest and hashes, security inventory, successful local test evidence, known failures/blockers, callback coverage, activation/containment procedure and the precise operation being approved. Unavailable Docker tests, missing historical eligibility, unsupported FX/capture modes, unverified hosted state and unresolved legal/CPA decisions must remain explicit.

Approval of this plan is not blanket permission to execute all later stages, to read arbitrary hosted data or to remove deployment safeguards. Follow the owner's requirement for explicit authorization each time.
