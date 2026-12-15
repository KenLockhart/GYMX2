import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  assessFixtureReadiness,
  assessCoreRpcReadiness,
  buildPsqlInvocation,
  buildCaptureResult,
  buildRefundWatchFixture,
  buildRefundWatchRetryFixture,
  buildV2MovementEvent,
  buildWebhookDescriptor,
  parseTap,
  quoteIdentifier,
  REQUIRED_CHECKS,
  selectMigrations,
  sqlLiteral,
  validateReceiptCompletionRows,
} from './finance-capture-concurrency.mjs';

test('psql invocation is hard-pinned to the local Docker socket and clears PG redirects', () => {
  const { command, args } = buildPsqlInvocation('gxcap_conc_test', 'gfc_test_app');
  assert.equal(command, 'docker');
  assert.deepEqual(args.slice(0, 4), ['--host', 'npipe:////./pipe/dockerDesktopLinuxEngine', 'exec', '-i']);
  assert.ok(args.includes('supabase_db_GYMX2'));
  assert.ok(args.includes('-h'));
  assert.ok(args.includes('/var/run/postgresql'));
  assert.ok(args.includes('-u'));
  assert.ok(args.includes('PGHOST'));
  assert.ok(args.includes('PGPASSWORD'));
  assert.ok(args.includes('PGSERVICE'));
  assert.ok(!args.some(arg => /^(?:postgres(?:ql)?:\/\/|https?:\/\/)/i.test(arg)));
});

test('psql invocation rejects caller-selected files and unsafe identifiers', () => {
  assert.throws(() => buildPsqlInvocation('postgres', 'gfc_test', ['-c', 'select 1']), /Invalid extra psql/);
  assert.throws(() => buildPsqlInvocation('not a db', 'gfc_test'), /Invalid database/);
  assert.throws(() => buildPsqlInvocation('gxcap_conc_test', 'bad app'), /Invalid application/);
  assert.throws(() => quoteIdentifier('template; DROP DATABASE postgres'), /unsafe/);
});

test('generated SQL quoting escapes values and rejects NUL', () => {
  assert.equal(quoteIdentifier('gxcap_conc_123'), '"gxcap_conc_123"');
  assert.equal(sqlLiteral("O'Reilly"), "'O''Reilly'");
  assert.throws(() => sqlLiteral('bad\0value'), /NUL-free/);
});

test('migration inventory is complete after cutoff and explicitly excludes held migration', () => {
  const files = [
    '20261205120100_affiliate_commission_insert_contraction.sql',
    '20261206010000_first_forward.sql',
    '20261220000000_finance_capture_v2.sql',
    '20261220010000_finance_capture_core.sql',
    '20261220020000_finance_capture_sources.sql',
    'README.md',
    'not-a-migration.sql',
  ];
  assert.deepEqual(selectMigrations(files), [
    '20261206010000_first_forward.sql',
    '20261220000000_finance_capture_v2.sql',
    '20261220010000_finance_capture_core.sql',
    '20261220020000_finance_capture_sources.sql',
  ]);
  assert.ok(!selectMigrations([...files, '20261205120100_affiliate_commission_insert_contraction.sql'])
    .includes('20261205120100_affiliate_commission_insert_contraction.sql'));
  assert.throws(() => selectMigrations(['20261220010000_one.sql', '20261220010000_two.sql']), /duplicate version/);
});

test('clone preflight requires the complete migration stack and V2 plus legacy regression suites', () => {
  const migrationFiles = [
    '20261206010000_first_forward.sql',
    '20261220000000_finance_capture_v2.sql',
    '20261220010000_finance_capture_core.sql',
    '20261220020000_finance_capture_sources.sql',
  ];
  const partial = assessFixtureReadiness(migrationFiles, ['finance_capture_v2_test.sql', 'finance_core_test.sql']);
  assert.equal(partial.ready, false);
  assert.deepEqual(partial.missingMigrations, []);
  assert.deepEqual(partial.missingSuites, ['finance_ledger_test.sql']);

  const ready = assessFixtureReadiness(migrationFiles, [
    'finance_capture_v2_test.sql', 'finance_core_test.sql', 'finance_ledger_test.sql',
  ]);
  assert.equal(ready.ready, true);
  assert.deepEqual(ready.missingMigrations, []);
  assert.deepEqual(ready.missingSuites, []);
  const missingV2 = assessFixtureReadiness(
    migrationFiles.filter(file => file !== '20261220000000_finance_capture_v2.sql'),
    ['finance_capture_v2_test.sql', 'finance_core_test.sql', 'finance_ledger_test.sql'],
  );
  assert.equal(missingV2.ready, false);
  assert.deepEqual(missingV2.missingMigrations, ['20261220000000_finance_capture_v2.sql']);
});

test('core RPC readiness refuses an unfinished receipt or human-read surface', () => {
  const incomplete = assessCoreRpcReadiness('CREATE FUNCTION public.finance_capture_begin_webhook(p_event jsonb,p_digest text) RETURNS jsonb;');
  assert.equal(incomplete.ready, false);
  assert.ok(incomplete.missingFunctions.includes('finance_capture_finish_webhook'));
  assert.ok(incomplete.missingFunctions.includes('finance_capture_claim_receipt_completions'));
  assert.ok(incomplete.missingFunctions.includes('finance_get_capture_detail'));

  const completeSql = [
    'finance_capture_get_configuration', 'finance_capture_note_domain_result',
    'finance_capture_begin_webhook', 'finance_capture_claim_jobs', 'finance_capture_renew',
    'finance_capture_fail', 'finance_capture_materialize', 'finance_capture_claim_receipt_completions',
    'finance_capture_finish_webhook',
    'finance_get_capture_detail', 'finance_list_capture_attention',
  ].map(name => `CREATE FUNCTION public.${name}(p_fixture integer) RETURNS jsonb;`).join('\n');
  assert.deepEqual(assessCoreRpcReadiness(completeSql), { ready: true, missingFunctions: [] });
});

test('receipt completion claim rows enforce the exact DTO and persisted outcome enums', () => {
  const row = {
    receipt_id: '11111111-1111-4111-8111-111111111111',
    job_id: '22222222-2222-4222-8222-222222222222',
    lease_token: '33333333-3333-4333-8333-333333333333',
    lease_generation: 2,
    domain_outcome: 'completed',
    finance_outcome: 'no_movement',
  };
  assert.deepEqual(validateReceiptCompletionRows([row]), [row]);
  assert.deepEqual(validateReceiptCompletionRows([]), []);
  assert.throws(() => validateReceiptCompletionRows({}), /JSON array/);
  assert.throws(() => validateReceiptCompletionRows([{ ...row, extra: true }]), /exact pinned DTO/);
  assert.throws(() => validateReceiptCompletionRows([{ ...row, lease_generation: '2' }]), /lease_generation/);
  assert.throws(() => validateReceiptCompletionRows([{ ...row, domain_outcome: 'retryable_failure' }]), /persisted outcome/);
  assert.throws(() => validateReceiptCompletionRows([{ ...row, finance_outcome: 'pending' }]), /persisted outcome/);
});

test('fixture builders match the pinned V2 materialize envelope and signed component contract', () => {
  const descriptor = buildWebhookDescriptor('abc123', {
    eventType: 'application_fee.created', objectId: 'fee_abc123', objectKind: 'application_fee',
    accountId: 'acct_payerabc123',
  });
  assert.deepEqual(Object.keys(descriptor).sort(), ['account_id', 'application_fee_id', 'created', 'id', 'livemode', 'object_id', 'object_kind', 'type']);
  assert.equal(descriptor.id, 'evt_abc123');
  assert.equal(descriptor.account_id, 'acct_payerabc123');
  assert.match(descriptor.account_id, /^acct_[A-Za-z0-9]{1,120}$/);
  assert.equal(descriptor.application_fee_id, null);

  const refundDescriptor = buildWebhookDescriptor('refund123', {
    eventType: 'application_fee.refund.updated', objectId: 'fr_refund123',
    objectKind: 'application_fee_refund', applicationFeeId: 'fee_abc123',
  });
  assert.equal(refundDescriptor.application_fee_id, 'fee_abc123');

  const event = buildV2MovementEvent({
    recordId: 'bt_abc123', eventType: 'processor.refund_disbursed',
    principalMinor: -250, feeMinor: -5, netMinor: -245,
  });
  assert.equal(event.schema_version, 2);
  assert.equal(event.transaction.processing_fee_minor, null);
  assert.equal(event.transaction.fee_basis, 'componentized');
  assert.deepEqual(event.processor_components.map(item => [item.kind, item.amount_minor]), [
    ['principal', '-250'], ['fee', '-5'], ['net', '-245'],
  ]);
  assert.equal(event.allocations[0].allocation_type, 'other');
  assert.equal(event.allocations[0].amount_minor, '250');

  const result = buildCaptureResult({ outcome: 'ingested', events: [event] });
  assert.deepEqual(Object.keys(result).sort(), ['events', 'followups', 'links', 'observations', 'outcome', 'proof', 'safe_code']);
  assert.deepEqual(result.proof, {
    event_count: 1, observation_count: 0, link_count: 0, followup_count: 0, collection_complete: true,
  });
});

test('refund no-movement fixture matches C lifecycle proof and stable future-watch identity', () => {
  const descriptor = buildWebhookDescriptor('refundproof', {
    eventType: 'refund.updated', objectId: 're_proof123', objectKind: 'refund',
  });
  const first = buildRefundWatchFixture(descriptor);
  const second = buildRefundWatchFixture(descriptor);
  const expectedFollowupId = `watch_${createHash('sha256')
    .update('acct_finance_capture_harness|test|refund_movement_watch|refund|re_proof123')
    .digest('hex').slice(0, 40)}`;
  const expectedProofKeys = [
    'collection_count', 'collection_kind', 'movement_ids', 'movement_ids_digest',
    'movement_ids_truncated', 'observed_at', 'provider_object_id', 'provider_object_kind', 'provider_status',
  ];

  assert.equal(first.followupId, expectedFollowupId);
  assert.equal(second.followupId, first.followupId);
  assert.equal(first.observation.kind, 'refund_lifecycle');
  assert.equal(first.observation.object_kind, 'refund');
  assert.equal(first.observation.object_id, 're_proof123');
  assert.equal(first.observation.status, 'pending');
  assert.deepEqual(Object.keys(first.observation.proof).sort(), expectedProofKeys);
  assert.deepEqual(Object.keys(first.followup.proof).sort(), expectedProofKeys);
  assert.deepEqual(first.followup.proof, first.observation.proof);
  assert.equal(first.observation.proof.collection_kind, 'refund_balance_transaction');
  assert.equal(first.observation.proof.collection_count, 0);
  assert.deepEqual(first.observation.proof.movement_ids, []);
  assert.equal(first.observation.proof.movement_ids_digest, createHash('sha256').update('').digest('hex'));
  assert.equal(first.observation.proof.movement_ids_truncated, false);
  assert.equal(first.followup.kind, 'refund_movement_watch');
  assert.equal(first.followup.operation_id, 're_proof123');
  assert.equal(first.followup.terminal, false);
  assert.equal(first.followup.collection_complete, true);
});

test('empty future-watch retry uses a fresh immutable observation and matching C proof', () => {
  const descriptor = buildWebhookDescriptor('watchretry', {
    eventType: 'refund.updated', objectId: 're_retry123', objectKind: 'refund',
  });
  const parent = buildRefundWatchFixture(descriptor);
  const retry = buildRefundWatchRetryFixture(descriptor, parent.followup);

  assert.equal(retry.observation.kind, 'refund_lifecycle');
  assert.equal(retry.observation.object_id, parent.observation.object_id);
  assert.notEqual(retry.observation.occurred_at, parent.observation.occurred_at);
  assert.notEqual(retry.observation.proof.observed_at, parent.observation.proof.observed_at);
  assert.deepEqual(retry.observation.proof, retry.followup.proof);
  assert.equal(retry.observation.proof.collection_count, 0);
  assert.deepEqual(retry.observation.proof.movement_ids, []);
  assert.equal(retry.observation.proof.movement_ids_digest, createHash('sha256').update('').digest('hex'));
  assert.equal(retry.followup.followup_id, parent.followup.followup_id);
  assert.equal(retry.followup.next_attempt_at, '2035-01-02T00:00:00Z');
});

test('pgTAP evidence requires a complete plan with no failures, skips, TODOs, or SQL errors', () => {
  const good = parseTap('1..3\nok 1 - first\nok 2 - second\nok 3 - third\n', 0);
  assert.equal(good.pass, true);
  assert.deepEqual({ plan: good.plan, ok: good.ok, notOk: good.notOk, executed: good.executed, skipped: good.skipped, todo: good.todo },
    { plan: 3, ok: 3, notOk: 0, executed: 3, skipped: 0, todo: 0 });

  const incomplete = parseTap('1..3\nok 1 - first\nok 3 - third\n', 0);
  assert.equal(incomplete.pass, false);
  assert.ok(incomplete.issues.some(issue => issue.includes('incomplete')));
  assert.ok(incomplete.issues.some(issue => issue.includes('out of order')));
});

test('pgTAP evidence rejects SQL errors, skip/TODO, bailout, truncation, and nonzero psql exit', () => {
  for (const [output, code, truncated] of [
    ['1..1\nnot ok 1 - failure\n', 0, false],
    ['1..1\nok 1 - skipped # SKIP unavailable\n', 0, false],
    ['1..1\nok 1 - expected failure # TODO later\n', 0, false],
    ['1..0\nBail out! stopped\n', 0, false],
    ['1..1\nok 1 - passed\nERROR: synthetic SQL failure\n', 0, false],
    ['1..1\nok 1 - passed\n', 1, false],
    ['1..1\nok 1 - passed\n', 0, true],
  ]) assert.equal(parseTap(output, code, truncated).pass, false);
});

test('required local protocol checks cover fences, commit recovery, future watches, and movement cutover', () => {
  assert.equal(new Set(REQUIRED_CHECKS).size, REQUIRED_CHECKS.length);
  assert.ok(REQUIRED_CHECKS.some(name => name.includes('one claim')));
  assert.ok(REQUIRED_CHECKS.some(name => name.includes('duplicate begin races safely with job heartbeat and materialization')));
  assert.ok(REQUIRED_CHECKS.some(name => name.includes('stale renew, materialize, and fail')));
  assert.ok(REQUIRED_CHECKS.some(name => name.includes('deferred commit failure')));
  assert.ok(REQUIRED_CHECKS.some(name => name.includes('cron claims an expired pre-ack receipt')));
  assert.ok(REQUIRED_CHECKS.some(name => name.includes('without rerunning domain work')));
  assert.ok(REQUIRED_CHECKS.some(name => name.includes('durable future watch')));
  assert.ok(REQUIRED_CHECKS.some(name => name.includes('commission and refund-void')));
  assert.ok(REQUIRED_CHECKS.some(name => name.includes('reschedules after the first complete empty')));
  assert.ok(REQUIRED_CHECKS.some(name => name.includes('same-refund webhook and future-watch materializers')));
  assert.ok(REQUIRED_CHECKS.some(name => name.includes('movement occurrence time rather than event batch time')));
  assert.ok(REQUIRED_CHECKS.some(name => name.includes('cash movement roots')));
  assert.ok(REQUIRED_CHECKS.some(name => name.includes('multiple partial refunds')));
});

test('every required integration check is attached exactly once to the local runner', () => {
  const source = readFileSync(new URL('./finance-capture-concurrency.mjs', import.meta.url), 'utf8');
  for (const name of REQUIRED_CHECKS) {
    const call = `recordCheck(report, '${name}'`;
    assert.equal(source.split(call).length - 1, 1, `missing or duplicated runner entry: ${name}`);
  }
});
