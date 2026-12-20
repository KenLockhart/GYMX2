#!/usr/bin/env node

// Runs real concurrent Postgres sessions against one explicitly named disposable clone.
// The caller owns clone creation and removal; this script refuses non-test database names.
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';

const CONTAINER = 'supabase_db_GYMX2';
const DOCKER_HOST = 'npipe:////./pipe/dockerDesktopLinuxEngine';
const database = process.argv[2] ?? '';
if (!/^gxfi_invites_[a-z0-9_]{1,40}$/i.test(database)) {
  throw new Error('Pass one disposable database named gxfi_invites_<run-id>.');
}

function sqlString(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function psql(sql, appName) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    for (const key of Object.keys(env)) {
      if (key.startsWith('PG') || ['DOCKER_CONTEXT', 'DOCKER_HOST', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH'].includes(key)) {
        delete env[key];
      }
    }
    const args = [
      '--host', DOCKER_HOST, 'exec', '-i', CONTAINER, 'env',
      '-u', 'PGHOST', '-u', 'PGHOSTADDR', '-u', 'PGPORT', '-u', 'PGDATABASE',
      '-u', 'PGUSER', '-u', 'PGPASSWORD', '-u', 'PGPASSFILE', '-u', 'PGSERVICE', '-u', 'PGSERVICEFILE',
      `PGAPPNAME=${appName}`,
      'psql', '-h', '/var/run/postgresql', '-p', '5432', '-X', '-A', '-t', '-q', '-w',
      '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', database, '-f', '-',
    ];
    const child = spawn('docker', args, { env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
    child.stdin.end(sql);
  });
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function checked(sql, name) {
  const result = await psql(sql, name);
  assert(result.code === 0, `${name} failed: ${result.stderr}`);
  return result.stdout.trim();
}

async function concurrent(sqlA, sqlB, stem) {
  // Spawn both psql clients before awaiting either so they enter independent DB sessions together.
  return Promise.all([psql(sqlA, `${stem}_a`), psql(sqlB, `${stem}_b`)]);
}

async function main() {
  const identity = await checked('select current_database();', 'free_invite_race_identity');
  assert(identity === database, `Connected to unexpected database ${identity}.`);

  const inviteId = randomUUID();
  const codeHash = createHash('sha256').update(randomUUID()).digest('hex');
  const inviteEmail = `reserve-${inviteId}@example.test`;
  await checked(`insert into public.free_invites(
    id,email,email_normalized,role,duration_months,is_lifetime,status,code_hash,
    sent_at,expires_at,monthly_price_cents,comp_is_lifetime,comp_monthly_value_cents
  ) values (
    ${sqlString(inviteId)},${sqlString(inviteEmail)},${sqlString(inviteEmail)},'member',1,false,'pending',${sqlString(codeHash)},
    now(),now()+interval '14 days',800,false,800
  );`, 'free_invite_race_seed_reserve');
  const reserveSql = ip => `begin;
    set local statement_timeout='5s'; set local lock_timeout='3s';
    set local request.jwt.claims='{"role":"service_role"}';
    select pg_backend_pid(); select pg_sleep(0.25);
    select outcome || '|' || redemption_id::text from public.service_reserve_free_invite_redemption(
      ${sqlString(codeHash)},${sqlString(inviteEmail)},'member',${sqlString(ip)},true
    ); commit;`;
  const reservationResults = await concurrent(reserveSql('1'.repeat(64)), reserveSql('2'.repeat(64)), 'free_invite_reserve_race');
  for (const result of reservationResults) assert(result.code === 0, `Concurrent reserve failed: ${result.stderr}`);
  const backendPids = reservationResults.map(result => result.stdout.match(/(?:^|\n)(\d+)(?:\n|$)/)?.[1]);
  assert(backendPids[0] && backendPids[1] && backendPids[0] !== backendPids[1], 'Reservation clients did not use distinct PostgreSQL sessions.');
  const redemptionIds = reservationResults.map(result => result.stdout.match(/reserved\|([0-9a-f-]{36})/i)?.[1]);
  assert(redemptionIds[0] && redemptionIds[0] === redemptionIds[1], 'Concurrent requests did not converge on one durable reservation.');
  const reservationCount = await checked(`select count(*)::text from public.free_invite_redemptions where invite_id=${sqlString(inviteId)};`, 'free_invite_reserve_count');
  assert(reservationCount === '1', `Expected one redemption, found ${reservationCount}.`);

  const adminId = randomUUID();
  const adminEmail = `race-admin-${adminId}@example.test`;
  const bindingInviteId = randomUUID();
  const bindingEmail = `binding-${bindingInviteId}@example.test`;
  const bindingCode = createHash('sha256').update(randomUUID()).digest('hex');
  await checked(`insert into auth.users(id,email,raw_user_meta_data) values (
    ${sqlString(adminId)},${sqlString(adminEmail)},'{"display_name":"Race Admin","account_type":"coach","coach_requested":"true"}'::jsonb
  ); update public.profiles set role='admin' where id=${sqlString(adminId)};
  insert into public.free_invites(
    id,email,email_normalized,role,duration_months,is_lifetime,status,code_hash,
    sent_at,expires_at,monthly_price_cents,comp_is_lifetime,comp_monthly_value_cents
  ) values (
    ${sqlString(bindingInviteId)},${sqlString(bindingEmail)},${sqlString(bindingEmail)},'member',1,false,'pending',${sqlString(bindingCode)},
    now(),now()+interval '14 days',800,false,800
  );`, 'free_invite_race_seed_binding');
  const reserveBinding = await checked(`set request.jwt.claims='{"role":"service_role"}';
    select redemption_id::text from public.service_reserve_free_invite_redemption(
      ${sqlString(bindingCode)},${sqlString(bindingEmail)},'member',${sqlString('3'.repeat(64))},true
    );`, 'free_invite_race_prepare_binding');
  const redemptionId = reserveBinding.match(/[0-9a-f-]{36}/i)?.[0];
  assert(redemptionId, 'Could not create the binding race reservation.');
  const ready = await checked(`set request.jwt.claims='{"role":"service_role"}';
    select public.service_attach_free_invite_setup_session(${sqlString(redemptionId)},'cs_test_race_setup_${randomUUID().replaceAll('-', '')}',now()+interval '2 hours');
    select public.service_mark_free_invite_payment_ready(${sqlString(redemptionId)},'pm_1RaceSetup123','cus_1RaceSetup123');`, 'free_invite_race_ready_binding');
  const setupResults = ready.split(/\r?\n/).map(line => line.trim()).filter(line => line === 't' || line === 'f');
  assert(setupResults.length === 2 && setupResults.every(result => result === 't'),
    'Could not prepare a payment-ready binding reservation.');

  const boundUserId = randomUUID();
  const rotateHash = createHash('sha256').update(randomUUID()).digest('hex');
  const rotateSql = `begin; set local statement_timeout='5s'; set local lock_timeout='3s';
    set local request.jwt.claims='{"sub":"${adminId}","role":"authenticated"}';
    select pg_backend_pid(); select pg_sleep(0.25);
    select public.admin_rotate_free_invite_code(${sqlString(bindingInviteId)},${sqlString(rotateHash)}); commit;`;
  const bindSql = `begin; set local statement_timeout='5s'; set local lock_timeout='3s';
    set local request.jwt.claims='{"role":"service_role"}';
    select pg_backend_pid(); select pg_sleep(0.25);
    insert into auth.users(id,email,raw_user_meta_data,raw_app_meta_data) values (
      ${sqlString(boundUserId)},${sqlString(bindingEmail)},
      '{"display_name":"Invite Binding","account_type":"member","coach_requested":"false"}'::jsonb,
      jsonb_build_object('free_invite_redemption_id',${sqlString(redemptionId)})
    ); commit;`;
  const [rotateResult, bindResult] = await concurrent(rotateSql, bindSql, 'free_invite_binding_race');
  const racePidA = rotateResult.stdout.match(/(?:^|\n)(\d+)(?:\n|$)/)?.[1];
  const racePidB = bindResult.stdout.match(/(?:^|\n)(\d+)(?:\n|$)/)?.[1];
  assert(racePidA && racePidB && racePidA !== racePidB, 'Rotate/bind clients did not use distinct PostgreSQL sessions.');
  assert((rotateResult.code === 0) !== (bindResult.code === 0),
    `Expected exactly one of rotate or auth bind to win; rotate=${rotateResult.code}, bind=${bindResult.code}.`);
  const expectedRejectedRequest = rotateResult.code === 0
    ? /This invitation can.t be used with these sign-up details/i.test(bindResult.stderr)
    : /This invite can no longer be resent/i.test(rotateResult.stderr);
  assert(expectedRejectedRequest,
    `The losing race request failed for an unexpected reason: ${rotateResult.stderr} ${bindResult.stderr}`);
  const finalState = await checked(`select case
    when i.status='accepted' and r.state='account_created' and r.auth_user_id=${sqlString(boundUserId)}::uuid then 'bind_won'
    when i.status='pending' and i.code_generation=2 and r.state='cancelled'
      and not exists(select 1 from auth.users where id=${sqlString(boundUserId)}::uuid) then 'rotation_won'
    else 'invalid'
  end from public.free_invites i join public.free_invite_redemptions r on r.invite_id=i.id
  where i.id=${sqlString(bindingInviteId)};`, 'free_invite_binding_race_result');
  assert(finalState === 'bind_won' || finalState === 'rotation_won', `Rotate/bind ended in impossible state: ${finalState}.`);

  process.stdout.write(JSON.stringify({
    database,
    reservationRace: { backends: backendPids, redemptionId: redemptionIds[0], rows: reservationCount },
    rotateBindRace: { backends: [racePidA, racePidB], rotateExit: rotateResult.code, bindExit: bindResult.code, winner: finalState },
  }, null, 2) + '\n');
}

main().catch(error => {
  process.stderr.write(`Free Invite race harness failed: ${error.message}\n`);
  process.exitCode = 1;
});
