#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS_DIR = path.join(REPO_ROOT, 'supabase', 'migrations');
const TESTS_DIR = path.join(REPO_ROOT, 'supabase', 'tests');
const CONTAINER = 'supabase_db_GYMX2';
const TEMPLATE_DATABASE = 'gymx2_main_fresh_regress_20261206';
// Pin every Docker command to the locally verified Docker Desktop named pipe.
const DOCKER_HOST = 'npipe:////./pipe/dockerDesktopLinuxEngine';
const MIGRATION_CUTOFF = '20261206010000';
const HELD_MIGRATION = '20261205120100_affiliate_commission_insert_contraction.sql';
const DEFAULT_SUITES = ['finance_core_test.sql', 'finance_ledger_test.sql'];
const MAX_CAPTURE_BYTES = 16 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 120_000;
const PG_CONNECTION_ENV_UNSET = [
  'PGHOST', 'PGHOSTADDR', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGPASSFILE',
  'PGSERVICE', 'PGSERVICEFILE', 'PGOPTIONS', 'PGAPPNAME', 'PGCLIENTENCODING', 'PGGSSENCMODE',
  'PGKRBSRVNAME', 'PGREQUIRESSL', 'PGSSLMODE', 'PGSSLCOMPRESSION', 'PGSSLMINPROTOCOLVERSION',
  'PGSSLNEGOTIATION', 'PGSSLROOTCERT', 'PGSSLCERT', 'PGSSLKEY', 'PGSSLCRL', 'PGSSLCRLDIR',
  'PGSSLKEYLOGFILE', 'PGSSLCERTMODE', 'PGCHANNELBINDING', 'PGTARGETSESSIONATTRS', 'PGCONNECT_TIMEOUT',
];

function parseSuites(args) {
  if (args.length === 0) return DEFAULT_SUITES;

  const suites = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] !== '--suite' || !args[index + 1]) {
      throw new Error('Usage: node scripts/test-finance-local.mjs [--suite suite_test.sql ...]');
    }

    const name = args[index + 1];
    if (name.length > 100 || !/^[a-z0-9][a-z0-9_-]*_test\.sql$/i.test(name) || path.basename(name) !== name) {
      throw new Error(`Invalid suite filename: ${name}`);
    }
    suites.push(name);
    index += 1;
  }

  if (suites.length === 0) throw new Error('At least one --suite is required when selecting suites.');
  return suites;
}

function appendToLog(stream, label, chunk, onError) {
  if (stream.errored) {
    onError?.(stream.errored);
    return;
  }
  if (stream.destroyed) return;
  try {
    stream.write(`[${label}] `);
    stream.write(chunk);
    if (!chunk.toString('utf8').endsWith('\n')) stream.write('\n');
  } catch (error) {
    onError?.(error);
  }
}

function runProcess(command, args, options = {}) {
  const {
    cwd = REPO_ROOT,
    input,
    logPath,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    env = process.env,
  } = options;

  return new Promise(resolve => {
    const log = createWriteStream(logPath, { flags: 'a' });
    const child = spawn(command, args, {
      cwd,
      shell: false,
      windowsHide: true,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let capturedBytes = 0;
    let captureTruncated = false;
    let spawnError;
    let stdinError;
    let outputError;
    let logError;
    let timedOut = false;
    let childClosed = false;
    let settled = false;
    let processExitCode;
    let processSignal;

    const finish = (code = processExitCode, signal = processSignal) => {
      if (settled || !childClosed || (!logError && !log.closed && !log.writableFinished)) return;
      settled = true;
      resolve({
        code: code ?? (spawnError ? 127 : 1),
        signal,
        stdout,
        stderr,
        captureTruncated,
        timedOut,
        spawnError: spawnError?.message,
        stdinError: stdinError?.message,
        outputError: outputError?.message,
        logError: logError?.message,
      });
    };

    const capture = (target, label, chunk) => {
      appendToLog(log, label, chunk, error => { logError ??= error; });
      const remaining = MAX_CAPTURE_BYTES - capturedBytes;
      if (remaining > 0) {
        const kept = chunk.subarray(0, remaining).toString('utf8');
        if (target === 'stdout') stdout += kept;
        else stderr += kept;
        capturedBytes += Math.min(chunk.byteLength, remaining);
      }
      if (chunk.byteLength > remaining) captureTruncated = true;
    };

    child.stdout.on('data', chunk => capture('stdout', 'stdout', chunk));
    child.stderr.on('data', chunk => capture('stderr', 'stderr', chunk));
    child.stdout.on('error', error => { outputError ??= error; child.kill(); });
    child.stderr.on('error', error => { outputError ??= error; child.kill(); });
    child.on('error', error => { spawnError = error; });
    child.on('close', (code, signal) => {
      childClosed = true;
      processExitCode = code;
      processSignal = signal;
      clearTimeout(timer);
      log.end();
      finish(code, signal);
    });
    child.stdin.on('error', error => { stdinError = error; });
    log.on('error', error => { logError = error; finish(); });
    log.on('finish', () => finish());
    log.on('close', () => finish());

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    timer.unref();

    try {
      if (input === undefined) child.stdin.end();
      else child.stdin.end(input);
    } catch (error) {
      stdinError = error;
    }
  });
}

function dockerEnvironment() {
  const env = { ...process.env };
  delete env.DOCKER_CONTEXT;
  delete env.DOCKER_HOST;
  delete env.DOCKER_TLS_VERIFY;
  delete env.DOCKER_CERT_PATH;
  return env;
}

function runDocker(args, options = {}) {
  return runProcess('docker', ['--host', DOCKER_HOST, ...args], { ...options, env: dockerEnvironment() });
}

export function buildPsqlInvocation(database, applicationName, extraArgs = []) {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(database)) throw new Error('Invalid database name for psql invocation.');
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(applicationName)) throw new Error('Invalid application name for psql invocation.');
  if (!Array.isArray(extraArgs) || extraArgs.some(argument => typeof argument !== 'string')) {
    throw new Error('Invalid extra psql arguments.');
  }

  return {
    command: 'docker',
    args: [
      '--host', DOCKER_HOST,
      'exec', '-i', CONTAINER,
      'env', ...PG_CONNECTION_ENV_UNSET.flatMap(variable => ['-u', variable]),
      `PGAPPNAME=${applicationName}`,
      'psql', '-h', '/var/run/postgresql', '-p', '5432', '-X', '-A', '-t', '-q', '-w', '-v', 'ON_ERROR_STOP=1',
      '-U', 'postgres', '-d', database,
      ...extraArgs,
    ],
  };
}

async function runPsql(logPath, database, applicationName, sql, options = {}) {
  const invocation = buildPsqlInvocation(database, applicationName, options.extraArgs);
  return runProcess(invocation.command, invocation.args, {
    input: sql,
    logPath,
    timeoutMs: options.timeoutMs,
    env: dockerEnvironment(),
  });
}

function requireSuccess(result, label) {
  if (result.code !== 0 || result.timedOut || result.spawnError || result.stdinError || result.outputError || result.logError || result.captureTruncated) {
    const reason = result.timedOut
      ? 'timed out'
      : result.stdinError
        ? 'stdin failed while sending SQL'
        : result.outputError
          ? 'child output stream failed'
          : result.logError
            ? 'could not preserve the command log'
            : result.captureTruncated
              ? 'captured output exceeded the safety limit'
              : `exited with status ${result.code}`;
    throw new Error(`${label} ${reason}; see its preserved log.`);
  }
}

function hasPsqlError(output) {
  return /(?:^|\n)(?:psql:[^\n]*?\b(?:error|fatal):|\b(?:ERROR|FATAL):)/i.test(output);
}

function quoteIdentifier(identifier) {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(identifier)) {
    throw new Error('Refusing an unsafe generated database identifier.');
  }
  return `"${identifier}"`;
}

function newDatabaseName(suite, runId) {
  const slug = suite.replace(/_test\.sql$/i, '').replace(/[^a-z0-9_]/gi, '_').toLowerCase().slice(0, 18);
  const name = `gxfin_${slug}_${runId}`;
  if (name.length > 63) throw new Error('Generated database name exceeds PostgreSQL identifier length.');
  return name;
}

async function discoverMigrations() {
  const names = await readdir(MIGRATIONS_DIR);
  return names
    .filter(name => name !== HELD_MIGRATION && /^\d{14}_.+\.sql$/i.test(name) && name.slice(0, 14) >= MIGRATION_CUTOFF)
    .sort((a, b) => a.localeCompare(b, 'en'));
}

export function parseTap(output, expectedExitCode = 0) {
  const lines = output.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const plans = [];
  const assertions = [];
  const bailouts = [];

  for (const line of lines) {
    const plan = line.match(/^1\.\.(\d+)$/);
    if (plan) plans.push(Number(plan[1]));
    else if (/^Bail out!/i.test(line)) bailouts.push(line);
    else {
      const assertion = line.match(/^(not\s+)?ok(?:\s+(\d+))?(?:\s+(.*))?$/i);
      if (assertion) {
        const directive = assertion[3]?.match(/(?:^|\s)#\s*(SKIP|TODO)\b/i)?.[1]?.toUpperCase() ?? null;
        assertions.push({ ok: !assertion[1], number: assertion[2] ? Number(assertion[2]) : null, directive, line });
      }
    }
  }

  const plan = plans.length === 1 ? plans[0] : null;
  const ok = assertions.filter(assertion => assertion.ok).length;
  const notOk = assertions.length - ok;
  const executed = assertions.filter(assertion => assertion.directive === null).length;
  const skipped = assertions.filter(assertion => assertion.directive === 'SKIP').length;
  const todoAssertions = assertions.filter(assertion => assertion.directive === 'TODO');
  const todo = todoAssertions.length;
  const todoExpectedFailure = todoAssertions.filter(assertion => !assertion.ok).length;
  const todoUnexpectedPass = todoAssertions.filter(assertion => assertion.ok).length;
  const sequential = assertions.every((assertion, index) => assertion.number === index + 1);
  const errors = hasPsqlError(output);
  const issues = [];

  if (plans.length !== 1) issues.push(`expected exactly one TAP plan, found ${plans.length}`);
  if (plan === 0) issues.push('TAP plan contains no assertions');
  if (plan !== null && assertions.length !== plan) issues.push(`TAP output was truncated or incomplete: plan ${plan}, assertions ${assertions.length}`);
  if (!sequential) issues.push('TAP assertion numbers are missing, duplicated, or out of order');
  if (notOk !== 0) issues.push(`${notOk} TAP assertion(s) failed`);
  if (executed === 0) issues.push('TAP suite executed no assertions');
  if (skipped !== 0) issues.push(`${skipped} TAP assertion(s) were skipped`);
  if (todo !== 0) issues.push(`${todo} TAP assertion(s) were marked TODO (${todoExpectedFailure} expected failure, ${todoUnexpectedPass} unexpected pass)`);
  if (bailouts.length > 0) issues.push(`TAP bailout: ${bailouts.join(' | ')}`);
  if (errors) issues.push('psql emitted an ERROR or FATAL');
  if (expectedExitCode !== 0) issues.push(`psql exited with status ${expectedExitCode}`);

  return { pass: issues.length === 0, plan, ok, notOk, executed, skipped, todo, todoExpectedFailure, todoUnexpectedPass, bailouts, errors, issues };
}

async function run() {
  const selectedSuites = parseSuites(process.argv.slice(2));
  const runId = `${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}_${randomBytes(4).toString('hex')}`;
  const logsDir = await mkdtemp(path.join(tmpdir(), `gymx2-finance-local-${runId}-`));
  const reportPath = path.join(logsDir, 'report.json');
  const report = {
    runId,
    startedAt: new Date().toISOString(),
    container: CONTAINER,
    templateDatabase: TEMPLATE_DATABASE,
    migrationCutoff: MIGRATION_CUTOFF,
    logsDir,
    reportPath,
    suites: [],
    success: false,
  };

  const recordFailure = message => { report.failures ??= []; report.failures.push(message); };
  const preflightLog = path.join(logsDir, 'preflight.log');
  let migrations = [];

  try {
    const container = await runDocker(['inspect', '--format', '{{if .State.Running}}true{{else}}false{{end}}', CONTAINER], { logPath: preflightLog, timeoutMs: 15_000 });
    requireSuccess(container, `Required container ${CONTAINER} inspection`);
    if (container.stdout.trim() !== 'true') throw new Error(`Required container ${CONTAINER} is not running.`);

    const templateCheck = await runPsql(preflightLog, 'postgres', `gf_preflight_${runId.slice(-8)}`,
      `SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = '${TEMPLATE_DATABASE}');\n`, { timeoutMs: 15_000 });
    requireSuccess(templateCheck, 'Approved template database check');
    if (templateCheck.stdout.trim() !== 't') throw new Error('The approved template database is not present in the fixed local container.');

    migrations = await discoverMigrations();
    if (migrations.length === 0) throw new Error(`No migrations at or after ${MIGRATION_CUTOFF} were found.`);

    for (const suite of selectedSuites) {
      const suitePath = path.join(TESTS_DIR, suite);
      const suiteSql = await readFile(suitePath, 'utf8');
      const suiteRunId = `${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}_${randomBytes(4).toString('hex')}`;
      const database = newDatabaseName(suite, suiteRunId);
      const appPrefix = `gf_${suiteRunId.slice(-8)}`;
      const entry = {
        suite,
        database,
        migrations: [],
        logs: {},
        pass: false,
      };
      report.suites.push(entry);
      let databaseOwned = false;

      try {
        const createLog = path.join(logsDir, `${suite.replace(/\.sql$/i, '')}-create.log`);
        entry.logs.create = createLog;
        const create = await runPsql(createLog, 'postgres', `${appPrefix}_create`,
          `CREATE DATABASE ${quoteIdentifier(database)} WITH TEMPLATE ${quoteIdentifier(TEMPLATE_DATABASE)};\n`, { timeoutMs: 60_000 });
        requireSuccess(create, `Fresh clone creation for ${suite}`);
        if (hasPsqlError(create.stdout + create.stderr)) throw new Error(`Clone creation emitted a psql error for ${suite}.`);
        databaseOwned = true;

        const identityLog = path.join(logsDir, `${suite.replace(/\.sql$/i, '')}-identity.log`);
        entry.logs.identity = identityLog;
        const identity = await runPsql(identityLog, database, `${appPrefix}_identity`,
          `SELECT current_database() = '${database}';\n`, { timeoutMs: 15_000 });
        requireSuccess(identity, `Fresh clone identity check for ${suite}`);
        if (identity.stdout.trim() !== 't') throw new Error(`Fresh clone identity check failed for ${suite}.`);

        for (const migration of migrations) {
          const logPath = path.join(logsDir, `${suite.replace(/\.sql$/i, '')}-migration-${migration}.log`);
          entry.logs[migration] = logPath;
          const sql = await readFile(path.join(MIGRATIONS_DIR, migration), 'utf8');
          const result = await runPsql(logPath, database, `${appPrefix}_mig`, sql, { timeoutMs: 180_000, extraArgs: ['-f', '-'] });
          if (result.code !== 0 || result.timedOut || result.spawnError || result.stdinError || result.outputError || result.logError || result.captureTruncated || hasPsqlError(result.stdout + result.stderr)) {
            throw new Error(`Migration ${migration} failed for ${suite}; see its preserved log.`);
          }
          entry.migrations.push(migration);
        }

        const tapLog = path.join(logsDir, `${suite.replace(/\.sql$/i, '')}-tap.log`);
        entry.logs.tap = tapLog;
        const tap = await runPsql(tapLog, database, `${appPrefix}_tap`, suiteSql, { timeoutMs: 180_000, extraArgs: ['-f', '-'] });
        const parsed = parseTap(tap.stdout + tap.stderr, tap.code);
        entry.tap = parsed;
        if (tap.captureTruncated) {
          parsed.pass = false;
          parsed.issues.push('captured TAP output exceeded the safety limit');
        }
        if (tap.timedOut) {
          parsed.pass = false;
          parsed.issues.push('pgTAP suite timed out');
        }
        if (tap.stdinError || tap.outputError || tap.logError) {
          parsed.pass = false;
          parsed.issues.push('stdin, output, or log stream failed during pgTAP execution');
        }
        entry.pass = parsed.pass;
        if (!entry.pass) recordFailure(`${suite} failed; see ${tapLog}`);
      } catch (error) {
        entry.error = error.message;
        recordFailure(`${suite}: ${error.message}`);
      } finally {
        if (databaseOwned) {
          const cleanupLog = path.join(logsDir, `${suite.replace(/\.sql$/i, '')}-cleanup.log`);
          entry.logs.cleanup = cleanupLog;
          try {
            const terminateSql = `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${database}' AND pid <> pg_backend_pid();\n`;
            const terminate = await runPsql(cleanupLog, 'postgres', `${appPrefix}_clean`, terminateSql, { timeoutMs: 15_000 });
            requireSuccess(terminate, `Owned clone session termination for ${suite}`);

            let sessionCount = 1;
            const deadline = Date.now() + 10_000;
            while (sessionCount !== 0 && Date.now() < deadline) {
              const probe = await runPsql(cleanupLog, 'postgres', `${appPrefix}_clean`,
                `SELECT count(*) FROM pg_stat_activity WHERE datname = '${database}';\n`, { timeoutMs: 10_000 });
              requireSuccess(probe, `Owned clone session check for ${suite}`);
              sessionCount = Number(probe.stdout.trim());
              if (!Number.isFinite(sessionCount)) throw new Error(`Could not verify sessions for owned clone ${database}.`);
              if (sessionCount !== 0) await new Promise(resolve => setTimeout(resolve, 100));
            }
            if (sessionCount !== 0) throw new Error(`Sessions remained connected to owned clone ${database}; clone was retained.`);

            const drop = await runPsql(cleanupLog, 'postgres', `${appPrefix}_clean`,
              `DROP DATABASE ${quoteIdentifier(database)};\n`, { timeoutMs: 30_000 });
            requireSuccess(drop, `Owned clone cleanup for ${suite}`);
            const verify = await runPsql(cleanupLog, 'postgres', `${appPrefix}_clean`,
              `SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = '${database}');\n`, { timeoutMs: 10_000 });
            requireSuccess(verify, `Owned clone removal verification for ${suite}`);
            if (verify.stdout.trim() !== 'f') throw new Error(`Owned clone ${database} still exists after cleanup.`);
            entry.cleanedUp = true;
          } catch (error) {
            entry.cleanupError = error.message;
            recordFailure(`${suite} cleanup: ${error.message}`);
          }
        }
      }
    }
  } catch (error) {
    recordFailure(error.message);
  }

  report.migrations = migrations;
  report.finishedAt = new Date().toISOString();
  report.success = report.failures === undefined && report.suites.length === selectedSuites.length && report.suites.every(suite => suite.pass && suite.cleanedUp);
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.success) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().catch(error => {
    process.stderr.write(`Finance local test runner failed: ${error.message}\n`);
    process.exitCode = 1;
  });
}
