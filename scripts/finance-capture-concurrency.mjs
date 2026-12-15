#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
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
const MIGRATION_CUTOFF = '20261206010000';
const HELD_MIGRATION = '20261205120100_affiliate_commission_insert_contraction.sql';
const REQUIRED_MIGRATIONS = [
  '20261220000000_finance_capture_v2.sql',
  '20261220010000_finance_capture_core.sql',
  '20261220020000_finance_capture_sources.sql',
];
const REQUIRED_SUITES = [
  'finance_capture_v2_test.sql',
  'finance_core_test.sql',
  'finance_ledger_test.sql',
];
export const REQUIRED_CHECKS = [
  'concurrent same-event receipt begin has one claim and one busy-or-duplicate result',
  'active duplicate begin races safely with job heartbeat and materialization',
  'two receipt keys racing one canonical movement commit one financial event',
  'overlapping multi-event batch and single event serialize on the global ingestion lock',
  'replacement job lease fences stale renew, materialize, and fail calls',
  'replacement receipt lease fences stale finish and fail calls',
  'cron claims an expired pre-ack receipt and finishes committed cash without replaying the webhook',
  'pending commission completion can be reclaimed after its stage records without rerunning domain work',
  'source and outbox writes commit and roll back atomically',
  'signed version-2 fee components materialize as one cash event',
  'processing pause retains active capture jobs without claiming them',
  'expected exception commits only when the enclosing transaction commits',
  'outer rollback and deferred commit failure leave no persisted exception claim',
  'evidenced no-movement parent acknowledgment requires a durable future watch',
  'empty no-movement result for a claimed payment job is rejected',
  'pending future watch alone does not block parent acknowledgment',
  'unresolved commission and refund-void obligations block parent acknowledgment',
  'future watch reschedules after the first complete empty provider collection',
  'terminal leased future watch clears both lease fences when completed',
  'same-refund webhook and future-watch materializers serialize without deadlock or duplicate cash',
  'per-movement cutover uses movement occurrence time rather than event batch time',
  'whitelisted cash movement roots preserve their signed principal and direction',
  'multiple partial refunds remain separate operations linked to one originating charge',
];
const DOCKER_HOST = 'npipe:////./pipe/dockerDesktopLinuxEngine';
const PG_ENV_UNSET = [
  'PGHOST', 'PGHOSTADDR', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGPASSFILE',
  'PGSERVICE', 'PGSERVICEFILE', 'PGOPTIONS', 'PGAPPNAME', 'PGCLIENTENCODING', 'PGGSSENCMODE',
  'PGKRBSRVNAME', 'PGREQUIRESSL', 'PGSSLMODE', 'PGSSLCOMPRESSION', 'PGSSLMINPROTOCOLVERSION',
  'PGSSLNEGOTIATION', 'PGSSLROOTCERT', 'PGSSLCERT', 'PGSSLKEY', 'PGSSLCRL', 'PGSSLCRLDIR',
  'PGSSLKEYLOGFILE', 'PGSSLCERTMODE', 'PGCHANNELBINDING', 'PGTARGETSESSIONATTRS', 'PGCONNECT_TIMEOUT',
];
const MAX_CAPTURE_BYTES = 12 * 1024 * 1024;
const COMMAND_TIMEOUT_MS = 120_000;
const SESSION_TIMEOUT_MS = 90_000;
function dockerEnvironment() {
  const env = { ...process.env };
  delete env.DOCKER_CONTEXT;
  delete env.DOCKER_HOST;
  delete env.DOCKER_TLS_VERIFY;
  delete env.DOCKER_CERT_PATH;
  return env;
}

export function buildPsqlInvocation(database, applicationName, extraArgs = []) {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(database)) throw new Error('Invalid database name for psql invocation.');
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(applicationName)) throw new Error('Invalid application name for psql invocation.');
  if (!Array.isArray(extraArgs) || extraArgs.some(argument => typeof argument !== 'string')
    || !(extraArgs.length === 0 || (extraArgs.length === 2 && extraArgs[0] === '-f' && extraArgs[1] === '-'))) {
    throw new Error('Invalid extra psql arguments.');
  }
  return {
    command: 'docker',
    args: [
      '--host', DOCKER_HOST,
      'exec', '-i', CONTAINER,
      'env', ...PG_ENV_UNSET.flatMap(variable => ['-u', variable]),
      `PGAPPNAME=${applicationName}`,
      'psql', '-h', '/var/run/postgresql', '-p', '5432', '-X', '-A', '-t', '-q', '-w', '-v', 'ON_ERROR_STOP=1',
      '-U', 'postgres', '-d', database,
      ...extraArgs,
    ],
  };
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
  const { input, logPath, timeoutMs = COMMAND_TIMEOUT_MS, env = process.env } = options;
  return new Promise(resolve => {
    const log = createWriteStream(logPath, { flags: 'a' });
    const child = spawn(command, args, {
      cwd: REPO_ROOT,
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
    let exitCode;
    let exitSignal;

    const finish = () => {
      if (settled || !childClosed || (!logError && !log.closed && !log.writableFinished)) return;
      settled = true;
      resolve({
        code: exitCode ?? (spawnError ? 127 : 1), signal: exitSignal, stdout, stderr,
        captureTruncated, timedOut, spawnError: spawnError?.message, stdinError: stdinError?.message,
        outputError: outputError?.message, logError: logError?.message,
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
    child.stdin.on('error', error => { stdinError ??= error; });
    child.on('error', error => { spawnError = error; });
    child.on('close', (code, signal) => {
      childClosed = true;
      exitCode = code;
      exitSignal = signal;
      clearTimeout(timer);
      log.end();
      finish();
    });
    log.on('error', error => { logError = error; finish(); });
    log.on('finish', finish);
    log.on('close', finish);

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

function runDocker(args, options = {}) {
  return runProcess('docker', ['--host', DOCKER_HOST, ...args], { ...options, env: dockerEnvironment() });
}

function runPsql(logPath, database, applicationName, sql, options = {}) {
  const invocation = buildPsqlInvocation(database, applicationName, options.extraArgs ?? ['-f', '-']);
  return runProcess(invocation.command, invocation.args, {
    input: sql,
    logPath,
    timeoutMs: options.timeoutMs,
    env: dockerEnvironment(),
  });
}

function runPsqlSession(logPath, database, applicationName) {
  const invocation = buildPsqlInvocation(database, applicationName);
  const log = createWriteStream(logPath, { flags: 'a' });
  const child = spawn(invocation.command, invocation.args, {
    cwd: REPO_ROOT,
    shell: false,
    windowsHide: true,
    env: dockerEnvironment(),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const session = {
    child, log, stdout: '', stderr: '', capturedBytes: 0, captureTruncated: false,
    spawnError: null, stdinError: null, outputError: null, logError: null,
    exitCode: null, exitSignal: null, closed: false, settled: false, waiters: [],
  };
  const finishWaiters = () => {
    for (const waiter of [...session.waiters]) {
      if (session.stdout.includes(waiter.marker)) {
        clearTimeout(waiter.timer);
        session.waiters.splice(session.waiters.indexOf(waiter), 1);
        waiter.resolve();
      } else if (session.closed) {
        clearTimeout(waiter.timer);
        session.waiters.splice(session.waiters.indexOf(waiter), 1);
        waiter.reject(new Error(`Session ended before synchronization marker ${waiter.marker}.`));
      }
    }
  };
  const capture = (target, label, chunk) => {
    appendToLog(log, label, chunk, error => { session.logError ??= error; });
    const remaining = MAX_CAPTURE_BYTES - session.capturedBytes;
    if (remaining > 0) {
      session[target] += chunk.subarray(0, remaining).toString('utf8');
      session.capturedBytes += Math.min(chunk.byteLength, remaining);
    }
    if (chunk.byteLength > remaining) session.captureTruncated = true;
    finishWaiters();
  };
  session.closePromise = new Promise(resolve => {
    const settle = () => {
      if (session.settled || !session.closed || (!session.logError && !log.closed && !log.writableFinished)) return;
      session.settled = true;
      finishWaiters();
      resolve({
        code: session.exitCode ?? (session.spawnError ? 127 : 1), signal: session.exitSignal,
        stdout: session.stdout, stderr: session.stderr, captureTruncated: session.captureTruncated,
        spawnError: session.spawnError?.message, stdinError: session.stdinError?.message,
        outputError: session.outputError?.message, logError: session.logError?.message,
      });
    };
    child.stdout.on('data', chunk => capture('stdout', 'stdout', chunk));
    child.stderr.on('data', chunk => capture('stderr', 'stderr', chunk));
    child.stdout.on('error', error => { session.outputError ??= error; child.kill(); });
    child.stderr.on('error', error => { session.outputError ??= error; child.kill(); });
    child.stdin.on('error', error => { session.stdinError ??= error; });
    child.on('error', error => { session.spawnError = error; });
    child.on('close', (code, signal) => {
      session.closed = true;
      session.exitCode = code;
      session.exitSignal = signal;
      log.end();
      settle();
    });
    log.on('error', error => { session.logError = error; settle(); });
    log.on('finish', settle);
    log.on('close', settle);
  });
  session.send = sql => {
    if (session.closed) throw new Error('Cannot write SQL to a closed psql session.');
    try { child.stdin.write(sql); } catch (error) { session.stdinError = error; throw error; }
  };
  session.endInput = () => { if (!session.closed) child.stdin.end(); };
  session.waitForMarker = (marker, timeoutMs = 15_000) => {
    if (session.stdout.includes(marker)) return Promise.resolve();
    if (session.closed) return Promise.reject(new Error(`Session ended before synchronization marker ${marker}.`));
    return new Promise((resolve, reject) => {
      const waiter = { marker, resolve, reject, timer: null };
      waiter.timer = setTimeout(() => {
        session.waiters.splice(session.waiters.indexOf(waiter), 1);
        reject(new Error(`Timed out waiting for synchronization marker ${marker}.`));
      }, timeoutMs);
      session.waiters.push(waiter);
    });
  };
  session.waitForClose = async (timeoutMs = SESSION_TIMEOUT_MS) => {
    let timeout;
    const timed = new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error(`psql session ${applicationName} timed out.`)), timeoutMs);
    });
    try { return await Promise.race([session.closePromise, timed]); }
    finally { clearTimeout(timeout); }
  };
  session.kill = () => { if (!session.closed) child.kill(); session.endInput(); };
  return session;
}

export function quoteIdentifier(value) {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9_]{0,62}$/.test(value)) {
    throw new Error('Refusing an unsafe generated database identifier.');
  }
  return `"${value}"`;
}

export function sqlLiteral(value) {
  if (typeof value !== 'string' || value.includes('\0')) throw new Error('SQL literals must be NUL-free strings.');
  return `'${value.replaceAll("'", "''")}'`;
}

export function selectMigrations(files) {
  if (!Array.isArray(files) || files.some(file => typeof file !== 'string')) throw new Error('Migration inventory must be a list of filenames.');
  const selected = files
    .filter(file => file !== HELD_MIGRATION && /^\d{14}_.+\.sql$/i.test(file) && file.slice(0, 14) >= MIGRATION_CUTOFF)
    .sort();
  const versions = selected.map(file => file.slice(0, 14));
  if (new Set(versions).size !== versions.length) throw new Error('Migration inventory contains duplicate version timestamps.');
  return selected;
}

export function assessFixtureReadiness(migrationFiles, testFiles) {
  const migrations = selectMigrations(migrationFiles);
  const missingMigrations = REQUIRED_MIGRATIONS.filter(name => !migrations.includes(name));
  const missingSuites = REQUIRED_SUITES.filter(name => !testFiles.includes(name));
  return {
    ready: missingMigrations.length === 0 && missingSuites.length === 0,
    migrations,
    missingMigrations,
    missingSuites,
  };
}

export function assessCoreRpcReadiness(coreSql) {
  const requiredFunctions = [
    'finance_capture_get_configuration',
    'finance_capture_note_domain_result',
    'finance_capture_begin_webhook',
    'finance_capture_claim_jobs',
    'finance_capture_renew',
    'finance_capture_fail',
    'finance_capture_materialize',
    'finance_capture_claim_receipt_completions',
    'finance_capture_finish_webhook',
    'finance_get_capture_detail',
    'finance_list_capture_attention',
  ];
  const sql = String(coreSql ?? '');
  const missingFunctions = requiredFunctions.filter(name => !new RegExp(
    `create\\s+(?:or\\s+replace\\s+)?function\\s+public\\.${name}\\s*\\(`, 'i',
  ).test(sql));
  return { ready: missingFunctions.length === 0, missingFunctions };
}

const RECEIPT_COMPLETION_KEYS = [
  'receipt_id', 'job_id', 'lease_token', 'lease_generation', 'domain_outcome', 'finance_outcome',
].sort();
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateReceiptCompletionRows(value) {
  if (!Array.isArray(value)) throw new Error('Receipt completion claim must return a JSON array.');
  return value.map((row, index) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw new Error(`Receipt completion row ${index} must be an object.`);
    }
    const keys = Object.keys(row).sort();
    if (keys.length !== RECEIPT_COMPLETION_KEYS.length
      || keys.some((key, keyIndex) => key !== RECEIPT_COMPLETION_KEYS[keyIndex])) {
      throw new Error(`Receipt completion row ${index} does not match the exact pinned DTO keys.`);
    }
    for (const key of ['receipt_id', 'job_id', 'lease_token']) {
      if (typeof row[key] !== 'string' || !UUID_PATTERN.test(row[key])) {
        throw new Error(`Receipt completion row ${index} has an invalid ${key}.`);
      }
    }
    if (!Number.isInteger(row.lease_generation) || row.lease_generation < 1) {
      throw new Error(`Receipt completion row ${index} has an invalid lease_generation.`);
    }
    if (!['completed', 'no_op'].includes(row.domain_outcome)
      || !['ingested', 'zero_fact', 'no_movement'].includes(row.finance_outcome)) {
      throw new Error(`Receipt completion row ${index} has an invalid persisted outcome.`);
    }
    return row;
  });
}

export function buildWebhookDescriptor(tag, {
  eventType = 'charge.succeeded',
  objectId = `ch_${tag}`,
  objectKind = 'charge',
  accountId = 'acct_finance_capture_harness',
  deliveryAccountId = accountId,
  applicationFeeId = null,
  created = 1799000000,
} = {}) {
  if (typeof tag !== 'string' || !/^[A-Za-z0-9]{1,100}$/.test(tag)) throw new Error('Invalid generated webhook fixture tag.');
  return {
    id: `evt_${tag}`,
    type: eventType,
    created,
    account_id: deliveryAccountId,
    livemode: false,
    object_id: objectId,
    object_kind: objectKind,
    application_fee_id: applicationFeeId,
  };
}

export function buildV2MovementEvent({
  recordId,
  eventType = 'processor.payment_received',
  principalMinor,
  feeMinor = 0,
  netMinor = principalMinor - feeMinor,
  currency = 'USD',
  occurredAt = '2026-12-10T10:00:00Z',
} = {}) {
  if (typeof recordId !== 'string' || !/^[A-Za-z0-9_.:/-]{1,200}$/.test(recordId)) throw new Error('Invalid balance transaction fixture ID.');
  if (!Number.isSafeInteger(principalMinor) || !Number.isSafeInteger(feeMinor) || !Number.isSafeInteger(netMinor)) {
    throw new Error('Movement fixture amounts must be safe integer minor units.');
  }
  const gross = Math.abs(principalMinor === 0 ? netMinor : principalMinor);
  const actual = (componentId, kind, amount) => ({
    component_id: componentId,
    kind,
    amount_minor: String(amount),
    currency_code: currency,
    provider_balance_transaction_id: recordId,
    basis: 'actual',
  });
  return {
    schema_version: 2,
    event_key: `stripe:acct_finance_capture_harness:test:balance_transaction:${recordId}`,
    event_type: eventType,
    occurred_at: occurredAt,
    source: {
      provider: 'stripe', account_id: 'acct_finance_capture_harness', livemode: false,
      record_kind: 'balance_transaction', record_id: recordId,
      references: { balance_transaction_id: recordId },
    },
    transaction: {
      currency_code: currency,
      gross_amount_minor: String(gross),
      processing_fee_minor: null,
      fee_basis: 'componentized',
    },
    allocations: gross === 0 ? [] : [{ allocation_type: 'other', amount_minor: String(gross) }],
    processor_components: [
      actual('principal:balance_transaction', 'principal', principalMinor),
      actual('fee:balance_transaction', 'fee', feeMinor),
      actual('net:balance_transaction', 'net', netMinor),
    ],
  };
}

export function buildCaptureResult({
  outcome,
  events = [],
  observations = [],
  links = [],
  followups = [],
  safeCode = null,
  collectionComplete = true,
} = {}) {
  return {
    outcome,
    events,
    observations,
    links,
    followups,
    safe_code: safeCode,
    proof: {
      event_count: events.length,
      observation_count: observations.length,
      link_count: links.length,
      followup_count: followups.length,
      collection_complete: collectionComplete,
    },
  };
}

export function parseTap(output, expectedExitCode = 0, captureTruncated = false) {
  const plans = [];
  const assertions = [];
  const bailouts = [];
  for (const line of String(output).split(/\r?\n/)) {
    const plan = line.match(/^\s*1\.\.(\d+)\s*$/);
    if (plan) plans.push(Number(plan[1]));
    const assertion = line.match(/^\s*(not ok|ok)\s+(\d+)(?:\s+-\s+.*?)?(?:\s+#\s*(SKIP|TODO)\b.*)?\s*$/i);
    if (assertion) assertions.push({ ok: assertion[1].toLowerCase() === 'ok', number: Number(assertion[2]), directive: assertion[3]?.toUpperCase() ?? null });
    const bailout = line.match(/^\s*Bail out!\s*(.*)$/i);
    if (bailout) bailouts.push(bailout[1]);
  }
  const plan = plans.length === 1 ? plans[0] : null;
  const ok = assertions.filter(item => item.ok).length;
  const notOk = assertions.length - ok;
  const skipped = assertions.filter(item => item.directive === 'SKIP').length;
  const todoAssertions = assertions.filter(item => item.directive === 'TODO');
  const todo = todoAssertions.length;
  const errors = /(?:^|\n)(?:psql:[^\n]*?\b(?:error|fatal):|\b(?:ERROR|FATAL):)/i.test(String(output));
  const sequential = assertions.every((item, index) => item.number === index + 1);
  const issues = [];
  if (plans.length !== 1) issues.push(`expected exactly one TAP plan, found ${plans.length}`);
  if (plan === 0) issues.push('TAP plan contains no assertions');
  if (plan !== null && assertions.length !== plan) issues.push(`TAP output incomplete: plan ${plan}, assertions ${assertions.length}`);
  if (!sequential) issues.push('TAP assertion numbers are missing, duplicated, or out of order');
  if (notOk !== 0) issues.push(`${notOk} TAP assertion(s) failed`);
  if (assertions.length === 0) issues.push('TAP suite executed no assertions');
  if (skipped !== 0) issues.push(`${skipped} TAP assertion(s) were skipped`);
  if (todo !== 0) issues.push(`${todo} TAP assertion(s) were marked TODO`);
  if (bailouts.length) issues.push(`TAP bailout: ${bailouts.join(' | ')}`);
  if (errors) issues.push('psql emitted an ERROR or FATAL');
  if (expectedExitCode !== 0) issues.push(`psql exited with status ${expectedExitCode}`);
  if (captureTruncated) issues.push('captured TAP output exceeded the safety limit');
  return {
    pass: issues.length === 0, plan, ok, notOk, executed: assertions.length, skipped, todo,
    todoExpectedFailure: todoAssertions.filter(item => !item.ok).length,
    todoUnexpectedPass: todoAssertions.filter(item => item.ok).length,
    bailouts, errors, issues,
  };
}

function hasPsqlError(output) {
  return /(?:^|\n)(?:psql:[^\n]*?\b(?:error|fatal):|\b(?:ERROR|FATAL):)/i.test(output);
}

function sqlJson(value) { return `${sqlLiteral(JSON.stringify(value))}::jsonb`; }

function assertCommandSuccess(result, label) {
  if (result.code !== 0 || result.timedOut || result.spawnError || result.stdinError || result.outputError || result.logError || result.captureTruncated) {
    const reason = result.timedOut ? 'timed out'
      : result.stdinError ? 'stdin failed'
        : result.outputError ? 'child output stream failed'
          : result.logError ? 'could not preserve its log'
            : result.captureTruncated ? 'captured output exceeded its safety limit'
              : `exited with status ${result.code}`;
    throw new Error(`${label} ${reason}; see its temporary log.`);
  }
  if (hasPsqlError(`${result.stdout}\n${result.stderr}`)) throw new Error(`${label} emitted a psql ERROR; see its temporary log.`);
}

function makeRunId() {
  const time = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
  return `${time}_${randomBytes(6).toString('hex')}`;
}

function cloneDatabaseName(runId) {
  const name = `gxcap_conc_${runId}`;
  if (name.length > 63) throw new Error('Generated capture clone name exceeds PostgreSQL identifier length.');
  quoteIdentifier(name);
  return name;
}

async function migrationInventory() {
  const files = await readdir(MIGRATIONS_DIR);
  const suites = await readdir(TESTS_DIR);
  const readiness = assessFixtureReadiness(files, suites);
  if (!readiness.ready) {
    throw new Error(`PR2 local fixture readiness is incomplete; missing migrations: ${readiness.missingMigrations.join(', ') || 'none'}; missing pgTAP suites: ${readiness.missingSuites.join(', ') || 'none'}. Await Main readiness before running the local clone.`);
  }
  const coreSql = await readFile(path.join(MIGRATIONS_DIR, '20261220010000_finance_capture_core.sql'), 'utf8');
  const rpcReadiness = assessCoreRpcReadiness(coreSql);
  if (!rpcReadiness.ready) {
    throw new Error(`Finance capture core RPCs are not complete; missing: ${rpcReadiness.missingFunctions.join(', ')}. No database connection was attempted.`);
  }
  return readiness.migrations;
}

function createContext({ database, logsDir, runSuffix }) {
  let appCounter = 0;
  let caseCounter = 0;
  const activeSessions = new Set();
  const logs = [];
  return {
    database, logsDir, runSuffix, activeSessions, logs,
    nextAppName() {
      appCounter += 1;
      const name = `gfc_${runSuffix}_${appCounter.toString(36)}`;
      if (name.length > 63) throw new Error('Generated PostgreSQL application name exceeds its limit.');
      return name;
    },
    nextCaseId() { caseCounter += 1; return caseCounter; },
    addLog(label) {
      const safe = label.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').slice(0, 72) || 'operation';
      const file = `${String(logs.length + 1).padStart(3, '0')}-${safe}.log`;
      const logPath = path.join(logsDir, file);
      logs.push(logPath);
      return logPath;
    },
  };
}

function assertSessionSuccess(result, label, logPath) {
  if (result.code !== 0 || result.spawnError || result.stdinError || result.outputError || result.logError || result.captureTruncated) {
    throw new Error(`${label} failed (exit ${result.code}); see ${logPath}.`);
  }
  if (hasPsqlError(`${result.stdout}\n${result.stderr}`)) throw new Error(`${label} emitted a psql ERROR; see ${logPath}.`);
}

let lastSafeMaterializationFailure = null;

async function recordCheck(report, name, action) {
  if (!REQUIRED_CHECKS.includes(name)) throw new Error(`Unrecognized capture concurrency check: ${name}.`);
  if (report.checks.some(check => check.name === name)) throw new Error(`Duplicate capture concurrency check: ${name}.`);
  const check = { name, completed: false, pass: false, logs: [] };
  lastSafeMaterializationFailure = null;
  report.checks.push(check);
  try {
    check.details = await action();
    check.completed = true;
    check.pass = true;
  } catch (error) {
    check.completed = true;
    check.error = error.message;
    if (lastSafeMaterializationFailure !== null) check.failureEvidence = lastSafeMaterializationFailure;
  }
  return check;
}

function markUnrunChecks(report, reason) {
  const finished = new Set(report.checks.map(check => check.name));
  for (const name of REQUIRED_CHECKS) {
    if (!finished.has(name)) report.checks.push({ name, completed: false, pass: false, skipped: true, blockedBy: reason });
  }
}

async function runQuery(context, sql, label, timeoutMs = 20_000) {
  const logPath = context.addLog(label);
  const result = await runPsql(logPath, context.database, context.nextAppName(), sql, { timeoutMs });
  assertCommandSuccess(result, label);
  return result.stdout.trim();
}

async function waitForAdvisoryWaiters(context, appNames, logPath, timeoutMs = 15_000) {
  if (appNames.length < 2) throw new Error('Observed concurrency barriers require at least two workers.');
  const names = appNames.map(sqlLiteral).join(', ');
  const deadline = Date.now() + timeoutMs;
  let observed = 0;
  while (Date.now() < deadline) {
    const output = await runQuery(context,
      `SELECT count(*) FROM pg_stat_activity
       WHERE datname = ${sqlLiteral(context.database)}
         AND application_name IN (${names})
         AND state = 'active'
         AND wait_event_type = 'Lock'
         AND wait_event = 'advisory';\n`,
      'observe-advisory-barrier-locks', 10_000);
    observed = Number(output);
    if (observed === appNames.length) return { observedWaiters: observed, barrier: 'postgresql-advisory-xact-lock' };
    if (!Number.isInteger(observed) || observed < 0) throw new Error('Could not parse observed barrier-lock waiter count.');
    await new Promise(resolve => setTimeout(resolve, 60));
  }
  throw new Error(`Observed ${observed}/${appNames.length} workers waiting on the PostgreSQL barrier; see ${logPath}.`);
}

async function runObservedAdvisoryLockCase(context, label, actors, {
  controllerLockSql,
  participantBarrierSql = '',
} = {}) {
  if (actors.length < 2) throw new Error(`${label} needs at least two independent PostgreSQL sessions.`);
  if (typeof controllerLockSql !== 'string' || !controllerLockSql.trim()) throw new Error(`${label} needs an explicit controller lock statement.`);
  if (typeof participantBarrierSql !== 'string') throw new Error(`${label} participant barrier must be SQL text.`);
  const caseNo = context.nextCaseId();
  const tag = `${context.runSuffix}_${caseNo.toString(36)}`;
  const held = `GFC_CAPTURE_BARRIER_HELD_${tag}`;
  const controlName = `gfc_${tag}_ctl`;
  const controlLog = context.addLog(`${label}-barrier-control`);
  const control = runPsqlSession(controlLog, context.database, controlName);
  context.activeSessions.add(control);
  control.closePromise.finally(() => context.activeSessions.delete(control));
  const workers = [];
  let released = false;
  try {
    const heldPromise = control.waitForMarker(held);
    control.send(`BEGIN;\n${controllerLockSql}\nSELECT ${sqlLiteral(held)};\n`);
    await heldPromise;

    const readyPromises = actors.map((actor, index) => {
      const suffix = String.fromCharCode(97 + index);
      const appName = `gfc_${tag}_${suffix}`;
      const readyMarker = `GFC_CAPTURE_READY_${tag}_${suffix}`;
      const passedMarker = `GFC_CAPTURE_PASSED_${tag}_${suffix}`;
      const logPath = context.addLog(`${label}-participant-${suffix}`);
      const session = runPsqlSession(logPath, context.database, appName);
      context.activeSessions.add(session);
      session.closePromise.finally(() => context.activeSessions.delete(session));
      workers.push({ actor, session, appName, readyMarker, passedMarker, logPath });
      const prefix = actor.role === 'service_role' ? serviceTransactionPrefix() : '';
      const body = `SELECT ${sqlLiteral(readyMarker)};\n${participantBarrierSql}\nSELECT ${sqlLiteral(passedMarker)};\n${actor.sql}\n`;
      session.send(actor.role === 'service_role' ? `${prefix}${body}\nCOMMIT;\n` : `BEGIN;\n${body}\nCOMMIT;\n`);
      session.endInput();
      return session.waitForMarker(readyMarker);
    });
    await Promise.all(readyPromises);
    const barrierEvidence = await waitForAdvisoryWaiters(context, workers.map(worker => worker.appName), controlLog);
    control.send('COMMIT;\n');
    control.endInput();
    assertSessionSuccess(await control.waitForClose(15_000), `${label} barrier controller`, controlLog);
    released = true;

    const results = await Promise.all(workers.map(async worker => {
      const result = await worker.session.waitForClose(SESSION_TIMEOUT_MS);
      assertSessionSuccess(result, `${label} participant ${worker.appName}`, worker.logPath);
      if (!result.stdout.includes(worker.passedMarker)) throw new Error(`${label} participant did not cross the observed barrier; see ${worker.logPath}.`);
      return { appName: worker.appName, stdout: result.stdout, stderr: result.stderr, role: worker.actor.role };
    }));
    return { results, barrierEvidence, logs: [controlLog, ...workers.map(worker => worker.logPath)] };
  } finally {
    if (!released) {
      try { control.send('ROLLBACK;\n'); } catch { }
      control.endInput();
    }
    for (const worker of workers) {
      worker.session.kill();
      try { await worker.session.waitForClose(3_000); } catch { }
    }
    if (!control.closed) {
      control.kill();
      try { await control.waitForClose(3_000); } catch { }
    }
  }
}

async function runBarrierCase(context, label, actors) {
  const key1 = randomBytes(4).readInt32BE(0);
  const key2 = context.nextCaseId();
  return runObservedAdvisoryLockCase(context, label, actors, {
    controllerLockSql: `SELECT pg_advisory_xact_lock(${key1}, ${key2});`,
    participantBarrierSql: `SELECT pg_advisory_xact_lock_shared(${key1}, ${key2});`,
  });
}

function serviceTransactionPrefix() {
  const claims = JSON.stringify({ role: 'service_role' });
  return `BEGIN;\nSET LOCAL statement_timeout = '60s';\nSET LOCAL lock_timeout = '45s';\nSET LOCAL ROLE service_role;\nSELECT set_config('request.jwt.claim.role', 'service_role', true);\nSELECT set_config('request.jwt.claims', ${sqlLiteral(claims)}, true);\n`;
}

async function runTapSuite(context, suite, report) {
  const suitePath = path.join(TESTS_DIR, suite);
  const suiteSql = await readFile(suitePath, 'utf8');
  const logPath = context.addLog(`pgtap-${suite}`);
  const result = await runPsql(logPath, context.database, context.nextAppName(), suiteSql, {
    timeoutMs: 180_000,
    extraArgs: ['-f', '-'],
  });
  const tap = parseTap(`${result.stdout}\n${result.stderr}`, result.code, result.captureTruncated);
  const processErrors = [];
  if (result.timedOut) processErrors.push('pgTAP execution timed out');
  if (result.spawnError) processErrors.push(`psql spawn failed: ${result.spawnError}`);
  if (result.stdinError) processErrors.push(`psql stdin failed: ${result.stdinError}`);
  if (result.outputError) processErrors.push(`psql output stream failed: ${result.outputError}`);
  if (result.logError) processErrors.push(`temporary psql log failed: ${result.logError}`);
  if (processErrors.length) {
    tap.pass = false;
    tap.issues.push(...processErrors);
  }
  report.suites.push({
    suite,
    log: logPath,
    completed: !result.timedOut && !result.spawnError && tap.plan !== null && tap.executed === tap.plan,
    psqlExitCode: result.code,
    processErrors,
    ...tap,
  });
}

function nextFixtureTag(context, prefix = 'x') {
  const suffix = context.nextCaseId().toString(36);
  const run = context.runSuffix.replace(/[^a-z0-9]/gi, '').toLowerCase();
  return `${prefix}${run}${suffix}`.slice(0, 100);
}

function randomUuid() {
  const bytes = randomBytes(16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function parseMarkerJson(output, marker, label) {
  const line = String(output).split(/\r?\n/).find(item => item.startsWith(marker));
  if (!line) throw new Error(`${label} did not emit its result marker.`);
  try { return JSON.parse(line.slice(marker.length)); }
  catch { throw new Error(`${label} emitted malformed JSON after its result marker.`); }
}

function markerSelect(expression, marker) {
  return `SELECT ${sqlLiteral(marker)} || (${expression})::text;`;
}

async function runServiceJson(context, expression, label, options = {}) {
  const marker = `GFC_JSON_${context.nextAppName()}=`;
  const sql = `${serviceTransactionPrefix()}\n${markerSelect(expression, marker)}\nCOMMIT;\n`;
  const output = await runQuery(context, sql, label, options.timeoutMs ?? 30_000);
  return { value: parseMarkerJson(output, marker, label), marker, output };
}

async function runAdminJson(context, expression, label, options = {}) {
  const marker = `GFC_JSON_${context.nextAppName()}=`;
  const output = await runQuery(context, `${markerSelect(expression, marker)}\n`, label, options.timeoutMs ?? 30_000);
  return { value: parseMarkerJson(output, marker, label), marker, output };
}

function descriptorFor(context, options = {}) {
  const tag = nextFixtureTag(context);
  return buildWebhookDescriptor(tag, options);
}

function bodyDigest(descriptor) {
  return createHash('sha256').update(JSON.stringify(descriptor)).digest('hex');
}

function receiptAdvisoryIdentity(eventId) {
  return `finance.capture.receipt:stripe:acct_finance_capture_harness:false:${eventId}`;
}

async function beginWebhook(context, descriptor, label = 'begin-webhook') {
  const result = await runServiceJson(context,
    `public.finance_capture_begin_webhook(${sqlJson(descriptor)},${sqlLiteral(bodyDigest(descriptor))})`, label);
  if (!result.value || !['claimed', 'paused', 'busy', 'duplicate'].includes(result.value.status)) {
    throw new Error(`${label} returned an unexpected begin status.`);
  }
  return result.value;
}

async function materializeJob(context, claim, result, label = 'materialize-job') {
  if (!claim?.job_id || !claim?.lease_token || !Number.isInteger(Number(claim.lease_generation))) {
    throw new Error(`${label} requires the actual claimed job ID, token, and generation.`);
  }
  const output = await runServiceJson(context,
    `public.finance_capture_materialize(${sqlLiteral(claim.job_id)}::uuid,${sqlLiteral(claim.lease_token)}::uuid,${Number(claim.lease_generation)},${sqlJson(result)})`, label);
  if (!['ingested', 'zero_fact', 'no_movement'].includes(output.value?.status)
    && Array.isArray(output.value?.exception_ids) && output.value.exception_ids.length > 0) {
    lastSafeMaterializationFailure = await safeMaterializationExceptionEvidence(context, [output.value], label);
  }
  return output.value;
}

async function safeMaterializationExceptionEvidence(context, materializations, label) {
  const ids = materializations.flatMap(value => Array.isArray(value?.exception_ids) ? value.exception_ids : [])
    .filter((id, index, all) => typeof id === 'string' && UUID_PATTERN.test(id) && all.indexOf(id) === index);
  if (ids.length === 0) return [];
  const idArray = `ARRAY[${ids.map(sqlLiteral).join(',')}]::uuid[]`;
  const expression = `coalesce((SELECT jsonb_agg(jsonb_build_object(
    'code',e.details->>'code','path',e.details->>'path','reason_code',e.details->>'reason_code') ORDER BY e.id)
    FROM finance.exceptions e WHERE e.id=ANY(${idArray})), '[]'::jsonb)`;
  return (await runAdminJson(context, expression, `${label}-safe-exception-path`)).value;
}

async function finishWebhook(context, receipt, domainOutcome, financeOutcome, label = 'finish-webhook') {
  if (!receipt?.receipt_id || !receipt?.lease_token || !Number.isInteger(Number(receipt.lease_generation))) {
    throw new Error(`${label} requires the actual receipt ID, token, and generation.`);
  }
  return (await runServiceJson(context,
    `public.finance_capture_finish_webhook(${sqlLiteral(receipt.receipt_id)}::uuid,${sqlLiteral(receipt.lease_token)}::uuid,${Number(receipt.lease_generation)},${sqlLiteral(domainOutcome)},${sqlLiteral(financeOutcome)},NULL)`,
    label)).value;
}

async function finishAfterDomainCheckpoint(context, receipt, domainOutcome, financeOutcome, label) {
  const checkpoint = await finishWebhook(context, receipt, domainOutcome, 'pending', `${label}-checkpoint`);
  if (checkpoint.status !== 'incomplete' || checkpoint.domain_outcome !== domainOutcome) {
    throw new Error(`${label} did not durably record its domain checkpoint before finance completion.`);
  }
  const finished = await finishWebhook(context, receipt, domainOutcome, financeOutcome, `${label}-complete`);
  return { checkpoint, finished };
}

async function claimJobs(context, limit = 100, label = 'claim-jobs') {
  const result = await runServiceJson(context, `public.finance_capture_claim_jobs(${limit})`, label);
  if (!Array.isArray(result.value)) throw new Error(`${label} did not return the pinned JSON job array.`);
  return result.value;
}

async function claimReceiptCompletions(context, limit = 25, label = 'claim-receipt-completions') {
  const result = await runServiceJson(context,
    `public.finance_capture_claim_receipt_completions(${limit})`, label);
  try { return validateReceiptCompletionRows(result.value); }
  catch (error) { throw new Error(`${label} returned an invalid receipt completion DTO: ${error.message}`); }
}

function paymentLifecycleObservation(descriptor, {
  kind = 'refund_lifecycle',
  objectKind = 'refund',
  objectId = descriptor.object_id,
  status = 'succeeded',
  occurredAt = '2026-12-10T10:00:00Z',
  amountMinor = null,
  currencyCode = null,
  movementIds = [],
  collectionKind = null,
} = {}) {
  const collectionKinds = {
    payment_lifecycle: 'payment_balance_transactions',
    refund_lifecycle: 'refund_balance_transaction',
    dispute_lifecycle: 'dispute_balance_transactions',
    payout_lifecycle: 'payout_balance_transactions',
    transfer_lifecycle: 'transfer_balance_transactions',
  };
  const sortedMovementIds = [...new Set(movementIds)].sort();
  const proof = {
    provider_object_kind: objectKind,
    provider_object_id: objectId,
    provider_status: status,
    observed_at: occurredAt,
    collection_kind: collectionKind ?? collectionKinds[kind] ?? 'provider_balance_transactions',
    collection_count: sortedMovementIds.length,
    movement_ids: sortedMovementIds.slice(0, 20),
    movement_ids_digest: createHash('sha256').update(sortedMovementIds.join('\n')).digest('hex'),
    movement_ids_truncated: sortedMovementIds.length > 20,
  };
  return {
    kind,
    provider: 'stripe',
    account_id: 'acct_finance_capture_harness',
    livemode: false,
    object_kind: objectKind,
    object_id: objectId,
    occurred_at: occurredAt,
    status,
    amount_minor: amountMinor === null ? null : String(amountMinor),
    currency_code: currencyCode,
    proof,
  };
}

export function buildRefundWatchFixture(descriptor) {
  const refundId = descriptor.object_id;
  const observedAt = '2026-12-10T10:00:00Z';
  const followupId = `watch_${createHash('sha256')
    .update(`acct_finance_capture_harness|test|refund_movement_watch|refund|${refundId}`)
    .digest('hex').slice(0, 40)}`;
  const proof = {
    provider_object_kind: 'refund',
    provider_object_id: refundId,
    provider_status: 'pending',
    collection_kind: 'refund_balance_transaction',
    collection_count: 0,
    movement_ids: [],
    movement_ids_digest: createHash('sha256').update('').digest('hex'),
    movement_ids_truncated: false,
    observed_at: observedAt,
  };
  const observation = paymentLifecycleObservation(descriptor, {
    kind: 'refund_lifecycle', objectKind: 'refund', objectId: refundId,
    status: 'pending', occurredAt: observedAt, amountMinor: 250, currencyCode: 'USD',
  });
  const followup = {
    followup_id: followupId,
    kind: 'refund_movement_watch',
    provider: 'stripe',
    account_id: 'acct_finance_capture_harness',
    livemode: false,
    operation_kind: 'refund',
    operation_id: refundId,
    next_attempt_at: '2035-01-01T00:00:00Z',
    terminal: false,
    collection_complete: true,
    safe_code: 'refund_pending_future_movement',
    proof,
  };
  return { followupId, observation, followup };
}

export function buildRefundWatchRetryFixture(descriptor, parentFollowup) {
  const observedAt = '2026-12-11T10:00:00Z';
  const observation = paymentLifecycleObservation(descriptor, {
    kind: 'refund_lifecycle', objectKind: 'refund', objectId: descriptor.object_id,
    status: 'pending', occurredAt: observedAt, amountMinor: 250, currencyCode: 'USD',
  });
  const followup = {
    ...parentFollowup,
    next_attempt_at: '2035-01-02T00:00:00Z',
    proof: { ...parentFollowup.proof, observed_at: observedAt },
  };
  return { observation, followup };
}

async function seedApplicationFeePayer(context, connectedAccountId) {
  const payerId = randomUuid();
  const email = `finance-capture-payer-${payerId}@example.test`;
  await runQuery(context,
    `INSERT INTO auth.users (id,email,raw_user_meta_data) VALUES (${sqlLiteral(payerId)},${sqlLiteral(email)},${sqlJson({ display_name: 'Capture Harness Payer' })});\nINSERT INTO public.payout_accounts (coach_id,stripe_account_id,charges_enabled,payouts_enabled) VALUES (${sqlLiteral(payerId)},${sqlLiteral(connectedAccountId)},true,true);\n`,
    'seed-application-fee-payer');
  return payerId;
}

function applicationFeeContextLink(descriptor, movement, payerId) {
  const deliveryAccount = descriptor.account_id;
  const feeId = descriptor.application_fee_id ?? descriptor.object_id;
  const isRefund = descriptor.object_kind === 'application_fee_refund';
  return {
    kind: 'source_binding',
    provider: 'stripe',
    account_id: 'acct_finance_capture_harness',
    livemode: false,
    left_kind: isRefund ? 'application_fee_refund' : 'application_fee',
    left_id: isRefund ? descriptor.object_id : feeId,
    right_kind: 'balance_transaction',
    right_id: movement.source.record_id,
    identity_equivalent: false,
    application_fee_context: {
      book_account_id: 'acct_finance_capture_harness',
      delivery_account_id: deliveryAccount,
      application_fee_id: feeId,
      connected_account_id: deliveryAccount,
      originating_transaction_id: 'ch_platform_origin',
      connected_charge_id: 'ch_connected_origin',
      managed_payer_account_id: payerId,
    },
  };
}

function applicationFeeObservation(descriptor, payerId, { status, amountMinor = 70, currencyCode = 'USD' }) {
  const feeId = descriptor.application_fee_id ?? descriptor.object_id;
  return {
    kind: 'provider_evidence',
    provider: 'stripe',
    account_id: 'acct_finance_capture_harness',
    livemode: false,
    object_kind: 'application_fee',
    object_id: feeId,
    occurred_at: '2026-12-10T10:00:00Z',
    status,
    amount_minor: String(amountMinor),
    currency_code: currencyCode,
    proof: {
      connected_account_id: descriptor.account_id,
      connected_charge_id: 'ch_connected_origin',
      managed_payer_account_id: payerId,
      originating_transaction_id: 'ch_platform_origin',
    },
  };
}

function applicationFeeRefundCollectionObservation(descriptor, collectionCount) {
  const feeId = descriptor.application_fee_id ?? descriptor.object_id;
  return {
    kind: 'provider_evidence',
    provider: 'stripe',
    account_id: 'acct_finance_capture_harness',
    livemode: false,
    object_kind: 'application_fee_refund_collection',
    object_id: feeId,
    occurred_at: null,
    status: 'complete',
    amount_minor: null,
    currency_code: null,
    proof: { collection_count: collectionCount, collection_kind: 'application_fee_refund_collection' },
  };
}

function applicationFeeRefundObservation(descriptor, balanceTransactionId, amountMinor = 70, currencyCode = 'USD') {
  const observedAt = '2026-12-10T10:00:00Z';
  return {
    kind: 'provider_evidence',
    provider: 'stripe',
    account_id: 'acct_finance_capture_harness',
    livemode: false,
    object_kind: 'application_fee_refund',
    object_id: descriptor.object_id,
    occurred_at: observedAt,
    status: null,
    amount_minor: String(amountMinor),
    currency_code: currencyCode,
    proof: {
      application_fee_id: descriptor.application_fee_id,
      balance_transaction_id: balanceTransactionId,
    },
  };
}

async function setProcessingEnabled(context, enabled, label) {
  return runQuery(context,
    `SELECT finance.finance_capture_operator_set(true,${enabled},'stripe','acct_finance_capture_harness',false,'2026-12-01T00:00:00Z'::timestamptz,'local-concurrency-harness',${sqlLiteral(enabled ? 'Resume local capture processing' : 'Pause local capture processing')});\n`,
    label);
}

async function assertQuery(context, sql, expected, label) {
  const actual = await runQuery(context, sql, label);
  if (actual.trim() !== String(expected)) throw new Error(`${label} expected ${String(expected)}, received ${actual.trim()}.`);
  return actual.trim();
}

function v2ResultForEvents(events, links = [], observations = []) {
  return buildCaptureResult({ outcome: 'ingested', events, links, observations });
}

function webhookSourceFacts(descriptor) {
  const sourceId = `stripe:acct_finance_capture_harness:test:${descriptor.id}`;
  return {
    provider: 'stripe',
    account_id: 'acct_finance_capture_harness',
    delivery_account_id: descriptor.account_id,
    livemode: false,
    event_id: descriptor.id,
    event_type: descriptor.type,
    event_created_at: new Date(descriptor.created * 1000).toISOString(),
    object_id: descriptor.object_id,
    object_kind: descriptor.object_kind,
    source_id: sourceId,
  };
}

async function initializeCaptureConfiguration(context) {
  await runQuery(context,
    `SELECT finance.finance_capture_operator_set(true,true,'stripe','acct_finance_capture_harness',false,'2026-12-01T00:00:00Z'::timestamptz,'local-concurrency-harness','Synthetic local concurrency activation');\n`,
    'activate-local-capture-fixture');
}

async function checkProcessingPause(context) {
  await setProcessingEnabled(context, false, 'pause-processing-fixture');
  try {
    const descriptor = descriptorFor(context);
    const receipt = await beginWebhook(context, descriptor, 'paused-begin-webhook');
    if (receipt.status !== 'paused' || !receipt.job_id || !receipt.receipt_id) {
      throw new Error('Paused capture did not durably return its receipt and job while withholding the lease.');
    }
    const jobs = await claimJobs(context, 25, 'paused-claim-jobs');
    if (jobs.length !== 0) throw new Error('Processing pause claimed one or more source jobs.');
    await assertQuery(context,
      `SELECT count(*) FROM finance.capture_jobs WHERE id=${sqlLiteral(receipt.job_id)}::uuid AND status='pending' AND lease_token IS NULL;\n`,
      '1', 'paused-capture-job-retained');
    await assertQuery(context,
      `SELECT (active AND NOT processing_enabled)::text FROM finance.capture_configuration WHERE singleton;\n`,
      'true', 'capture-remains-active-during-processing-pause');
    await runQuery(context,
      `UPDATE finance.capture_jobs SET next_attempt_at='2035-01-01T00:00:00Z'::timestamptz WHERE id=${sqlLiteral(receipt.job_id)}::uuid;\n`,
      'defer-paused-fixture-job');
    return { receiptId: receipt.receipt_id, jobId: receipt.job_id, claimedDuringPause: jobs.length };
  } finally {
    await setProcessingEnabled(context, true, 'resume-processing-fixture');
  }
}

async function checkSourceOutboxAtomicity(context) {
  const committed = descriptorFor(context);
  const committedSource = `outbox-commit-${committed.id}`;
  const committedFacts = sqlJson(webhookSourceFacts(committed));
  await runQuery(context,
    `BEGIN;\nSELECT finance.enqueue_capture_source('webhook_event',${sqlLiteral(committedSource)},'webhook_received',NULL,${committedFacts});\nCOMMIT;\n`,
    'commit-source-and-outbox-fixture');
  await runQuery(context,
    `UPDATE finance.capture_jobs j SET next_attempt_at='2035-01-01T00:00:00Z'::timestamptz FROM finance.capture_sources s WHERE j.capture_source_id=s.id AND s.source_kind='webhook_event' AND s.source_reference=${sqlLiteral(committedSource)};\n`,
    'defer-committed-outbox-fixture');
  const committedCounts = await runQuery(context,
    `SELECT (SELECT count(*) FROM finance.capture_sources WHERE source_kind='webhook_event' AND source_reference=${sqlLiteral(committedSource)})::text || ':' || (SELECT count(*) FROM finance.capture_jobs j JOIN finance.capture_sources s ON s.id=j.capture_source_id WHERE s.source_kind='webhook_event' AND s.source_reference=${sqlLiteral(committedSource)} AND j.followup_id IS NULL)::text;\n`,
    'verify-source-and-outbox-commit');
  if (committedCounts.trim() !== '1:1') throw new Error(`Committed source/outbox pair was ${committedCounts.trim()}, expected 1:1.`);

  const rolledBack = descriptorFor(context);
  const rolledBackSource = `outbox-rollback-${rolledBack.id}`;
  await runQuery(context,
    `BEGIN;\nSELECT finance.enqueue_capture_source('webhook_event',${sqlLiteral(rolledBackSource)},'webhook_received',NULL,${sqlJson(webhookSourceFacts(rolledBack))});\nROLLBACK;\n`,
    'rollback-source-and-outbox-fixture');
  const rolledBackCounts = await runQuery(context,
    `SELECT (SELECT count(*) FROM finance.capture_sources WHERE source_kind='webhook_event' AND source_reference=${sqlLiteral(rolledBackSource)})::text || ':' || (SELECT count(*) FROM finance.capture_jobs j JOIN finance.capture_sources s ON s.id=j.capture_source_id WHERE s.source_kind='webhook_event' AND s.source_reference=${sqlLiteral(rolledBackSource)} AND j.followup_id IS NULL)::text;\n`,
    'verify-source-and-outbox-rollback');
  if (rolledBackCounts.trim() !== '0:0') throw new Error(`Rolled-back source/outbox pair was ${rolledBackCounts.trim()}, expected 0:0.`);

  const memberId = randomUuid();
  const purchaseId = randomUuid();
  const failedPurchaseId = randomUuid();
  const memberEmail = `capture-${memberId}@example.test`;
  const purchaseSql = (id, sessionSuffix) => `INSERT INTO public.purchases (id,member_id,item_title,amount_cents,fee_cents,currency,stripe_session_id,shipping_cents,kind) VALUES (${sqlLiteral(id)}::uuid,${sqlLiteral(memberId)}::uuid,'Synthetic capture fixture',1000,100,'usd',${sqlLiteral(`cs_capture_${sessionSuffix}`)},0,'membership');`;
  await runQuery(context,
    `INSERT INTO auth.users (id,email,raw_user_meta_data) VALUES (${sqlLiteral(memberId)}::uuid,${sqlLiteral(memberEmail)},'{}'::jsonb);\n${purchaseSql(purchaseId, 'committed') }\nUPDATE finance.capture_jobs j SET next_attempt_at='2035-01-01T00:00:00Z'::timestamptz FROM finance.capture_sources s WHERE j.capture_source_id=s.id AND s.source_kind='purchase' AND s.source_reference=${sqlLiteral(purchaseId)};\n`,
    'commit-purchase-source-and-outbox');
  await assertQuery(context,
    `SELECT (SELECT count(*) FROM public.purchases WHERE id=${sqlLiteral(purchaseId)}::uuid)::text || ':' || (SELECT count(*) FROM finance.capture_sources WHERE source_kind='purchase' AND source_reference=${sqlLiteral(purchaseId)})::text || ':' || (SELECT count(*) FROM finance.capture_jobs j JOIN finance.capture_sources s ON s.id=j.capture_source_id WHERE s.source_kind='purchase' AND s.source_reference=${sqlLiteral(purchaseId)} AND j.followup_id IS NULL)::text;\n`,
    '1:1:1', 'purchase-source-outbox-commit');

  const triggerName = `gfc_reject_capture_job_${context.nextCaseId().toString(36)}`;
  const functionName = `${triggerName}_fn`;
  const rejectedInsert = `DO $capture_atomicity$ BEGIN BEGIN ${purchaseSql(failedPurchaseId, 'rollback')} RAISE EXCEPTION 'local rejection trigger did not fire' USING ERRCODE='P0002'; EXCEPTION WHEN SQLSTATE 'P0001' THEN NULL; END; END $capture_atomicity$;`;
  const sourceTriggerSql = `CREATE FUNCTION public.${quoteIdentifier(functionName)}() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $capture_fail$ BEGIN RAISE EXCEPTION 'forced local capture outbox rollback' USING ERRCODE='P0001'; END $capture_fail$;\nCREATE TRIGGER ${quoteIdentifier(triggerName)} AFTER INSERT ON finance.capture_jobs FOR EACH ROW EXECUTE FUNCTION public.${quoteIdentifier(functionName)}();\n${rejectedInsert}\nDROP TRIGGER ${quoteIdentifier(triggerName)} ON finance.capture_jobs;\nDROP FUNCTION public.${quoteIdentifier(functionName)}();\n`;
  await runQuery(context, sourceTriggerSql, 'force-source-outbox-rollback');
  await assertQuery(context,
    `SELECT (SELECT count(*) FROM public.purchases WHERE id=${sqlLiteral(failedPurchaseId)}::uuid)::text || ':' || (SELECT count(*) FROM finance.capture_sources WHERE source_kind='purchase' AND source_reference=${sqlLiteral(failedPurchaseId)})::text || ':' || (SELECT count(*) FROM finance.capture_jobs j JOIN finance.capture_sources s ON s.id=j.capture_source_id WHERE s.source_kind='purchase' AND s.source_reference=${sqlLiteral(failedPurchaseId)})::text;\n`,
    '0:0:0', 'purchase-source-outbox-rollback');
  return {
    committedHelperSourceAndJob: committedCounts.trim(),
    rolledBackHelperSourceAndJob: rolledBackCounts.trim(),
    committedPurchaseSourceAndOutbox: '1:1:1',
    rejectedPurchaseSourceAndOutbox: '0:0:0',
  };
}

function serviceJsonActor(expression, marker) {
  return { role: 'service_role', sql: `${markerSelect(expression, marker)}\n` };
}

function observedLockController(identity) {
  return `SELECT pg_advisory_xact_lock(pg_catalog.hashtextextended(${sqlLiteral(identity)},0));`;
}

async function checkConcurrentBegin(context) {
  const descriptor = descriptorFor(context);
  const digest = bodyDigest(descriptor);
  const expression = `public.finance_capture_begin_webhook(${sqlJson(descriptor)},${sqlLiteral(digest)})`;
  const markerA = `GFC_BEGIN_A_${nextFixtureTag(context)}=`;
  const markerB = `GFC_BEGIN_B_${nextFixtureTag(context)}=`;
  const race = await runObservedAdvisoryLockCase(context, 'same-event-begin', [
    serviceJsonActor(expression, markerA), serviceJsonActor(expression, markerB),
  ], { controllerLockSql: observedLockController(receiptAdvisoryIdentity(descriptor.id)) });
  const values = race.results.map((item, index) => parseMarkerJson(item.stdout, index === 0 ? markerA : markerB, 'concurrent begin'));
  const statuses = values.map(value => value.status).sort();
  if (statuses[0] !== 'busy' || statuses[1] !== 'claimed') {
    throw new Error(`Concurrent begin statuses were ${statuses.join(',')}, expected busy+claimed.`);
  }
  if (values[0].receipt_id !== values[1].receipt_id || values[0].job_id !== values[1].job_id) {
    throw new Error('Concurrent same-event begin created different receipt or job identities.');
  }
  await assertQuery(context,
    `SELECT count(*) FROM finance.webhook_receipts WHERE event_id=${sqlLiteral(descriptor.id)};\n`,
    '1', 'same-event-begin-one-receipt');
  await assertQuery(context,
    `SELECT count(*) FROM finance.webhook_attempts a JOIN finance.webhook_receipts r ON r.id=a.receipt_id WHERE r.event_id=${sqlLiteral(descriptor.id)} AND a.status IN ('claimed','busy');\n`,
    '2', 'same-event-begin-two-attempts');
  return {
    statuses,
    receiptId: values[0].receipt_id,
    jobId: values[0].job_id,
    barrier: race.barrierEvidence,
    logs: race.logs,
  };
}

async function checkDuplicateBeginHeartbeatMaterialize(context) {
  const descriptor = descriptorFor(context);
  const original = await beginWebhook(context, descriptor, 'duplicate-heartbeat-seed');
  if (original.status !== 'claimed') throw new Error('Heartbeat race fixture did not get its initial active job lease.');
  const beginExpression = `public.finance_capture_begin_webhook(${sqlJson(descriptor)},${sqlLiteral(bodyDigest(descriptor))})`;
  const renewExpression = `public.finance_capture_renew(${sqlLiteral(original.job_id)}::uuid,${sqlLiteral(original.lease_token)}::uuid,${Number(original.lease_generation)})`;
  const beginMarker = `GFC_DUP_BEGIN_${nextFixtureTag(context)}=`;
  const renewMarker = `GFC_HEARTBEAT_${nextFixtureTag(context)}=`;
  const heartbeatRace = await runBarrierCase(context, 'duplicate-begin-vs-heartbeat', [
    serviceJsonActor(beginExpression, beginMarker),
    serviceJsonActor(renewExpression, renewMarker),
  ]);
  const duplicate = parseMarkerJson(heartbeatRace.results[0].stdout, beginMarker, 'duplicate begin versus heartbeat');
  const renewed = parseMarkerJson(heartbeatRace.results[1].stdout, renewMarker, 'duplicate begin versus heartbeat');
  if (duplicate.status !== 'busy' || renewed !== true) {
    throw new Error(`Active duplicate begin/heartbeat outcomes were ${duplicate.status}/${renewed}; expected busy/true.`);
  }

  const recordId = nextFixtureTag(context, 'bt');
  const movement = buildV2MovementEvent({ recordId, principalMinor: 430, feeMinor: 7, netMinor: 423 });
  const materializeExpression = `public.finance_capture_materialize(${sqlLiteral(original.job_id)}::uuid,${sqlLiteral(original.lease_token)}::uuid,${Number(original.lease_generation)},${sqlJson(v2ResultForEvents([movement]))})`;
  const beginMaterializeMarker = `GFC_DUP_MAT_BEGIN_${nextFixtureTag(context)}=`;
  const materializeMarker = `GFC_ACTIVE_MATERIALIZE_${nextFixtureTag(context)}=`;
  const materializeRace = await runBarrierCase(context, 'duplicate-begin-vs-materialize', [
    serviceJsonActor(beginExpression, beginMaterializeMarker),
    serviceJsonActor(materializeExpression, materializeMarker),
  ]);
  const duplicateDuringMaterialize = parseMarkerJson(materializeRace.results[0].stdout,
    beginMaterializeMarker, 'duplicate begin versus materialize');
  const materialized = parseMarkerJson(materializeRace.results[1].stdout,
    materializeMarker, 'duplicate begin versus materialize');
  if (duplicateDuringMaterialize.status !== 'busy'
    || materialized.status !== 'ingested' || materialized.outcome !== 'ingested') {
    throw new Error(`Active duplicate begin/materialize outcomes were ${duplicateDuringMaterialize.status}/${materialized.status}; expected busy/ingested.`);
  }

  const receiptCount = await runQuery(context,
    `SELECT count(*) FROM finance.webhook_receipts WHERE event_id=${sqlLiteral(descriptor.id)};\n`,
    'verify-one-canonical-receipt-after-lock-races');
  if (receiptCount.trim() !== '1') throw new Error(`Concurrent duplicate begin created ${receiptCount.trim()} receipts.`);
  const completion = await finishAfterDomainCheckpoint(context, original, 'no_op', 'ingested',
    'finish-job-after-duplicate-heartbeat-materialize-races');
  if (completion.finished.status !== 'complete') {
    throw new Error('Job or receipt remained poisoned after the duplicate begin lock races.');
  }
  await assertQuery(context,
    `SELECT (SELECT count(*) FROM finance.webhook_receipts WHERE event_id=${sqlLiteral(descriptor.id)})::text || ':' || (SELECT count(*) FROM finance.capture_jobs WHERE id=${sqlLiteral(original.job_id)}::uuid AND status='complete' AND capture_outcome='ingested')::text || ':' || (SELECT count(*) FROM finance.cash_movement_registry WHERE balance_transaction_id=${sqlLiteral(recordId)})::text;\n`,
    '1:1:1', 'one-receipt-one-finished-job-one-movement-after-lock-races');
  return {
    receiptId: original.receipt_id, jobId: original.job_id, duplicateStatuses: [duplicate.status, duplicateDuringMaterialize.status],
    heartbeat: renewed, materializeOutcome: materialized.outcome, completion: completion.finished.status,
    barrierEvidence: [heartbeatRace.barrierEvidence, materializeRace.barrierEvidence],
    logs: [...heartbeatRace.logs, ...materializeRace.logs], deadlocks: 0,
  };
}

async function runConcurrentMovementMaterialize(context, label, claims, eventBatches) {
  const markers = claims.map((_, index) => `GFC_MATERIALIZE_${index}_${nextFixtureTag(context)}=`);
  const actors = claims.map((claim, index) => serviceJsonActor(
    `public.finance_capture_materialize(${sqlLiteral(claim.job_id)}::uuid,${sqlLiteral(claim.lease_token)}::uuid,${Number(claim.lease_generation)},${sqlJson(v2ResultForEvents(eventBatches[index].events, eventBatches[index].links ?? []))})`,
    markers[index],
  ));
  const race = await runObservedAdvisoryLockCase(context, label, actors, {
    controllerLockSql: observedLockController('finance.event_ingestion.v1'),
  });
  const values = race.results.map((item, index) => parseMarkerJson(item.stdout, markers[index], label));
  for (const value of values) {
    if (value.status !== 'ingested' || value.outcome !== 'ingested') {
      const evidence = await safeMaterializationExceptionEvidence(context, values, label);
      if (evidence.length) lastSafeMaterializationFailure = evidence;
      throw new Error(`${label} materialization did not complete successfully (status=${value.status}, outcome=${value.outcome}, safe_exceptions=${JSON.stringify(evidence)}).`);
    }
  }
  return { values, barrierEvidence: race.barrierEvidence, logs: race.logs };
}

async function checkConcurrentCanonicalMovement(context) {
  const descriptors = [descriptorFor(context), descriptorFor(context)];
  const claims = [];
  for (let i = 0; i < descriptors.length; i++) {
    const receipt = await beginWebhook(context, descriptors[i], `canonical-race-begin-${i}`);
    if (receipt.status !== 'claimed') throw new Error('Canonical movement race could not claim both distinct receipt keys.');
    claims.push(receipt);
  }
  const tag = nextFixtureTag(context, 'bt');
  const event = buildV2MovementEvent({ recordId: tag, principalMinor: 1000, feeMinor: 20, netMinor: 980 });
  const race = await runConcurrentMovementMaterialize(context, 'two-receipt-one-movement', claims, [
    { events: [event] }, { events: [event] },
  ]);
  const results = race.values.map(value => value.event_results?.[0]?.status).sort();
  if (results.join(',') !== 'duplicate,recorded') throw new Error(`Canonical event results were ${results.join(',')}, expected duplicate+recorded.`);
  if (race.values[0].event_ids[0] !== race.values[1].event_ids[0]
    || race.values[0].transaction_ids[0] !== race.values[1].transaction_ids[0]) {
    throw new Error('Two receipt keys did not converge on the same persisted event and transaction.');
  }
  await assertQuery(context,
    `SELECT (SELECT count(*) FROM finance.source_events WHERE source_provider='stripe' AND source_account_id='acct_finance_capture_harness' AND source_livemode=false AND source_record_kind='balance_transaction' AND source_record_id=${sqlLiteral(tag)})::text || ':' || (SELECT count(*) FROM finance.cash_movement_registry WHERE provider='stripe' AND account_id='acct_finance_capture_harness' AND livemode=false AND balance_transaction_id=${sqlLiteral(tag)})::text || ':' || (SELECT count(*) FROM finance.processor_components WHERE source_event_id=(SELECT event_id FROM finance.cash_movement_registry WHERE provider='stripe' AND account_id='acct_finance_capture_harness' AND livemode=false AND balance_transaction_id=${sqlLiteral(tag)}));\n`,
    '1:1:3', 'canonical-race-one-event-and-components');
  return { statuses: results, barrier: race.barrierEvidence, eventId: race.values[0].event_ids[0], logs: race.logs };
}

async function checkSingleV2SignedMovement(context) {
  const descriptor = descriptorFor(context);
  const receipt = await beginWebhook(context, descriptor, 'signed-v2-begin');
  if (receipt.status !== 'claimed') throw new Error('Signed V2 fee fixture could not claim a receipt.');
  const recordId = nextFixtureTag(context, 'bt');
  const event = buildV2MovementEvent({ recordId, principalMinor: 1000, feeMinor: 30, netMinor: 970 });
  const result = await materializeJob(context, receipt, v2ResultForEvents([event]), 'signed-v2-materialize');
  if (result.status !== 'ingested' || result.event_ids?.length !== 1) {
    throw new Error('Signed V2 event did not materialize as exactly one cash movement.');
  }
  const projection = await runQuery(context,
    `SELECT count(*)::text || ':' || (SELECT principal_minor::text FROM finance.cash_movement_registry WHERE balance_transaction_id=${sqlLiteral(recordId)}) || ':' || (SELECT count(*) FROM finance.processor_components WHERE source_event_id=(SELECT event_id FROM finance.cash_movement_registry WHERE balance_transaction_id=${sqlLiteral(recordId)}))::text || ':' || (SELECT amount_minor::text FROM finance.processor_components WHERE source_event_id=(SELECT event_id FROM finance.cash_movement_registry WHERE balance_transaction_id=${sqlLiteral(recordId)}) AND component_id='fee:balance_transaction') || ':' || (SELECT amount_minor::text FROM finance.processor_components WHERE source_event_id=(SELECT event_id FROM finance.cash_movement_registry WHERE balance_transaction_id=${sqlLiteral(recordId)}) AND component_id='net:balance_transaction');\n`,
    'verify-signed-v2-principal-fee-net');
  if (projection.trim() !== '1:1000:3:30:970') throw new Error(`Signed V2 component projection was ${projection.trim()}.`);
  return { recordId, eventId: result.event_ids[0], eventCount: result.event_ids.length, projection: projection.trim() };
}

async function checkMaterializedReceiptReclaim(context) {
  const descriptor = descriptorFor(context);
  const original = await beginWebhook(context, descriptor, 'materialized-receipt-begin');
  if (original.status !== 'claimed') throw new Error('Materialized receipt fixture was not initially claimed.');
  const recordId = nextFixtureTag(context, 'bt');
  const event = buildV2MovementEvent({ recordId, principalMinor: 600, feeMinor: 10, netMinor: 590 });
  const materialized = await materializeJob(context, original, v2ResultForEvents([event]), 'commit-cash-before-receipt-finish');
  if (materialized.status !== 'ingested' || materialized.event_ids?.length !== 1) {
    throw new Error('Pre-ack cash materialization did not commit exactly one event.');
  }
  const checkpoint = await finishWebhook(context, original, 'no_op', 'pending', 'persist-pre-ack-domain-checkpoint');
  if (checkpoint.status !== 'incomplete' || checkpoint.domain_outcome !== 'no_op') {
    throw new Error('The successful domain dispatch was not persisted before receipt completion recovery.');
  }
  const jobBefore = await runQuery(context,
    `SELECT status||':'||lease_generation::text||':'||capture_outcome FROM finance.capture_jobs WHERE id=${sqlLiteral(original.job_id)}::uuid;\n`,
    'snapshot-completed-job-before-receipt-recovery');
  const busyClaims = await claimReceiptCompletions(context, 25, 'completion-claim-skips-live-receipt-lease');
  if (busyClaims.some(row => row.receipt_id === original.receipt_id)) {
    throw new Error('Receipt completion cron claimed an unexpired receipt lease.');
  }
  await setProcessingEnabled(context, false, 'pause-receipt-completion-claim');
  let pausedClaims;
  try {
    pausedClaims = await claimReceiptCompletions(context, 25, 'completion-claim-skips-processing-pause');
    if (pausedClaims.some(row => row.receipt_id === original.receipt_id)) {
      throw new Error('Receipt completion cron claimed while processing was paused.');
    }
  } finally {
    await setProcessingEnabled(context, true, 'resume-receipt-completion-claim');
  }
  await runQuery(context,
    `UPDATE finance.webhook_receipts SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=${sqlLiteral(original.receipt_id)}::uuid AND status='processing';\n`,
    'expire-receipt-after-materialization');
  const claimedRows = await claimReceiptCompletions(context, 25, 'cron-claims-expired-pre-ack-receipt');
  const replacement = claimedRows.find(row => row.receipt_id === original.receipt_id);
  if (claimedRows.length !== 1 || !replacement || replacement.job_id !== original.job_id
    || replacement.domain_outcome !== 'no_op' || replacement.finance_outcome !== 'ingested'
    || Number(replacement.lease_generation) <= Number(original.lease_generation)
    || replacement.lease_token === original.lease_token) {
    throw new Error('Completion cron did not return exactly the expired receipt with committed outcomes and a fresh fence.');
  }
  const jobAfterClaim = await runQuery(context,
    `SELECT status||':'||lease_generation::text||':'||capture_outcome FROM finance.capture_jobs WHERE id=${sqlLiteral(original.job_id)}::uuid;\n`,
    'verify-receipt-claim-did-not-reopen-cash-job');
  if (jobAfterClaim.trim() !== jobBefore.trim()) {
    throw new Error(`Receipt completion claim changed the completed cash job (${jobBefore.trim()} -> ${jobAfterClaim.trim()}).`);
  }
  const staleFinish = await finishWebhook(context, original, 'no_op', 'ingested', 'stale-pre-ack-finish');
  if (staleFinish.status !== 'stale') throw new Error('Old receipt fence was accepted after pre-ack receipt reclaim.');
  const staleFail = await runServiceJson(context,
    `public.finance_capture_fail(${sqlLiteral(original.receipt_id)}::uuid,'receipt',${sqlLiteral(original.lease_token)}::uuid,${Number(original.lease_generation)},'stale_receipt_failure',true)`,
    'stale-pre-ack-receipt-fail');
  if (staleFail.value !== false) throw new Error('Old receipt fence failed the fresh completion lease.');
  const finished = await finishWebhook(context, replacement, replacement.domain_outcome,
    replacement.finance_outcome, 'finish-pre-ack-from-committed-outcomes');
  if (finished.status !== 'complete') throw new Error('Receipt completion cron could not finish committed cash without replaying the webhook.');
  const claimsAfterComplete = await claimReceiptCompletions(context, 25, 'completion-claim-skips-terminal-receipt');
  if (claimsAfterComplete.some(row => row.receipt_id === original.receipt_id)) {
    throw new Error('Receipt completion cron reclaimed a terminal complete receipt.');
  }
  await assertQuery(context,
    `SELECT (SELECT count(*) FROM finance.cash_movement_registry WHERE balance_transaction_id=${sqlLiteral(recordId)})::text || ':' || (SELECT count(*) FROM finance.webhook_receipts WHERE id=${sqlLiteral(original.receipt_id)}::uuid AND status='complete' AND finance_outcome='ingested')::text || ':' || (SELECT count(*) FROM finance.capture_stage_results WHERE target_kind='receipt' AND target_id=${sqlLiteral(original.receipt_id)}::uuid AND stage='webhook.domain_dispatch' AND outcome='no_op')::text || ':' || (SELECT count(*) FROM finance.webhook_attempts WHERE receipt_id=${sqlLiteral(original.receipt_id)}::uuid AND safe_code='webhook_receipt_completion_claimed')::text;\n`,
    '1:1:1:1', 'pre-ack-cash-finished-from-persisted-checkpoints');
  return {
    receiptId: original.receipt_id, jobId: original.job_id,
    oldGeneration: Number(original.lease_generation), newGeneration: replacement.lease_generation,
    activeLeaseClaimCount: busyClaims.length,
    pausedClaimCount: pausedClaims.length,
    staleFinish: staleFinish.status, staleFail: staleFail.value,
    finalStatus: finished.status, cashJobUnchanged: jobBefore.trim() === jobAfterClaim.trim(),
    persistedMovementCount: 1,
  };
}

async function checkOverlappingBatchLockOrder(context) {
  const descriptors = [descriptorFor(context), descriptorFor(context)];
  const claims = [];
  for (let i = 0; i < descriptors.length; i++) {
    const receipt = await beginWebhook(context, descriptors[i], `overlap-batch-begin-${i}`);
    if (receipt.status !== 'claimed') throw new Error('Overlapping batch fixture could not claim both receipts.');
    claims.push(receipt);
  }
  const tag = nextFixtureTag(context, 'bt');
  const first = buildV2MovementEvent({ recordId: `${tag}a`, principalMinor: 1000, feeMinor: 0, netMinor: 1000 });
  const overlap = buildV2MovementEvent({ recordId: `${tag}z`, principalMinor: 200, feeMinor: 0, netMinor: 200 });
  const race = await runConcurrentMovementMaterialize(context, 'overlapping-batch-single', claims, [
    { events: [overlap, first] }, { events: [overlap] },
  ]);
  const eventResults = race.values.flatMap(value => value.event_results ?? []).map(item => item.status);
  if (eventResults.filter(status => status === 'recorded').length !== 2
    || eventResults.filter(status => status === 'duplicate').length !== 1) {
    throw new Error(`Overlapping batch outcomes were ${eventResults.join(',')}; expected two unique records and one duplicate.`);
  }
  await assertQuery(context,
    `SELECT (SELECT count(*) FROM finance.source_events WHERE source_provider='stripe' AND source_account_id='acct_finance_capture_harness' AND source_livemode=false AND source_record_kind='balance_transaction' AND source_record_id IN (${sqlLiteral(`${tag}a`)},${sqlLiteral(`${tag}z`)}))::text || ':' || (SELECT count(*) FROM finance.cash_movement_registry WHERE provider='stripe' AND account_id='acct_finance_capture_harness' AND livemode=false AND balance_transaction_id IN (${sqlLiteral(`${tag}a`)},${sqlLiteral(`${tag}z`)}))::text;\n`,
    '2:2', 'overlapping-batch-two-canonical-movements');
  return { batchInputOrder: [`${tag}z`, `${tag}a`], singleEvent: `${tag}z`, outcomes: eventResults, barrier: race.barrierEvidence, logs: race.logs };
}

async function checkStaleJobLease(context) {
  const descriptor = descriptorFor(context);
  const original = await beginWebhook(context, descriptor, 'stale-job-begin');
  if (original.status !== 'claimed') throw new Error('Stale job fixture did not receive its initial job lease.');
  await runQuery(context,
    `UPDATE finance.webhook_receipts SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=${sqlLiteral(original.receipt_id)}::uuid AND status='processing';\nUPDATE finance.capture_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=${sqlLiteral(original.job_id)}::uuid AND status='leased';\n`,
    'expire-original-job-lease');
  const reclaimed = (await claimJobs(context, 100, 'reclaim-expired-job-lease'))
    .find(item => item.job_id === original.job_id);
  if (!reclaimed || Number(reclaimed.lease_generation) <= Number(original.lease_generation)
    || reclaimed.lease_token === original.lease_token) {
    throw new Error('Expired job was not reclaimed with a rotated token and strictly newer generation.');
  }
  const staleRenew = await runServiceJson(context,
    `public.finance_capture_renew(${sqlLiteral(original.job_id)}::uuid,${sqlLiteral(original.lease_token)}::uuid,${Number(original.lease_generation)})`,
    'stale-job-renew');
  const staleMaterialize = await materializeJob(context, original, {} , 'stale-job-materialize');
  const staleFail = await runServiceJson(context,
    `public.finance_capture_fail(${sqlLiteral(original.job_id)}::uuid,'job',${sqlLiteral(original.lease_token)}::uuid,${Number(original.lease_generation)},'stale_worker_failure',true)`,
    'stale-job-fail');
  if (staleRenew.value !== false || staleMaterialize.status !== 'stale' || staleFail.value !== false) {
    throw new Error('A stale job worker renewed, materialized, or failed the replacement lease.');
  }
  return {
    oldGeneration: Number(original.lease_generation),
    newGeneration: Number(reclaimed.lease_generation),
    staleRenew: staleRenew.value,
    staleMaterialize: staleMaterialize.status,
    staleFail: staleFail.value,
  };
}

async function checkStaleReceiptLease(context) {
  const descriptor = descriptorFor(context);
  const original = await beginWebhook(context, descriptor, 'stale-receipt-begin');
  if (original.status !== 'claimed') throw new Error('Stale receipt fixture did not receive its initial receipt lease.');
  await runQuery(context,
    `UPDATE finance.webhook_receipts SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=${sqlLiteral(original.receipt_id)}::uuid AND status='processing';\nUPDATE finance.capture_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=${sqlLiteral(original.job_id)}::uuid AND status='leased';\n`,
    'expire-original-receipt-and-job-leases');
  const replacement = await beginWebhook(context, descriptor, 'reclaim-expired-receipt');
  if (replacement.status !== 'claimed' || replacement.receipt_id !== original.receipt_id
    || replacement.job_id !== original.job_id
    || Number(replacement.lease_generation) <= Number(original.lease_generation)
    || replacement.lease_token === original.lease_token) {
    throw new Error('Expired receipt was not reclaimed with the same durable identities and a newer fence.');
  }
  const staleFinish = await finishWebhook(context, original, 'no_op', 'ingested', 'stale-receipt-finish');
  const staleFail = await runServiceJson(context,
    `public.finance_capture_fail(${sqlLiteral(original.receipt_id)}::uuid,'receipt',${sqlLiteral(original.lease_token)}::uuid,${Number(original.lease_generation)},'stale_receipt_failure',true)`,
    'stale-receipt-fail');
  if (staleFinish.status !== 'stale' || staleFail.value !== false) {
    throw new Error('A stale receipt token finished or failed the replacement receipt lease.');
  }
  return {
    oldGeneration: Number(original.lease_generation),
    newGeneration: Number(replacement.lease_generation),
    staleFinish: staleFinish.status,
    staleFail: staleFail.value,
  };
}

async function checkEmptyNoMovementRejected(context) {
  const descriptor = descriptorFor(context);
  const receipt = await beginWebhook(context, descriptor, 'empty-no-movement-begin');
  if (receipt.status !== 'claimed') throw new Error('Empty no-movement payment fixture did not receive a job lease.');
  const invalid = await materializeJob(context, receipt, buildCaptureResult({ outcome: 'no_movement' }), 'empty-no-movement-materialize');
  if (invalid.outcome === 'no_movement' || invalid.status === 'no_movement' || Number(invalid.exception_count) < 1) {
    throw new Error('A claimed payment job accepted empty no-movement evidence with zero counts.');
  }
  await assertQuery(context,
    `SELECT count(*) FROM finance.capture_jobs WHERE id=${sqlLiteral(receipt.job_id)}::uuid AND status IN ('attention','failed') AND capture_outcome IS DISTINCT FROM 'no_movement';\n`,
    '1', 'empty-no-movement-does-not-complete-payment-job');
  await assertQuery(context,
    `SELECT count(*) FROM finance.capture_stage_results WHERE target_kind='job' AND target_id=${sqlLiteral(receipt.job_id)}::uuid AND stage='cash.materialize' AND outcome='no_movement';\n`,
    '0', 'empty-no-movement-has-no-completed-stage');
  const finish = await finishWebhook(context, receipt, 'no_op', 'no_movement', 'empty-no-movement-finish');
  if (finish.status === 'complete') throw new Error('Receipt finished after rejected empty no-movement materialization.');
  return { materializeStatus: invalid.status, outcome: invalid.outcome, exceptionCount: invalid.exception_count, finishStatus: finish.status };
}

async function materializePendingRefundNoMovement(context, { label, finishParent = true } = {}) {
  const tag = nextFixtureTag(context, 'refund');
  const descriptor = buildWebhookDescriptor(tag, {
    eventType: 'refund.updated', objectId: `re_${tag}`, objectKind: 'refund',
  });
  const receipt = await beginWebhook(context, descriptor, `${label}-begin`);
  if (receipt.status !== 'claimed') throw new Error(`${label} did not claim its parent webhook.`);
  const refundId = descriptor.object_id;
  const evidence = buildRefundWatchFixture(descriptor);
  const followupId = evidence.followupId;
  const result = buildCaptureResult({
    outcome: 'no_movement',
    observations: [evidence.observation],
    followups: [evidence.followup],
  });
  const materialized = await materializeJob(context, receipt, result, `${label}-materialize`);
  if (materialized.status !== 'no_movement' || materialized.outcome !== 'no_movement') {
    throw new Error(`${label} did not commit the evidenced no-movement outcome.`);
  }
  const watchSql = `SELECT (SELECT count(*) FROM finance.capture_followups WHERE followup_id=${sqlLiteral(followupId)} AND status='pending' AND terminal=false AND collection_complete=true)::text || ':' || (SELECT count(*) FROM finance.capture_jobs j JOIN finance.capture_followups f ON f.id=j.followup_id WHERE f.followup_id=${sqlLiteral(followupId)} AND j.kind='future_watch' AND j.blocking=false AND j.status='pending' AND j.next_attempt_at=f.next_attempt_at)::text;\n`;
  const watchCounts = await runQuery(context, watchSql, `${label}-verify-watch-pair`);
  if (watchCounts.trim() !== '1:1') throw new Error(`${label} created future-watch counts ${watchCounts.trim()}, expected exactly 1 followup and 1 due job.`);
  let finished = null;
  if (finishParent) {
    const completion = await finishAfterDomainCheckpoint(context, receipt, 'no_op', 'no_movement', `${label}-finish`);
    finished = completion.finished;
    if (finished.status !== 'complete') throw new Error(`${label} parent did not finish with its durable future watch pending.`);
    await assertQuery(context,
      `SELECT count(*) FROM finance.webhook_receipts WHERE id=${sqlLiteral(receipt.receipt_id)}::uuid AND status='complete' AND finance_outcome='no_movement';\n`,
      '1', `${label}-receipt-complete`);
  }
  return { descriptor, receipt, refundId, followupId, observation: evidence.observation, followup: evidence.followup, materialized, finished, watchCounts: watchCounts.trim() };
}

async function checkDurableFutureWatchAndAck(context, label = 'durable-watch-parent') {
  const fixture = await materializePendingRefundNoMovement(context, { label });
  return {
    outcome: fixture.materialized.outcome,
    followupId: fixture.followupId,
    pendingWatchCounts: fixture.watchCounts,
    parentAck: fixture.finished.status,
    receiptId: fixture.receipt.receipt_id,
  };
}

async function checkFutureWatchReschedules(context) {
  const fixture = await materializePendingRefundNoMovement(context, { label: 'reschedule-watch-parent' });
  await runQuery(context,
    `UPDATE finance.capture_jobs SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE followup_id=(SELECT id FROM finance.capture_followups WHERE followup_id=${sqlLiteral(fixture.followupId)});\n`,
    'make-first-empty-watch-due');
  const firstClaim = (await claimJobs(context, 100, 'claim-first-empty-watch'))
    .find(item => item.kind === 'future_watch' && item.facts?.followup_id === fixture.followupId);
  if (!firstClaim) throw new Error('The durable future watch did not enqueue a claimable child job.');
  const childDescriptor = fixture.descriptor;
  const childEvidence = buildRefundWatchRetryFixture(childDescriptor, fixture.followup);
  const childResult = buildCaptureResult({
    outcome: 'no_movement',
    observations: [childEvidence.observation],
    followups: [childEvidence.followup],
  });
  const firstResult = await materializeJob(context, firstClaim, childResult, 'first-empty-watch-materialize');
  if (firstResult.status !== 'no_movement') throw new Error('The complete empty provider collection did not materialize as no movement.');
  const rescheduled = await runQuery(context,
    `SELECT f.status || ':' || j.status || ':' || (f.next_attempt_at > clock_timestamp())::text || ':' || (f.lease_token IS NULL AND f.lease_expires_at IS NULL)::text || ':' || (j.lease_token IS NULL AND j.lease_expires_at IS NULL)::text || ':' || (SELECT count(*) FROM finance.capture_jobs j2 WHERE j2.followup_id=f.id)::text FROM finance.capture_followups f JOIN finance.capture_jobs j ON j.followup_id=f.id WHERE f.followup_id=${sqlLiteral(fixture.followupId)};\n`,
    'verify-first-empty-watch-reschedule');
  if (rescheduled.trim() !== 'pending:retryable:true:true:true:1') {
    throw new Error(`First empty provider collection left watch state ${rescheduled.trim()}, expected pending/retryable with one lease-free child job.`);
  }
  await runQuery(context,
    `UPDATE finance.capture_jobs SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=${sqlLiteral(firstClaim.job_id)}::uuid;\n`,
    'make-rescheduled-watch-due');
  const secondClaim = (await claimJobs(context, 100, 'reclaim-rescheduled-watch'))
    .find(item => item.job_id === firstClaim.job_id);
  if (!secondClaim || Number(secondClaim.lease_generation) <= Number(firstClaim.lease_generation)) {
    throw new Error('Rescheduled watch was deduplicated away instead of being claimable with a newer lease generation.');
  }
  return {
    followupId: fixture.followupId,
    childJobId: firstClaim.job_id,
    firstGeneration: Number(firstClaim.lease_generation),
    secondGeneration: Number(secondClaim.lease_generation),
    rescheduled: rescheduled.trim(),
  };
}

async function checkTerminalWatchClearsLease(context) {
  const fixture = await materializePendingRefundNoMovement(context, { label: 'terminal-watch-parent' });
  await runQuery(context,
    `UPDATE finance.capture_jobs SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE followup_id=(SELECT id FROM finance.capture_followups WHERE followup_id=${sqlLiteral(fixture.followupId)});\n`,
    'make-terminal-watch-due');
  const claim = (await claimJobs(context, 100, 'claim-terminal-watch'))
    .find(item => item.kind === 'future_watch' && item.facts?.followup_id === fixture.followupId);
  if (!claim) throw new Error('Terminal future-watch fixture did not receive a leased child job.');
  const terminalFollowup = {
    ...fixture.followup,
    next_attempt_at: '2035-01-03T00:00:00Z',
    terminal: true,
    collection_complete: true,
    proof: {
      ...fixture.followup.proof,
      provider_status: 'canceled',
    },
  };
  const observation = paymentLifecycleObservation(fixture.descriptor, {
    kind: 'refund_lifecycle', objectKind: 'refund', objectId: fixture.refundId,
    status: 'canceled', amountMinor: 250, currencyCode: 'USD',
  });
  const result = buildCaptureResult({ outcome: 'no_movement', observations: [observation], followups: [terminalFollowup] });
  const materialized = await materializeJob(context, claim, result, 'terminal-watch-materialize');
  if (materialized.status !== 'no_movement') throw new Error('Terminal watch result did not commit its no-movement outcome.');
  const state = await runQuery(context,
    `SELECT f.status || ':' || f.terminal::text || ':' || f.collection_complete::text || ':' || (f.lease_token IS NULL AND f.lease_expires_at IS NULL)::text || ':' || j.status || ':' || (j.lease_token IS NULL AND j.lease_expires_at IS NULL)::text FROM finance.capture_followups f JOIN finance.capture_jobs j ON j.followup_id=f.id WHERE f.followup_id=${sqlLiteral(fixture.followupId)};\n`,
    'verify-terminal-watch-lease-clear');
  if (state.trim() !== 'complete:true:true:true:complete:true') {
    throw new Error(`Terminal watch retained an invalid state or lease: ${state.trim()}.`);
  }
  return { followupId: fixture.followupId, childJobId: claim.job_id, materializeStatus: materialized.status, finalState: state.trim() };
}

async function checkWatchWebhookMaterializeLockOrder(context) {
  const fixture = await materializePendingRefundNoMovement(context, { label: 'watch-webhook-lock-parent' });
  await runQuery(context,
    `UPDATE finance.capture_jobs SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE followup_id=(SELECT id FROM finance.capture_followups WHERE followup_id=${sqlLiteral(fixture.followupId)});\n`,
    'make-watch-webhook-race-due');
  const watchClaim = (await claimJobs(context, 100, 'claim-watch-for-webhook-race'))
    .find(item => item.kind === 'future_watch' && item.facts?.followup_id === fixture.followupId);
  if (!watchClaim) throw new Error('Same-refund race did not claim the durable future-watch child job.');

  const webhookDescriptor = buildWebhookDescriptor(nextFixtureTag(context, 'e'), {
    eventType: 'refund.updated', objectId: fixture.refundId, objectKind: 'refund',
  });
  const webhookClaim = await beginWebhook(context, webhookDescriptor, 'begin-same-refund-webhook-race');
  if (webhookClaim.status !== 'claimed') throw new Error('Same-refund webhook did not receive an active receipt lease.');

  const recordId = nextFixtureTag(context, 'bt');
  const event = buildV2MovementEvent({
    recordId, eventType: 'processor.refund_disbursed', principalMinor: -250, feeMinor: 0, netMinor: -250,
  });
  const observation = paymentLifecycleObservation(webhookDescriptor, {
    kind: 'refund_lifecycle', objectKind: 'refund', objectId: fixture.refundId,
    status: 'succeeded', amountMinor: 250, currencyCode: 'USD', movementIds: [recordId],
  });
  const terminalFollowup = {
    ...fixture.followup,
    next_attempt_at: '2035-01-04T00:00:00Z',
    terminal: true,
    collection_complete: true,
    proof: {
      ...fixture.followup.proof,
      provider_status: 'succeeded',
      collection_count: 1,
      movement_ids: [recordId],
      movement_ids_digest: createHash('sha256').update(recordId).digest('hex'),
      observed_at: observation.occurred_at,
    },
  };
  const result = v2ResultForEvents([event], [], [observation]);
  result.followups = [terminalFollowup];
  result.proof.followup_count = 1;

  const markers = [
    `GFC_WATCH_RACE_${nextFixtureTag(context)}=`,
    `GFC_WEBHOOK_RACE_${nextFixtureTag(context)}=`,
  ];
  const claims = [watchClaim, webhookClaim];
  const actors = claims.map((claim, index) => serviceJsonActor(
    `public.finance_capture_materialize(${sqlLiteral(claim.job_id)}::uuid,${sqlLiteral(claim.lease_token)}::uuid,${Number(claim.lease_generation)},${sqlJson(result)})`,
    markers[index],
  ));
  const race = await runObservedAdvisoryLockCase(context, 'same-refund-watch-vs-webhook', actors, {
    controllerLockSql: observedLockController('finance.event_ingestion.v1'),
  });
  const materialized = race.results.map((item, index) => parseMarkerJson(item.stdout, markers[index], 'same-refund watch/webhook materialize'));
  const [watchResult, webhookResult] = materialized;
  if (webhookResult.status !== 'ingested' || webhookResult.outcome !== 'ingested'
    || !['ingested', 'stale'].includes(watchResult.status)) {
    const evidence = await safeMaterializationExceptionEvidence(context, materialized, 'same-refund watch/webhook materialize');
    if (evidence.length) lastSafeMaterializationFailure = evidence;
    throw new Error(`Same-refund outcomes were watch=${watchResult.status}/${watchResult.outcome}, webhook=${webhookResult.status}/${webhookResult.outcome}; expected watch ingested-or-stale and webhook ingested without a deadlock retry (safe_exceptions=${JSON.stringify(evidence)}).`);
  }
  const ingestedResults = materialized.filter(value => value.status === 'ingested' && value.outcome === 'ingested');
  const eventStatuses = ingestedResults.flatMap(value => value.event_results ?? []).map(item => item.status).sort();
  const expectedEventStatuses = watchResult.status === 'stale' ? 'recorded' : 'duplicate,recorded';
  if (eventStatuses.join(',') !== expectedEventStatuses) {
    throw new Error(`Same-refund event results were ${eventStatuses.join(',')}; expected ${expectedEventStatuses} for watch=${watchResult.status}.`);
  }
  if (ingestedResults.some(value => value.event_ids?.[0] !== webhookResult.event_ids?.[0]
    || value.transaction_ids?.[0] !== webhookResult.transaction_ids?.[0])) {
    throw new Error('The watch and webhook did not converge on the same accepted event and transaction.');
  }

  const completion = await finishAfterDomainCheckpoint(context, webhookClaim, 'no_op', 'ingested',
    'finish-same-refund-webhook-after-watch-race');
  if (completion.finished.status !== 'complete') {
    throw new Error(`Same-refund webhook receipt finished as ${completion.finished.status}, expected complete.`);
  }
  const state = await runQuery(context,
    `SELECT (SELECT count(*) FROM finance.source_events WHERE source_provider='stripe' AND source_account_id='acct_finance_capture_harness' AND source_livemode=false AND source_record_kind='balance_transaction' AND source_record_id=${sqlLiteral(recordId)} AND schema_version=2)::text || ':' || (SELECT count(*) FROM finance.cash_movement_registry WHERE provider='stripe' AND account_id='acct_finance_capture_harness' AND livemode=false AND balance_transaction_id=${sqlLiteral(recordId)})::text || ':' || (SELECT count(*) FROM finance.processor_components pc JOIN finance.cash_movement_registry r ON r.event_id=pc.source_event_id WHERE r.balance_transaction_id=${sqlLiteral(recordId)})::text || ':' || (SELECT count(*) FROM finance.capture_followups f JOIN finance.capture_jobs j ON j.followup_id=f.id WHERE f.followup_id=${sqlLiteral(fixture.followupId)} AND f.status='complete' AND j.status='complete')::text || ':' || (SELECT count(*) FROM finance.webhook_receipts WHERE id=${sqlLiteral(webhookClaim.receipt_id)}::uuid AND status='complete' AND finance_outcome='ingested')::text || ':' || (SELECT count(*) FROM finance.capture_jobs WHERE id=${sqlLiteral(webhookClaim.job_id)}::uuid AND status='complete' AND capture_outcome='ingested');\n`,
    'verify-same-refund-one-movement-terminal-watch-and-ack');
  if (state.trim() !== '1:1:3:1:1:1') {
    throw new Error(`Same-refund watch/webhook persisted state ${state.trim()}, expected one event, movement, component set, terminal watch, completed receipt and completed webhook job.`);
  }
  return {
    followupId: fixture.followupId,
    watchJobId: watchClaim.job_id,
    webhookJobId: webhookClaim.job_id,
    eventId: webhookResult.event_ids[0],
    watchMaterializeStatus: watchResult.status,
    webhookMaterializeStatus: webhookResult.status,
    eventStatuses,
    receiptStatus: completion.finished.status,
    finalState: state.trim(),
    barrierEvidence: race.barrierEvidence,
    logs: race.logs,
    deadlocks: 0,
  };
}

async function checkMovementRootDirections(context) {
  const specifications = [
    ['processor.payment_received', 1000, 0, 1000],
    ['processor.refund_disbursed', -250, 0, -250],
    ['processor.dispute_withdrawal', -300, 0, -300],
    ['processor.dispute_reinstatement', 300, 0, 300],
    ['processor.transfer_sent', -400, 0, -400],
    ['processor.transfer_reversed', 400, 0, 400],
    ['processor.bank_payout', -500, 0, -500],
    ['processor.bank_payout_return', 500, 0, 500],
    ['processor.fee_disbursed', 0, 20, -20],
    ['processor.fee_refunded', 0, -20, 20],
    ['processor.application_fee_received', 70, 0, 70],
    ['processor.application_fee_refunded', -70, 0, -70],
  ];
  const recordIds = [];
  const expected = [];
  const eventIds = [];
  for (const [eventType, principal, fee, net] of specifications) {
    const tag = nextFixtureTag(context, 'bt');
    const recordId = tag;
    const isApplicationFee = eventType.startsWith('processor.application_fee_');
    const isApplicationRefund = eventType === 'processor.application_fee_refunded';
    const feeId = `fee_${tag}`;
    const descriptor = buildWebhookDescriptor(nextFixtureTag(context, 'e'), {
      eventType: isApplicationFee ? (isApplicationRefund ? 'application_fee.refund.updated' : 'application_fee.created') : 'charge.succeeded',
      objectId: isApplicationFee ? (isApplicationRefund ? `fr_${tag}` : feeId) : `ch_${tag}`,
      objectKind: isApplicationFee ? (isApplicationRefund ? 'application_fee_refund' : 'application_fee') : 'charge',
      accountId: isApplicationFee ? `acct_payer${tag}` : 'acct_finance_capture_harness',
      applicationFeeId: isApplicationRefund ? feeId : null,
    });
    const payerId = isApplicationFee ? await seedApplicationFeePayer(context, descriptor.account_id) : null;
    const receipt = await beginWebhook(context, descriptor, `begin-root-${eventType}`);
    if (receipt.status !== 'claimed') throw new Error(`Could not claim root fixture for ${eventType}.`);
    const event = buildV2MovementEvent({ recordId, eventType, principalMinor: principal, feeMinor: fee, netMinor: net });
    const links = isApplicationFee ? [applicationFeeContextLink(descriptor, event, payerId)] : [];
    const observations = isApplicationFee ? [
      applicationFeeObservation(descriptor, payerId, { status: isApplicationRefund ? 'refunded' : 'collected' }),
      applicationFeeRefundCollectionObservation(descriptor, isApplicationRefund ? 1 : 0),
      ...(isApplicationRefund ? [applicationFeeRefundObservation(descriptor, recordId)] : []),
    ] : [];
    const materialized = await materializeJob(context, receipt,
      v2ResultForEvents([event], links, observations), `materialize-root-${eventType}`);
    if (materialized.status !== 'ingested' || materialized.event_results?.[0]?.status !== 'recorded') {
      throw new Error(`Whitelisted root ${eventType} did not record exactly once (status=${materialized.status}).`);
    }
    recordIds.push(recordId);
    expected.push(`${eventType}:${principal}`);
    eventIds.push(materialized.event_ids[0]);
  }
  expected.sort();
  const arraySql = `ARRAY[${recordIds.map(sqlLiteral).join(',')}]::text[]`;
  const actual = await runQuery(context,
    `SELECT count(*)::text || ':' || coalesce(string_agg(r.event_type||':'||r.principal_minor::text,',' ORDER BY r.event_type), '') || ':' || (SELECT count(*) FROM finance.processor_components pc WHERE pc.source_event_id=ANY(ARRAY(SELECT r2.event_id FROM finance.cash_movement_registry r2 WHERE r2.balance_transaction_id=ANY(${arraySql}))))::text FROM finance.cash_movement_registry r WHERE r.balance_transaction_id=ANY(${arraySql});\n`,
    'verify-whitelisted-signed-root-directions');
  const expectedText = `12:${expected.join(',')}:36`;
  if (actual.trim() !== expectedText) throw new Error(`Signed movement roots were ${actual.trim()}, expected ${expectedText}.`);
  return { roots: specifications.length, sourceEventIds: eventIds, signedPrincipalSummary: expected.join(','), components: 36 };
}

async function checkMultiplePartialRefunds(context) {
  const chargeId = `ch_${nextFixtureTag(context, 'origin')}`;
  const recordIds = [];
  const refundIds = [];
  const expected = [];
  for (const [index, amount] of [250, 300].entries()) {
    const tag = nextFixtureTag(context, 'refund');
    const descriptor = buildWebhookDescriptor(nextFixtureTag(context, 'e'), {
      eventType: 'charge.refunded', objectId: chargeId, objectKind: 'charge',
    });
    const receipt = await beginWebhook(context, descriptor, `begin-partial-refund-${index + 1}`);
    if (receipt.status !== 'claimed') throw new Error('Partial-refund receipt could not be claimed.');
    const event = buildV2MovementEvent({
      recordId: `bt_${tag}`, eventType: 'processor.refund_disbursed',
      principalMinor: -amount, feeMinor: 0, netMinor: -amount,
    });
    const link = {
      kind: 'contextual_reference', provider: 'stripe', account_id: 'acct_finance_capture_harness',
      livemode: false, left_kind: 'refund', left_id: `re_${tag}`,
      right_kind: 'charge', right_id: chargeId, identity_equivalent: false,
    };
    const result = await materializeJob(context, receipt, v2ResultForEvents([event], [link]), `materialize-partial-refund-${index + 1}`);
    if (result.status !== 'ingested' || result.event_results?.[0]?.status !== 'recorded') {
      throw new Error(`Partial refund ${index + 1} did not persist as its own cash movement.`);
    }
    recordIds.push(`bt_${tag}`);
    refundIds.push(`re_${tag}`);
    expected.push({ recordId: `bt_${tag}`, principal: -amount });
  }
  const ids = `ARRAY[${recordIds.map(sqlLiteral).join(',')}]::text[]`;
  const refunds = `ARRAY[${refundIds.map(sqlLiteral).join(',')}]::text[]`;
  const actual = await runQuery(context,
    `SELECT count(*)::text || ':' || coalesce(string_agg(r.balance_transaction_id||':'||r.principal_minor::text,',' ORDER BY r.balance_transaction_id), '') || ':' || (SELECT count(*) FROM finance.capture_operation_links l WHERE l.link_kind='contextual_reference' AND l.left_kind='refund' AND l.right_kind='charge' AND l.right_id=${sqlLiteral(chargeId)} AND l.left_id=ANY(${refunds}))::text FROM finance.cash_movement_registry r WHERE r.balance_transaction_id=ANY(${ids});\n`,
    'verify-separate-linked-partial-refunds');
  const expectedMovementText = expected.sort((a, b) => a.recordId.localeCompare(b.recordId))
    .map(item => `${item.recordId}:${item.principal}`).join(',');
  if (actual.trim() !== `2:${expectedMovementText}:2`) {
    throw new Error(`Partial refund rows/links were ${actual.trim()}, expected 2:${expectedMovementText}:2.`);
  }
  return { chargeId, distinctBalanceTransactions: recordIds, linkedRefunds: refundIds, signedPrincipals: expected, linkCount: 2 };
}

async function checkRequiredDomainStagesBlockAck(context) {
  const purchaseId = randomUuid();
  const descriptor = descriptorFor(context, {
    eventType: 'checkout.session.completed',
    objectId: `cs_${nextFixtureTag(context, 'checkout')}`,
    objectKind: 'checkout_session',
  });
  const baseFacts = {
    purchase_id: purchaseId, amount_cents: '1000', currency_code: 'USD',
    stripe_checkout_session_id: descriptor.object_id,
  };
  const refundedFacts = { ...baseFacts, refund_marker_at: '2026-12-10T10:00:00Z' };
  await runQuery(context,
    `BEGIN;\nSELECT finance.enqueue_capture_source('purchase',${sqlLiteral(purchaseId)},'purchase_paid',NULL,${sqlJson(baseFacts)});\nSELECT finance.enqueue_capture_source('purchase',${sqlLiteral(purchaseId)},'purchase_refunded',NULL,${sqlJson(refundedFacts)});\nCOMMIT;\n`,
    'seed-required-purchase-stages');
  const receipt = await beginWebhook(context, descriptor, 'required-domain-parent-begin');
  if (receipt.status !== 'claimed') throw new Error('Required-domain-stage parent receipt was not claimed.');
  const movement = buildV2MovementEvent({
    recordId: nextFixtureTag(context, 'bt'), principalMinor: 1000, feeMinor: 10, netMinor: 990,
  });
  const materialized = await materializeJob(context, receipt,
    v2ResultForEvents([movement]),
    'materialize-required-domain-parent');
  if (materialized.status !== 'ingested') throw new Error('Required-domain-stage parent materialization did not persist its cash event.');
  const completion = await finishAfterDomainCheckpoint(context, receipt, 'completed', 'ingested', 'finish-with-required-domain-stages-pending');
  const blocked = completion.finished;
  if (blocked.status === 'complete') throw new Error('Parent webhook acknowledged while commission/refund-void obligations were unresolved.');

  const stages = [
    ['commission.create', 'no_op', 'affiliate_no_member_identity'],
    ['refund.record', 'no_op', 'refund_already_recorded'],
    ['commission.void', 'no_op', 'no_pending_commissions'],
  ];
  const stageResults = [];
  for (const [stage, outcome, safeCode] of stages) {
    const result = await runServiceJson(context,
      `public.finance_capture_note_domain_result('purchase',${sqlLiteral(purchaseId)},${sqlLiteral(stage)},${sqlLiteral(outcome)},${sqlLiteral(safeCode)},'{}'::jsonb)`,
      `record-required-stage-${stage}`);
    if (result.value.status !== 'recorded') throw new Error(`Required domain stage ${stage} was not durably recorded.`);
    stageResults.push({ stage, status: result.value.status, outcome });
  }
  await runQuery(context,
    `UPDATE finance.webhook_receipts SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=${sqlLiteral(receipt.receipt_id)}::uuid AND status='pending';\n`,
    'make-domain-stage-receipt-completion-due');
  const claimedRows = await claimReceiptCompletions(context, 25, 'cron-claims-domain-stage-completion');
  const replacement = claimedRows.find(row => row.receipt_id === receipt.receipt_id);
  if (claimedRows.length !== 1 || !replacement || replacement.job_id !== receipt.job_id
    || replacement.domain_outcome !== 'completed' || replacement.finance_outcome !== 'ingested'
    || replacement.lease_token === receipt.lease_token
    || Number(replacement.lease_generation) <= Number(receipt.lease_generation)) {
    throw new Error('Cron did not reclaim the pending successful domain checkpoint with persisted cash outcome.');
  }
  const beforeFinish = await runQuery(context,
    `SELECT (SELECT count(*) FROM finance.capture_stage_results WHERE target_kind='domain_source' AND source_kind='purchase' AND source_reference=${sqlLiteral(purchaseId)} AND stage IN ('commission.create','refund.record','commission.void'))::text || ':' || (SELECT count(*) FROM finance.capture_stage_results WHERE target_kind='receipt' AND target_id=${sqlLiteral(receipt.receipt_id)}::uuid AND stage='webhook.domain_dispatch')::text;\n`,
    'snapshot-domain-dispatch-before-receipt-recovery');
  if (beforeFinish.trim() !== '3:1') throw new Error(`Domain checkpoints before cron recovery were ${beforeFinish.trim()}, expected three domain stages and one dispatch.`);
  const staleFinish = await finishWebhook(context, receipt, 'completed', 'ingested', 'stale-domain-stage-finish');
  const staleFail = await runServiceJson(context,
    `public.finance_capture_fail(${sqlLiteral(receipt.receipt_id)}::uuid,'receipt',${sqlLiteral(receipt.lease_token)}::uuid,${Number(receipt.lease_generation)},'stale_receipt_failure',true)`,
    'stale-domain-stage-fail');
  if (staleFinish.status !== 'stale' || staleFail.value !== false) {
    throw new Error('The expired receipt fence remained valid after completion cron reclaim.');
  }
  const completed = await finishWebhook(context, replacement, replacement.domain_outcome,
    replacement.finance_outcome, 'finish-after-required-domain-stages-cron-claim');
  if (completed.status !== 'complete') throw new Error('Parent webhook did not become finishable after all required domain stages recorded.');
  const afterFinish = await runQuery(context,
    `SELECT (SELECT count(*) FROM finance.capture_stage_results WHERE target_kind='domain_source' AND source_kind='purchase' AND source_reference=${sqlLiteral(purchaseId)} AND stage IN ('commission.create','refund.record','commission.void'))::text || ':' || (SELECT count(*) FROM finance.capture_stage_results WHERE target_kind='receipt' AND target_id=${sqlLiteral(receipt.receipt_id)}::uuid AND stage='webhook.domain_dispatch')::text;\n`,
    'verify-cron-finish-did-not-replay-domain-work');
  if (afterFinish.trim() !== beforeFinish.trim()) {
    throw new Error(`Receipt completion repeated domain work (${beforeFinish.trim()} -> ${afterFinish.trim()}).`);
  }
  await assertQuery(context,
    `SELECT count(*) FROM finance.webhook_receipts WHERE id=${sqlLiteral(receipt.receipt_id)}::uuid AND status='complete';\n`,
    '1', 'required-domain-parent-acknowledged-after-stages');
  return {
    purchaseId, requiredStages: stages.map(item => item[0]), blockedStatus: blocked.status,
    finalStatus: completed.status, stageResults, staleFinish: staleFinish.status,
    staleFail: staleFail.value, noDomainReplay: beforeFinish.trim() === afterFinish.trim(),
  };
}

async function checkPerMovementCutover(context) {
  const descriptor = descriptorFor(context, { eventType: 'charge.succeeded' });
  const receipt = await beginWebhook(context, descriptor, 'precutover-movement-begin');
  if (receipt.status !== 'claimed') throw new Error('Per-movement cutover fixture did not claim its batch webhook.');
  const recordId = nextFixtureTag(context, 'bt');
  const historicalEvent = buildV2MovementEvent({
    recordId, principalMinor: 100, feeMinor: 0, netMinor: 100,
    occurredAt: '2026-11-30T23:59:59Z',
  });
  const materialized = await materializeJob(context, receipt,
    buildCaptureResult({ outcome: 'ingested', events: [historicalEvent] }),
    'materialize-per-movement-cutover');
  if (materialized.outcome === 'ingested' || Number(materialized.exception_count) < 1) {
    throw new Error('A pre-cutover balance transaction was ingested because its enclosing webhook was post-cutover.');
  }
  await assertQuery(context,
    `SELECT (SELECT (event_created_at>'2026-12-01T00:00:00Z'::timestamptz)::text FROM finance.webhook_receipts WHERE id=${sqlLiteral(receipt.receipt_id)}::uuid) || ':' || (SELECT count(*) FROM finance.source_events WHERE source_record_kind='balance_transaction' AND source_record_id=${sqlLiteral(recordId)})::text || ':' || (SELECT count(*) FROM finance.cash_movement_registry WHERE balance_transaction_id=${sqlLiteral(recordId)})::text;\n`,
    'true:0:0', 'movement-cutover-uses-balance-transaction-time');
  return {
    eventCreatedEpoch: descriptor.created,
    movementOccurredAt: historicalEvent.occurred_at,
    outcome: materialized.outcome,
    exceptionCount: materialized.exception_count,
    registryRows: 0,
    sourceEventRows: 0,
  };
}

function invalidMovementResult(context, prefix) {
  const event = buildV2MovementEvent({
    recordId: nextFixtureTag(context, 'bt'), principalMinor: 100, feeMinor: 0, netMinor: 100,
  });
  event.event_key += ':invalid';
  return buildCaptureResult({ outcome: 'ingested', events: [event] });
}

async function beginInvalidMaterializationFixture(context, label) {
  const descriptor = descriptorFor(context);
  const receipt = await beginWebhook(context, descriptor, `${label}-begin`);
  if (receipt.status !== 'claimed') throw new Error(`${label} did not claim its webhook job.`);
  return { descriptor, receipt, result: invalidMovementResult(context, label) };
}

async function checkExpectedExceptionCommit(context) {
  const fixture = await beginInvalidMaterializationFixture(context, 'exception-commit');
  const result = await materializeJob(context, fixture.receipt, fixture.result, 'materialize-caught-invalid-event-commit');
  if (result.outcome === 'ingested' || Number(result.exception_count) !== 1 || !result.exception_ids?.[0]) {
    throw new Error('Caught canonical validation failure did not return one sanitized persisted exception.');
  }
  await assertQuery(context,
    `SELECT count(*) FROM finance.exceptions WHERE id=${sqlLiteral(result.exception_ids[0])}::uuid;\n`,
    '1', 'caught-exception-committed-with-outer-transaction');
  await assertQuery(context,
    `SELECT count(*) FROM finance.source_events WHERE source_record_kind='balance_transaction' AND source_record_id=${sqlLiteral(fixture.result.events[0].source.record_id)};\n`,
    '0', 'failed-canonical-event-left-no-ledger-row');
  return { exceptionId: result.exception_ids[0], status: result.status, outcome: result.outcome, exceptionCount: result.exception_count };
}

async function checkOuterRollbackException(context) {
  const fixture = await beginInvalidMaterializationFixture(context, 'exception-rollback');
  const marker = `GFC_ROLLBACK_EXCEPTION_${nextFixtureTag(context)}=`;
  const expression = `public.finance_capture_materialize(${sqlLiteral(fixture.receipt.job_id)}::uuid,${sqlLiteral(fixture.receipt.lease_token)}::uuid,${Number(fixture.receipt.lease_generation)},${sqlJson(fixture.result)})`;
  const sql = `${serviceTransactionPrefix()}\n${markerSelect(expression, marker)}\nROLLBACK;\n`;
  const output = await runQuery(context, sql, 'rollback-caught-materialization-exception');
  const result = parseMarkerJson(output, marker, 'outer rollback materialization');
  if (Number(result.exception_count) !== 1 || !result.exception_ids?.[0]) {
    throw new Error('Materialization did not expose the caught exception before outer rollback.');
  }
  await assertQuery(context,
    `SELECT count(*) FROM finance.exceptions WHERE id=${sqlLiteral(result.exception_ids[0])}::uuid;\n`,
    '0', 'outer-rollback-removes-exception-claim');
  await assertQuery(context,
    `SELECT count(*) FROM finance.capture_stage_results WHERE target_kind='job' AND target_id=${sqlLiteral(fixture.receipt.job_id)}::uuid AND stage='cash.materialize';\n`,
    '0', 'outer-rollback-removes-materialization-stage');
  return { exceptionId: result.exception_ids[0], returnedBeforeRollback: true, persistedAfterRollback: false };
}

async function checkDeferredCommitFailure(context) {
  const fixture = await beginInvalidMaterializationFixture(context, 'exception-deferred-failure');
  const marker = `GFC_DEFERRED_EXCEPTION_${nextFixtureTag(context)}=`;
  const parent = `gfc_deferred_parent_${context.nextCaseId().toString(36)}`;
  const child = `gfc_deferred_child_${context.nextCaseId().toString(36)}`;
  const expression = `public.finance_capture_materialize(${sqlLiteral(fixture.receipt.job_id)}::uuid,${sqlLiteral(fixture.receipt.lease_token)}::uuid,${Number(fixture.receipt.lease_generation)},${sqlJson(fixture.result)})`;
  const sql = `BEGIN;\nCREATE TEMP TABLE ${quoteIdentifier(parent)} (id integer primary key);\nCREATE TEMP TABLE ${quoteIdentifier(child)} (parent_id integer references ${quoteIdentifier(parent)}(id) deferrable initially deferred);\nINSERT INTO ${quoteIdentifier(child)} VALUES (7);\nSET LOCAL statement_timeout='60s';\nSET LOCAL lock_timeout='45s';\nSET LOCAL ROLE service_role;\nSELECT set_config('request.jwt.claim.role','service_role',true);\nSELECT set_config('request.jwt.claims','{"role":"service_role"}',true);\n${markerSelect(expression, marker)}\nCOMMIT;\n`;
  const logPath = context.addLog('deferred-commit-failure');
  const invocation = buildPsqlInvocation(context.database, context.nextAppName(), ['-f', '-']);
  const execution = await runProcess(invocation.command, invocation.args, {
    input: sql, logPath, timeoutMs: 30_000, env: dockerEnvironment(),
  });
  const combined = `${execution.stdout}\n${execution.stderr}`;
  if (execution.timedOut || execution.spawnError || execution.stdinError || execution.outputError
    || execution.logError || execution.captureTruncated || execution.code === 0
    || !/violates foreign key constraint/i.test(combined)) {
    throw new Error(`Deferred commit did not fail for the expected local constraint (exit=${execution.code}); see ${logPath}.`);
  }
  const result = parseMarkerJson(execution.stdout, marker, 'deferred-commit materialization');
  if (Number(result.exception_count) !== 1 || !result.exception_ids?.[0]) {
    throw new Error('Deferred-failure transaction did not return its caught exception before COMMIT.');
  }
  await assertQuery(context,
    `SELECT count(*) FROM finance.exceptions WHERE id=${sqlLiteral(result.exception_ids[0])}::uuid;\n`,
    '0', 'deferred-commit-rollback-removes-exception');
  await assertQuery(context,
    `SELECT count(*) FROM finance.capture_stage_results WHERE target_kind='job' AND target_id=${sqlLiteral(fixture.receipt.job_id)}::uuid AND stage='cash.materialize';\n`,
    '0', 'deferred-commit-rollback-removes-stage');
  return { exceptionId: result.exception_ids[0], expectedCommitError: true, persistedAfterFailure: false, log: logPath };
}

async function prepareDatabase(report, context, migrations) {
  const preflightLog = path.join(context.logsDir, 'preflight.log');
  const docker = await runDocker(['inspect', '--format', '{{if .State.Running}}true{{else}}false{{end}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}', CONTAINER], {
    logPath: preflightLog, timeoutMs: 15_000,
  });
  assertCommandSuccess(docker, `Required local container ${CONTAINER} inspection`);
  const [running, health] = docker.stdout.trim().split('|');
  if (running !== 'true' || health === 'unhealthy') throw new Error(`Required local container preflight failed (running=${running}, health=${health}).`);

  const template = await runPsql(preflightLog, 'postgres', 'gfc_preflight_template',
    `SELECT COALESCE((SELECT datallowconn FROM pg_database WHERE datname = ${sqlLiteral(TEMPLATE_DATABASE)}), false);\n`,
    { timeoutMs: 15_000 });
  assertCommandSuccess(template, 'Approved local template database check');
  if (template.stdout.trim() !== 't') throw new Error('The exact approved local template is absent or does not allow local connections.');

  const socket = await runPsql(preflightLog, 'postgres', 'gfc_preflight_socket', 'SELECT current_database() = \'postgres\';\n', { timeoutMs: 15_000 });
  assertCommandSuccess(socket, 'Pinned local PostgreSQL socket check');
  if (socket.stdout.trim() !== 't') throw new Error('The pinned local PostgreSQL socket did not return the expected database identity.');

  const existing = await runPsql(preflightLog, 'postgres', 'gfc_preflight_unique_name',
    `SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = ${sqlLiteral(context.database)});\n`, { timeoutMs: 15_000 });
  assertCommandSuccess(existing, 'Generated clone name collision check');
  if (existing.stdout.trim() !== 'f') throw new Error('Generated local clone name already exists; refusing to touch it.');

  const create = await runPsql(preflightLog, 'postgres', 'gfc_create_owned_clone',
    `CREATE DATABASE ${quoteIdentifier(context.database)} WITH TEMPLATE ${quoteIdentifier(TEMPLATE_DATABASE)};\n`,
    { timeoutMs: 60_000 });
  assertCommandSuccess(create, 'Fresh local concurrency clone creation');
  report.databaseCreated = true;

  const identity = await runPsql(preflightLog, context.database, 'gfc_clone_identity',
    `SELECT current_database() = ${sqlLiteral(context.database)};\n`, { timeoutMs: 15_000 });
  assertCommandSuccess(identity, 'Fresh clone identity check');
  if (identity.stdout.trim() !== 't') throw new Error('Fresh clone connection resolved to an unexpected database.');

  report.migrations = [];
  for (const migration of migrations) {
    const logPath = context.addLog(`migration-${migration}`);
    const sql = await readFile(path.join(MIGRATIONS_DIR, migration), 'utf8');
    const result = await runPsql(logPath, context.database, context.nextAppName(), sql, {
      timeoutMs: 180_000, extraArgs: ['-f', '-'],
    });
    assertCommandSuccess(result, `Apply ${migration} to owned local clone`);
    report.migrations.push({ file: migration, completed: true, log: logPath });
  }
}

async function cleanupOwnedDatabase(report, context) {
  for (const session of [...context.activeSessions]) session.kill();
  for (const session of [...context.activeSessions]) {
    try { await session.waitForClose(3_000); } catch { }
  }
  if (report.databaseCreated !== true) return;
  if (context.database === TEMPLATE_DATABASE || !context.database.startsWith('gxcap_conc_')) {
    throw new Error('Refusing cleanup: database is not a verified owned concurrency clone.');
  }
  const logPath = context.addLog('cleanup-owned-clone');
  const appName = context.nextAppName();
  const terminateSql = `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = ${sqlLiteral(context.database)} AND pid <> pg_backend_pid();\n`;
  const terminate = await runPsql(logPath, 'postgres', appName, terminateSql, { timeoutMs: 20_000 });
  assertCommandSuccess(terminate, 'Terminate sessions in owned local clone');
  let remaining = 1;
  const deadline = Date.now() + 12_000;
  while (remaining !== 0 && Date.now() < deadline) {
    const probe = await runPsql(logPath, 'postgres', appName,
      `SELECT count(*) FROM pg_stat_activity WHERE datname = ${sqlLiteral(context.database)};\n`, { timeoutMs: 10_000 });
    assertCommandSuccess(probe, 'Verify owned local clone has no sessions');
    remaining = Number(probe.stdout.trim());
    if (!Number.isInteger(remaining)) throw new Error('Could not parse session count for owned clone cleanup.');
    if (remaining !== 0) {
      const retry = await runPsql(logPath, 'postgres', appName, terminateSql, { timeoutMs: 10_000 });
      assertCommandSuccess(retry, 'Retry termination in owned local clone');
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  if (remaining !== 0) throw new Error(`Sessions remain on owned clone ${context.database}; clone retained for inspection.`);
  const drop = await runPsql(logPath, 'postgres', appName,
    `DROP DATABASE ${quoteIdentifier(context.database)};\n`, { timeoutMs: 30_000 });
  assertCommandSuccess(drop, 'Drop owned local clone');
  const verify = await runPsql(logPath, 'postgres', appName,
    `SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = ${sqlLiteral(context.database)});\n`, { timeoutMs: 10_000 });
  assertCommandSuccess(verify, 'Verify owned local clone removal');
  if (verify.stdout.trim() !== 'f') throw new Error(`Owned clone ${context.database} remains after cleanup.`);
  report.cleanedUp = true;
  report.cleanupLog = logPath;
}

async function run() {
  if (process.argv.length > 2) throw new Error('Usage: node scripts/finance-capture-concurrency.mjs');
  const runId = makeRunId();
  const database = cloneDatabaseName(runId);
  const logsDir = await mkdtemp(path.join(tmpdir(), `gymx2-finance-capture-${runId}-`));
  const reportPath = path.join(logsDir, 'report.json');
  const report = {
    runId, startedAt: new Date().toISOString(), container: CONTAINER,
    dockerHost: DOCKER_HOST, templateDatabase: TEMPLATE_DATABASE,
    migrationCutoff: MIGRATION_CUTOFF, heldMigrationExcluded: HELD_MIGRATION,
    database, logsDir, reportPath, migrations: [], suites: [], checks: [],
    expectedChecks: REQUIRED_CHECKS, success: false,
  };
  const context = createContext({ database, logsDir, runSuffix: runId.slice(-8) });
  try {
    // Readiness is checked before contacting Docker or PostgreSQL.
    const migrations = await migrationInventory();
    await prepareDatabase(report, context, migrations);
    for (const suite of REQUIRED_SUITES) await runTapSuite(context, suite, report);
    await initializeCaptureConfiguration(context);
    await recordCheck(report, 'concurrent same-event receipt begin has one claim and one busy-or-duplicate result',
      () => checkConcurrentBegin(context));
    await recordCheck(report, 'active duplicate begin races safely with job heartbeat and materialization',
      () => checkDuplicateBeginHeartbeatMaterialize(context));
    await recordCheck(report, 'two receipt keys racing one canonical movement commit one financial event',
      () => checkConcurrentCanonicalMovement(context));
    await recordCheck(report, 'overlapping multi-event batch and single event serialize on the global ingestion lock',
      () => checkOverlappingBatchLockOrder(context));
    await recordCheck(report, 'replacement job lease fences stale renew, materialize, and fail calls',
      () => checkStaleJobLease(context));
    await recordCheck(report, 'replacement receipt lease fences stale finish and fail calls',
      () => checkStaleReceiptLease(context));
    await recordCheck(report, 'cron claims an expired pre-ack receipt and finishes committed cash without replaying the webhook',
      () => checkMaterializedReceiptReclaim(context));
    await recordCheck(report, 'pending commission completion can be reclaimed after its stage records without rerunning domain work',
      () => checkRequiredDomainStagesBlockAck(context));
    await recordCheck(report, 'source and outbox writes commit and roll back atomically',
      () => checkSourceOutboxAtomicity(context));
    await recordCheck(report, 'signed version-2 fee components materialize as one cash event',
      () => checkSingleV2SignedMovement(context));
    await recordCheck(report, 'processing pause retains active capture jobs without claiming them',
      () => checkProcessingPause(context));
    await recordCheck(report, 'expected exception commits only when the enclosing transaction commits',
      () => checkExpectedExceptionCommit(context));
    await recordCheck(report, 'outer rollback and deferred commit failure leave no persisted exception claim', async () => ({
      outerRollback: await checkOuterRollbackException(context),
      deferredCommitFailure: await checkDeferredCommitFailure(context),
    }));
    await recordCheck(report, 'evidenced no-movement parent acknowledgment requires a durable future watch',
      () => checkDurableFutureWatchAndAck(context));
    await recordCheck(report, 'empty no-movement result for a claimed payment job is rejected',
      () => checkEmptyNoMovementRejected(context));
    await recordCheck(report, 'pending future watch alone does not block parent acknowledgment',
      () => checkDurableFutureWatchAndAck(context, 'pending-watch-does-not-block-parent'));
    await recordCheck(report, 'unresolved commission and refund-void obligations block parent acknowledgment', async () => {
      const result = await checkRequiredDomainStagesBlockAck(context);
      if (result.blockedStatus === 'complete') throw new Error('Unresolved required domain stages did not block parent acknowledgment.');
      return result;
    });
    await recordCheck(report, 'future watch reschedules after the first complete empty provider collection',
      () => checkFutureWatchReschedules(context));
    await recordCheck(report, 'terminal leased future watch clears both lease fences when completed',
      () => checkTerminalWatchClearsLease(context));
    await recordCheck(report, 'same-refund webhook and future-watch materializers serialize without deadlock or duplicate cash',
      () => checkWatchWebhookMaterializeLockOrder(context));
    await recordCheck(report, 'per-movement cutover uses movement occurrence time rather than event batch time',
      () => checkPerMovementCutover(context));
    await recordCheck(report, 'whitelisted cash movement roots preserve their signed principal and direction',
      () => checkMovementRootDirections(context));
    await recordCheck(report, 'multiple partial refunds remain separate operations linked to one originating charge',
      () => checkMultiplePartialRefunds(context));
  } catch (error) {
    report.error = error.message;
  }
  markUnrunChecks(report, report.error ?? 'capture scenario runner did not complete');
  try { await cleanupOwnedDatabase(report, context); }
  catch (error) { report.cleanupError = error.message; }
  report.logs = context.logs;
  report.finishedAt = new Date().toISOString();
  report.tapSummary = report.suites.reduce((summary, suite) => {
    summary.suites += 1;
    summary.completed += suite.completed ? 1 : 0;
    summary.assertions += suite.executed ?? 0;
    summary.ok += suite.ok ?? 0;
    summary.notOk += suite.notOk ?? 0;
    summary.errors += suite.errors ? 1 : 0;
    summary.errors += suite.processErrors?.length ?? 0;
    summary.skips += suite.skipped ?? 0;
    summary.todo += suite.todo ?? 0;
    return summary;
  }, { suites: 0, completed: 0, assertions: 0, ok: 0, notOk: 0, errors: 0, skips: 0, todo: 0 });
  report.checkSummary = report.checks.reduce((summary, check) => {
    summary.expected += 1;
    summary.completed += check.completed ? 1 : 0;
    summary.passed += check.pass ? 1 : 0;
    summary.failed += check.completed && !check.pass ? 1 : 0;
    summary.skipped += check.skipped ? 1 : 0;
    summary.errors += check.error ? 1 : 0;
    return summary;
  }, { expected: 0, completed: 0, passed: 0, failed: 0, skipped: 0, errors: 0 });
  report.success = !report.error && !report.cleanupError && report.cleanedUp === true
    && report.suites.length === REQUIRED_SUITES.length && report.suites.every(suite => suite.pass)
    && report.checks.length === report.expectedChecks.length && report.checks.every(check => check.completed && check.pass);
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.success) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().catch(error => {
    process.stderr.write(`Finance capture concurrency harness failed: ${error.message}\n`);
    process.exitCode = 1;
  });
}
