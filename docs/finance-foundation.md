# Financial foundation — PR 1

Scope: roadmap Phases 2–3 of the owner's Financial Management, Accounting & Record Keeping specification. This foundation adds an internal event register and double-entry ledger. The existing payment, membership, affiliate, marketplace and Printful code remains the operational source. Connecting those flows is a separate draft PR.

## Approved foundation decisions

The owner approved these decisions on December 9, 2026:

- No finance access is assigned by migration, including to existing Admins. Initial Owner access is bootstrapped manually by an authorized database operator; subsequent access changes use audited finance functions.
- Accounts start as proposed. Automatic journals require approved accounts and approved mapping versions. Missing accounting decisions hold events for review.
- The initial fiscal year is the calendar year and the reporting currency is USD. Configuration does not invent exchange rates or convert balances.
- The `finance` schema is not exposed through the API. Tables and sequences deny direct access to application roles, including `service_role`; narrow security-definer functions enforce permissions. RLS and append-only controls provide additional protection.

No production migration, historical backfill, deployment or live financial action is authorized by this PR.

## Boundaries and dependencies

The shared `main` code graph was current at commit `4fe1a1b` when implementation began. Graph queries and source inspection identified existing purchase records, program billing events, Printful cost evidence, affiliate commission functions and payout claims. These are source-system patterns, not an existing general ledger. The branch was subsequently updated to `4a37e71`, including professional registration; direct source review supplements the older graph. The unpublished finance migrations were numbered `20261218010000` and `20261218020000` to follow those registration migrations without a version collision.

New tables, policies, functions and tests are confined to the finance foundation. Existing authentication supplies user identity. Human operations use the signed-in client; ingestion uses a narrowly granted service-role function. Administrative status alone confers no financial permission.

The webhook route and signup/affiliate modules are deliberately outside this PR's write scope. The registration work and existing unmerged affiliate enrollment branches must be reconciled before PR 2 wires economic events into this API. A stable economic source identity must be chosen by each adapter; webhook delivery IDs alone are insufficient to identify a payment.

### Amount and identity conventions

For ingestion, the gross amount means the amount charged to the customer after discounts, including any tax and shipping. Discount, tax, shipping and fee fields describe components or related facts; they are not automatically added again. Allocations partition that charged amount into exclusive portions. A discount is not automatically a positive recipient, and an unknown processor fee is not represented as a known zero. CPA-approved mapping determines the accounting treatment; a balanced cash allocation alone does not establish recognized revenue.

Each adapter must supply a stable economic operation identity scoped to its source system, source account and environment. A payment, an individual refund and a dispute adjustment are distinct operations. Multiple deliveries describing one payment must use the same canonical operation identity. Automatic invoice/payment-intent alias resolution, enrichment of previously captured facts and actual-fee reconciliation belong to the source adapter/reconciliation phases; PR 1 must not be presented as implementing them.

`event_type` identifies the internal economic operation, not the provider's webhook delivery type. For example, a checkout notification and a payment-intent notification about the same payment must not become different economic event types. Every accepted delivery key remains bound to its canonical operation, including keys accepted as duplicate deliveries.

### Expected failures and transaction limits

Expected validation and posting failures return a structured result containing a durable exception identifier. The attempted financial writes roll back inside a subtransaction before the exception is stored. Callers must inspect that result and commit it; throwing a database error after storing an exception would erase the exception.

An outer transaction rollback, connection failure, database outage or deferred constraint rejection at commit cannot preserve an exception inside the transaction that failed. The deferred checks are integrity backstops, not autonomous logging. Source adapters must retain/retry unacknowledged work and record infrastructure failures in a separately committed transaction. That delivery mechanism is part of the next phase.

## Accounting decisions still required

CPA approval is still needed for principal versus agent treatment of destination charges, gross versus net revenue, subscription and enrollment revenue recognition, fulfillment timing, commission classification, discount treatment, the chart of accounts and each mapping version. No proposed account authorizes recognizing revenue.

Tax jurisdictions, collection/remittance responsibilities, information reporting, record retention, payout recoveries and approval thresholds remain owner/CPA/legal dependencies. Historical gaps include missing platform invoice amounts, incomplete refund amounts, processor fees and Connect transfer evidence. No opening balances or historical records are fabricated.

## Operational limits

The event and journal API is not connected to production payment flows in this phase. Existing dashboards continue to show their existing operational data. The new ledger is not yet a complete record of platform finances.

The initial automatic generator applies an approved debit/credit pair to each exclusive cash allocation. It is not a complete revenue-recognition engine. Complex recognition schedules, principal/gross accounting effects, discount-allowance entries and other policy-specific component postings need CPA decisions and further approved automation. Manual journals can represent approved accounting treatment through the independent approval workflow; no automatic mapping or recognition policy is activated by seed data.

Zero-charge events can be recorded without allocations, but automatic posting holds them with an exception rather than creating a zero-value journal. Account activity returns native-currency totals over the full requested range. Subsequent pages must carry the first page's report revision; a relevant new or backdated posting invalidates that revision and requires restarting at page zero. These are preliminary, unreconciled reports, not frozen statement exports.

The audit hash chain detects changes relative to its stored chain. Database superusers and infrastructure operators can alter database contents or disable triggers. Independent protected backups, external audit anchors and restoration testing are later operational work; this PR makes no claim of technically immutable infrastructure or verified disaster recovery.

Period storage and posting locks establish the foundation for closing. Full reconciliation checklists, independent close approvals, historical financial statement versions and the Phase 12 close process are not completed here. Subledgers, reconciliation, financial UI, statements other than the trial balance, exports, document storage, alerts and budgets remain subsequent phases. External financial integrations remain deferred.

## Validation and implementation report

See `docs/finance-foundation-report.md` for exact implemented interfaces, local test evidence, section 47 coverage, outstanding defects and the section 49 implementation report. A test or feature is complete only when that report identifies implementation and successful verification.

Local validation commands, from the checkout:

```sh
npm test -- src/lib/finance
node --test scripts/test-finance-local.test.mjs
node scripts/test-finance-local.mjs
node scripts/finance-concurrency.mjs
```

The database runners are pinned to the local Docker container `supabase_db_GYMX2` and its local PostgreSQL socket. Every database test run creates a new clone of `gymx2_main_fresh_regress_20261206`, applies migrations from `20261206010000` onward, and removes only its own clone. The held `20261205120100_affiliate_commission_insert_contraction.sql` is never applied. Logs and machine-readable results are retained in the local temporary directory. TAP plans and `ok`/`not ok` assertions determine results; missing assertions, skips, TODOs and SQL errors prevent a passing result.

The separate `supabase/ops/bootstrap-finance-owner.sql` script requires a privileged operator, an explicitly supplied existing profile UUID and an authorization reason. It is not run by migration or application startup. Applying migrations or bootstrapping access on hosted Supabase still requires the owner's separate authorization.

The repository's Vercel Git configuration disables deployment for `codex/finance-ledger-foundation` before publishing the draft branch. Existing cron definitions and deployment behavior for other branches are unchanged. No Vercel account settings or deployment APIs are modified.
