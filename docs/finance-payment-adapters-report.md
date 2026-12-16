# PR 2 implementation report

Status: implemented and tested locally for draft review. This is the section 49 report for PR 2's capture/adapters scope, not completion of the entire financial-system roadmap. The companion design defines scope; the production plan is approval preparation only. No production access, migration, deployment or activation occurred.

## Existing architecture findings

The merged foundation provides an integer-minor-unit financial event register, immutable source/allocation records, balanced double-entry posting, independent manual journal review, configurable proposed accounts/mappings, periods, granular roles and hash-linked audit records. Existing payment sources remain separate: purchases/coach invoices, program payment records, platform entitlements, Armory checkout intents, private Printful apparel orders, affiliate commissions and payout attempts/claims.

Those operational systems are reused as evidence; they are not replaced or summed as recognized revenue. Multiple callbacks and rows can describe one cash movement. Entitlement status, refund flags, commission paid status and program/apparel risk holds do not alone prove new cash movements. Existing dashboard totals remain operational and are not changed by this adapter PR.

The source audit identified swallowed commission/eligibility failures and an unchecked refund update error. Purchase insertion and an `after()` callback are separate durability boundaries. Existing payout claims already protect money execution, but cash transfer evidence and eventual commission discharge can differ. Missing historical eligibility, rule versions, refund components, actual processor fees and old platform invoice records must not be fabricated.

The shared Graphify map is stale/incomplete at `4fe1a1b`, and the main checkout is behind fetched main. Graph queries were used only as architectural pointers; changed sources and the merged foundation were read directly. No shared graph rebuild or generated graph commit is part of this PR.

## Development changes

Three forward migrations implement the capture layer:

- `20261220000000_finance_capture_v2.sql`: immutable signed processor components, strict version 2 canonicalization, cross-version cash identity checks, compatible version 1 ingestion and transaction detail.
- `20261220010000_finance_capture_core.sql`: configuration, immutable sources/attempts/operations/links/observations/stage results/exceptions/attention, canonical movement registry, fenced jobs/receipts/followups and narrow RPCs.
- `20261220020000_finance_capture_sources.sql`: transactional source capture for purchases, program payments and checkout holds, commissions, affiliate payouts/attempts/claims and private apparel orders. Eight source triggers retain deletion evidence without copying customer contact or health data.

New modules in `src/lib/finance/capture-*` normalize provider evidence, verify ownership and collection completeness, serialize signed components, validate RPC results and coordinate webhook/recovery work. The existing Stripe webhook preserves signature verification and legacy dispatch ordering. The new authenticated `/api/cron/finance-capture` route recovers durable work every five minutes. Existing purchase, membership, affiliate, Armory and refund modules now report explicit durable domain-stage outcomes; an unchecked refund update and hidden commission failures become recoverable exceptions. Recovery never replays a generic payment webhook or invokes provider money-write APIs.

Human capture detail includes up to 25 individually hash-verified accepted events, total count and truncation flag. Attention uses a bounded keyset page. These are server query APIs, not a new Admin interface.

The release remains inactive until an explicitly authorized operator configures the provider/environment and forward boundary. Capture and processing controls are distinct so processing can pause while evidence remains durable. No human finance roles, accounting mappings or journal posting are automatically activated.

Admin Financial Command Center, Record Keeping Portal, subledgers, bank matching, full statements, exports, document management, financial alerts, comprehensive approvals, full period close, budgets and historical backfill remain outside this PR. No external accounting/bank/tax integration is introduced. Existing compensation, entitlement and payout execution rules remain source-system responsibilities.

## Financial integrity and security

Implemented controls establish one canonical processor movement per verified account/environment/identity, immutable accepted payload replay, append-only later evidence, exact signed components with separate currencies, and no unapproved policy inference. Refund/dispute/transfer lifecycle observations remain distinct from cash. Capture/recovery adapters use read-only provider APIs.

The 15 new private tables force RLS and deny direct access to `PUBLIC`, `anon`, `authenticated` and `service_role`. Two identity sequences and 19 internal core helpers/operator functions are also revoked from those roles. Trigger handlers and version 2 helpers remain private. SECURITY DEFINER functions use fixed search paths and explicit role/permission checks.

Only `service_role` receives the nine public capture RPCs: `finance_capture_get_configuration`, `finance_capture_begin_webhook`, `finance_capture_note_domain_result`, `finance_capture_claim_jobs`, `finance_capture_claim_receipt_completions`, `finance_capture_renew`, `finance_capture_materialize`, `finance_capture_finish_webhook` and `finance_capture_fail`. Human `finance_get_capture_detail` and `finance_list_capture_attention` are executable by `authenticated`, require the existing assigned finance permissions and a reason, and append an audit record. Ordinary Admin status supplies no finance permission. The operator setter requires a postgres SQL session and has no application/service execution grant. No user assignment or permission bootstrap is included. This security inventory requires owner review before production shipping.

Expected financial failures must persist their structured exceptions in a committed transaction. Outer rollback, lost connection and deferred commit failure do not establish exception durability; accepted canonical identities and durable source work must support safe recovery. The audit chain remains tamper-evident rather than proof against database superusers. No protected backup, restore, external anchor or disaster-recovery guarantee is claimed.

## Testing

The final application aggregate passed **469/469 Vitest tests in 28 files**. The combined final database run `20261215083418_f946ed11` passed **527/527 assertions** across five complete TAP plans, with zero failures, SQL errors, skips or TODOs. All five owned clones were removed successfully.

| Database suite | Passed / planned |
|---|---|
| Existing finance core | 81 / 81 |
| Existing finance ledger | 192 / 192 |
| Version 2 processor components | 65 / 65 |
| Capture core, receipt recovery and security | 103 / 103 |
| Transactional source capture | 86 / 86 |

The core suite includes actual adapter wire fixtures checked by Vitest, microsecond source proofs, genuine retryable-domain checkpoint recovery, preservation of completed/no-op checkpoints and pending refund followup acknowledgement. Only test fixture/checkpoint/response-field corrections were needed after the frozen SQL checkpoint fix; controls were not relaxed to pass these tests.

The completed concurrency run `20261215082219_5bdc2ca024c8` passed **23/23 multi-session checks** and **338/338 pgTAP assertions** (version 2: 65, existing core: 81, existing ledger: 192). The report confirms complete plans, zero failures/errors/skips/TODOs and successful clone cleanup. It used the frozen final core SQL; the retryable-domain transition is directly covered by the dedicated core suite, not claimed from this harness alone.

Commands for the database and harness gates:

```text
node scripts/test-finance-local.mjs --suite finance_core_test.sql --suite finance_ledger_test.sql --suite finance_capture_v2_test.sql --suite finance_capture_core_test.sql --suite finance_capture_sources_test.sql
node scripts/finance-capture-concurrency.mjs
node --test scripts/test-finance-local.test.mjs
node --check scripts/finance-capture-concurrency.mjs
node --test scripts/finance-capture-concurrency.test.mjs
```

Each database invocation clones only the approved local Docker template `gymx2_main_fresh_regress_20261206` in `supabase_db_GYMX2`, applies all 21 eligible migrations from `20261206010000` onward, and excludes held 1201. The five-suite runner creates a separate clone for each suite. Validation counts TAP assertions and plans and rejects errors/skips/TODOs; a psql exit code alone is insufficient. No hosted test, live payment, financial transfer, migration dry-run against production or deployment was performed.

Scoped ESLint passed on all **31 changed/new TypeScript files**, with zero warnings. The full `npx tsc --noEmit` ran in the background and exited 2 with **23 existing baseline diagnostics**: two `LayoutProps` errors, three missing MCP SDK module errors and 18 cascading implicit-any errors in `ai-agent-connector.ts`. None are in changed files; this is not a clean full type check.

The unchanged local-runner helper tests passed **14/14**; the new concurrency helper tests passed **14/14**, and its Node syntax check passed. These 28 helper tests are separate from Vitest and pgTAP. The final read-only adversarial review used the Main-verified `gpt-6-astra` / high route. It found no remaining P1/P2 in the bounded retry, capture containment, timestamp, security-description and production-plan review. Earlier broader reviews informed the fixes; review is not execution evidence or whole-system certification. Output execution used the verified `gpt-6-luna` / xhigh route.

Application commands, executed in PowerShell before commit:

```powershell
$finance = @(rg --files src/lib/finance | Where-Object { $_ -match '\.test\.ts$' })
$payments = @(
  'src/lib/program-billing.test.ts', 'src/lib/program-billing-server.test.ts',
  'src/lib/platform-membership-server.test.ts', 'src/lib/platform-memberships.test.ts',
  'src/lib/armory-checkout.test.ts', 'src/lib/armory-checkout-binding.test.ts',
  'src/lib/armory-commerce-core.test.ts', 'src/lib/printful/apparel-stripe-events.test.ts',
  'src/lib/printful/apparel-fulfillment-runtime.test.ts', 'src/lib/purchases.test.ts',
  'src/lib/membership-server.test.ts', 'src/lib/affiliate-server.test.ts',
  'src/lib/refunds.test.ts', 'src/lib/armory-purchases.test.ts'
)
$routes = @('src/app/api/stripe/webhook/platform-dispatch.test.ts',
  'src/app/api/cron/finance-capture/route.test.ts')
$files = @($finance + $payments + $routes + 'src/i18n/i18n.test.ts' | Sort-Object -Unique)
if ($files.Count -ne 28) { throw 'Unexpected aggregate file count' }
npx vitest run @files
$status = @(git status --porcelain=v1 --untracked-files=all)
$paths = @($status | ForEach-Object { if ($_.Length -ge 4) { $_.Substring(3) } } |
  Where-Object { $_ -match '\.(ts|tsx)$' } | Sort-Object -Unique)
if ($paths.Count -ne 31) { throw 'Unexpected lint file count' }
npx eslint --max-warnings=0 @paths
# Run in a background process; do not block the coordinating session:
npx tsc --noEmit
```

Manual repository checks verified seven cron definitions, preservation of the six existing schedules, and disabled deployments for `main`, the foundation branch and this branch. A pattern scan of the 44 changed/new files found no suspect private keys or provider secrets. No browser/manual live payment test was performed: this PR adds server adapters rather than a new interface. The full Vitest suite and production build were not run; unrelated full-suite failures and the existing type-check blockers remain outside this scope. Hosted/provider end-to-end tests, infrastructure restore and production activation are not verified. Corrected fixture failures from development runs are not counted as passing runs.

## Section 47 coverage boundaries

The PR tests processor/source capture for existing memberships, programs and marketplace paths; discounts/taxes are retained only when evidenced, never computed from assumed rules (items 1–2, 8–12). Existing ledger tests exercise balanced posting, precision, immutable entries, reversals, authorization and trial balances (13–14, 16–22). Captured commissions, payout claims and failed/duplicate/reversed provider movements preserve evidence without changing execution or compensation policy (28–30, 35, 39–40). Ownership, missing evidence, partial refunds/disputes and exceptions are tested as capture controls; complete bank/subledger reconciliation is deferred (46, 52–55).

Direct role/API denial, financial permission checks, audited access and immutable evidence cover the applicable parts of 65–66, 70, 73–74 and 94–97. Existing operational payment regressions and absence of new integrations cover applicable parts of 99–100, 103–111. This is a scope mapping, not a claim that every listed requirement is fully delivered. Enrollment/reinstatement and transaction-time affiliate eligibility (3–7, 31–34, 36–38, 41–43) remain the registration/affiliate workstream's responsibility. No automatic posting/mapping approval, liability subledger, bank matching, document vault, full statements, period-close workflow, payment approvals, exports or budget system is delivered here. The foundation's existing periods and journal approval controls are retained.

## Business dependencies and release limits

The owner approved local implementation from the completed design and a draft PR, plus preparation of the production migration/deployment plan. Applying migrations, merging this PR, deployment, provider configuration, activation, hosted reads and historical backfill are not authorized by that request.

CPA/owner/legal decisions remain principal versus agent, gross/net revenue, recognition timing, account/mapping approval, compensation classification/recovery, tax treatment, retention, thresholds, historical completeness and transaction-time affiliate entitlement provenance. Unknown versions, currencies, fees or eligibility do not become invented defaults. Unclassified capture remains distinct from approved recipient allocations and recognized revenue.

The production plan records scoped approval stages and the required scratch-copy procedure excluding held migration 1201. Its final release manifest must use the actual reviewed migration names/hashes and application revision. No statement in that plan is evidence that production was inspected, migrated, deployed or activated.
