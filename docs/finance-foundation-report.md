# Finance foundation implementation report

This report covers PR 1, roadmap Phases 2–3 only. It does not represent completion of the full financial system. The companion `finance-foundation.md` records the approved scope, accounting dependencies and transaction limits.

## Existing architecture findings

The Phase 1 audit examined platform memberships, Coach plans, paid programs, Armory, Printful, commissions, affiliate payouts, Connect, refunds, disputes, promotion codes, taxes, webhooks, jobs, dashboards and permissions. Source inspection found separate operational records and partial payment evidence, but no general ledger. Existing sales totals use incomplete sources and row limits. Platform invoice amounts, refund amounts, Connect movement evidence and actual processor fees have material gaps.

Existing Supabase authentication and signed-in/service clients are reused. Narrow security-definer RPCs follow the existing private payout-claim boundary. Existing operational tables and compensation configurations remain unchanged. Their duplication/inconsistency is documented for later adapters rather than repaired through an unauthorized historical migration.

The audit's observation that Connect moves a professional's share automatically describes payment mechanics. It does not establish that a professional payable never exists; contractual obligations and principal/agent accounting require CPA review.

## Development changes

Two additive migrations create the foundation: `20261218010000_finance_core.sql` and `20261218020000_finance_ledger.sql`. They follow the professional-registration migrations on base `4a37e71`; the unpublished finance versions were renumbered to avoid a collision. Neither finance migration has been applied to hosted Supabase.

The core migration creates the private event register, source-delivery aliases, GX transaction identities, exclusive allocations, financial exceptions, serialized audit chain and configurable role/permission matrix. The ledger migration creates proposed accounts and classification history, fiscal settings, accounting periods, mapping versions and immutable supersessions, journal headers and lines, and posting/reporting functions. The 57 account seeds are proposals, not approved accounting policy or opening balances.

`src/lib/finance/money.ts` and `events.ts` provide exact amount and event validation. `rpc.ts`, `server.ts`, `queries.ts` and `reports.ts` provide typed, server-only RPC access, response validation, safe errors and audited financial queries. Human operations use the signed-in Supabase client; only event ingestion uses the existing service client. No application route, cron or payment adapter is connected to the new ledger.

The public RPC boundary includes event capture; transaction/event/exception/audit reads; role administration; account and mapping preparation/review/supersession; fiscal settings and periods; journal preparation, line editing, revision, submission, independent review, posting and reversal; automatic event posting; and trial balance/account activity. `finance_record_event` is service-only. Human RPCs derive identity from authentication and require their individual finance permission.

`supabase/ops/bootstrap-finance-owner.sql` documents the privileged, manual first-Owner operation. `supabase/tests/finance_core_test.sql` and `finance_ledger_test.sql` verify the database contracts. The three `scripts/*finance*` test tools provide isolated clone execution, strict TAP parsing and multi-session concurrency checks. Existing source files are unchanged except `vercel.json`, which disables Git deployments for this draft branch while preserving existing cron entries.

Manual journal creators can edit drafts and submit them; a separate authorized actor must approve before posting. Revision invalidates prior approval and refreshes approved account snapshots without changing economic facts or provenance. Reversals are distinct, linked, exact opposite entries; corrections retain their original links. Automatic journals require approved accounts and an approved mapping for every positive allocation. Mapping supersessions retain the original mapping and cannot invalidate already-posted source history.

Withdrawal remains possible for human-prepared entries when an account becomes unavailable: its old snapshot is preserved and audited, so the preparer can replace the line before resubmitting. Exact reversals retain their stricter account/provenance requirements. Snapshot revision audits use bounded per-line records with summary hashes instead of placing every line into one oversized audit payload.

Fiscal settings default to USD/calendar year and periods are configurable. Closed-period posting and reopening permissions are enforced. Trial balances derive solely from posted entries, preserve account classification snapshots and keep currencies separate. Account activity includes opening balances, full-range currency totals and a report revision that rejects stale subsequent pages after relevant postings. Reports explicitly identify themselves as preliminary and unreconciled.

Subledgers, reconciliation, Admin Financial Command Center, Record Keeping Portal, comprehensive approvals, other financial statements/exports, document vault, alerts, full period-close operations and budgets remain later phases. No new external integration is introduced. Existing money flows are not connected in PR 1.

## Financial integrity

Authoritative amounts use integer minor units. Source identities and unique keys prevent duplicate ingestion within the defined canonical-source contract. Allocation conservation and balanced journals are enforced in the database as well as validated by callable functions. Posted history is append-only, corrections preserve their original records, and closed periods reject posting.

Role changes, accounting configuration, approvals, posting, reversals and sensitive reads are audited. The audit chain is serialized and hash-linked, with the infrastructure limitations explained in `finance-foundation.md`. No user receives finance access merely by being an Admin.

The unexposed `finance` schema denies direct application-role access, including to `service_role`, and forces RLS on finance base tables. Narrow security-definer functions use fixed search paths. Immutable grants/revocations preserve permission history; deleted profiles lose effective permissions. Serialized role changes protect the last active Owner, and role management cannot grant oneself access or alter one's own held role. Posted journals, source facts, allocation provenance and audit records reject unauthorized mutation, including truncation.

Event capture serializes identity decisions, preserves every accepted delivery alias and distinguishes duplicates from conflicting facts. Unknown fees remain unknown. Validation failures roll back attempted financial changes and return committed exception records; outer transaction rollback and infrastructure failures require a later adapter's separate durable retry/receipt mechanism. Automatic posting and its source status change commit atomically. The global ingestion lock favors correctness over throughput and will require measurement before high-volume adoption.

No production historical migration, backup, restore, external anchor or reconciliation was performed. No restoration or infrastructure recovery guarantee is claimed. Historical backfill needs separate authorization, supported evidence and accounting approval.

Subledger reconciliation, bank/processor matching, payment approvals, exception resolution queues, document management, financial alerts, Admin Command Center and Record Keeping Portal are not implemented in this PR. The period status functions are foundation controls, not the full period-close workflow. Automatic mapping currently produces one debit/credit pair per cash allocation; complex recognition, discount allowances and principal/gross postings require later approved automation. Zero-charge captures remain held for accounting review rather than producing zero journals.

## Testing

Validation used base `4a37e71`, the local Docker template and all 17 eligible migrations. Each database invocation created a new clone, and each suite used an independent clone. TAP assertions and complete plans, rather than successful process exits alone, establish the results:

- Core pgTAP: **81/81 passed**, plan `1..81`, zero failed assertions or SQL errors; clone removed. Evidence: `%TEMP%/gymx2-finance-local-20261210063158_717868fc-qANa2D/report.json`. The core source is unchanged since this run.
- Final ledger pgTAP: **192/192 passed**, plan `1..192`, zero failed assertions or SQL errors; clone removed. Evidence: `%TEMP%/gymx2-finance-local-20261210065817_7212bfef-3b3NVt/report.json`. This includes the final reviewed SQL and all three review regressions.
- Finance Vitest: **5 files, 45 tests passed**; scoped finance ESLint passed. Evidence: `%TEMP%/finance-vitest-reportrevision64-20261210.log` and `finance-eslint-reportrevision64-20261210.log`.
- Existing payment-boundary Vitest: **6 files, 103 tests passed** on the updated base. These cover purchases, memberships, affiliate server, Armory commerce, platform membership server and program billing server.
- Local-runner unit tests: **14/14 passed**; all three Node scripts passed syntax checks and scoped ESLint.

Final multi-session validation: **11/11 checks passed**, with the reviewed ledger SQL, all 17 migrations and successful clone cleanup. Evidence: `%TEMP%/gymx2-finance-concurrency-20261210065840_065448c2-cXcfNU/report.json`. Separate PostgreSQL sessions and observed lock barriers cover duplicate-event races, audit-chain serialization, committed failure versus outer rollback, approved-edit rejection, draft editing versus submission/posting, account-ledger pagination and backdated-post invalidation, period closing versus posting, automatic posting versus reversal, cross-revocation of Owners and final audit-chain verification. Clone-only barrier instrumentation does not disable production integrity triggers.

Commands executed (Vitest, ESLint and TypeScript resolved from the existing main checkout's installed binaries):

```text
vitest run --config vitest.config.mts src/lib/finance
vitest run --config vitest.config.mts src/lib/purchases.test.ts src/lib/memberships.test.ts src/lib/affiliate-server.test.ts src/lib/armory-commerce-core.test.ts src/lib/platform-membership-server.test.ts src/lib/program-billing-server.test.ts
eslint src/lib/finance
node --test scripts/test-finance-local.test.mjs
node --check scripts/test-finance-local.mjs
node --check scripts/test-finance-local.test.mjs
node --check scripts/finance-concurrency.mjs
eslint scripts/test-finance-local.mjs scripts/test-finance-local.test.mjs scripts/finance-concurrency.mjs
node scripts/test-finance-local.mjs
node scripts/test-finance-local.mjs --suite finance_ledger_test.sql
node scripts/finance-concurrency.mjs
tsc --noEmit -p .
```

Background full TypeScript checking exited 2 with **23 unchanged baseline diagnostics and zero finance diagnostics**: two missing `LayoutProps` names, three unresolved MCP SDK modules and 18 related implicit-`any` diagnostics. Evidence: `%TEMP%/finance-tsc-confirmed-base-20261210.log` and its matching exit file; the diagnostic list matches the pre-update baseline. The final token-parser change preserves public types and passed finance tests/lint, so that unchanged full check was not repeated.

The full Vitest suite and a production build were not run. Main has known unrelated full-suite failures, and this PR adds no UI or payment adapter. Targeted passing suites do not establish full application acceptance. No hosted database, Stripe transaction, deployment, browser UI, historical migration, backup restore or external service integration was tested.

The operator bootstrap was exercised against synthetic local data. Static review checked RPC grants, forced RLS, fixed search paths, preserved cron configuration, unique migration versions and absence of credential patterns in the delivery files. No finance-role grants were applied to production. Adversarial review identified three P2 defects (oversized revision audit, unavailable-account withdrawal and incomplete report revision identity); all were fixed and now have passing regressions. No outstanding P1/P2 remained in the final source review. Earlier red development runs were failures, not passing evidence.

Section 47 coverage is scoped to the foundation:

- Items 11–12: canonical identity, duplicate/conflict delivery keys, allocation conservation, zero/unknown amounts and exact minor units.
- Items 13–22: currency-balanced posting, rejected imbalance, approved mappings, independent manual approval, immutable posted records, exact reversals, correction links, trial balance, precision and unauthorized posting.
- Items 65–68, 70, 73–74: direct table/RPC access denial, role separation, self-approval denial, role/audit history and append-only guards. Permissions named for later capabilities do not mean those capabilities exist yet.
- Items 78, 84–86, 88–89, 94–96 and 114: posted-entry trial balance, preliminary labeling, open/closed-period controls, readable failure exceptions, authorized reopening and audited adjustments/approvals/reversals. Full closing and exception-resolution workflows remain deferred.
- Items 99–100, 102–103: internal ledger/report tests use local PostgreSQL and mocked service boundaries without external accounting, bank-feed or tax integrations.

Items 1–10, 23–64, 69, 71–72, 75–77, 79–83, 87, 90–93, 97–98, 101, 112–113 and 115 are not claimed as complete end-to-end product capabilities. Source adapters, subledgers, statements, reconciliation, document storage, portals and historical migration need later PRs. Existing boundary unit suites provide limited regression evidence for items 104–111; they do not replace live payment or registration acceptance testing. No UI was added, so no new desktop/tablet/mobile financial interface is claimed for item 113.

## Merge verification

Verified merged HEAD `1c3b2cc` contains base `cc87acb` (PR #155). The finance Vitest suite passed **45/45 tests in 5 files**; `platform-membership-server.test.ts` passed **78/78 tests**. The first fresh-clone runner attempt stopped before clones because the Docker pipe was unavailable. After Docker Desktop was started hidden, the local engine became ready (`29.7.2`), but the runner retry failed its template preflight: `supabase_db_GYMX2` was already running but unhealthy, and PostgreSQL refused connections while syncing its data directory. No clones, migrations, pgTAP assertions or cleanup occurred; the container was not restarted. Local-only retry evidence folder basename: `gymx2-finance-local-20261215041007_46d3f4b5-iy9rGa`; the private absolute path and logs remain outside the repository.

## Business dependencies

The owner approved manual initial Owner assignment, CPA-gated mappings, calendar-year/USD defaults and the RPC-only security design. No user access is granted by migration.

Outstanding CPA decisions include principal/agent treatment, gross/net reporting, recognition periods, the chart of accounts, discount handling, commissions, fulfillment costs and each accounting mapping. Tax treatment, approval thresholds, recovery policies, retention, legal terms and historical data completeness also remain unresolved. Until approved, missing mappings hold events instead of recognizing unsupported revenue.

External accounting, bank-feed, tax and payout integrations remain deferred under section 39. Existing authorized payment integrations are unchanged.

## Review and release boundary

Implementation and test execution use the named Output route (`gpt-6-luna`, xhigh). A read-only adversarial review uses `gpt-6-astra`, high, because this is a large new financial feature. The main driver inspects their evidence before accepting the draft. Review findings are addressed with regression coverage rather than weakening database access controls.

The draft is source review only. Deployment is temporarily disabled for both this branch and `main`; the `main` guard prevents an automatic production deployment when PR #153 merges and remains until a separate owner-approved production plan. Finance roles remain unassigned, and finance migrations remain unapplied live. Merging PR #153 is authorized; enabling payment adapters, applying hosted migrations, bootstrapping a production Owner, deploying and historical backfill remain outside this delivery's authorization.
