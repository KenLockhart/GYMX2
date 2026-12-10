import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPsqlInvocation, parseTap } from './test-finance-local.mjs';
import { buildPsqlInvocation as buildConcurrencyPsqlInvocation, makeEvent } from './finance-concurrency.mjs';

test('accepts a complete numbered TAP plan with executed passing assertions', () => {
  const result = parseTap('1..3\nok 1 - first\nok 2 - second\nok 3 - third\n', 0);

  assert.equal(result.pass, true);
  assert.equal(result.plan, 3);
  assert.equal(result.ok, 3);
  assert.equal(result.notOk, 0);
  assert.equal(result.executed, 3);
  assert.equal(result.skipped, 0);
  assert.equal(result.todo, 0);
});

test('rejects an empty TAP plan', () => {
  const result = parseTap('1..0\n', 0);

  assert.equal(result.pass, false);
  assert.equal(result.executed, 0);
  assert.match(result.issues.join(' '), /no assertions|no assertions/i);
});

test('rejects a fully skipped TAP suite', () => {
  const result = parseTap('1..2\nok 1 - first # SKIP unavailable\nok 2 - second # SKIP unavailable\n', 0);

  assert.equal(result.pass, false);
  assert.equal(result.executed, 0);
  assert.equal(result.skipped, 2);
});

test('rejects a mixed TAP suite when any required assertion is skipped', () => {
  const result = parseTap('1..2\nok 1 - executed\nok 2 - skipped # SKIP unavailable\n', 0);

  assert.equal(result.pass, false);
  assert.equal(result.executed, 1);
  assert.equal(result.skipped, 1);
});

test('rejects a passing TODO assertion', () => {
  const result = parseTap('1..1\nok 1 - unexpected pass # TODO remove expectation\n', 0);

  assert.equal(result.pass, false);
  assert.equal(result.todo, 1);
  assert.equal(result.todoUnexpectedPass, 1);
});

test('rejects a failing TODO assertion', () => {
  const result = parseTap('1..1\nnot ok 1 - expected failure # TODO fix later\n', 0);

  assert.equal(result.pass, false);
  assert.equal(result.todo, 1);
  assert.equal(result.todoExpectedFailure, 1);
});

test('rejects a not-ok assertion even when psql exits successfully', () => {
  const result = parseTap('1..1\nnot ok 1 - failed invariant\n', 0);

  assert.equal(result.pass, false);
  assert.equal(result.notOk, 1);
});

test('rejects truncated TAP output when its plan is incomplete', () => {
  const result = parseTap('1..2\nok 1 - only result\n', 0);

  assert.equal(result.pass, false);
  assert.match(result.issues.join(' '), /truncated or incomplete/i);
});

test('rejects psql ERROR output even with a zero process exit code', () => {
  const result = parseTap('ERROR: an assertion query failed\n1..1\nok 1 - misleading TAP\n', 0);

  assert.equal(result.pass, false);
  assert.equal(result.errors, true);
});

test('rejects psql client errors without a PostgreSQL line number', () => {
  const result = parseTap('psql: error: connection failed\n1..1\nok 1 - misleading TAP\n', 0);

  assert.equal(result.pass, false);
  assert.equal(result.errors, true);
});

test('rejects TAP bailout, out-of-order assertions, and nonzero psql exit', () => {
  const bailout = parseTap('Bail out! setup failed\n', 0);
  const numbering = parseTap('1..2\nok 2 - second\nok 1 - first\n', 0);
  const exit = parseTap('1..1\nok 1 - assertion\n', 1);

  assert.equal(bailout.pass, false);
  assert.equal(numbering.pass, false);
  assert.equal(exit.pass, false);
});

test('pins Docker and psql to local endpoints despite simulated connection overrides', () => {
  const simulatedInheritedContainerEnv = {
    PGHOST: 'tcp://192.0.2.10',
    PGHOSTADDR: '192.0.2.10',
    PGPORT: '6543',
    PGDATABASE: 'hosted_finance',
    PGUSER: 'remote_user',
    PGOPTIONS: '-c search_path=hosted',
    PGSERVICE: 'hosted-service',
    PGSERVICEFILE: 'remote-service.conf',
    PGAPPNAME: 'remote-application',
    PGGSSENCMODE: 'require',
    PGSSLMODE: 'verify-full',
    PGSSLROOTCERT: 'remote-ca.pem',
  };
  const invocation = buildPsqlInvocation('gxfin_core_20261210_12345678', 'gf_runner_12345678', ['-f', '-']);
  const concurrencyInvocation = buildConcurrencyPsqlInvocation('gxfin_conc_20261210_12345678', 'gfc_runner_12345678');

  for (const [generated, expectedDatabase] of [
    [invocation, 'gxfin_core_20261210_12345678'],
    [concurrencyInvocation, 'gxfin_conc_20261210_12345678'],
  ]) {
    const args = generated.args;
    const rendered = args.join(' ');
    const psqlIndex = args.indexOf('psql');
    const envIndex = args.indexOf('env');
    const removedVariables = new Set();

    for (let index = envIndex + 1; index < psqlIndex; index += 1) {
      if (args[index] === '-u') {
        removedVariables.add(args[index + 1]);
        index += 1;
      } else {
        assert.match(args[index], /^PGAPPNAME=[a-z][a-z0-9_]{0,62}$/);
      }
    }

    const effectiveInheritedEnv = Object.fromEntries(
      Object.entries(simulatedInheritedContainerEnv).filter(([name]) => !removedVariables.has(name)),
    );

    assert.equal(generated.command, 'docker');
    assert.equal(args[0], '--host');
    assert.equal(args[1], 'npipe:////./pipe/dockerDesktopLinuxEngine');
    assert.equal(args[args.indexOf('-h') + 1], '/var/run/postgresql');
    assert.equal(args[args.indexOf('-p') + 1], '5432');
    assert.equal(args[args.indexOf('-d') + 1], expectedDatabase);
    assert.match(args[psqlIndex - 1], /^PGAPPNAME=/);
    assert.deepEqual(effectiveInheritedEnv, {});
    assert.equal(rendered.includes('192.0.2.10'), false);
    assert.equal(rendered.includes('hosted-service'), false);
    assert.equal(rendered.includes('remote_user'), false);
  }
});

test('rejects unsafe database and application names when building psql commands', () => {
  assert.throws(() => buildPsqlInvocation('hosted; DROP DATABASE postgres', 'gf_runner'), /Invalid database name/);
  assert.throws(() => buildPsqlInvocation('postgres', 'worker with spaces'), /Invalid application name/);
});

test('builds synthetic event payloads with decimal-string money and positive allocations', () => {
  const event = makeEvent({ runSuffix: 'unit' }, {
    eventKey: 'unit:event',
    recordId: 'unit-record',
    gross: 12_345,
    allocated: 12_345,
  });

  assert.equal(event.transaction.gross_amount_minor, '12345');
  assert.equal(typeof event.transaction.gross_amount_minor, 'string');
  assert.equal(event.allocations.length, 1);
  assert.equal(event.allocations[0].amount_minor, '12345');
  assert.equal(typeof event.allocations[0].amount_minor, 'string');
  assert.ok(event.allocations.every(allocation => BigInt(allocation.amount_minor) > 0n));
});
