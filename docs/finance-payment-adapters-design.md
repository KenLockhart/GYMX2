# PR 2: payment capture and ledger adapters

Status: final design for implementation, prepared December 14, 2026. This document defines implementation and acceptance; it does not claim that adapters, migrations, recovery workers or new tests exist. Foundation PR #153 is merged at `070bcd9`. Production remains a separate approval step.

## Scope and dependencies

Connect existing payment flows to the financial event register without changing prices, affiliate eligibility, compensation percentages, payout execution, tax policy or revenue recognition. Retain the current webhook domain-dispatch ordering. Capture source evidence durably, ingest each economic movement once, and expose unresolved work through permission-checked finance reads. Do not automatically post journals in PR 2.

Foundation accounts/mappings remain proposed until reviewed. An ingested event is not recognized revenue or a posted journal. Reconciliation, subledgers, financial portals, historical backfill and external integrations remain later work. Existing Stripe reads are reused; no bank feed, accounting provider or tax integration is added.

Source review includes the foundation commit `2f215a5` and main `cc87acb`, including combined-membership upgrades; the design branch is based on the merged foundation at `070bcd9`. The shared Graphify map is stale/incomplete at `4fe1a1b`; queries identified reusable purchase, program, affiliate and apparel functions, and findings were verified against source. Graph output is not test evidence and must not be committed or rebuilt outside the repository's locked update workflow.

The old provisional migration timestamp `20261219010000` is occupied by combined-membership upgrades. Reserve no duplicate version. Implementation should use forward migrations after the then-current main; `20261220010000` and `20261220020000` are tentative names, subject to a fresh collision check. Never edit the applied foundation migrations or apply held migration `20261205120100`.

Implementation separates the compatibility extension from capture infrastructure: `20261220000000_finance_capture_v2.sql` precedes capture core `20261220010000` and source triggers `20261220020000`. The first migration owns version 2 validation/ingestion, component storage and mixed-version reads; the second owns configuration/receipts/jobs/materialization; the third owns source hooks. The final report records actual names and hashes after verification. This split changes neither financial policy nor production authorization.

## Source and ownership map

- Platform memberships, professional registration and combined upgrades: `src/lib/platform-membership-server.ts`, `platform_memberships`, checkout attempts, webhook invoice events. Membership rows describe entitlements, not payments. Capture the triggering invoice's own evidence, including discounts, tax and zero-charge invoices. Never replace a delayed invoice with the subscription's current latest invoice. The paid-upgrade checks added on main stay authoritative for entitlement.
- Coach plans: `src/lib/membership-server.ts`; paid invoices create `purchases` rows using invoice IDs as `stripe_session_id`. A purchase row and its invoice/charge notification are contextual evidence for one payment, not separate sales.
- Paid programs: `src/lib/program-billing-server.ts`, `program_checkout_attempts`, `program_payment_records`, `program_billing_events`, access grants and holds. Payment records have PI/invoice bindings and currency. Reuse those bindings and domain validation. A hold revokes access; it is not proof of a refund amount or cash withdrawal.
- Armory and legacy purchases: `src/lib/purchases.ts`, `armory-purchases.ts`, `armory_checkout_intents`, `purchases` and refund markers. Preserve the immutable checkout price/fee snapshots. `fee_cents` is an application/platform fee, not an actual processor fee. Do not use purchase titles, addresses or customer names as finance evidence.
- Printful apparel: `private.printful_apparel_orders` and action/outbox records; `src/lib/printful/apparel-stripe-events.ts` already reads actual balance-transaction fee/net evidence. Preserve this namespace and risk dispatch; never create a legacy purchase for an apparel order. Supplier quotes are evidence of estimates, not vendor invoices or paid expenses.
- Affiliate commissions: `public.commissions`, `record_affiliate_commissions`, purchase eligibility and `src/lib/affiliate-server.ts`. Capture actual inserted commission decisions and subsequent status observations. Preserve original amounts, rate text, availability, source purchase and any existing rule evidence. Do not reconstruct historical entitlement from today's affiliate row.
- Affiliate payouts: `affiliate_payouts`, `private.affiliate_payout_attempts/claims`, `admin_*_affiliate_payout`. Preserve transfer IDs, attempt amount, claimed commission membership, completion links and `exception_commission_ids`. A successful transfer can exceed the commissions ultimately marked paid; this discrepancy stays visible.
- Connect: charge destination/application-fee/transfer evidence and verified managed connected-account relationships. Observe actual transfers/reversals without initiating any. A transfer and the corresponding commission status change must not both become cash expenses.
- Refunds and disputes: `src/lib/refunds.ts`, program/apparel risk handlers and the global webhook. Record individual refund operations, lifecycle observations and actual provider movements separately. Preserve existing access/fulfillment risk behavior while fixing swallowed persistence errors.

Affected security surfaces are the existing finance schema/RPC boundary, new capture tables and trigger helpers, audited finance detail reads, and the internal recovery endpoint. Existing source-table RLS, human financial roles, source-system approval rules and payout permissions must not be broadened. No Admin dashboard totals change in this PR.

## Evidence model and canonical identity

Keep three layers distinct:

1. Delivery: a verified Stripe event or an atomic operational-row observation.
2. Economic operation: a customer payment/refund, liability accrual or transfer with its own identity and evidence.
3. Provider movement: a particular balance movement, with direction, amount, currency and fee/net components.

For processor cash movements, the canonical uniqueness key is provider + verified account + live/test environment + balance-transaction ID. Delivery IDs, invoice IDs, PI IDs, subscription IDs and purchase UUIDs are not universal cash-identity keys. A financial event uses a fixed internal movement type derived from verified movement direction/type, independent of which webhook first discovers it. The adapter version is provenance, not a reason to create a second event.

Invoice, PI, checkout session, charge, refund, dispute, payout and local-row relationships are evidence-backed associations. They can be one-to-many: an invoice can have multiple payments, a PI multiple attempts, and a charge multiple refund/dispute movements. Only verified identity equivalence receives a unique alias constraint; contextual associations must not collapse operations. Bind every relationship to provider account and environment. A conflicting association is an exception, not an overwrite.

Invoice/checkout discovery must enumerate the applicable payment and movement collections and verify completeness. Do not use `limit: 1`, cumulative charge totals or a single `latest_charge` as proof that every movement has been captured. Unsupported capture modes, missing movement IDs, truncated collections, FX ambiguity and cross-account mismatches remain durable unresolved captures. No amount is guessed to make ingestion pass.

Use immutable provider movement amount/time/currency evidence. Keep customer presentment, processor settlement and fee currencies distinct. Do not invent an exchange rate or insert settlement-currency fees into a presentment-currency field. Source objects and their balance movements are linked representations; materialize the movement once, not once per representation.

The supported initial materialization path requires a verified one-to-one automatic capture and matching presentment/settlement currency. A multi-capture, FX or composite settlement that cannot be represented by this path retains complete evidence and an explicit unsupported-materialization exception. Capturing its source facts is required; claiming successful ledger materialization is forbidden until a separately tested decomposition supports it. This containment is not permission to silently drop a payment or to substitute a cumulative charge amount.

That automatic-capture restriction applies to customer payments only. Define the movement catalog as follows; classifications require verified provider type and causal evidence, not the webhook name or a status flag:

- Customer receipt: `processor.payment_received`; positive provider principal, gross equal to the verified charged principal after discounts, direction into the platform account.
- Successful refund: `processor.refund_disbursed`; negative provider principal, gross its absolute value, linked to the individual refund and original charge. Matching-currency refund principal must agree with the succeeded refund amount. Pending/failed operations have observations but no successful-refund event.
- Dispute movement: `processor.dispute_withdrawal` or `processor.dispute_reinstatement`; direction follows the actual provider movement, gross is the absolute disputed principal moved, and the dispute ID is a contextual association. Distinct movements stay distinct even under one dispute.
- Platform transfer: `processor.transfer_sent` or `processor.transfer_reversed`; gross is the absolute verified transfer/reversal principal, with the appropriate outward/inward direction and a scoped link to the transfer/reversal object. A connected recipient's matching credit is evidence of destination settlement, not a second GYMX2 sale or an additional platform-owned cash account.
- Connect application fee: `processor.application_fee_received` or `processor.application_fee_refunded`; use the platform's own verified application-fee/refund balance movement and its actual signed principal. This is a distinct platform fee movement, not the processor's fee component or a second customer sale. Existing destination charges already use application fees; capture actual transfers and application fees instead of calculating an assumed net transfer. Individual fee-refund IDs and balance movements stay distinct from cumulative refunded totals.
- Platform bank payout/return: `processor.bank_payout` or `processor.bank_payout_return`; use the platform-owned balance movement's absolute principal and outward/inward direction. Connected professionals' bank payouts remain associated evidence unless an approved entity/book scope explicitly brings them into accounting; do not treat their balances as GYMX2-owned cash.
- Fee-only movement with zero provider principal and nonzero provider net: `processor.fee_disbursed` or `processor.fee_refunded`; gross is the absolute net fee effect, direction follows net, and the original zero principal, signed fee and signed net remain component evidence. Do not create an additional fee-only cash event for a nonzero-principal movement whose fee is already one of its components.

For nonzero-principal movements, gross means absolute movement principal, not net settlement; the charged-after-discount definition applies to customer receipts. Preserve signed provider principal, fee and net and verify `principal - fee = net` where they share a currency. A negative fee is a credit component, not negative gross. Customer-presentment components remain distinct from provider settlement components. Unknown provider types, inconsistent signs, zero-principal/zero-net observations, or insufficient causal evidence are held explicitly; never classify them through a permissive fallback. Do not sum different movement families as customer sales or recognized revenue.

Implementation source verification found that [Stripe application fees](https://docs.stripe.com/api/application_fees/object) have their own platform balance transaction and an `account` field identifying the connected payer. That field is not the platform book account. Verify the fee under the configured platform API scope, its originating platform charge and managed payer relationship; preserve the original signed delivery-account context separately from verified cash-book ownership. No general foreign-account bypass is permitted. Unknown/direct-charge relationships remain explicit holds. This clarifies coverage of existing destination-charge flows and introduces no compensation rate or accounting policy.

A zero-charge paid invoice has no invented charge or balance transaction. Record one invoice-scoped zero-payment fact with empty allocations, explicit zero cash and known discount/tax evidence. It creates no revenue or zero-value journal. Free trials and 100%-off promotions remain distinguishable from actual cash receipts.

## Proposed storage and RPC contracts

Use additive tables in the unexposed `finance` schema. Names below are design contracts, not implemented objects:

- `capture_sources`: immutable allowlisted source snapshots, source revision/event identity, provider scope when known, occurrence versus observation time, digest and adapter version. No raw webhook body, shipping address, email, card details, secrets or unrestricted metadata.
- `capture_jobs`: mutable delivery state for immutable snapshots; required stage, attempts, next attempt, lease generation/token, expiry and safe error code. Facts never live only in this mutable row.
- `webhook_receipts` and append-only `webhook_attempts`: scoped event identity, exact signed-body digest, safe event type/object references, first receipt time, required-stage outcomes and fenced processing state. Signature verification precedes database creation. Same identity with conflicting digest is retained as a conflict.
- `economic_operations`, `operation_links` and `movement_links`: scoped canonical identities, evidence-backed associations and links to accepted finance events. Accepted normalized ingestion payloads and their adapter version are immutable. A canonical movement can link to only one cash-ingestion event.
- `capture_observations`: append-only fee/net components, lifecycle observations, source relationships and conflicting evidence. Each observation has a stable identity and provenance. A new observation does not update the original source event, allocation or journal.
- `capture_stage_results`: immutable per-stage success/no-op/hold/failure evidence, including durable finance exception IDs. Separate domain completion, financial capture, accounting-policy holds and recovery attention states.

Claim calls return immutable work plus a lease generation/token. Renew, complete, fail and release must compare both token and generation. An expired worker cannot change the state owned by a replacement. Use bounded batches with `SKIP LOCKED`, a consistent locking order and database uniqueness as the final race control. Retry delays, lease duration and batch size are technical configuration, not financial approval thresholds or payout schedules.

Proposed service-only RPCs are `finance_capture_begin_webhook`, `finance_capture_claim_jobs`, `finance_capture_renew`, `finance_capture_materialize`, `finance_capture_finish_webhook` and `finance_capture_fail`. Their exact parameter types are fixed in implementation before wrapper code is written. Calls accept identifiers, bounded structured evidence and fencing tokens; callers cannot choose an audit actor, approve policy or post a journal.

`finance_capture_materialize` validates/fixes canonical ownership, freezes the normalized payload, calls existing event ingestion and records the stage outcome in one database transaction. It returns structured expected failures without raising after storing an exception. The caller must commit that result. A later retry reuses the exact accepted payload; it never rebuilds it from changed metadata, new fees or new adapter defaults.

Add `finance_get_capture_detail` and paginated capture-attention reads using existing financial read permissions, audited access reasons and bounded safe DTOs. Join source, canonical operation, movement, attempts and exception evidence so authorized reviewers can see unresolved work. No new direct table grants and no promise of an Exception Center UI in this PR.

## Transactional source capture

Payout attempt and claim history is captured before completion, not only on `affiliate_payouts` insertion. Include `private.affiliate_payout_attempts` INSERT and relevant UPDATE/DELETE transitions (processing, transfer-ID recording, paid/released, exception IDs), plus `private.affiliate_payout_claims` INSERT/DELETE membership transitions. Preserve an immutable claimed-set snapshot, attempt amount, transfer group/idempotency identity and safe provider references. Deletion/cascade snapshots retain evidence without recreating a liability or executing a payout.

The existing transfer metadata includes `payout_attempt_id`, and the transfer group identifies the attempt. Verify these relationships against durable attempt/claim evidence; do not trust arbitrary metadata alone. If Stripe confirms a transfer before local transfer-ID recording fails, capture its actual movement and leave completion/commission discharge unresolved. Recover the link from provider evidence or authorized review; the observer never calls `transfers.create`, releases claims, or completes the Admin payout to discover what happened.

AFTER triggers capture allowlisted snapshots in the same transaction as authorized inserts/relevant transitions on purchases, program payment records, commission rows, affiliate payout completion and apparel paid/risk evidence. Helpers use fixed empty search paths, explicit table names and narrowly controlled SECURITY DEFINER ownership. A failed outbox write aborts the source transaction; it must not be caught and ignored.

Do not emit money for every UPDATE. A repeated paid snapshot or status replay is idempotent; a changed amount for an immutable operation is a conflict observation. Capture source deletion evidence where necessary so existing cascades cannot erase the new immutable financial trail; do not attach destructive cascading foreign keys from finance history to operational rows. Preserve the required source identifiers before deletions.

Do not perform network calls or journal posting in triggers. Operational snapshots are candidates and contextual evidence; discovering them must not independently create the same processor cash event captured by the webhook. Resolve candidates to the shared canonical movement registry. Missing provider scope, currency, payment time or trusted binding yields a named attention state, never defaults to USD, live mode, receipt time or the currently selected Stripe account.

Only newly observed authorized forward activity is captured. No INSERT-SELECT backfill or startup scan converts old rows to financial history. Details of cutover are below.

## Webhook and recovery protocol

Stage ownership and acknowledgment are fixed:

- The webhook owns initial domain dispatch. A domain-stage job owns recovery of a specifically allowlisted idempotent database operation; it does not replay the entire POST or any financial provider command. Durable source obligations let it recover after a purchase already exists. It can retry commission creation only with the original replayable decision evidence; otherwise the stage remains `needs_review`.
- Evidence jobs own complete provider reads and immutable source observations. Evidence being stored is not itself ingestion success. Materialization jobs alone claim canonical ownership and commit the accepted finance event and stage result.
- A receipt returns 2xx only when domain stages are `completed` or evidenced `no_op`, evidence is complete, and materialization is `ingested`, `zero_fact` or evidenced `no_movement`. `awaiting_mapping` after a committed ingestion is an accounting-policy hold and permits acknowledgment. `needs_evidence`, `unsupported`, `conflict`, `retryable_failure`, and `needs_review` do not permit an automatic success acknowledgment.
- Retryable states are owned by the bounded recovery queue and continue to produce a retryable webhook response. Non-retryable unsupported/conflicting states stop automatic processing and remain visible for authorized resolution; they are not silently dropped, waived or converted to `completed`. A duplicate can skip already committed domain stages while financial recovery remains pending.
- Fencing protects claims and completion, not arbitrary external side effects. Every resumable domain stage must separately prove its existing database uniqueness/CAS/idempotency contract. An unfenced or non-idempotent side effect is not replayable by the finance worker. Existing payout and supplier execution stays outside this recovery protocol.

`no_movement` requires an allowlisted lifecycle classification and completed applicable evidence checks showing that this notification supplies no financial movement. Subscription lifecycle synchronization, a genuinely failed uncaptured payment attempt, or a dispute status observation with a verified complete empty movement collection can use it. It records a stage result, not a fabricated zero financial transaction. It cannot cover missing provider data, incomplete collections, an unclassified movement, or an unsupported capture. If a risk operation can produce a later movement, retain a durable follow-up obligation and require provider event coverage/recovery checks; acknowledging its current lifecycle notification does not close that operation forever. A real zero-paid invoice still uses `zero_fact`.

1. Verify the signature over the original request body. Reject bad signatures without creating trusted receipts. Validate event identity and provider scope; an unverified account is not a capture success.
2. Commit the receipt and a fenced claim before domain processing. Store a digest and allowlisted replay evidence, not the raw signed body. A completed duplicate may return its existing outcome; a live competing claim must not run the handler twice.
3. Run the existing program-first, apparel/risk and membership/purchase/refund dispatch with explicit required-stage results. Normalize the actual triggering event; a delayed invoice must not become a payment for a newer upgrade invoice. Receipt finalization surrounds all early-return paths.
4. Capture/resolve financial evidence through durable jobs and materialization. A committed source outbox may survive a failed HTTP request. A missing ledger schema or unavailable database returns a retryable response; do not silently acknowledge unsupported financial capture.
5. Acknowledge success only when required domain stages have completed or have an evidenced no-op and financial facts are captured. A policy/mapping hold after successful fact capture is not a capture failure and does not require replaying payment side effects. A durable unresolved capture is visible but is not automatically relabeled completed; permanent resolution requires an explicit authorized decision and audit record.
6. For retryable work, return a retryable response and retain the durable job. Record unexpected infrastructure diagnostics in a separate committed call where possible. A connection loss, outer rollback or deferred constraint failure does not prove that its attempted exception survived. Ambiguous commits are resolved by querying canonical identity/stage state, then replaying idempotently.

Recovery has a separate internal server endpoint, protected with the existing cron-secret pattern and accepting no client-selected account, actor or payout command. Its worker can read existing Stripe evidence and materialize captures, but cannot create a refund, transfer, payout, subscription or supplier order. The webhook can opportunistically request the same bounded work, but liveness must not depend on a later unrelated webhook arriving.

Add the recovery cron configuration only with the implementation and preserve existing cron entries. Require an explicit Vercel deployment guard for `codex/finance-payment-adapters` before any push. Main deployments remain disabled after the PR 1 merge until separately approved. No hosted scheduler or Vercel settings are changed during local development.

The repository guard uses Vercel's documented [branch-specific Git deployment configuration](https://vercel.com/docs/project-configuration/git-configuration#git.deploymentenabled). A false rule for the actual branch must not be overridden by another matching true rule. This controls Git-triggered deployment; it does not authorize a manual deployment or change already running production services.

Some domain-stage replay may require retrieving the original Stripe event by ID. Provider retention is not an indefinite backup guarantee. If safe stored evidence and provider retrieval cannot reproduce a required stage, retain an audited unresolved exception for authorized recovery; never manufacture missing metadata or replay another current event instead.

## Financial facts, allocations and fees

Integer minor units and exact decimal-string serialization remain mandatory. Reject unsafe JavaScript numbers, fractions, overflow, missing currency and source/account mismatches. For customer receipts, gross is the charged amount after discount, including known tax and shipping; descriptive components are not added to gross again. Other movement families use the principal/direction rules in the movement catalog.

Do not relabel cash as platform revenue based on a missing seller, Admin role, destination-charge mechanics or a current fee percentage. Persist trustworthy contractual split evidence from immutable checkout/commission records separately from economic cash movement. Where an approved allocation basis is absent, retain an explicitly unclassified `other` allocation conserving gross and leave `policy_version` and unknown compensation versions unset. Such events remain held and cannot auto-post. This is capture coverage, not recipient allocation or revenue-recognition completion.

Never derive an unknown processor fee as zero or treat `purchases.fee_cents` as Stripe's fee. Verified balance-transaction fee/net components retain their original currency and sign. Later actual evidence is an immutable observation, not a payload enrichment or another gross payment. Contradictory actual evidence raises a conflict with both sources preserved.

Foundation schema version 1 cannot represent negative `processing_fee_minor` and cannot carry a fee in a second currency. This is an explicit implementation gate. Add a backward-compatible version 2 ingestion contract in a forward migration: preserve version 1 behavior; version 2 carries typed, signed processor components with their own currency and evidence ID, rather than squeezing a credit into the old nonnegative scalar. Store components append-only and link them to the canonical movement/event. The existing scalar may be used only for a representable, same-currency nonnegative fee; version 2 must distinguish an unrepresented scalar from a genuinely unknown fee. No actual credit is silently marked unknown, made positive or overwritten as zero.

Version 2 adds a `processor_components` collection whose items have a stable evidence component ID, component kind (`principal`, `fee` or `net`), signed decimal-string minor units, uppercase currency, provider balance-transaction reference and actual/unknown evidence status. An actual component requires an amount and verified reference; an unknown component has no fabricated amount. Component uniqueness is scoped to canonical movement and component ID. Extend the fee basis with an explicit componentized representation: the legacy scalar is null while authoritative signed/multi-currency components carry known facts. Version 1's three fee bases and nonnegative scalar validation remain unchanged. Components are related facts, not extra gross payments or positive allocation recipients; do not automatically sum cross-currency components. For verified same-currency evidence, test signed provider principal minus signed fee equals signed net using exact integers.

Update the database validator, typed adapter serializer and authorized detail reads together. Schema/payload version and canonical identity remain separate: a new serializer version does not justify duplicating an already accepted movement. Existing version 1 payloads must replay unchanged. This extension does not change journal balancing or activate accounting policy.

Required same-currency examples: a refund with principal `-1000`, fee `0` and net `-1000` has positive foundation gross `1000` and outward direction; a fee-only movement with principal `0`, fee `125` and net `-125` has gross `125` and fee-disbursed direction; its fee-credit counterpart has principal `0`, fee `-125`, net `125`, gross `125` and fee-refunded direction. Each example is one canonical movement/event. Preserve all signed components and do not create a second cash event for the fee component.

## Refund, dispute, commission and payout rules

Each refund operation keeps its own provider ID, amount, currency, status, originating charge and movement links. Pending/failed refunds are lifecycle observations, not successful cash refunds. Multiple partial refunds must remain distinct; never use `charge.amount_refunded` as a new delta on every delivery. Refund objects and their balance transactions must resolve to the same cash movement. Refund-before-payment delivery retains the original-charge association and a visible unresolved payment link until supported evidence arrives.

Dispute created/updated/closed events can change risk status without moving money. Capture each actual withdrawal, fee or reinstatement from authoritative movement evidence, with direction and separate identities. A dispute ID alone cannot represent multiple money movements. Preserve all pages of evidence; incomplete collections remain incomplete. No automatic commission recovery, professional clawback or reversal of already-posted journals is authorized by these status changes.

Commission work cannot remain solely in `after()`. Purchase capture creates a durable obligation to observe the existing commission decision/failure, independently from whether a duplicate purchase insert occurs. Refactor swallowed failures into explicit outcomes: recorded, evidenced ineligible/no-op, retryable failure with replayable evidence, or unresolved evidence/exception. Refund update errors likewise must propagate into the required stage outcome.

Do not blindly retry commission calculation using current affiliate status, today's rates or an opaque eligibility result. Preserve frozen decision inputs/rule versions when they actually exist. Retry creation only when the existing authorized business RPC can safely consume that original evidence. Missing transaction-time eligibility/rate history becomes an exception requiring the separate affiliate-rule work or authorized review. Observed paid/void rows do not prove historical entitlement. PR 2 does not implement or claim compliance with the new $80/90-day entitlement rules or spec section 16's transaction-time eligibility requirement.

Commission accrual/reversal observations are noncash liability facts, distinct from customer payments. A commission's paid status is a settlement link, not another cash payment. Capture original currency only when verified; legacy commission/payout tables without currency must not acquire a guessed currency. Preserve the source commission even if its affiliate is later deleted.

Capture verified affiliate/Connect transfer movements independently from local payout completion. Link full transfer amount, attempt/claim membership, commissions actually discharged and any exceptional commissions. A transfer that succeeded before local completion failed still exists and must be captured once. An adapter must never retry `transfers.create` or call a payout RPC to discover what happened. Transfer reversal is a separate movement and does not automatically reopen commission liabilities or create a receivable. Payout-to-bank evidence must not be mislabeled a second professional sale or affiliate transfer.

## Forward cutover and security gates

Activation needs an owner-approved boundary: environment/account, deployment version, boundary timestamp, and durable source/provider watermarks sufficient to distinguish new observations from historical operations. Record it in configuration/audit, not as a fabricated financial event. Migrations create inert configuration; no data rewrite or automatic activation.

A delayed pre-boundary operation is placed in historical-review work with its actual provider occurrence time. Do not backdate it into the active ledger or drop it as already handled. A new refund/transfer reversal after the boundary can reference an old charge: capture the new movement without manufacturing the missing original payment. Reconciliation/backfill remains separately authorized. No cutoff date is chosen here for the owner.

Migration-only deployment must remain compatible with old application code. Activation and the app cutover must explicitly address old instances and source triggers so no unobserved interval is silently accepted. The production plan must include a reviewed drain/replay procedure and demonstrate the boundary locally with synthetic data before activation.

All new tables have RLS plus FORCE RLS and revoke direct access from PUBLIC, anon, authenticated and service_role. Grant only narrowly named service execution to capture/recovery functions, using existing JWT role checks. Trigger helpers and internal materialization helpers are not directly callable. Human detail/attention reads use existing finance permissions, identity-derived audit actors and access reasons; ordinary Admin status provides no access. No new human role grants, bootstrap, payment permissions or self-approval exceptions are introduced.

Before shipping these security changes, present the exact migration/RPC/trigger/endpoint inventory for owner approval. A design decision is not permission to apply it to hosted Supabase. Hosted read-only inspection also still requires separate approval. Secrets and production object values must stay out of documents, migration seeds, tests and logs.

## Implementation slices and acceptance

Implement in this order with one owner per mutable file set:

1. Forward capture/receipt/job/link schema, signed component version 2 contract, service-only fenced RPCs, audited reads and pgTAP tests. Prove old source writes and version 1 ingestion still work with inactive configuration.
2. Pure typed source normalizers and provider-evidence readers with injected clients. Bind account/environment and complete collections; produce immutable canonical payloads or explicit unresolved results. No network calls in unit tests.
3. Transactional source triggers, webhook stage wrapper and durable commission/refund failure results. Preserve dispatch ordering and source-domain ownership. Add internal recovery authorization and fenced worker integration.
4. Cross-flow, two-session and crash-recovery tests; section 49 implementation report; deployment guards; one reviewable draft PR against main. Do not call an unimplemented slice complete.

Mandatory tests include:

- Same cash through checkout, PI/charge, invoice and operational outbox creates one canonical event; one invoice with multiple attempts/payments does not collapse distinct movements. Same IDs in different accounts/environments do not collide.
- Zero-paid invoice and delayed pre-upgrade invoice preserve their own facts; no current-invoice substitution. Gross/discount/tax/shipping remain exact and do not add twice. Unknown fee, actual fee, fee credit, different-currency fee and conflicting later evidence are distinct cases.
- Subscription lifecycle, failed uncaptured payment and evidenced movement-free dispute updates can complete as `no_movement` without fake zero transactions. Missing/incomplete/unsupported evidence cannot use that outcome; follow-up risk obligations remain durable.
- Duplicate and concurrent receipts, changed digest, signature failure, claim expiry, stale renew/finish/fail/release, process death after source commit and after ingestion commit, ambiguous commit, deferred failure and outer rollback. Assert persisted evidence, not just return values.
- Source insertion/outbox failure is atomic; deletion/cascade cannot erase captured facts. No financial record is inferred from an untrusted mutable status flag or current role.
- Purchase commits before `after()` runs; a duplicate delivery recovers its obligation once. Eligibility RPC, commission RPC and refund UPDATE failures remain explicit. Historical entitlement/rate gaps stay unresolved, not retroactively recalculated.
- Multiple partial refunds in reverse order, pending/failed refund, refund before original payment, dispute with no movement, multiple withdrawals/fees/reinstatements, incomplete provider collections and duplicate reversals.
- Transfer succeeds before local payout completion, refund races completion, partial exceptional commission settlement and reversal before completion. Assert the finance adapter invokes no money-movement APIs.
- Version 1 financial fixtures retain behavior; version 2 signed components persist exactly; accepted payload replay survives adapter upgrades and later aliases. No posted entry, allocation or source payload is mutated.
- Anonymous, ordinary authenticated, ordinary Admin and wrong-role service calls cannot reach restricted tables/helpers. Audit reasons/actors, fencing, signed payload bounds, cross-account ownership and recovery-endpoint authorization are exercised.
- Activation disabled, approved forward activity, delayed historical work, post-boundary refund of an old sale, old app compatibility, held migration exclusion, unique migration versions and preserved cron/deployment guards.

Run pgTAP on a fresh clone for every invocation: local Docker `supabase_db_GYMX2`, template `gymx2_main_fresh_regress_20261206`, all migrations from `20261206010000` onward plus the new migrations, never held 1201. Count complete TAP plans and `ok`/`not ok` lines, SQL errors, skips and TODOs. Use separate sessions and observed locks for races. Delete only each runner's own clones.

Vitest must cover the adapter normalizers, webhook stages/early returns, domain result contracts, recovery authorization and existing purchases, membership, platform/combined upgrade, program, apparel, refunds and affiliate boundaries. Run scoped lint and background full type checking, compare known unrelated baseline failures to main, and label unrun checks explicitly. No live Stripe charges, hosted database tests or Vercel deployments are test evidence.

## Production plan to prepare after implementation

After the tested draft exists, present an exact, separately approvable production plan: PR revisions to merge, hosted schema inventory to inspect with permission, migration order and hashes, rollback/containment, activation boundary, owner/CPA dependencies, configured provider event coverage, recovery schedule, deployment version, smoke checks and evidence of no duplicate or missing capture. Preview/deployment guards are removed only in that approved step.

The hosted migration procedure remains a scratch copy of `supabase/` plus the main checkout's `supabase/.temp`, removal of held 1201 in scratch only, reviewed dry-run and then an expressly authorized push. Do not perform a production command or read as part of preparing this local design. Rehearse containment by disabling new activation while leaving immutable captured history intact; never roll back by deleting financial events or journals.

Outstanding owner/CPA/legal decisions remain chart/mapping approval, principal versus agent, gross/net revenue, recognition timing, compensation classification/recovery, tax treatment, retention, financial approval thresholds, historical completeness and affiliate entitlement provenance. No values or policies for them are chosen in this design.

## Runtime contract refinements

Receipt completion has its own service-only `finance_capture_claim_receipt_completions` RPC. It claims pending or expired receipts only after committed cash materialization and a successful domain checkpoint, using a new receipt token and generation. Recovery calls the existing finish RPC; it does not reopen completed cash work, replay domain actions or read the provider again. Pending asynchronous commission work remains retryable until its own stage result is recorded.

Application-fee context distinguishes the provider's `connected_account_id` from the local `managed_payer_account_id`. The signed event descriptor retains an allowlisted nullable `application_fee_id` for fee-refund recovery after the original request body is discarded. Verified fees discovered through platform checkout, invoice or source evidence can be captured; a foreign delivery account still requires the narrowly verified fee context.

Capture detail returns at most 25 hash-verified `accepted_events`, with a decimal-string `accepted_event_count` and an `accepted_events_truncated` flag. It never chooses one movement to represent a capture containing several movements.

## Review and delivery evidence

The earlier bounded design review used the verified `gpt-6-astra` / high route and reviewed document hash `737422CBFF0F90C3C6041B5279C95693AD8435BD776DF6742A355AAFB8AA0C12`. That historical design review is not implementation acceptance. Runtime refinements and actual implementation tests require their own review.

Current implementation inventory, executed checks, known limitations and review results belong in [the implementation report](finance-payment-adapters-report.md). Production inspection, migration, deployment and activation remain separate approval steps in [the production plan](finance-payment-adapters-production-plan.md). Git deployments remain disabled for `main`, the foundation branch and this adapter branch.
