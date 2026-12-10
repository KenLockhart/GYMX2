#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS_DIR = path.join(REPO_ROOT, 'supabase', 'migrations');
const CONTAINER = 'supabase_db_GYMX2';
const TEMPLATE_DATABASE = 'gymx2_main_fresh_regress_20261206';
const MIGRATION_CUTOFF = '20261206010000';
const HELD_MIGRATION = '20261205120100_affiliate_commission_insert_contraction.sql';
// Pin every Docker operation to the locally verified Docker Desktop named pipe.
const DOCKER_HOST = 'npipe:////./pipe/dockerDesktopLinuxEngine';
const PG_ENV_UNSET = [
  'PGHOST', 'PGHOSTADDR', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGPASSFILE',
  'PGSERVICE', 'PGSERVICEFILE', 'PGOPTIONS', 'PGAPPNAME', 'PGCLIENTENCODING', 'PGGSSENCMODE',
  'PGKRBSRVNAME', 'PGREQUIRESSL', 'PGSSLMODE', 'PGSSLCOMPRESSION', 'PGSSLMINPROTOCOLVERSION',
  'PGSSLNEGOTIATION', 'PGSSLROOTCERT', 'PGSSLCERT', 'PGSSLKEY', 'PGSSLCRL', 'PGSSLCRLDIR',
  'PGSSLKEYLOGFILE', 'PGSSLCERTMODE', 'PGCHANNELBINDING', 'PGTARGETSESSIONATTRS', 'PGCONNECT_TIMEOUT',
];
const CAPTURE_LIMIT = 8 * 1024 * 1024;
const COMMAND_TIMEOUT_MS = 120_000;
const WORKER_TIMEOUT_MS = 90_000;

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
  const args = [
    '--host', DOCKER_HOST,
    'exec', '-i', CONTAINER,
    'env', ...PG_ENV_UNSET.flatMap(variable => ['-u', variable]),
    `PGAPPNAME=${applicationName}`,
    'psql', '-h', '/var/run/postgresql', '-p', '5432',
    '-X', '-A', '-t', '-q', '-w', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', database,
    ...extraArgs,
  ];
  return { command: 'docker', args };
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
    input,
    logPath,
    timeoutMs = COMMAND_TIMEOUT_MS,
    env = process.env,
  } = options;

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

    const finish = (code = exitCode, signal = exitSignal) => {
      if (settled || !childClosed || (!logError && !log.closed && !log.writableFinished)) return;
      settled = true;
      resolve({
        code: code ?? (spawnError ? 127 : 1), signal, stdout, stderr,
        captureTruncated, timedOut, spawnError: spawnError?.message,
        stdinError: stdinError?.message, outputError: outputError?.message, logError: logError?.message,
      });
    };
    const capture = (target, label, chunk) => {
      appendToLog(log, label, chunk, error => { logError ??= error; });
      const remaining = CAPTURE_LIMIT - capturedBytes;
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
    child.stdin.on('error', error => { stdinError = error; });
    child.on('close', (code, signal) => {
      childClosed = true;
      exitCode = code;
      exitSignal = signal;
      clearTimeout(timer);
      log.end();
      finish();
    });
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
    child,
    log,
    stdout: '',
    stderr: '',
    capturedBytes: 0,
    captureTruncated: false,
    spawnError: null,
    stdinError: null,
    outputError: null,
    logError: null,
    exitCode: null,
    exitSignal: null,
    closed: false,
    settled: false,
    waiters: [],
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
    const remaining = CAPTURE_LIMIT - session.capturedBytes;
    if (remaining > 0) {
      const kept = chunk.subarray(0, remaining).toString('utf8');
      session[target] += kept;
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
        code: session.exitCode ?? (session.spawnError ? 127 : 1),
        signal: session.exitSignal,
        stdout: session.stdout,
        stderr: session.stderr,
        captureTruncated: session.captureTruncated,
        spawnError: session.spawnError?.message,
        stdinError: session.stdinError?.message,
        outputError: session.outputError?.message,
        logError: session.logError?.message,
      });
    };
    child.stdout.on('data', chunk => capture('stdout', 'stdout', chunk));
    child.stderr.on('data', chunk => capture('stderr', 'stderr', chunk));
    child.stdout.on('error', error => { session.outputError ??= error; child.kill(); });
    child.stderr.on('error', error => { session.outputError ??= error; child.kill(); });
    child.stdin.on('error', error => { session.stdinError = error; });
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
    try {
      child.stdin.write(sql);
    } catch (error) {
      session.stdinError = error;
      throw error;
    }
  };
  session.endInput = () => {
    if (!session.closed) child.stdin.end();
  };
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
  session.waitForClose = async (timeoutMs = WORKER_TIMEOUT_MS) => {
    let timeout;
    const timed = new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error(`psql session ${applicationName} timed out.`)), timeoutMs);
    });
    try {
      return await Promise.race([session.closePromise, timed]);
    } finally {
      clearTimeout(timeout);
    }
  };
  session.kill = () => {
    if (!session.closed) child.kill();
    session.endInput();
  };
  return session;
}

function assertCommandSuccess(result, label) {
    if (result.code !== 0 || result.timedOut || result.spawnError || result.stdinError || result.outputError || result.logError || result.captureTruncated) {
    const reason = result.timedOut ? 'timed out'
      : result.stdinError ? 'stdin failed while sending SQL'
        : result.outputError ? 'child output stream failed'
          : result.logError ? 'could not preserve its log'
            : result.captureTruncated ? 'captured output exceeded its limit'
              : `exited with status ${result.code}`;
    throw new Error(`${label} ${reason}; see its preserved log.`);
  }
}

function hasPsqlError(output) {
  return /(?:^|\n)(?:psql:[^\n]*?\b(?:error|fatal):|\b(?:ERROR|FATAL):)/i.test(output);
}

function quoteIdentifier(value) {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(value)) throw new Error('Refusing an unsafe generated database identifier.');
  return `"${value}"`;
}

function sqlLiteral(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function sqlJson(value) {
  return `${sqlLiteral(JSON.stringify(value))}::jsonb`;
}

function markerValue(output, marker) {
  const prefix = `${marker}:`;
  const matches = output.split(/\r?\n/).filter(line => line.startsWith(prefix));
  if (matches.length !== 1) throw new Error(`Expected one ${marker} result marker, found ${matches.length}.`);
  return matches[0].slice(prefix.length);
}

function markerJson(output, marker) {
  try {
    return JSON.parse(markerValue(output, marker));
  } catch (error) {
    throw new Error(`Could not parse ${marker} JSON result: ${error.message}`);
  }
}

function sqlBooleanIsTrue(output) {
  const normalized = String(output).trim();
  return normalized === 't' || normalized === 'true';
}

function makeRunId() {
  const time = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
  return `${time}_${randomBytes(4).toString('hex')}`;
}

function cloneDatabaseName(runId) {
  const name = `gxfin_conc_${runId}`;
  if (name.length > 63) throw new Error('Generated concurrency clone name exceeds PostgreSQL identifier length.');
  return name;
}

async function discoverMigrations() {
  const files = await readdir(MIGRATIONS_DIR);
  return files
    .filter(file => file !== HELD_MIGRATION && /^\d{14}_.+\.sql$/i.test(file) && file.slice(0, 14) >= MIGRATION_CUTOFF)
    .sort();
}

function makeFixtureUsers() {
  const suffix = randomBytes(6).toString('hex');
  return {
    ownerA: { id: randomUUID(), email: `finance-owner-a-${suffix}@example.test`, name: 'Synthetic Finance Owner A' },
    ownerB: { id: randomUUID(), email: `finance-owner-b-${suffix}@example.test`, name: 'Synthetic Finance Owner B' },
  };
}

function authSessionSql(user, body) {
  const claims = JSON.stringify({ sub: user.id, role: 'authenticated', email: user.email });
  return `BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '45s';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', ${sqlLiteral(user.id)}, true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claims', ${sqlLiteral(claims)}, true);
${body}
COMMIT;
`;
}

function serviceSessionSql(body, transactionEnd = 'COMMIT;') {
  const claims = JSON.stringify({ role: 'service_role' });
  return `BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '45s';
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.role', 'service_role', true);
SELECT set_config('request.jwt.claims', ${sqlLiteral(claims)}, true);
${body}
${transactionEnd}
`;
}

// Migration comments define these positional RPC contracts. Barrier waits prove
// each participant reached PostgreSQL before the coordinator releases the race.

async function runQuery(context, sql, label, options = {}) {
  const app = context.nextAppName();
  const logPath = context.addLog(label);
  const result = await runPsql(logPath, context.database, app, sql, {
    timeoutMs: options.timeoutMs ?? 20_000,
  });
  assertCommandSuccess(result, label);
  if (hasPsqlError(`${result.stdout}\n${result.stderr}`)) throw new Error(`${label} emitted a psql ERROR; see ${logPath}.`);
  return result.stdout.trim();
}

async function runAs(context, user, sql, label) {
  const logPath = context.addLog(label);
  const result = await runPsql(logPath, context.database, context.nextAppName(), authSessionSql(user, sql), {
    timeoutMs: 30_000,
  });
  assertCommandSuccess(result, label);
  if (hasPsqlError(`${result.stdout}\n${result.stderr}`)) throw new Error(`${label} emitted a psql ERROR; see ${logPath}.`);
  return result.stdout;
}

async function runAsService(context, sql, label) {
  const logPath = context.addLog(label);
  const result = await runPsql(logPath, context.database, context.nextAppName(), serviceSessionSql(sql), {
    timeoutMs: 30_000,
  });
  assertCommandSuccess(result, label);
  if (hasPsqlError(`${result.stdout}\n${result.stderr}`)) throw new Error(`${label} emitted a psql ERROR; see ${logPath}.`);
  return result.stdout;
}

function createContext({ database, logsDir, runSuffix }) {
  let appCounter = 0;
  let testCounter = 0;
  const activeSessions = new Set();
  const logs = [];
  return {
    database,
    logsDir,
    runSuffix,
    activeSessions,
    logs,
    nextAppName() {
      appCounter += 1;
      return `gfc_${runSuffix}_${appCounter.toString(36)}`;
    },
    nextTestId() {
      testCounter += 1;
      return testCounter;
    },
    addLog(label) {
      const safe = label.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').slice(0, 64) || 'operation';
      const filename = `${String(logs.length + 1).padStart(3, '0')}-${safe}.log`;
      const logPath = path.join(logsDir, filename);
      logs.push(logPath);
      return logPath;
    },
  };
}

function assertSessionSuccess(result, label, logPath) {
  if (result.code !== 0 || result.spawnError || result.stdinError || result.outputError || result.logError || result.captureTruncated) {
    const reason = result.stdinError ? 'stdin failed'
      : result.outputError ? 'child output stream failed'
        : result.logError ? 'log could not be preserved'
          : result.captureTruncated ? 'output exceeded the capture limit'
            : `exited with status ${result.code}`;
    throw new Error(`${label} ${reason}; see ${logPath}.`);
  }
  if (hasPsqlError(`${result.stdout}\n${result.stderr}`)) throw new Error(`${label} emitted a psql ERROR; see ${logPath}.`);
}

async function waitForAdvisoryWaiters(context, appNames, logPath, timeoutMs = 15_000) {
  const names = appNames.map(sqlLiteral).join(', ');
  const deadline = Date.now() + timeoutMs;
  let count = 0;
  while (Date.now() < deadline) {
    const output = await runQuery(context,
      `SELECT count(*) FROM pg_stat_activity
       WHERE datname = ${sqlLiteral(context.database)}
         AND application_name IN (${names})
         AND state = 'active'
         AND wait_event_type = 'Lock'
         AND query ILIKE '%pg_advisory_xact_lock_shared%';\n`,
      'barrier-wait-observation');
    count = Number(output);
    if (count === appNames.length) return { waitingConnections: count };
    if (!Number.isFinite(count)) throw new Error('Could not parse advisory-lock waiter count.');
    await new Promise(resolve => setTimeout(resolve, 80));
  }
  throw new Error(`Only ${count} of ${appNames.length} participants reached the PostgreSQL advisory-lock barrier; see ${logPath}.`);
}

async function waitForPgLockObservation(context, sql, label, timeoutMs = 15_000) {
  const logPath = context.addLog(label);
  const applicationName = context.nextAppName();
  const deadline = Date.now() + timeoutMs;
  let count = 0;
  while (Date.now() < deadline) {
    const result = await runPsql(logPath, context.database, applicationName, `${sql}\n`, { timeoutMs: 10_000 });
    assertCommandSuccess(result, label);
    if (hasPsqlError(`${result.stdout}\n${result.stderr}`)) {
      throw new Error(`${label} emitted a psql ERROR; see ${logPath}.`);
    }
    count = Number(result.stdout.trim());
    if (!Number.isFinite(count)) throw new Error(`Could not parse PostgreSQL lock observation for ${label}; see ${logPath}.`);
    if (count === 1) return { observedWaiters: count, logPath };
    if (count > 1) throw new Error(`${label} observed ${count} waiters; expected exactly one; see ${logPath}.`);
    await new Promise(resolve => setTimeout(resolve, 60));
  }
  throw new Error(`${label} did not observe the expected PostgreSQL lock wait; see ${logPath}.`);
}

async function runBarrierCase(context, label, actors) {
  if (actors.length < 2) throw new Error('Concurrency cases require at least two independent PostgreSQL sessions.');
  const caseNo = context.nextTestId();
  const caseKey = randomBytes(4).readInt32BE(0);
  const key2 = caseNo;
  const caseTag = `${context.runSuffix}_${caseNo.toString(36)}`;
  const heldMarker = `GFC_BARRIER_HELD_${caseTag}`;
  const controlName = `gfc_${caseTag}_ctl`;
  const controlLog = context.addLog(`${label}-barrier-control`);
  const control = runPsqlSession(controlLog, context.database, controlName);
  context.activeSessions.add(control);
  control.closePromise.finally(() => context.activeSessions.delete(control));
  let barrierReleased = false;
  const workerSessions = [];

  try {
    const held = control.waitForMarker(heldMarker);
    control.send(`BEGIN;\nSELECT pg_advisory_xact_lock(${caseKey}, ${key2});\nSELECT ${sqlLiteral(heldMarker)};\n`);
    await held;

    const workers = actors.map((actor, index) => {
      const letter = String.fromCharCode(65 + index);
      const appName = `gfc_${caseTag}_${letter.toLowerCase()}`;
      const readyMarker = `GFC_BARRIER_READY_${caseTag}_${letter}`;
      const releasedMarker = `GFC_BARRIER_RELEASED_${caseTag}_${letter}`;
      const logPath = context.addLog(`${label}-participant-${letter.toLowerCase()}`);
      const session = runPsqlSession(logPath, context.database, appName);
      context.activeSessions.add(session);
      session.closePromise.finally(() => context.activeSessions.delete(session));
      workerSessions.push({ session, appName, readyMarker, releasedMarker, logPath, actor });
      const ready = session.waitForMarker(readyMarker);
      const body = `SELECT ${sqlLiteral(readyMarker)};\nSELECT pg_advisory_xact_lock_shared(${caseKey}, ${key2});\nSELECT ${sqlLiteral(releasedMarker)};\n${actor.body}\n`;
      session.send(actor.role === 'service_role' ? serviceSessionSql(body) : authSessionSql(actor.user, body));
      session.endInput();
      return ready;
    });

    await Promise.all(workers);
    const barrierEvidence = await waitForAdvisoryWaiters(context, workerSessions.map(worker => worker.appName), controlLog);
    control.send('COMMIT;\n');
    control.endInput();
    const controlResult = await control.waitForClose(15_000);
    assertSessionSuccess(controlResult, `${label} barrier release`, controlLog);
    barrierReleased = true;

    const results = await Promise.all(workerSessions.map(async worker => {
      const result = await worker.session.waitForClose(WORKER_TIMEOUT_MS);
      assertSessionSuccess(result, `${label} participant ${worker.appName}`, worker.logPath);
      if (!result.stdout.includes(worker.releasedMarker)) {
        throw new Error(`${label} participant ${worker.appName} did not cross the barrier; see ${worker.logPath}.`);
      }
      return { appName: worker.appName, user: worker.actor.user, role: worker.actor.role, ...result };
    }));
    return { results, barrierEvidence, logs: [controlLog, ...workerSessions.map(worker => worker.logPath)] };
  } finally {
    if (!barrierReleased) {
      try { control.send('ROLLBACK;\n'); } catch { }
      control.endInput();
    }
    for (const worker of workerSessions) {
      worker.session.kill();
      try { await worker.session.waitForClose(3_000); } catch { }
    }
    if (!control.closed) {
      control.kill();
      try { await control.waitForClose(3_000); } catch { }
    }
  }
}

async function bootstrapSyntheticOwners(context) {
  const users = makeFixtureUsers();
  const values = Object.values(users).map(user =>
    `(${sqlLiteral(user.id)}, ${sqlLiteral(user.email)}, ${sqlLiteral(JSON.stringify({ display_name: user.name }))})`).join(',\n');
  const userLog = context.addLog('insert-synthetic-auth-users');
  const usersResult = await runPsql(userLog, context.database, context.nextAppName(),
    `INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ${values};\n`, { timeoutMs: 30_000 });
  assertCommandSuccess(usersResult, 'Insert synthetic auth users');
  if (hasPsqlError(`${usersResult.stdout}\n${usersResult.stderr}`)) throw new Error(`Synthetic auth user setup emitted a psql ERROR; see ${userLog}.`);

  const ids = Object.values(users).map(user => sqlLiteral(user.id)).join(', ');
  const profileCount = await runQuery(context,
    `SELECT count(*) FROM public.profiles WHERE id IN (${ids.split(', ').map(id => `${id}::uuid`).join(', ')});\n`,
    'verify-synthetic-auth-profiles');
  if (profileCount !== '2') throw new Error(`Expected two synthetic profiles for Owner bootstrap, found ${profileCount}.`);

  const bootstrapLog = context.addLog('bootstrap-first-synthetic-owner-as-postgres');
  const bootstrap = await runPsql(bootstrapLog, context.database, context.nextAppName(),
    `SELECT private.finance_bootstrap_first_owner(${sqlLiteral(users.ownerA.id)}::uuid, 'Synthetic local concurrency fixture');\n`,
    { timeoutMs: 30_000 });
  assertCommandSuccess(bootstrap, 'Bootstrap first synthetic Owner as postgres');
  if (hasPsqlError(`${bootstrap.stdout}\n${bootstrap.stderr}`)) throw new Error(`Synthetic Owner bootstrap emitted a psql ERROR; see ${bootstrapLog}.`);

  await runAs(context, users.ownerA,
    `SELECT 'FIN_SECOND_OWNER:' || public.finance_admin_grant_role(${sqlLiteral(users.ownerB.id)}::uuid, 'owner_super_admin', 'Synthetic local concurrency fixture')::text;`,
    'grant-second-synthetic-owner-through-authenticated-rpc');
  const count = await runQuery(context,
    `SELECT count(*) FROM finance.active_user_roles WHERE role_key = 'owner_super_admin' AND user_id IN (${ids});\n`,
    'verify-synthetic-owner-grants');
  if (count !== '2') throw new Error(`Expected two synthetic Owner grants, found ${count}.`);
  return users;
}

async function recordCheck(report, name, action) {
  const check = { name, pass: false };
  report.checks.push(check);
  try {
    check.details = await action();
    check.pass = true;
  } catch (error) {
    check.error = error.message;
  }
  return check;
}

export function makeEvent(context, { eventKey, recordId, gross = 1_200, allocated = gross, policyVersion = null, eventType = 'concurrency.sale' }) {
  const transaction = {
    currency_code: 'USD',
    gross_amount_minor: String(gross),
    fee_basis: 'unknown',
    processing_fee_minor: null,
    references: {},
  };
  if (policyVersion !== null) transaction.policy_version = policyVersion;
  return {
    schema_version: 1,
    event_key: eventKey,
    event_type: eventType,
    occurred_at: '2098-06-15T12:00:00Z',
    source: {
      provider: 'test',
      account_id: `local-${context.runSuffix}`,
      livemode: false,
      record_kind: 'payment',
      record_id: recordId,
      references: {},
    },
    transaction,
    allocations: allocated > 0
      ? [{ allocation_type: 'platform_revenue', amount_minor: String(allocated), source_reference: recordId }]
      : [],
  };
}

function assertEventResult(result, allowedStatuses) {
  const keys = Object.keys(result).sort();
  const expected = ['event_id', 'exception_id', 'status', 'transaction_id'];
  if (JSON.stringify(keys) !== JSON.stringify(expected)) {
    throw new Error(`finance_record_event returned unexpected keys: ${keys.join(', ')}.`);
  }
  if (!allowedStatuses.includes(result.status)) {
    throw new Error(`finance_record_event returned unexpected status ${String(result.status)}.`);
  }
}

async function eventDuplicateRace(context, report) {
  return recordCheck(report, 'duplicate event same-key race', async () => {
    const event = makeEvent(context, {
      eventKey: `concurrency:${context.runSuffix}:duplicate`,
      recordId: `record-${context.runSuffix}-duplicate`,
    });
    const payload = sqlJson(event);
    const race = await runBarrierCase(context, 'event-duplicate-race', [
      { role: 'service_role', body: `SELECT 'FIN_EVENT_A:' || public.finance_record_event(${payload})::text;` },
      { role: 'service_role', body: `SELECT 'FIN_EVENT_B:' || public.finance_record_event(${payload})::text;` },
    ]);
    const outcomes = race.results.map((result, index) => markerJson(result.stdout, `FIN_EVENT_${index === 0 ? 'A' : 'B'}`));
    outcomes.forEach(result => assertEventResult(result, ['recorded', 'duplicate']));
    const statuses = outcomes.map(result => result.status).sort();
    if (JSON.stringify(statuses) !== JSON.stringify(['duplicate', 'recorded'])) {
      throw new Error(`Expected one recorded and one duplicate result; got ${statuses.join(', ')}.`);
    }
    if (outcomes[0].event_id !== outcomes[1].event_id || outcomes[0].transaction_id !== outcomes[1].transaction_id) {
      throw new Error('The same-key race returned different event or transaction identities.');
    }
    if (!/^GX-\d+$/.test(outcomes[0].transaction_id ?? '')) {
      throw new Error('The duplicate race did not return the permanent GX transaction identifier.');
    }
    const rowCount = await runQuery(context,
      `SELECT count(*) FROM finance.source_events e
       JOIN finance.transactions t ON t.source_event_id = e.id
       JOIN finance.event_delivery_keys d ON d.event_id = e.id
       WHERE e.id = ${sqlLiteral(outcomes[0].event_id)}::uuid
         AND e.event_key = ${sqlLiteral(event.event_key)}
         AND t.transaction_id = ${sqlLiteral(outcomes[0].transaction_id)};\n`,
      'verify-event-duplicate-invariant');
    if (rowCount !== '1') throw new Error(`Expected exactly one committed event/transaction/delivery row, found ${rowCount}.`);
    return {
      barrier: race.barrierEvidence,
      statuses,
      eventId: outcomes[0].event_id,
      transactionId: outcomes[0].transaction_id,
      logs: race.logs,
    };
  });
}

async function checkAuditChain(context, minRows) {
  const query = `WITH ordered AS (
    SELECT a.*, lag(a.row_hash) OVER (ORDER BY a.entry_no) AS prior_hash
    FROM finance.audit_log a
  ), checked AS (
    SELECT count(*) AS row_count,
      bool_and(prev_hash = coalesce(prior_hash, decode(repeat('00', 32), 'hex'))) AS links_ok,
      bool_and(row_hash = extensions.digest(convert_to(jsonb_build_object(
        'id', id,
        'entry_no', entry_no,
        'actor_id', actor_id,
        'actor_role', actor_role,
        'actor_finance_roles', to_jsonb(actor_finance_roles),
        'action', action,
        'entity_type', entity_type,
        'entity_id', entity_id,
        'old_values', old_values,
        'new_values', new_values,
        'reason', reason,
        'recorded_at_epoch_microseconds', (extract(epoch from recorded_at) * 1000000)::bigint,
        'prev_hash', encode(prev_hash, 'hex')
      )::text, 'UTF8'), 'sha256')) AS hashes_ok,
      max(entry_no) AS max_no,
      (array_agg(row_hash ORDER BY entry_no DESC))[1] AS final_hash
    FROM ordered
  )
  SELECT (checked.row_count >= ${Number(minRows)}
    AND checked.links_ok
    AND checked.hashes_ok
    AND head.next_entry_no = checked.max_no + 1
    AND head.last_hash = checked.final_hash)::text
  FROM checked CROSS JOIN finance.audit_chain_head head
  WHERE head.singleton;\n`;
  const output = await runQuery(context, query, 'verify-finance-audit-hash-chain');
  if (!sqlBooleanIsTrue(output)) throw new Error('Finance audit rows were not a complete, linear, hash-valid chain linked to its head.');
  const count = await runQuery(context, 'SELECT count(*) FROM finance.audit_log;\n', 'count-finance-audit-rows');
  return Number(count);
}

async function auditAppendRace(context, users, report) {
  let createdAccountIds;
  const check = await recordCheck(report, 'concurrent audit append hash-chain race', async () => {
    const before = Number(await runQuery(context, 'SELECT count(*) FROM finance.audit_log;\n', 'audit-race-baseline'));
    const race = await runBarrierCase(context, 'audit-append-race', [
      { user: users.ownerA, role: 'authenticated', body: `SELECT 'FIN_ACCOUNT_A:' || public.finance_create_account('9501', 'Synthetic concurrency debit', 'asset', 'debit', null, 'local test', 'Synthetic concurrency audit race')::text;` },
      { user: users.ownerB, role: 'authenticated', body: `SELECT 'FIN_ACCOUNT_B:' || public.finance_create_account('9502', 'Synthetic concurrency credit', 'revenue', 'credit', null, 'local test', 'Synthetic concurrency audit race')::text;` },
    ]);
    const accountA = markerValue(race.results[0].stdout, 'FIN_ACCOUNT_A');
    const accountB = markerValue(race.results[1].stdout, 'FIN_ACCOUNT_B');
    createdAccountIds = [accountA, accountB];
    if (!/^[0-9a-f-]{36}$/i.test(accountA) || !/^[0-9a-f-]{36}$/i.test(accountB)) {
      throw new Error('Concurrent account creation did not return two UUIDs.');
    }
    const accountCount = await runQuery(context,
      `SELECT count(*) FROM finance.accounts WHERE id IN (${sqlLiteral(accountA)}::uuid, ${sqlLiteral(accountB)}::uuid);\n`,
      'verify-concurrent-audit-fixtures');
    if (accountCount !== '2') throw new Error(`Expected both synthetic accounts after the race, found ${accountCount}.`);
    const after = await checkAuditChain(context, before + 2);
    return {
      barrier: race.barrierEvidence,
      auditRowsBefore: before,
      auditRowsAfter: after,
      accountIds: [accountA, accountB],
      logs: race.logs,
    };
  });
  if (!check.details && createdAccountIds?.length === 2) check.details = { accountIds: createdAccountIds };
  return check;
}

async function expectedExceptionDurability(context, report) {
  return recordCheck(report, 'expected exception commit and outer rollback semantics', async () => {
    const eventKey = `concurrency:${context.runSuffix}:durable-failure`;
    const durablePayload = sqlJson(makeEvent(context, {
      eventKey,
      recordId: `record-${context.runSuffix}-durable-failure`,
      gross: 1_200,
      allocated: 1_199,
      eventType: 'concurrency.validation_failure',
    }));
    const durableOutput = await runAsService(context,
      `SELECT 'FIN_DURABLE_FAILURE:' || public.finance_record_event(${durablePayload})::text;`,
      'commit-expected-finance-exception');
    const durableResult = markerJson(durableOutput, 'FIN_DURABLE_FAILURE');
    assertEventResult(durableResult, ['failed']);
    if (!durableResult.exception_id || durableResult.event_id !== null || durableResult.transaction_id !== null) {
      throw new Error('Invalid-event result did not return only a durable exception identifier.');
    }
    const durableCount = await runQuery(context,
      `SELECT count(*) FROM finance.exceptions WHERE id = ${sqlLiteral(durableResult.exception_id)}::uuid;\n`,
      'verify-committed-finance-exception');
    if (durableCount !== '1') throw new Error('Committed expected failure was not visible to a separate PostgreSQL connection.');

    const rollbackPayload = sqlJson(makeEvent(context, {
      eventKey: `concurrency:${context.runSuffix}:rolled-back-failure`,
      recordId: `record-${context.runSuffix}-rolled-back-failure`,
      gross: 2_000,
      allocated: 1_999,
      eventType: 'concurrency.validation_failure',
    }));
    const rollbackLog = context.addLog('outer-rollback-finance-exception');
    const rollbackResult = await runPsql(rollbackLog, context.database, context.nextAppName(),
      serviceSessionSql(`SELECT 'FIN_ROLLED_BACK_FAILURE:' || (public.finance_record_event(${rollbackPayload})->>'exception_id');`, 'ROLLBACK;'),
      { timeoutMs: 30_000 });
    assertCommandSuccess(rollbackResult, 'Outer rollback expected finance failure');
    if (hasPsqlError(`${rollbackResult.stdout}\n${rollbackResult.stderr}`)) {
      throw new Error(`Outer rollback failure call emitted a psql ERROR; see ${rollbackLog}.`);
    }
    const rolledBackId = markerValue(rollbackResult.stdout, 'FIN_ROLLED_BACK_FAILURE');
    if (!/^[0-9a-f-]{36}$/i.test(rolledBackId)) throw new Error('Outer rollback did not return a synthetic exception UUID.');
    const rolledBackCount = await runQuery(context,
      `SELECT count(*) FROM finance.exceptions WHERE id = ${sqlLiteral(rolledBackId)}::uuid;\n`,
      'verify-rolled-back-finance-exception');
    if (rolledBackCount !== '0') throw new Error('Outer rollback unexpectedly persisted an exception from its own failed transaction.');
    return {
      durableExceptionId: durableResult.exception_id,
      durableVisibleAfterCommit: true,
      rolledBackExceptionId: rolledBackId,
      outerRollbackPersistedException: false,
      logs: [rollbackLog],
    };
  });
}

async function accountIdByNumber(context, accountNumber) {
  const accountId = await runQuery(context,
    `SELECT id::text FROM finance.accounts WHERE account_number = ${sqlLiteral(accountNumber)};\n`,
    `lookup-account-${accountNumber}`);
  if (!/^[0-9a-f-]{36}$/i.test(accountId)) throw new Error(`Expected one seeded account ${accountNumber}, found no UUID.`);
  return accountId;
}

async function setupLedgerFoundation(context, users, report, stagedEditAccountIds) {
  const debitAccountId = await accountIdByNumber(context, '1030');
  const cashAccountId = await accountIdByNumber(context, '1010');
  const creditAccountId = await accountIdByNumber(context, '4070');
  if (!Array.isArray(stagedEditAccountIds) || stagedEditAccountIds.length !== 2
    || stagedEditAccountIds.some(id => !/^[0-9a-f-]{36}$/i.test(id))
    || stagedEditAccountIds.some(id => id === debitAccountId || id === creditAccountId)) {
    throw new Error('The staged edit race requires two separate audit-race accounts.');
  }
  const [stagedEditDebitAccountId, stagedEditCreditAccountId] = stagedEditAccountIds;
  await runAs(context, users.ownerB,
    `SELECT 'FIN_ACCOUNT_APPROVAL_DEBIT:' || public.finance_review_account(${sqlLiteral(debitAccountId)}::uuid, 'approve', 'Synthetic local concurrency fixture')::text;`,
    'approve-synthetic-debit-account');
  await runAs(context, users.ownerB,
    `SELECT 'FIN_ACCOUNT_APPROVAL_CASH:' || public.finance_review_account(${sqlLiteral(cashAccountId)}::uuid, 'approve', 'Synthetic account-ledger cash fixture')::text;`,
    'approve-synthetic-cash-account');
  await runAs(context, users.ownerA,
    `SELECT 'FIN_ACCOUNT_APPROVAL_CREDIT:' || public.finance_review_account(${sqlLiteral(creditAccountId)}::uuid, 'approve', 'Synthetic local concurrency fixture')::text;`,
    'approve-synthetic-credit-account');
  await runAs(context, users.ownerB,
    `SELECT 'FIN_ACCOUNT_APPROVAL_EDIT_DEBIT:' || public.finance_review_account(${sqlLiteral(stagedEditDebitAccountId)}::uuid, 'approve', 'Synthetic staged edit account fixture')::text;`,
    'approve-synthetic-staged-edit-debit-account');
  await runAs(context, users.ownerA,
    `SELECT 'FIN_ACCOUNT_APPROVAL_EDIT_CREDIT:' || public.finance_review_account(${sqlLiteral(stagedEditCreditAccountId)}::uuid, 'approve', 'Synthetic staged edit account fixture')::text;`,
    'approve-synthetic-staged-edit-credit-account');

  const period2098 = markerValue(await runAs(context, users.ownerA,
    `SELECT 'FIN_PERIOD_2098:' || public.finance_create_period('2098-01-01'::date, '2098-12-31'::date, 'Synthetic local concurrency fixture')::text;`,
    'create-synthetic-period-2098'), 'FIN_PERIOD_2098');
  const period2099 = markerValue(await runAs(context, users.ownerA,
    `SELECT 'FIN_PERIOD_2099:' || public.finance_create_period('2099-01-01'::date, '2099-12-31'::date, 'Synthetic local concurrency fixture')::text;`,
    'create-synthetic-period-2099'), 'FIN_PERIOD_2099');
  if (!/^[0-9a-f-]{36}$/i.test(period2098) || !/^[0-9a-f-]{36}$/i.test(period2099)) {
    throw new Error('Finance period setup returned an invalid UUID.');
  }

  const policyVersion = `synthetic-concurrency-${context.runSuffix}`;
  const mappingId = markerValue(await runAs(context, users.ownerA,
    `SELECT 'FIN_MAPPING:' || public.finance_create_mapping(
      ${sqlLiteral(policyVersion)}, 'concurrency.sale', 'platform_revenue', 1,
      ${sqlLiteral(debitAccountId)}::uuid, ${sqlLiteral(creditAccountId)}::uuid,
      '2098-01-01T00:00:00Z'::timestamptz, '2099-01-01T00:00:00Z'::timestamptz,
      null, 'Synthetic local test mapping only; no production accounting policy',
      'Synthetic local concurrency fixture')::text;`,
    'create-synthetic-mapping'), 'FIN_MAPPING');
  await runAs(context, users.ownerB,
    `SELECT 'FIN_MAPPING_APPROVAL:' || public.finance_review_mapping(${sqlLiteral(mappingId)}::uuid, 'approve', 'Synthetic local concurrency fixture')::text;`,
    'approve-synthetic-mapping');

  const eventKey = `concurrency:${context.runSuffix}:auto-event`;
  const event = makeEvent(context, {
    eventKey,
    recordId: `record-${context.runSuffix}-auto-event`,
    gross: 12_000,
    allocated: 12_000,
    policyVersion,
  });
  const eventOutput = await runAsService(context,
    `SELECT 'FIN_AUTO_EVENT:' || public.finance_record_event(${sqlJson(event)})::text;`,
    'record-synthetic-auto-event');
  const eventResult = markerJson(eventOutput, 'FIN_AUTO_EVENT');
  assertEventResult(eventResult, ['recorded']);
  if (!eventResult.event_id || !/^GX-\d+$/.test(eventResult.transaction_id ?? '')) {
    throw new Error('Synthetic automatic-posting event returned invalid identifiers.');
  }

  const postOutput = await runAs(context, users.ownerA,
    `SELECT 'FIN_AUTO_POST_SEED:' || public.finance_post_event(${sqlLiteral(eventResult.event_id)}::uuid, '2098-06-16'::date)::text;`,
    'seed-synthetic-automatic-journal');
  const postResult = markerJson(postOutput, 'FIN_AUTO_POST_SEED');
  if (postResult.ok !== true || !postResult.entry_id) {
    throw new Error(`Synthetic event did not generate one posted journal: ${JSON.stringify(postResult)}.`);
  }
  const automaticEntryId = postResult.entry_id;
  const automaticCount = await runQuery(context,
    `SELECT count(*) FROM finance.journal_entries
     WHERE source_event_id = ${sqlLiteral(eventResult.event_id)}::uuid AND entry_type = 'automatic';\n`,
    'verify-seeded-automatic-journal');
  if (automaticCount !== '1') throw new Error(`Expected one seeded automatic journal, found ${automaticCount}.`);

  report.fixture = {
    ownerEmails: [users.ownerA.email, users.ownerB.email],
    debitAccountId,
    cashAccountId,
    creditAccountId,
    stagedEditDebitAccountId,
    stagedEditCreditAccountId,
    policyVersion,
    period2098,
    period2099,
    eventId: eventResult.event_id,
    transactionId: eventResult.transaction_id,
    automaticEntryId,
  };
  return {
    debitAccountId,
    cashAccountId,
    creditAccountId,
    stagedEditDebitAccountId,
    stagedEditCreditAccountId,
    period2098,
    period2099,
    policyVersion,
    eventId: eventResult.event_id,
    automaticEntryId,
  };
}

async function prepareDraftJournal(context, user, accounts, transactionDate, amountMinor, label, currency = 'USD') {
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error(`${label} journal currency is invalid.`);
  const reason = `Synthetic local ${label} fixture`;
  const entryId = markerValue(await runAs(context, user,
    `SELECT 'FIN_PREPARED_ENTRY:' || public.finance_prepare_journal(
      ${sqlLiteral(transactionDate)}::date, 'manual', ${sqlLiteral(`Synthetic ${label}`)}, ${sqlLiteral(reason)}, null)::text;`,
    `prepare-${label}-journal`), 'FIN_PREPARED_ENTRY');
  if (!/^[0-9a-f-]{36}$/i.test(entryId)) throw new Error(`${label} journal preparation returned an invalid UUID.`);

  await runAs(context, user,
    `SELECT 'FIN_DEBIT_LINE:' || public.finance_add_journal_line(
      ${sqlLiteral(entryId)}::uuid, ${sqlLiteral(accounts.debitAccountId)}::uuid,
      ${sqlLiteral(currency)}, ${amountMinor}::bigint, 0::bigint, 'Synthetic debit line', ${sqlLiteral(reason)})::text;`,
    `add-${label}-debit-line`);
  await runAs(context, user,
    `SELECT 'FIN_CREDIT_LINE:' || public.finance_add_journal_line(
      ${sqlLiteral(entryId)}::uuid, ${sqlLiteral(accounts.creditAccountId)}::uuid,
      ${sqlLiteral(currency)}, 0::bigint, ${amountMinor}::bigint, 'Synthetic credit line', ${sqlLiteral(reason)})::text;`,
    `add-${label}-credit-line`);

  const lineIds = (await runQuery(context,
    `SELECT string_agg(id::text, '|' ORDER BY line_number)
     FROM finance.journal_lines WHERE entry_id = ${sqlLiteral(entryId)}::uuid;\n`,
    `lookup-${label}-journal-lines`)).split('|');
  if (lineIds.length !== 2 || lineIds.some(id => !/^[0-9a-f-]{36}$/i.test(id))) {
    throw new Error(`${label} journal fixture did not contain exactly two journal lines.`);
  }
  return { entryId, debitLineId: lineIds[0], creditLineId: lineIds[1], amountMinor };
}

async function prepareApprovedJournal(context, users, accounts, transactionDate, amountMinor, label, currency = 'USD') {
  const journal = await prepareDraftJournal(context, users.ownerA, accounts, transactionDate, amountMinor, label, currency);
  const reason = `Synthetic local ${label} fixture`;
  const submitOutput = await runAs(context, users.ownerA,
    `SELECT 'FIN_SUBMIT:' || public.finance_submit_journal(${sqlLiteral(journal.entryId)}::uuid, ${sqlLiteral(reason)})::text;`,
    `submit-${label}-journal`);
  const submitted = markerJson(submitOutput, 'FIN_SUBMIT');
  if (submitted.ok !== true || submitted.status !== 'submitted') {
    throw new Error(`${label} journal did not submit: ${JSON.stringify(submitted)}.`);
  }
  const reviewOutput = await runAs(context, users.ownerB,
    `SELECT 'FIN_REVIEW:' || public.finance_review_journal(${sqlLiteral(journal.entryId)}::uuid, 'approve', ${sqlLiteral(reason)})::text;`,
    `approve-${label}-journal`);
  const reviewed = markerJson(reviewOutput, 'FIN_REVIEW');
  if (reviewed.ok !== true || reviewed.status !== 'approved' || reviewed.reviewed_by !== users.ownerB.id) {
    throw new Error(`${label} journal was not independently approved by the other synthetic Owner: ${JSON.stringify(reviewed)}.`);
  }
  return journal;
}

async function postEditBalancedPairRace(context, users, accounts, report) {
  return recordCheck(report, 'approved journal rejects a concurrent line edit while posting', async () => {
    const journal = await prepareApprovedJournal(context, users, accounts, '2098-07-01', 10_000, 'post-edit-race');
    const reason = 'Synthetic concurrent post/edit invariant';
    const editSql = `DO $gfc_edit$
DECLARE v_state text;
BEGIN
  BEGIN
    PERFORM public.finance_remove_journal_line(${sqlLiteral(journal.entryId)}::uuid, ${sqlLiteral(journal.debitLineId)}::uuid, ${sqlLiteral(reason)});
    PERFORM public.finance_remove_journal_line(${sqlLiteral(journal.entryId)}::uuid, ${sqlLiteral(journal.creditLineId)}::uuid, ${sqlLiteral(reason)});
    PERFORM public.finance_add_journal_line(${sqlLiteral(journal.entryId)}::uuid, ${sqlLiteral(accounts.debitAccountId)}::uuid, 'USD', 15000, 0, 'Synthetic replacement debit', ${sqlLiteral(reason)});
    PERFORM public.finance_add_journal_line(${sqlLiteral(journal.entryId)}::uuid, ${sqlLiteral(accounts.creditAccountId)}::uuid, 'USD', 0, 15000, 'Synthetic replacement credit', ${sqlLiteral(reason)});
    RAISE NOTICE 'GFC_EDIT_RESULT:edited';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    RAISE NOTICE 'GFC_EDIT_RESULT:rejected:%', v_state;
  END;
END
$gfc_edit$;`;
    const race = await runBarrierCase(context, 'post-edit-balanced-pair-race', [
      { user: users.ownerA, role: 'authenticated', body: editSql },
      { user: users.ownerB, role: 'authenticated', body: `SELECT 'FIN_POST_EDIT:' || public.finance_post_journal(${sqlLiteral(journal.entryId)}::uuid, '2098-07-02'::date, ${sqlLiteral(reason)})::text;` },
    ]);
    const editOutput = `${race.results[0].stdout}\n${race.results[0].stderr}`;
    const editResult = editOutput.match(/GFC_EDIT_RESULT:(edited|rejected:([0-9A-Z]{5}))/)?.[1];
    if (editResult !== 'rejected:55000') {
      throw new Error(`Concurrent edit was not rejected as an approved-entry mutation (result: ${editResult ?? 'missing'}).`);
    }
    const postResult = markerJson(race.results[1].stdout, 'FIN_POST_EDIT');
    if (postResult.ok !== true || postResult.status !== 'posted') {
      throw new Error(`Approved balanced pair did not post cleanly during the edit race: ${JSON.stringify(postResult)}.`);
    }
    const invariant = await runQuery(context,
      `SELECT (e.status = 'posted'
        AND e.approved_revision = e.revision
        AND (SELECT count(*) FROM finance.journal_lines l WHERE l.entry_id = e.id) = 2
        AND (SELECT coalesce(sum(l.debit_minor), 0) FROM finance.journal_lines l WHERE l.entry_id = e.id) = 10000
        AND (SELECT coalesce(sum(l.credit_minor), 0) FROM finance.journal_lines l WHERE l.entry_id = e.id) = 10000
        AND (SELECT count(DISTINCT l.account_id) FROM finance.journal_lines l WHERE l.entry_id = e.id) = 2)::text
       FROM finance.journal_entries e WHERE e.id = ${sqlLiteral(journal.entryId)}::uuid;\n`,
      'verify-post-edit-balanced-pair-invariant');
    if (!sqlBooleanIsTrue(invariant)) throw new Error('Post/edit race changed or unbalanced the approved journal pair.');
    return { barrier: race.barrierEvidence, entryId: journal.entryId, editResult, postResult, logs: race.logs };
  });
}

async function draftEditSubmitBalancedPairRace(context, users, accounts, report) {
  return recordCheck(report, 'draft balanced-pair edit serializes against submission and posting', async () => {
    const journal = await prepareDraftJournal(context, users.ownerA, accounts, '2098-08-01', 10_000, 'draft-edit-submit-race');
    const reason = 'Synthetic concurrent draft edit/submit invariant';
    const editSql = `DO $gfc_edit_submit$
DECLARE v_state text;
BEGIN
  BEGIN
    PERFORM public.finance_remove_journal_line(${sqlLiteral(journal.entryId)}::uuid, ${sqlLiteral(journal.debitLineId)}::uuid, ${sqlLiteral(reason)});
    PERFORM public.finance_remove_journal_line(${sqlLiteral(journal.entryId)}::uuid, ${sqlLiteral(journal.creditLineId)}::uuid, ${sqlLiteral(reason)});
    PERFORM public.finance_add_journal_line(${sqlLiteral(journal.entryId)}::uuid, ${sqlLiteral(accounts.debitAccountId)}::uuid, 'USD', 15000, 0, 'Synthetic replacement debit', ${sqlLiteral(reason)});
    PERFORM public.finance_add_journal_line(${sqlLiteral(journal.entryId)}::uuid, ${sqlLiteral(accounts.creditAccountId)}::uuid, 'USD', 0, 15000, 'Synthetic replacement credit', ${sqlLiteral(reason)});
    RAISE NOTICE 'GFC_EDIT_SUBMIT_RESULT:edited';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    RAISE NOTICE 'GFC_EDIT_SUBMIT_RESULT:rejected:%', v_state;
  END;
END
$gfc_edit_submit$;`;
    const race = await runBarrierCase(context, 'draft-edit-submit-balanced-pair-race', [
      { user: users.ownerA, role: 'authenticated', body: editSql },
      { user: users.ownerA, role: 'authenticated', body: `SELECT 'FIN_DRAFT_SUBMIT:' || public.finance_submit_journal(${sqlLiteral(journal.entryId)}::uuid, ${sqlLiteral(reason)})::text;` },
    ]);
    const editOutput = `${race.results[0].stdout}\n${race.results[0].stderr}`;
    const editResult = editOutput.match(/GFC_EDIT_SUBMIT_RESULT:(edited|rejected:([0-9A-Z]{5}))/)?.[1];
    if (editResult !== 'edited' && editResult !== 'rejected:55000') {
      throw new Error(`Draft edit returned an unexpected outcome: ${editResult ?? 'missing'}.`);
    }
    const submitResult = markerJson(race.results[1].stdout, 'FIN_DRAFT_SUBMIT');
    if (submitResult.ok !== true || submitResult.status !== 'submitted') {
      throw new Error(`Draft did not submit cleanly after the balanced-pair race: ${JSON.stringify(submitResult)}.`);
    }
    const expectedAmount = editResult === 'edited' ? 15000 : 10000;
    const submittedInvariant = await runQuery(context,
      `SELECT (e.status = 'submitted' AND e.submitted_revision = e.revision
        AND (SELECT count(*) FROM finance.journal_lines l WHERE l.entry_id = e.id) = 2
        AND (SELECT coalesce(sum(l.debit_minor), 0) FROM finance.journal_lines l WHERE l.entry_id = e.id) = ${expectedAmount}
        AND (SELECT coalesce(sum(l.credit_minor), 0) FROM finance.journal_lines l WHERE l.entry_id = e.id) = ${expectedAmount}
        AND (SELECT count(DISTINCT l.account_id) FROM finance.journal_lines l WHERE l.entry_id = e.id) = 2)::text
       FROM finance.journal_entries e WHERE e.id = ${sqlLiteral(journal.entryId)}::uuid;\n`,
      'verify-draft-edit-submit-balanced-pair');
    if (!sqlBooleanIsTrue(submittedInvariant)) {
      throw new Error('Concurrent edit/submit produced a partial, unbalanced, or stale submitted journal.');
    }

    const reviewOutput = await runAs(context, users.ownerB,
      `SELECT 'FIN_DRAFT_REVIEW:' || public.finance_review_journal(${sqlLiteral(journal.entryId)}::uuid, 'approve', ${sqlLiteral(reason)})::text;`,
      'approve-draft-edit-submit-race-journal');
    const reviewResult = markerJson(reviewOutput, 'FIN_DRAFT_REVIEW');
    if (reviewResult.ok !== true || reviewResult.status !== 'approved' || reviewResult.reviewed_by !== users.ownerB.id) {
      throw new Error(`Race result could not be independently reviewed: ${JSON.stringify(reviewResult)}.`);
    }
    const postOutput = await runAs(context, users.ownerA,
      `SELECT 'FIN_DRAFT_POST:' || public.finance_post_journal(${sqlLiteral(journal.entryId)}::uuid, '2098-08-02'::date, ${sqlLiteral(reason)})::text;`,
      'post-draft-edit-submit-race-journal');
    const postResult = markerJson(postOutput, 'FIN_DRAFT_POST');
    if (postResult.ok !== true || postResult.status !== 'posted') {
      throw new Error(`Race result did not post after independent approval: ${JSON.stringify(postResult)}.`);
    }
    return {
      barrier: race.barrierEvidence,
      entryId: journal.entryId,
      editResult,
      submitResult,
      reviewResult,
      postResult,
      finalAmountMinor: expectedAmount,
      logs: race.logs,
    };
  });
}

async function stagedDraftEditSubmitRace(context, users, accounts, stagedEditAccounts, report) {
  return recordCheck(report, 'draft line edit holds parent lock through submission validation', async () => {
    const journal = await prepareDraftJournal(context, users.ownerA, accounts, '2097-08-01', 10_000, 'staged-draft-edit-submit-race');
    const reason = 'Synthetic staged draft edit/submit parent-lock invariant';
    const caseNo = context.nextTestId();
    const lockKey1 = randomBytes(4).readInt32BE(0);
    const lockKey2 = caseNo;
    const caseTag = `${context.runSuffix}_${caseNo.toString(36)}`;
    const triggerFunction = `zz_test_pause_${caseTag}`;
    const heldMarker = `GFC_STAGED_HELD_${caseTag}`;
    const barrierApp = `gfc_${caseTag}_ctl`;
    const editApp = `gfc_${caseTag}_edit`;
    const submitApp = `gfc_${caseTag}_submit`;
    let barrier;
    let edit;
    let submit;
    let pauseFunctionCreated = false;
    let pauseTriggerCreated = false;
    let barrierReleased = false;
    const caseLogs = [];

    const registerSession = (session) => {
      context.activeSessions.add(session);
      session.closePromise.finally(() => context.activeSessions.delete(session));
    };
    const addSessionLog = label => {
      const logPath = context.addLog(label);
      caseLogs.push(logPath);
      return logPath;
    };

    try {
      const guardCount = await runQuery(context,
        `SELECT count(*) FROM pg_trigger t
         WHERE t.tgrelid = 'finance.journal_lines'::regclass
           AND t.tgname = 'finance_journal_line_guard'
           AND t.tgfoid = 'finance.finance_journal_line_guard()'::regprocedure
           AND t.tgenabled = 'O' AND NOT t.tgisinternal AND (t.tgtype & 6) = 6;\n`,
        'verify-real-journal-line-guard-before-test-pause');
      if (guardCount !== '1' || !('finance_journal_line_guard' < 'zz_test_pause')) {
        throw new Error('The enabled production BEFORE INSERT journal-line guard was not confirmed ahead of zz_test_pause.');
      }
      const existingPauseTrigger = await runQuery(context,
        `SELECT count(*) FROM pg_trigger t
         WHERE t.tgrelid = 'finance.journal_lines'::regclass AND t.tgname = 'zz_test_pause';\n`,
        'verify-no-existing-test-pause-trigger');
      if (existingPauseTrigger !== '0') throw new Error('The fresh clone already has a zz_test_pause trigger; refusing to replace it.');

      const functionLog = addSessionLog('create-clone-only-pause-trigger-function');
      const createFunction = await runPsql(functionLog, context.database, context.nextAppName(),
        `CREATE FUNCTION finance.${triggerFunction}() RETURNS trigger
         LANGUAGE plpgsql SET search_path = '' AS $gfc_pause$
         BEGIN
           IF current_setting('finance.test_pause_enabled', true) = 'on'
             AND current_setting('finance.test_pause_hit', true) IS DISTINCT FROM 'on' THEN
             PERFORM set_config('finance.test_pause_hit', 'on', true);
             PERFORM pg_catalog.pg_advisory_xact_lock_shared(${lockKey1}, ${lockKey2});
           END IF;
           RETURN NEW;
         END
         $gfc_pause$;\n`,
        { timeoutMs: 20_000 });
      assertCommandSuccess(createFunction, 'Create clone-only staged race trigger function');
      if (hasPsqlError(`${createFunction.stdout}\n${createFunction.stderr}`)) {
        throw new Error(`Clone-only trigger function creation emitted a psql ERROR; see ${functionLog}.`);
      }
      pauseFunctionCreated = true;

      const triggerLog = addSessionLog('create-clone-only-pause-trigger');
      const createTrigger = await runPsql(triggerLog, context.database, context.nextAppName(),
        `CREATE TRIGGER zz_test_pause BEFORE INSERT ON finance.journal_lines
         FOR EACH ROW EXECUTE FUNCTION finance.${triggerFunction}();\n`,
        { timeoutMs: 20_000 });
      assertCommandSuccess(createTrigger, 'Create clone-only staged race pause trigger');
      if (hasPsqlError(`${createTrigger.stdout}\n${createTrigger.stderr}`)) {
        throw new Error(`Clone-only trigger creation emitted a psql ERROR; see ${triggerLog}.`);
      }
      pauseTriggerCreated = true;

      const barrierLog = addSessionLog('staged-edit-submit-barrier-control');
      barrier = runPsqlSession(barrierLog, context.database, barrierApp);
      registerSession(barrier);
      const held = barrier.waitForMarker(heldMarker);
      barrier.send(`BEGIN;\nSELECT pg_advisory_xact_lock(${lockKey1}, ${lockKey2});\nSELECT ${sqlLiteral(heldMarker)};\n`);
      await held;

      const editLog = addSessionLog('staged-draft-edit-participant');
      edit = runPsqlSession(editLog, context.database, editApp);
      registerSession(edit);
      const editReadyMarker = `GFC_STAGED_EDIT_READY_${caseTag}`;
      const editReady = edit.waitForMarker(editReadyMarker);
      const editBody = `SELECT ${sqlLiteral(editReadyMarker)};
SELECT set_config('finance.test_pause_enabled', 'on', true);
SELECT 'FIN_STAGED_EDIT_DEBIT:' || public.finance_add_journal_line(
  ${sqlLiteral(journal.entryId)}::uuid, ${sqlLiteral(stagedEditAccounts.debitAccountId)}::uuid,
  'USD', 5000::bigint, 0::bigint, 'Synthetic staged edit debit', ${sqlLiteral(reason)})::text;
SELECT 'FIN_STAGED_EDIT_CREDIT:' || public.finance_add_journal_line(
  ${sqlLiteral(journal.entryId)}::uuid, ${sqlLiteral(stagedEditAccounts.creditAccountId)}::uuid,
  'USD', 0::bigint, 5000::bigint, 'Synthetic staged edit credit', ${sqlLiteral(reason)})::text;`;
      edit.send(authSessionSql(users.ownerA, editBody));
      edit.endInput();
      await editReady;

      const triggerPause = await waitForPgLockObservation(context,
        `SELECT count(*) FROM pg_stat_activity a
         JOIN pg_locks l ON l.pid = a.pid
         WHERE a.datname = ${sqlLiteral(context.database)}
           AND a.application_name = ${sqlLiteral(editApp)}
           AND a.state = 'active' AND a.wait_event_type = 'Lock' AND a.wait_event = 'advisory'
           AND l.locktype = 'advisory' AND NOT l.granted
           AND a.query ILIKE '%finance_add_journal_line%';`,
        'observe-edit-paused-after-production-line-guard');

      const submitLog = addSessionLog('staged-draft-submit-participant');
      submit = runPsqlSession(submitLog, context.database, submitApp);
      registerSession(submit);
      const submitReadyMarker = `GFC_STAGED_SUBMIT_READY_${caseTag}`;
      const submitReady = submit.waitForMarker(submitReadyMarker);
      submit.send(authSessionSql(users.ownerA,
        `SELECT ${sqlLiteral(submitReadyMarker)};
SELECT 'FIN_STAGED_SUBMIT:' || public.finance_submit_journal(
  ${sqlLiteral(journal.entryId)}::uuid, ${sqlLiteral(reason)})::text;`));
      submit.endInput();
      await submitReady;

      const submitBlocked = await waitForPgLockObservation(context,
        `SELECT count(*) FROM pg_stat_activity waiter
         WHERE waiter.datname = ${sqlLiteral(context.database)}
           AND waiter.application_name = ${sqlLiteral(submitApp)}
           AND waiter.state = 'active' AND waiter.wait_event_type = 'Lock'
           AND waiter.query ILIKE '%finance_submit_journal%'
           AND EXISTS (
             SELECT 1 FROM pg_locks pending
             WHERE pending.pid = waiter.pid AND NOT pending.granted
               AND pending.locktype IN ('transactionid', 'tuple')
           )
           AND EXISTS (
             SELECT 1 FROM pg_stat_activity blocker
             WHERE blocker.pid = ANY(pg_blocking_pids(waiter.pid))
               AND blocker.application_name = ${sqlLiteral(editApp)}
           );`,
        'observe-submit-blocked-by-edit-parent-row');
      if (submit.stdout.includes('FIN_STAGED_SUBMIT:')) {
        throw new Error('Submission returned while the draft edit still held its line-guard barrier.');
      }

      barrier.send('COMMIT;\n');
      barrier.endInput();
      const barrierResult = await barrier.waitForClose(15_000);
      assertSessionSuccess(barrierResult, 'Staged edit/submit barrier release', barrierLog);
      barrierReleased = true;

      const editResult = await edit.waitForClose(WORKER_TIMEOUT_MS);
      assertSessionSuccess(editResult, 'Staged draft balanced-pair edit', editLog);
      const debitLineId = markerValue(editResult.stdout, 'FIN_STAGED_EDIT_DEBIT');
      const creditLineId = markerValue(editResult.stdout, 'FIN_STAGED_EDIT_CREDIT');
      if (![debitLineId, creditLineId].every(id => /^[0-9a-f-]{36}$/i.test(id))) {
        throw new Error('The staged balanced-pair edit did not return both inserted line IDs.');
      }

      const submitResult = await submit.waitForClose(WORKER_TIMEOUT_MS);
      assertSessionSuccess(submitResult, 'Staged journal submission after edit commit', submitLog);
      const submission = markerJson(submitResult.stdout, 'FIN_STAGED_SUBMIT');
      if (submission.ok !== true || submission.status !== 'submitted') {
        throw new Error(`Submission did not complete successfully after edit commit: ${JSON.stringify(submission)}.`);
      }

      const submittedInvariant = await runQuery(context,
        `SELECT (e.status = 'submitted' AND e.submitted_revision = e.revision
          AND (SELECT count(*) FROM finance.journal_lines l WHERE l.entry_id = e.id) = 4
          AND (SELECT coalesce(sum(l.debit_minor), 0) FROM finance.journal_lines l WHERE l.entry_id = e.id) = 15000
          AND (SELECT coalesce(sum(l.credit_minor), 0) FROM finance.journal_lines l WHERE l.entry_id = e.id) = 15000
          AND (SELECT count(DISTINCT l.account_id) FROM finance.journal_lines l WHERE l.entry_id = e.id) = 4)::text
         FROM finance.journal_entries e WHERE e.id = ${sqlLiteral(journal.entryId)}::uuid;\n`,
        'verify-staged-edit-lines-visible-to-submission');
      if (!sqlBooleanIsTrue(submittedInvariant)) {
        throw new Error('Submission did not capture the complete committed four-line balanced journal revision.');
      }

      const reviewOutput = await runAs(context, users.ownerB,
        `SELECT 'FIN_STAGED_REVIEW:' || public.finance_review_journal(
          ${sqlLiteral(journal.entryId)}::uuid, 'approve', ${sqlLiteral(reason)})::text;`,
        'independently-approve-staged-edit-submit-journal');
      const reviewResult = markerJson(reviewOutput, 'FIN_STAGED_REVIEW');
      if (reviewResult.ok !== true || reviewResult.status !== 'approved' || reviewResult.reviewed_by !== users.ownerB.id) {
        throw new Error(`The fully edited submitted journal was not independently approved: ${JSON.stringify(reviewResult)}.`);
      }
      const approvedInvariant = await runQuery(context,
        `SELECT (e.status = 'approved' AND e.approved_revision = e.revision
          AND e.revision = e.submitted_revision
          AND (SELECT count(*) FROM finance.journal_lines l WHERE l.entry_id = e.id) = 4
          AND (SELECT coalesce(sum(l.debit_minor), 0) FROM finance.journal_lines l WHERE l.entry_id = e.id) = 15000
          AND (SELECT coalesce(sum(l.credit_minor), 0) FROM finance.journal_lines l WHERE l.entry_id = e.id) = 15000
          AND (SELECT count(DISTINCT l.account_id) FROM finance.journal_lines l WHERE l.entry_id = e.id) = 4)::text
         FROM finance.journal_entries e WHERE e.id = ${sqlLiteral(journal.entryId)}::uuid;\n`,
        'verify-approved-staged-balanced-journal');
      if (!sqlBooleanIsTrue(approvedInvariant)) {
        throw new Error('Independent approval did not reference the exact submitted four-line balanced revision.');
      }
      return {
        triggerName: 'zz_test_pause',
        productionGuard: 'finance_journal_line_guard',
        transactionDateOutsidePeriods: '2097-08-01',
        originalAccounts: [accounts.debitAccountId, accounts.creditAccountId],
        editAccounts: [stagedEditAccounts.debitAccountId, stagedEditAccounts.creditAccountId],
        insertedLineIds: [debitLineId, creditLineId],
        triggerPauseObservation: triggerPause,
        submitBlockedObservation: submitBlocked,
        submitReturnedBeforeBarrierRelease: false,
        editCommittedBeforeSubmissionResult: true,
        submission,
        reviewResult,
        finalStatus: 'approved',
        lineCount: 4,
        debitMinor: 15000,
        creditMinor: 15000,
        logs: caseLogs,
      };
    } finally {
      if (!barrierReleased && barrier) {
        try { barrier.send('ROLLBACK;\n'); } catch { }
        barrier.endInput();
      }
      for (const session of [edit, submit]) {
        if (!session) continue;
        session.kill();
        try { await session.waitForClose(3_000); } catch { }
      }
      if (barrier && !barrier.closed) {
        barrier.kill();
        try { await barrier.waitForClose(3_000); } catch { }
      }

      if (pauseTriggerCreated || pauseFunctionCreated) {
        const cleanupLog = addSessionLog('remove-clone-only-pause-trigger');
        const cleanupSql = [
          ...(pauseTriggerCreated ? ['DROP TRIGGER zz_test_pause ON finance.journal_lines;'] : []),
          ...(pauseFunctionCreated ? [`DROP FUNCTION finance.${triggerFunction}();`] : []),
        ].join('\n');
        const cleanup = await runPsql(cleanupLog, context.database, context.nextAppName(), `${cleanupSql}\n`, { timeoutMs: 20_000 });
        assertCommandSuccess(cleanup, 'Remove clone-only staged race instrumentation');
        if (hasPsqlError(`${cleanup.stdout}\n${cleanup.stderr}`)) {
          throw new Error(`Clone-only trigger cleanup emitted a psql ERROR; see ${cleanupLog}.`);
        }
        const remaining = await runQuery(context,
          `SELECT (NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = 'finance.journal_lines'::regclass AND t.tgname = 'zz_test_pause')
            AND to_regprocedure(${sqlLiteral(`finance.${triggerFunction}()`)} ) IS NULL)::text;\n`,
          'verify-clone-only-pause-instrumentation-removed');
        if (!sqlBooleanIsTrue(remaining)) throw new Error('Clone-only staged race trigger instrumentation remained in the database.');
      }
    }
  });
}

async function accountLedgerRevisionInterleaving(context, users, accounts, report) {
  return recordCheck(report, 'account-ledger pagination rejects a stale revision after a committed backdated posting', async () => {
    const fromDate = '2098-09-01';
    const throughDate = '2098-12-31';
    const reason = 'Synthetic account-ledger report revision fixture';
    const postApprovedFixture = async (journal, postingDate, label) => {
      const output = await runAs(context, users.ownerA,
        `SELECT ${sqlLiteral(`FIN_LEDGER_POST_${label}:`)} || public.finance_post_journal(
          ${sqlLiteral(journal.entryId)}::uuid, ${sqlLiteral(postingDate)}::date, ${sqlLiteral(reason)})::text;`,
        `post-ledger-revision-${label.toLowerCase()}`);
      const result = markerJson(output, `FIN_LEDGER_POST_${label}`);
      if (result.ok !== true || result.status !== 'posted') {
        throw new Error(`Ledger revision fixture ${label} did not post: ${JSON.stringify(result)}.`);
      }
      return result;
    };

    // Seed EUR activity before the report window so full-range totals must retain
    // an opening-only currency even though neither requested page contains EUR rows.
    const openingOnlyEur = await prepareApprovedJournal(
      context, users, accounts, '2098-08-15', 3_500, 'ledger-opening-only-eur', 'EUR');
    await postApprovedFixture(openingOnlyEur, '2098-08-15', 'OPENING_EUR');

    const firstUsd = await prepareApprovedJournal(
      context, users, accounts, '2098-09-10', 11_000, 'ledger-page-usd-first');
    const secondUsd = await prepareApprovedJournal(
      context, users, accounts, '2098-10-10', 13_000, 'ledger-page-usd-second');
    await postApprovedFixture(firstUsd, '2098-09-10', 'PAGE_0_USD');
    await postApprovedFixture(secondUsd, '2098-10-10', 'PAGE_1_USD');

    const readPage = async (offset, token, label) => {
      const revisionArg = token === null ? 'NULL::text' : `${sqlLiteral(token)}::text`;
      const output = await runAs(context, users.ownerA,
        `SELECT 'FIN_LEDGER_PAGE_${offset}:' || public.finance_account_ledger(
          ${sqlLiteral(accounts.debitAccountId)}::uuid,
          ${sqlLiteral(fromDate)}::date, ${sqlLiteral(throughDate)}::date,
          1, ${offset}, ${sqlLiteral(`Read synthetic ledger page ${offset}`)}, ${revisionArg})::text;`,
        label);
      return markerJson(output, `FIN_LEDGER_PAGE_${offset}`);
    };

    const page0 = await readPage(0, null, 'read-ledger-revision-page-zero');
    const reportRevision = page0.report_revision;
    if (page0.ok !== true || !/^[a-f0-9]{64}$/.test(reportRevision ?? '')) {
      throw new Error(`First account-ledger page did not return its report revision: ${JSON.stringify(page0)}.`);
    }
    const page1 = await readPage(1, reportRevision, 'read-ledger-revision-page-one');
    if (page1.ok !== true || page1.report_revision !== reportRevision
      || page0.rows?.length !== 1 || page1.rows?.length !== 1
      || page0.rows[0].entry_id !== firstUsd.entryId || page1.rows[0].entry_id !== secondUsd.entryId) {
      throw new Error(`Continued account-ledger page did not use the captured stable revision and expected rows: ${JSON.stringify({ page0, page1 })}.`);
    }

    const usdTotals = page => page.currency_totals?.find(total => total.currency === 'USD');
    const eurTotals = page => page.currency_totals?.find(total => total.currency === 'EUR');
    const page0Usd = usdTotals(page0);
    const page1Usd = usdTotals(page1);
    const page0Eur = eurTotals(page0);
    const page1Eur = eurTotals(page1);
    if (!page0Usd || !page1Usd || !page0Eur || !page1Eur
      || page0Usd.debits_minor !== '24000' || page1Usd.debits_minor !== '24000'
      || page0Usd.credits_minor !== '0' || page1Usd.credits_minor !== '0'
      || page0Usd.ending_minor !== page1Usd.ending_minor
      || page0Eur.beginning_minor !== '3500' || page1Eur.beginning_minor !== '3500'
      || page0Eur.debits_minor !== '0' || page1Eur.debits_minor !== '0'
      || page0Eur.credits_minor !== '0' || page1Eur.credits_minor !== '0'
      || JSON.stringify(page0.currency_totals) !== JSON.stringify(page1.currency_totals)) {
      throw new Error(`Account-ledger totals were not full-range and currency-complete on both pages: ${JSON.stringify({ page0: page0.currency_totals, page1: page1.currency_totals })}.`);
    }

    // This independent RPC commits a backdated line before the report's from-date,
    // changing opening balance and the revision's posted-line count through throughDate.
    const backdated = await prepareApprovedJournal(
      context, users, accounts, '2098-08-20', 5_000, 'ledger-stale-token-backdated');
    const backdatedPost = await postApprovedFixture(backdated, '2098-08-20', 'BACKDATED_USD');
    const staleTokenSql = `DO $gfc_stale_ledger_revision$
DECLARE v_state text;
BEGIN
  BEGIN
    PERFORM public.finance_account_ledger(
      ${sqlLiteral(accounts.debitAccountId)}::uuid,
      ${sqlLiteral(fromDate)}::date, ${sqlLiteral(throughDate)}::date,
      1, 1, 'continue synthetic stale ledger page', ${sqlLiteral(reportRevision)}::text);
    RAISE EXCEPTION 'stale account-ledger report revision was accepted' USING ERRCODE = 'P0001';
  EXCEPTION WHEN serialization_failure THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    PERFORM set_config('gfc.ledger_stale_token_state', v_state, true);
  END;
END
$gfc_stale_ledger_revision$;
SELECT 'GFC_LEDGER_STALE_TOKEN:' || current_setting('gfc.ledger_stale_token_state', true);`;
    const staleOutput = await runAs(context, users.ownerA, staleTokenSql, 'assert-stale-ledger-revision-rejected');
    const caughtState = markerValue(staleOutput, 'GFC_LEDGER_STALE_TOKEN');
    if (caughtState !== '40001') {
      throw new Error(`Stale account-ledger report revision did not raise SQLSTATE 40001 (caught ${caughtState || 'none'}).`);
    }

    const committed = await runQuery(context,
      `SELECT (count(*) = 4
        AND count(*) FILTER (WHERE e.status = 'posted') = 4
        AND (SELECT count(*) FROM finance.journal_lines l
          WHERE l.entry_id IN (${[openingOnlyEur, firstUsd, secondUsd, backdated].map(journal => `${sqlLiteral(journal.entryId)}::uuid`).join(', ')} )
            AND l.account_id = ${sqlLiteral(accounts.debitAccountId)}::uuid) = 4)::text
       FROM finance.journal_entries e
       WHERE e.id IN (${[openingOnlyEur, firstUsd, secondUsd, backdated].map(journal => `${sqlLiteral(journal.entryId)}::uuid`).join(', ')});\n`,
      'verify-account-ledger-revision-fixtures-committed');
    if (!sqlBooleanIsTrue(committed) || backdatedPost.status !== 'posted') {
      throw new Error('The report-revision interleaving did not leave all independently posted fixtures committed.');
    }

    return {
      reportRevision,
      acceptedPageEntryIds: page0.rows.map(row => row.entry_id).concat(page1.rows.map(row => row.entry_id)),
      fullRangeCurrencyTotals: page0.currency_totals,
      openingOnlyCurrency: 'EUR',
      backdatedEntryId: backdated.entryId,
      staleTokenSqlState: caughtState,
      staleContinuationRejectedAfterCommit: true,
      logs: context.logs.slice(-8),
    };
  });
}

async function periodClosurePostRace(context, users, accounts, periodId, report) {
  return recordCheck(report, 'period closing serializes against journal posting', async () => {
    const journal = await prepareApprovedJournal(context, users, accounts, '2099-04-01', 7_000, 'period-close-race');
    const reason = 'Synthetic concurrent close/post invariant';
    const race = await runBarrierCase(context, 'period-close-post-race', [
      { user: users.ownerA, role: 'authenticated', body: `SELECT 'FIN_PERIOD_CLOSING:' || public.finance_set_period_status(${sqlLiteral(periodId)}::uuid, 'closing', ${sqlLiteral(reason)})::text;` },
      { user: users.ownerB, role: 'authenticated', body: `SELECT 'FIN_PERIOD_POST:' || public.finance_post_journal(${sqlLiteral(journal.entryId)}::uuid, '2099-04-02'::date, ${sqlLiteral(reason)})::text;` },
    ]);
    const closingId = markerValue(race.results[0].stdout, 'FIN_PERIOD_CLOSING');
    if (closingId !== periodId) throw new Error('Close race changed an unexpected period.');
    const postResult = markerJson(race.results[1].stdout, 'FIN_PERIOD_POST');
    if (typeof postResult.ok !== 'boolean') throw new Error(`Post race returned no boolean outcome: ${JSON.stringify(postResult)}.`);

    const intermediate = await runQuery(context,
      `SELECT status FROM finance.periods WHERE id = ${sqlLiteral(periodId)}::uuid;\n`,
      'check-period-after-close-race');
    if (intermediate !== 'closing') throw new Error(`Concurrent close did not reach closing status (got ${intermediate}).`);
    await runAs(context, users.ownerA,
      `SELECT public.finance_set_period_status(${sqlLiteral(periodId)}::uuid, 'awaiting_approval', 'Synthetic local close sequence');`,
      'complete-period-awaiting-approval-transition');
    await runAs(context, users.ownerB,
      `SELECT public.finance_set_period_status(${sqlLiteral(periodId)}::uuid, 'closed', 'Synthetic local close sequence');`,
      'complete-period-closed-transition');

    const invariant = await runQuery(context,
      `SELECT (p.status = 'closed'
        AND NOT EXISTS (
          SELECT 1 FROM finance.journal_entries e
          WHERE e.period_id = p.id AND e.status = 'posted' AND e.posted_at > p.closed_at
        )
        AND ((e.status = 'posted') = ${postResult.ok}))::text
       FROM finance.periods p
       JOIN finance.journal_entries e ON e.id = ${sqlLiteral(journal.entryId)}::uuid
       WHERE p.id = ${sqlLiteral(periodId)}::uuid;\n`,
      'verify-closed-period-posting-invariant');
    if (!sqlBooleanIsTrue(invariant)) throw new Error('A posting crossed the period closing lock or the final close invariant failed.');
    return { barrier: race.barrierEvidence, periodId, entryId: journal.entryId, postResult, finalStatus: 'closed', logs: race.logs };
  });
}

async function autoGenerationReversalRace(context, users, eventFixture, report) {
  return recordCheck(report, 'automatic generation and full reversal race', async () => {
    const reason = 'Synthetic concurrent auto-generation/reversal invariant';
    const race = await runBarrierCase(context, 'automatic-generation-reversal-race', [
      { user: users.ownerA, role: 'authenticated', body: `SELECT 'FIN_AUTO_REPLAY:' || public.finance_post_event(${sqlLiteral(eventFixture.eventId)}::uuid, '2098-06-16'::date)::text;` },
      { user: users.ownerB, role: 'authenticated', body: `SELECT 'FIN_REVERSAL:' || public.finance_reverse_entry(${sqlLiteral(eventFixture.automaticEntryId)}::uuid, '2098-06-17'::date, ${sqlLiteral(reason)})::text;` },
    ]);
    const replay = markerJson(race.results[0].stdout, 'FIN_AUTO_REPLAY');
    const reversalId = markerValue(race.results[1].stdout, 'FIN_REVERSAL');
    if (replay.ok !== true || replay.entry_id !== eventFixture.automaticEntryId) {
      throw new Error(`Concurrent automatic generation did not resolve to the existing entry: ${JSON.stringify(replay)}.`);
    }
    if (!/^[0-9a-f-]{36}$/i.test(reversalId)) throw new Error('Reversal RPC did not return one reversal UUID.');

    const invariant = await runQuery(context,
      `WITH counts AS (
        SELECT count(*) FILTER (WHERE entry_type = 'automatic') AS automatic_count,
          count(*) FILTER (WHERE reversal_of_entry_id = ${sqlLiteral(eventFixture.automaticEntryId)}::uuid) AS reversal_count
        FROM finance.journal_entries
        WHERE source_event_id = ${sqlLiteral(eventFixture.eventId)}::uuid
      ), reversal_lines_ok AS (
        SELECT NOT EXISTS (
          (SELECT l.line_number, l.account_id, l.currency, l.debit_minor, l.credit_minor
           FROM finance.journal_lines l WHERE l.entry_id = ${sqlLiteral(eventFixture.automaticEntryId)}::uuid
           EXCEPT
           SELECT l.line_number, l.account_id, l.currency, l.credit_minor, l.debit_minor
           FROM finance.journal_lines l WHERE l.entry_id = ${sqlLiteral(reversalId)}::uuid)
          UNION ALL
          (SELECT l.line_number, l.account_id, l.currency, l.credit_minor, l.debit_minor
           FROM finance.journal_lines l WHERE l.entry_id = ${sqlLiteral(reversalId)}::uuid
           EXCEPT
           SELECT l.line_number, l.account_id, l.currency, l.debit_minor, l.credit_minor
           FROM finance.journal_lines l WHERE l.entry_id = ${sqlLiteral(eventFixture.automaticEntryId)}::uuid)
        ) AS ok
      ), balances AS (
        SELECT bool_and(lines.debits = lines.credits AND lines.line_count >= 2) AS ok
        FROM (
          SELECT e.id, l.currency, sum(l.debit_minor) AS debits, sum(l.credit_minor) AS credits, count(*) AS line_count
          FROM finance.journal_entries e JOIN finance.journal_lines l ON l.entry_id = e.id
          WHERE e.id IN (${sqlLiteral(eventFixture.automaticEntryId)}::uuid, ${sqlLiteral(reversalId)}::uuid)
          GROUP BY e.id, l.currency
        ) lines
      )
      SELECT (counts.automatic_count = 1 AND counts.reversal_count = 1
        AND original.status = 'posted' AND reversal.status = 'draft'
        AND reversal.entry_type = 'reversing' AND reversal.reversal_of_entry_id = original.id
        AND reversal_lines_ok.ok AND balances.ok)::text
      FROM counts CROSS JOIN reversal_lines_ok CROSS JOIN balances
      JOIN finance.journal_entries original ON original.id = ${sqlLiteral(eventFixture.automaticEntryId)}::uuid
      JOIN finance.journal_entries reversal ON reversal.id = ${sqlLiteral(reversalId)}::uuid;\n`,
      'verify-auto-generation-reversal-invariant');
    if (!sqlBooleanIsTrue(invariant)) throw new Error('Automatic generation/reversal race produced duplicates or an incomplete/unbalanced full reversal.');
    return { barrier: race.barrierEvidence, automaticEntryId: eventFixture.automaticEntryId, reversalId, logs: race.logs };
  });
}

async function lastOwnerRevocationRace(context, users, report) {
  return recordCheck(report, 'cross-revoke race preserves an active Owner', async () => {
    const reason = 'Synthetic concurrent last-owner protection regression';
    const revokeBlock = targetId => `DO $gfc_revoke$
DECLARE v_state text;
BEGIN
  BEGIN
    PERFORM public.finance_admin_revoke_role(${sqlLiteral(targetId)}::uuid, 'owner_super_admin', ${sqlLiteral(reason)});
    RAISE NOTICE 'GFC_REVOKE_RESULT:success';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    RAISE NOTICE 'GFC_REVOKE_RESULT:rejected:%', v_state;
  END;
END
$gfc_revoke$;`;
    const race = await runBarrierCase(context, 'cross-revoke-last-owner-race', [
      { user: users.ownerA, role: 'authenticated', body: revokeBlock(users.ownerB.id) },
      { user: users.ownerB, role: 'authenticated', body: revokeBlock(users.ownerA.id) },
    ]);
    const outcomes = race.results.map(result =>
      `${result.stdout}\n${result.stderr}`.match(/GFC_REVOKE_RESULT:(success|rejected:([0-9A-Z]{5}))/)?.[1]);
    if (outcomes.filter(outcome => outcome === 'success').length !== 1
      || outcomes.filter(outcome => outcome === 'rejected:42501').length !== 1) {
      throw new Error(`Expected one successful and one permission-rejected cross-revoke; got ${outcomes.join(', ')}.`);
    }
    const remainingFixtureOwners = await runQuery(context,
      `SELECT count(*) FROM finance.active_user_roles
       WHERE role_key = 'owner_super_admin'
         AND user_id IN (${sqlLiteral(users.ownerA.id)}::uuid, ${sqlLiteral(users.ownerB.id)}::uuid);\n`,
      'verify-one-active-synthetic-owner-remains');
    if (remainingFixtureOwners !== '1') {
      throw new Error(`Cross-revoke race left ${remainingFixtureOwners} active synthetic Owners.`);
    }
    const remainingOwners = await runQuery(context,
      `SELECT count(*) FROM finance.active_user_roles WHERE role_key = 'owner_super_admin';\n`,
      'verify-at-least-one-active-owner-remains');
    if (Number(remainingOwners) < 1) {
      throw new Error('Cross-revoke race left no active Owner in the cloned database.');
    }
    return {
      barrier: race.barrierEvidence,
      outcomes,
      remainingFixtureOwners: Number(remainingFixtureOwners),
      remainingActiveOwners: Number(remainingOwners),
      logs: race.logs,
    };
  });
}

const REQUIRED_RPCS = [
  'public.finance_record_event(jsonb)',
  'public.finance_admin_grant_role(uuid,text,text)',
  'public.finance_admin_revoke_role(uuid,text,text)',
  'public.finance_create_account(text,text,text,text,uuid,text,text)',
  'public.finance_review_account(uuid,text,text)',
  'public.finance_create_mapping(text,text,text,integer,uuid,uuid,timestamptz,timestamptz,text,text,text)',
  'public.finance_review_mapping(uuid,text,text)',
  'public.finance_create_period(date,date,text)',
  'public.finance_set_period_status(uuid,text,text)',
  'public.finance_prepare_journal(date,text,text,text,uuid)',
  'public.finance_add_journal_line(uuid,uuid,text,bigint,bigint,text,text)',
  'public.finance_remove_journal_line(uuid,uuid,text)',
  'public.finance_submit_journal(uuid,text)',
  'public.finance_review_journal(uuid,text,text)',
  'public.finance_post_journal(uuid,date,text)',
  'public.finance_reverse_entry(uuid,date,text)',
  'public.finance_post_event(uuid,date)',
  // The seventh text argument is the captured report revision; page offsets > 0 require it.
  'public.finance_account_ledger(uuid,date,date,integer,integer,text,text)',
  'private.finance_bootstrap_first_owner(uuid,text)',
];

async function verifyRequiredRpcs(context) {
  const signatures = REQUIRED_RPCS.map(sqlLiteral).join(', ');
  const missing = await runQuery(context,
    `SELECT expected.signature
     FROM unnest(ARRAY[${signatures}]::text[]) AS expected(signature)
     WHERE to_regprocedure(expected.signature) IS NULL\n`,
    'verify-concurrency-rpc-contracts');
  if (missing) throw new Error(`Finance concurrency RPCs are missing from this clone: ${missing.split(/\r?\n/).join(', ')}.`);
}

async function prepareDatabase(report, logsDir, database) {
  const preflightLog = path.join(logsDir, 'preflight.log');
  const running = await runDocker(['inspect', '--format', '{{if .State.Running}}true{{else}}false{{end}}', CONTAINER], {
    logPath: preflightLog,
    timeoutMs: 15_000,
  });
  assertCommandSuccess(running, `Required container ${CONTAINER} inspection`);
  if (running.stdout.trim() !== 'true') throw new Error(`Required local container ${CONTAINER} is not running.`);

  const templateCheck = await runPsql(preflightLog, 'postgres', 'gfc_preflight_template',
    `SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = ${sqlLiteral(TEMPLATE_DATABASE)});\n`,
    { timeoutMs: 15_000 });
  assertCommandSuccess(templateCheck, 'Approved template database check');
  if (!sqlBooleanIsTrue(templateCheck.stdout)) throw new Error('The exact approved local template database is not present.');

  const create = await runPsql(preflightLog, 'postgres', 'gfc_create_clone',
    `CREATE DATABASE ${quoteIdentifier(database)} WITH TEMPLATE ${quoteIdentifier(TEMPLATE_DATABASE)};\n`,
    { timeoutMs: 60_000 });
  assertCommandSuccess(create, 'Fresh concurrency clone creation');
  if (hasPsqlError(`${create.stdout}\n${create.stderr}`)) throw new Error('Fresh concurrency clone creation emitted a psql ERROR.');
  report.databaseCreated = true;

  const identity = await runPsql(preflightLog, database, 'gfc_clone_identity',
    `SELECT current_database() = ${sqlLiteral(database)};\n`, { timeoutMs: 15_000 });
  assertCommandSuccess(identity, 'Fresh concurrency clone identity check');
  if (!sqlBooleanIsTrue(identity.stdout)) throw new Error('Fresh concurrency clone identity check failed.');

  const migrations = await discoverMigrations();
  if (migrations.includes(HELD_MIGRATION) || migrations.some(file => file.slice(0, 14) < MIGRATION_CUTOFF)) {
    throw new Error('Migration selection crossed the approved cutoff or included the explicitly held migration.');
  }
  if (!migrations.some(file => file === '20261218010000_finance_core.sql')
    || !migrations.some(file => file === '20261218020000_finance_ledger.sql')) {
    throw new Error('Both approved finance migrations must be present before local concurrency tests run.');
  }

  for (const migration of migrations) {
    const logPath = path.join(logsDir, `migration-${migration}.log`);
    report.migrationLogs ??= {};
    report.migrationLogs[migration] = logPath;
    const sql = await readFile(path.join(MIGRATIONS_DIR, migration), 'utf8');
    const result = await runPsql(logPath, database, `gfc_mig_${migration.slice(-8, -4)}`, sql, {
      timeoutMs: 180_000,
      extraArgs: ['-f', '-'],
    });
    if (result.code !== 0 || result.timedOut || result.spawnError || result.stdinError || result.outputError || result.logError
      || result.captureTruncated || hasPsqlError(`${result.stdout}\n${result.stderr}`)) {
      throw new Error(`Migration ${migration} failed with psql; see ${logPath}.`);
    }
  }
  report.migrations = migrations;
}

async function cleanupOwnedDatabase(report, logsDir, database, runSuffix, activeSessions) {
  for (const session of [...activeSessions]) session.kill();
  for (const session of [...activeSessions]) {
    try { await session.waitForClose(3_000); } catch { }
  }

  if (!report.databaseCreated) return;
  const cleanupLog = path.join(logsDir, 'cleanup-owned-clone.log');
  report.cleanupLog = cleanupLog;
  const appBase = `gfc_${runSuffix}_clean`;
  const terminateSql = `SELECT pg_terminate_backend(pid)
    FROM pg_stat_activity WHERE datname = ${sqlLiteral(database)} AND pid <> pg_backend_pid();\n`;
  const terminate = await runPsql(cleanupLog, 'postgres', appBase, terminateSql, { timeoutMs: 20_000 });
  assertCommandSuccess(terminate, 'Terminate sessions for the owned concurrency clone');

  let remaining = 1;
  const deadline = Date.now() + 12_000;
  while (remaining !== 0 && Date.now() < deadline) {
    const probe = await runPsql(cleanupLog, 'postgres', appBase,
      `SELECT count(*) FROM pg_stat_activity WHERE datname = ${sqlLiteral(database)};\n`,
      { timeoutMs: 10_000 });
    assertCommandSuccess(probe, 'Verify sessions for the owned concurrency clone');
    remaining = Number(probe.stdout.trim());
    if (!Number.isFinite(remaining)) throw new Error('Could not verify the owned clone session count.');
    if (remaining !== 0) {
      const retryTerminate = await runPsql(cleanupLog, 'postgres', appBase, terminateSql, { timeoutMs: 10_000 });
      assertCommandSuccess(retryTerminate, 'Retry termination for sessions in the owned concurrency clone');
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  if (remaining !== 0) throw new Error(`PostgreSQL sessions remained on owned clone ${database}; it was retained.`);

  const drop = await runPsql(cleanupLog, 'postgres', appBase,
    `DROP DATABASE ${quoteIdentifier(database)};\n`, { timeoutMs: 30_000 });
  assertCommandSuccess(drop, 'Drop owned concurrency clone after session termination');
  const verify = await runPsql(cleanupLog, 'postgres', appBase,
    `SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = ${sqlLiteral(database)});\n`, { timeoutMs: 10_000 });
  assertCommandSuccess(verify, 'Verify owned concurrency clone removal');
  if (verify.stdout.trim() !== 'f') throw new Error(`Owned concurrency clone ${database} remains after cleanup.`);
  report.cleanedUp = true;
}

async function run() {
  if (process.argv.length > 2) throw new Error('Usage: node scripts/finance-concurrency.mjs');
  const runId = makeRunId();
  const database = cloneDatabaseName(runId);
  const logsDir = await mkdtemp(path.join(tmpdir(), `gymx2-finance-concurrency-${runId}-`));
  const reportPath = path.join(logsDir, 'report.json');
  const report = {
    runId,
    startedAt: new Date().toISOString(),
    container: CONTAINER,
    templateDatabase: TEMPLATE_DATABASE,
    database,
    migrationCutoff: MIGRATION_CUTOFF,
    logsDir,
    reportPath,
    checks: [],
    success: false,
  };
  const context = createContext({ database, logsDir, runSuffix: runId.slice(-8) });
  let users;
  let ledgerFixture;

  try {
    await prepareDatabase(report, logsDir, database);
    await verifyRequiredRpcs(context);
    users = await bootstrapSyntheticOwners(context);

    await eventDuplicateRace(context, report);
    const auditRace = await auditAppendRace(context, users, report);
    await expectedExceptionDurability(context, report);

    try {
      ledgerFixture = await setupLedgerFoundation(context, users, report, auditRace.details?.accountIds);
    } catch (error) {
      report.checks.push({ name: 'ledger fixture preparation', pass: false, error: error.message });
    }
    if (ledgerFixture) {
      const accounts = { debitAccountId: ledgerFixture.debitAccountId, creditAccountId: ledgerFixture.creditAccountId };
      const cashLedgerAccounts = { debitAccountId: ledgerFixture.cashAccountId, creditAccountId: ledgerFixture.creditAccountId };
      const stagedEditAccounts = {
        debitAccountId: ledgerFixture.stagedEditDebitAccountId,
        creditAccountId: ledgerFixture.stagedEditCreditAccountId,
      };
      await postEditBalancedPairRace(context, users, accounts, report);
      await draftEditSubmitBalancedPairRace(context, users, accounts, report);
      await stagedDraftEditSubmitRace(context, users, accounts, stagedEditAccounts, report);
      await accountLedgerRevisionInterleaving(context, users, cashLedgerAccounts, report);
      await periodClosurePostRace(context, users, accounts, ledgerFixture.period2099, report);
      await autoGenerationReversalRace(context, users, ledgerFixture, report);
    } else {
      for (const name of [
        'approved journal rejects a concurrent line edit while posting',
        'draft balanced-pair edit serializes against submission and posting',
        'draft line edit holds parent lock through submission validation',
        'account-ledger pagination rejects a stale revision after a committed backdated posting',
        'period closing serializes against journal posting',
        'automatic generation and full reversal race',
      ]) {
        report.checks.push({ name, pass: false, blockedBy: 'ledger fixture preparation failed' });
      }
    }

    if (users) await lastOwnerRevocationRace(context, users, report);
    const finalAudit = await recordCheck(report, 'final complete audit hash chain', async () => ({
      auditRows: await checkAuditChain(context, 1),
    }));
    report.finalAuditChainValid = finalAudit.pass;
  } catch (error) {
    report.error = error.message;
  }

  try {
    await cleanupOwnedDatabase(report, logsDir, database, context.runSuffix, context.activeSessions);
  } catch (error) {
    report.cleanupError = error.message;
  }

  report.logs = context.logs;
  report.finishedAt = new Date().toISOString();
  report.success = !report.error && !report.cleanupError && report.cleanedUp === true
    && report.checks.length >= 7 && report.checks.every(check => check.pass);
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.success) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().catch(error => {
    process.stderr.write(`Finance concurrency harness failed: ${error.message}\n`);
    process.exitCode = 1;
  });
}
