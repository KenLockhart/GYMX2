begin;
set local search_path = public, extensions;
-- The clean schema-only bootstrap omits extension ACLs; these transaction-local grants expose pgTAP only while assertions run.
grant usage on schema extensions to authenticated, anon;
select no_plan();

-- Phase 8 hardening: database rate limits, revocation on the very next MCP and REST call,
-- and errors that carry a code, plain wording and no database details.
--
-- now() is fixed for this whole transaction, so every call below lands in the same
-- one-minute window. Sections clear the counters (as postgres) to start from zero.

-- Fixtures: admin, approved Nutritionists A and B, a pending Nutritionist P.
insert into auth.users (id, email, raw_user_meta_data) values
  ('a6800000-0000-4000-8000-000000000001', 'ai8-admin@example.test', '{"display_name":"AI8 Admin"}'),
  ('a6800000-0000-4000-8000-000000000002', 'ai8-nutri-a@example.test', '{"display_name":"AI8 Nutritionist A"}'),
  ('a6800000-0000-4000-8000-000000000003', 'ai8-nutri-b@example.test', '{"display_name":"AI8 Nutritionist B"}'),
  ('a6800000-0000-4000-8000-000000000004', 'ai8-pending@example.test', '{"display_name":"AI8 Pending"}');
update public.profiles set role = 'admin' where id = 'a6800000-0000-4000-8000-000000000001';
update public.profiles set role = 'coach', public_page = false where id in (
  'a6800000-0000-4000-8000-000000000002', 'a6800000-0000-4000-8000-000000000003',
  'a6800000-0000-4000-8000-000000000004');
insert into public.coach_credentials (
  id, coach_id, kind, organization, title, professional_classification,
  jurisdiction_country, jurisdiction_region, status, verification_source,
  verified_by, verified_at, expires_on
) values
  ('a6810000-0000-4000-8000-000000000002', 'a6800000-0000-4000-8000-000000000002',
   'education', 'Synthetic Board', 'Nutrition credential A', 'nutritionist', 'US', 'NY',
   'verified', 'synthetic fixture', 'a6800000-0000-4000-8000-000000000001', now(), null),
  ('a6810000-0000-4000-8000-000000000003', 'a6800000-0000-4000-8000-000000000003',
   'education', 'Synthetic Board', 'Nutrition credential B', 'nutritionist', 'US', 'NY',
   'verified', 'synthetic fixture', 'a6800000-0000-4000-8000-000000000001', now(), null);
insert into public.coach_professional_capabilities (
  coach_id, capability, classification, status, jurisdiction_country, jurisdiction_region,
  credential_id, credential_revision, source, reviewed_by, reviewed_at
) values
  ('a6800000-0000-4000-8000-000000000002', 'nutrition_education', 'nutritionist', 'approved',
   'US', 'NY', 'a6810000-0000-4000-8000-000000000002', 1, 'nutrition_application',
   'a6800000-0000-4000-8000-000000000001', now()),
  ('a6800000-0000-4000-8000-000000000003', 'nutrition_education', 'nutritionist', 'approved',
   'US', 'NY', 'a6810000-0000-4000-8000-000000000003', 1, 'nutrition_application',
   'a6800000-0000-4000-8000-000000000001', now()),
  ('a6800000-0000-4000-8000-000000000004', 'nutrition_education', 'nutritionist', 'requested',
   'US', 'NY', null, null, 'nutrition_application', null, null);

-- Privileges: the counters and the limit helpers are reachable only through the tools.
select ok(not has_table_privilege('anon', 'public.ai_agent_rate_counters', 'select'),
  'anon cannot read the rate counters');
select ok(not has_table_privilege('anon', 'public.ai_agent_rate_counters', 'delete'),
  'anon cannot reset the rate counters');
select ok(not has_table_privilege('authenticated', 'public.ai_agent_rate_counters', 'select'),
  'authenticated cannot read the rate counters');
select ok(not has_table_privilege('service_role', 'public.ai_agent_rate_counters', 'insert'),
  'service_role cannot write the rate counters');
select ok((select relrowsecurity from pg_class where oid = 'public.ai_agent_rate_counters'::regclass),
  'the rate counters have row level security on');
select ok(not has_function_privilege('anon', 'private.ai_agent_rate_hit(text, integer)', 'execute'),
  'anon cannot count hits directly');
select ok(not has_function_privilege('authenticated', 'private.ai_agent_rate_check(uuid, uuid, text, text)', 'execute'),
  'authenticated cannot run the rate check directly');
select ok(not has_function_privilege('anon', 'private.ai_agent_rate_limited(text, integer)', 'execute'),
  'anon cannot build rate-limit errors directly');
select ok(not has_function_privilege('anon', 'private.ai_agent_begin_call(text, text, text)', 'execute'),
  'anon still cannot call the front door directly');
select ok(has_function_privilege('anon', 'public.ai_agent_check_access(text)', 'execute'),
  'anon can still run the MCP access check');
select ok(not has_function_privilege('authenticated', 'public.ai_agent_check_access(text)', 'execute'),
  'authenticated still cannot run the MCP access check');
select is((select p.proowner::regrole::text from pg_proc p
  where p.oid = 'private.ai_agent_rate_check(uuid, uuid, text, text)'::regprocedure), 'postgres',
  'the rate check is owned by postgres');
select ok((select p.prosecdef from pg_proc p
  where p.oid = 'private.ai_agent_rate_hit(text, integer)'::regprocedure),
  'the counter writer is SECURITY DEFINER');

-- Wait wording.
select is(private.ai_agent_wait_text(1), '1 second', 'one second');
select is(private.ai_agent_wait_text(45), '45 seconds', 'seconds');
select is(private.ai_agent_wait_text(60), '1 minute', 'one minute');
select is(private.ai_agent_wait_text(61), '2 minutes', 'minutes round up');
select is(private.ai_agent_wait_text(3600), '1 hour', 'one hour');
select is(private.ai_agent_wait_text(86400), '24 hours', 'hours');

-- Switches on, everyone enabled, keys created.
set local role authenticated;
set local request.jwt.claims = '{"sub":"a6800000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(public.admin_set_ai_agent_connector_enabled(true), true, 'admin turns the connector on');
select is(public.admin_set_ai_agent_nutritionist_access('a6800000-0000-4000-8000-000000000002', true), true,
  'admin enables A');
select is(public.admin_set_ai_agent_nutritionist_access('a6800000-0000-4000-8000-000000000003', true), true,
  'admin enables B');
select is(public.admin_set_ai_agent_nutritionist_access('a6800000-0000-4000-8000-000000000004', true), true,
  'admin enables the pending Nutritionist row');

set local request.jwt.claims = '{"sub":"a6800000-0000-4000-8000-000000000002","role":"authenticated"}';
select set_config('test.a1_json', public.create_my_ai_agent_api_key('A one')::text, true);
select set_config('test.a1', current_setting('test.a1_json')::jsonb ->> 'api_key', true);
select set_config('test.a1_id', current_setting('test.a1_json')::jsonb ->> 'api_key_id', true);
select set_config('test.a2', public.create_my_ai_agent_api_key('A two')::jsonb ->> 'api_key', true);
select set_config('test.a3_json', public.create_my_ai_agent_api_key('A three')::text, true);
select set_config('test.a3', current_setting('test.a3_json')::jsonb ->> 'api_key', true);
select set_config('test.a3_id', current_setting('test.a3_json')::jsonb ->> 'api_key_id', true);
select set_config('test.a4_json', public.create_my_ai_agent_api_key('A four')::text, true);
select set_config('test.a4', current_setting('test.a4_json')::jsonb ->> 'api_key', true);
select set_config('test.a4_id', current_setting('test.a4_json')::jsonb ->> 'api_key_id', true);
set local request.jwt.claims = '{"sub":"a6800000-0000-4000-8000-000000000003","role":"authenticated"}';
select set_config('test.b', public.create_my_ai_agent_api_key('B one')::jsonb ->> 'api_key', true);
reset role;

-- Pending Nutritionist's key, inserted directly (a pending profile cannot create one).
insert into public.ai_agent_connections (id, user_id, client_id, client_name, auth_type)
values ('a6820000-0000-4000-8000-000000000004', 'a6800000-0000-4000-8000-000000000004',
  'api_key:fixture', 'Pending fixture', 'api_key');
insert into public.ai_agent_api_keys (user_id, connection_id, name, key_hash, last_four)
values ('a6800000-0000-4000-8000-000000000004', 'a6820000-0000-4000-8000-000000000004', 'Pending fixture',
  private.ai_agent_hash_api_key('gx2_live_Phase8PendingPhase8PendingPhase8'), 'ase8');
select set_config('test.p', 'gx2_live_Phase8PendingPhase8PendingPhase8', true);

-- ---------- 30 calls a minute per key and tool ----------
delete from public.ai_agent_rate_counters;
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is((select count(*)::integer from generate_series(1, 30)
  where (public.ai_agent_whoami(current_setting('test.a1'), 'mcp') ->> 'ok')::boolean), 30,
  'a key can call one tool 30 times in a minute');
select set_config('test.limited', public.ai_agent_whoami(current_setting('test.a1'), 'mcp')::text, true);
select is(current_setting('test.limited')::jsonb #>> '{error,code}', 'rate_limited',
  'the 31st call to the same tool with the same key is refused');
select ok((current_setting('test.limited')::jsonb #>> '{error,retry_after_seconds}')::integer between 1 and 60,
  'the refusal says how many seconds to wait, at most a minute');
select ok(current_setting('test.limited')::jsonb #>> '{error,message}' like
  'This API key can call whoami up to 30 times a minute. Try again in %',
  'the refusal names the tool and the limit in plain words');
select is(public.ai_agent_whoami(current_setting('test.a1'), 'rest') #>> '{error,code}', 'rate_limited',
  'the per-key count covers REST too');
select is(public.ai_agent_search_foods(current_setting('test.a1'), 'mcp', 'chicken', null, 5) ->> 'ok', 'true',
  'the same key can still call another tool');
select is(public.ai_agent_whoami(current_setting('test.a2'), 'mcp') ->> 'ok', 'true',
  'another key of the same Nutritionist can still call the tool');
reset role;
select ok((select count(*) from public.ai_agent_audit_log
  where user_id = 'a6800000-0000-4000-8000-000000000002' and tool_name = 'whoami' and status = 'denied') >= 2,
  'rate-limited tool calls are audited as denied');
select is((select hits from public.ai_agent_rate_counters
  where bucket = 'key_tool:' || current_setting('test.a1_id') || ':whoami'), 32,
  'one counter per key id and tool counts every attempt in the minute, refused ones included');
select ok(not exists (select 1 from public.ai_agent_rate_counters
  where bucket like '%' || current_setting('test.a1') || '%'), 'counters never store the raw key');

-- ---------- 60 tool calls a minute per Nutritionist, across keys and channels ----------
delete from public.ai_agent_rate_counters;
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is((select count(*)::integer from generate_series(1, 30)
  where (public.ai_agent_whoami(current_setting('test.a1'), 'mcp') ->> 'ok')::boolean)
  + (select count(*)::integer from generate_series(1, 30)
  where (public.ai_agent_search_foods(current_setting('test.a2'), 'rest', 'chicken', null, 5) ->> 'ok')::boolean), 60,
  'a Nutritionist can make 60 tool calls in a minute across keys and channels');
select set_config('test.limited', public.ai_agent_search_foods(current_setting('test.a1'), 'mcp', 'rice', null, 5)::text, true);
select is(current_setting('test.limited')::jsonb #>> '{error,code}', 'rate_limited',
  'the 61st tool call in a minute is refused, even on a fresh key and tool');
select ok(current_setting('test.limited')::jsonb #>> '{error,message}' like
  'You can make up to 60 AI agent tool calls a minute. Try again in %',
  'the refusal gives the per-Nutritionist limit');
select is(public.ai_agent_whoami(current_setting('test.a3'), 'rest') #>> '{error,code}', 'rate_limited',
  'a third key cannot get around the per-Nutritionist limit');
select is(public.ai_agent_whoami(current_setting('test.b'), 'mcp') ->> 'ok', 'true',
  'another Nutritionist is not affected');

-- ---------- 120 requests a minute per Nutritionist (MCP endpoint plus REST) ----------
reset role;
delete from public.ai_agent_rate_counters;
select set_config('test.audit_before', (select count(*)::text from public.ai_agent_audit_log
  where user_id = 'a6800000-0000-4000-8000-000000000002'), true);
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is((select count(*)::integer from generate_series(1, 120)
  where (public.ai_agent_check_access(current_setting('test.a1')) ->> 'ok')::boolean), 120,
  'the MCP endpoint accepts 120 requests a minute');
select set_config('test.limited', public.ai_agent_check_access(current_setting('test.a2'))::text, true);
select is(current_setting('test.limited')::jsonb #>> '{error,code}', 'rate_limited',
  'the 121st MCP request in a minute is refused, on any of the Nutritionist''s keys');
select ok(current_setting('test.limited')::jsonb #>> '{error,message}' like
  'Too many requests to GYMX2. You can send up to 120 a minute. Try again in %',
  'the request cap is explained in plain words');
select ok((current_setting('test.limited')::jsonb #>> '{error,retry_after_seconds}')::integer between 1 and 60,
  'the request cap gives a wait time');
reset role;
select is((select count(*)::text from public.ai_agent_audit_log
  where user_id = 'a6800000-0000-4000-8000-000000000002'), current_setting('test.audit_before'),
  'MCP endpoint requests are not audited, as before (no tool runs)');
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is(public.ai_agent_whoami(current_setting('test.a3'), 'rest') #>> '{error,code}', 'rate_limited',
  'REST requests share the request cap');
select is(public.ai_agent_whoami(current_setting('test.a3'), 'rest') #>> '{error,message}',
  current_setting('test.limited')::jsonb #>> '{error,message}',
  'MCP and REST give the same request-cap wording');
select is(public.ai_agent_check_access(current_setting('test.b')) ->> 'ok', 'true',
  'another Nutritionist can still connect');

-- ---------- 20 AI drafts an hour, with the time to wait ----------
reset role;
delete from public.ai_agent_rate_counters;
insert into public.nutrition_meal_plans (owner_id, title, duration_days, source)
select 'a6800000-0000-4000-8000-000000000002', 'A rate fixture ' || n, 1, 'ai_agent'
from generate_series(1, 20) as n;
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select set_config('test.limited', public.ai_agent_create_meal_plan_draft(current_setting('test.a1'), 'mcp', '{}'::jsonb)::text, true);
select is(current_setting('test.limited')::jsonb #>> '{error,code}', 'rate_limited',
  'the 21st draft in an hour is refused');
select is((current_setting('test.limited')::jsonb #>> '{error,retry_after_seconds}')::integer, 3600,
  'the wait runs until the oldest draft in the hour drops out');
select is(current_setting('test.limited')::jsonb #>> '{error,message}',
  'You can create up to 20 AI drafts per hour. Try again in 1 hour.',
  'the hourly limit message says when to try again');
select is(public.ai_agent_create_meal_plan_draft(current_setting('test.a2'), 'rest', '{}'::jsonb) #>> '{error,code}',
  'rate_limited', 'the hourly limit holds on REST and other keys');
select is(public.ai_agent_update_meal_plan_draft(current_setting('test.a1'), 'rest',
  'a68fffff-0000-4000-8000-000000000000', '{}'::jsonb) #>> '{error,code}', 'rate_limited',
  'new draft versions count toward the same hourly limit');
select isnt(public.ai_agent_create_meal_plan_draft(current_setting('test.b'), 'mcp', '{}'::jsonb) #>> '{error,code}',
  'rate_limited', 'another Nutritionist can still save drafts');
reset role;
update public.nutrition_meal_plans set created_at = now() - interval '50 minutes'
where owner_id = 'a6800000-0000-4000-8000-000000000002' and source = 'ai_agent';
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select set_config('test.limited', public.ai_agent_create_meal_plan_draft(current_setting('test.a1'), 'mcp', '{}'::jsonb)::text, true);
select is((current_setting('test.limited')::jsonb #>> '{error,retry_after_seconds}')::integer, 600,
  'drafts saved 50 minutes ago free a slot in 10 minutes');
select is(current_setting('test.limited')::jsonb #>> '{error,message}',
  'You can create up to 20 AI drafts per hour. Try again in 10 minutes.',
  'the wait is given in minutes');
reset role;
update public.nutrition_meal_plans set created_at = now() - interval '61 minutes'
where owner_id = 'a6800000-0000-4000-8000-000000000002' and source = 'ai_agent';
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select isnt(public.ai_agent_create_meal_plan_draft(current_setting('test.a1'), 'mcp', '{}'::jsonb) #>> '{error,code}',
  'rate_limited', 'drafts older than an hour no longer count');
reset role;

-- ---------- 20 food requests a day, with the time to wait ----------
delete from public.ai_agent_rate_counters;
insert into public.ai_agent_food_requests (owner_id, connection_id, requested_name, created_at)
select 'a6800000-0000-4000-8000-000000000002',
  (select connection_id from public.ai_agent_api_keys where id = current_setting('test.a1_id')::uuid),
  'Fixture fruit ' || n, now() - interval '23 hours'
from generate_series(1, 20) as n;
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select set_config('test.limited', public.ai_agent_request_food(current_setting('test.a1'), 'rest',
  'Dragon fruit', null, null, '')::text, true);
select is(current_setting('test.limited')::jsonb #>> '{error,code}', 'rate_limited',
  'the 21st food request in a day is refused');
select is((current_setting('test.limited')::jsonb #>> '{error,retry_after_seconds}')::integer, 3600,
  'requests made 23 hours ago free a slot in an hour');
select is(current_setting('test.limited')::jsonb #>> '{error,message}',
  'You can send up to 20 food requests a day. Try again in 1 hour.',
  'the daily limit message says when to try again');
reset role;
select is((select count(*)::integer from public.ai_agent_food_requests
  where owner_id = 'a6800000-0000-4000-8000-000000000002'), 20, 'a refused food request saves nothing');

-- ---------- Unknown and bad keys: refused, not audited, nothing written ----------
delete from public.ai_agent_rate_counters;
select set_config('test.audit_total', (select count(*)::text from public.ai_agent_audit_log), true);
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is((select count(*)::integer from generate_series(1, 150)
  where public.ai_agent_whoami('gx2_live_UnknownUnknownUnknownUnknownUnkn', 'rest') #>> '{error,code}' = 'invalid_key'), 150,
  'an unknown key is always refused as invalid_key');
select is(public.ai_agent_whoami('not-a-key', 'mcp') #>> '{error,code}', 'invalid_key', 'a malformed key is refused');
select is(public.ai_agent_check_access('gx2_live_UnknownUnknownUnknownUnknownUnkn') #>> '{error,code}', 'invalid_key',
  'an unknown key fails the MCP access check');
select is(public.ai_agent_whoami(null, 'rest') #>> '{error,code}', 'invalid_key', 'a missing key is refused');
reset role;
select is((select count(*)::text from public.ai_agent_audit_log), current_setting('test.audit_total'),
  'unknown and bad keys write no audit rows (unchanged behavior)');
select is((select count(*)::integer from public.ai_agent_rate_counters), 0,
  'unknown and bad keys write no counter rows');

-- ---------- Revocation fails the very next MCP and REST call ----------
delete from public.ai_agent_rate_counters;

-- 1. A revoked key.
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is(public.ai_agent_whoami(current_setting('test.a3'), 'rest') ->> 'ok', 'true', 'key three works before revocation');
set local role authenticated;
set local request.jwt.claims = '{"sub":"a6800000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(public.revoke_my_ai_agent_api_key(current_setting('test.a3_id')::uuid), true, 'A revokes key three');
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is(public.ai_agent_check_access(current_setting('test.a3')) #>> '{error,code}', 'invalid_key',
  'a revoked key fails the next MCP request');
select is(public.ai_agent_search_foods(current_setting('test.a3'), 'mcp', 'chicken', null, 5) #>> '{error,code}', 'invalid_key',
  'a revoked key fails the next MCP tool call');
select is(public.ai_agent_whoami(current_setting('test.a3'), 'rest') #>> '{error,code}', 'invalid_key',
  'a revoked key fails the next REST call');
select is(public.ai_agent_whoami(current_setting('test.a1'), 'rest') ->> 'ok', 'true',
  'revoking one key leaves the Nutritionist''s other keys working');

-- 2. A revoked connection.
select is(public.ai_agent_whoami(current_setting('test.a4'), 'mcp') ->> 'ok', 'true', 'key four works before its connection is revoked');
reset role;
update public.ai_agent_connections set revoked_at = now()
where id = (select connection_id from public.ai_agent_api_keys where id = current_setting('test.a4_id')::uuid);
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is(public.ai_agent_check_access(current_setting('test.a4')) #>> '{error,code}', 'invalid_key',
  'a revoked connection fails the next MCP request');
select is(public.ai_agent_whoami(current_setting('test.a4'), 'mcp') #>> '{error,code}', 'invalid_key',
  'a revoked connection fails the next MCP tool call');
select is(public.ai_agent_whoami(current_setting('test.a4'), 'rest') #>> '{error,code}', 'invalid_key',
  'a revoked connection fails the next REST call');

-- 3. A switched-off Nutritionist.
select is(public.ai_agent_whoami(current_setting('test.a1'), 'mcp') ->> 'ok', 'true', 'A works before being switched off');
set local role authenticated;
set local request.jwt.claims = '{"sub":"a6800000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(public.admin_set_ai_agent_nutritionist_access('a6800000-0000-4000-8000-000000000002', false), false,
  'admin switches A off');
reset role;
delete from public.ai_agent_rate_counters;
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is(public.ai_agent_check_access(current_setting('test.a1')) #>> '{error,code}', 'nutritionist_disabled',
  'a switched-off Nutritionist fails the next MCP request');
select is(public.ai_agent_whoami(current_setting('test.a1'), 'mcp') #>> '{error,code}', 'nutritionist_disabled',
  'a switched-off Nutritionist fails the next MCP tool call');
select is(public.ai_agent_whoami(current_setting('test.a2'), 'rest') #>> '{error,code}', 'nutritionist_disabled',
  'a switched-off Nutritionist fails the next REST call, on every key');
select is(public.ai_agent_whoami(current_setting('test.a1'), 'mcp'), public.ai_agent_whoami(current_setting('test.a1'), 'rest'),
  'MCP and REST return the same error object');
reset role;
select ok(exists (select 1 from public.ai_agent_audit_log
  where user_id = 'a6800000-0000-4000-8000-000000000002' and channel = 'rest' and status = 'denied'
    and tool_name = 'whoami'), 'a denied REST call is audited with its channel');
select ok(not exists (select 1 from public.ai_agent_rate_counters
  where bucket like '%a6800000-0000-4000-8000-000000000002%'),
  'refused principals are not counted toward rate limits');
set local role authenticated;
set local request.jwt.claims = '{"sub":"a6800000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(public.admin_set_ai_agent_nutritionist_access('a6800000-0000-4000-8000-000000000002', true), true,
  'admin switches A back on');
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is(public.ai_agent_whoami(current_setting('test.a1'), 'rest') ->> 'ok', 'true',
  'switching A back on works on the next call');

-- 4. The global switch.
set local role authenticated;
set local request.jwt.claims = '{"sub":"a6800000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(public.admin_set_ai_agent_connector_enabled(false), false, 'admin turns the connector off');
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is(public.ai_agent_check_access(current_setting('test.b')) #>> '{error,code}', 'connector_disabled',
  'the global switch fails the next MCP request');
select is(public.ai_agent_whoami(current_setting('test.b'), 'mcp') #>> '{error,code}', 'connector_disabled',
  'the global switch fails the next MCP tool call');
select is(public.ai_agent_whoami(current_setting('test.a1'), 'rest') #>> '{error,code}', 'connector_disabled',
  'the global switch fails the next REST call');
set local role authenticated;
set local request.jwt.claims = '{"sub":"a6800000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(public.admin_set_ai_agent_connector_enabled(true), true, 'admin turns the connector back on');

-- 5. Lost approval.
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is(public.ai_agent_whoami(current_setting('test.b'), 'rest') ->> 'ok', 'true', 'B works before losing approval');
reset role;
update public.coach_professional_capabilities set status = 'revoked', credential_revision = null
where coach_id = 'a6800000-0000-4000-8000-000000000003' and capability = 'nutrition_education';
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is(public.ai_agent_check_access(current_setting('test.b')) #>> '{error,code}', 'not_approved',
  'lost approval fails the next MCP request');
select is(public.ai_agent_whoami(current_setting('test.b'), 'mcp') #>> '{error,code}', 'not_approved',
  'lost approval fails the next MCP tool call');
select is(public.ai_agent_whoami(current_setting('test.b'), 'rest') #>> '{error,code}', 'not_approved',
  'lost approval fails the next REST call');
reset role;
update public.coach_professional_capabilities set status = 'approved', credential_revision = 1
where coach_id = 'a6800000-0000-4000-8000-000000000003' and capability = 'nutrition_education';

-- 6. Pending approval keeps the spec's message on every path.
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is(public.ai_agent_check_access(current_setting('test.p')) #> '{error}',
  '{"code":"pending_approval","message":"Your Nutritionist profile is pending approval. AI agents can connect once GYMX2 approves it."}'::jsonb,
  'a pending Nutritionist gets the pending-approval message from the MCP endpoint');
select is(public.ai_agent_whoami(current_setting('test.p'), 'mcp') #> '{error}',
  public.ai_agent_check_access(current_setting('test.p')) #> '{error}',
  'the same message comes back from an MCP tool call');
select is(public.ai_agent_whoami(current_setting('test.p'), 'rest') #> '{error}',
  public.ai_agent_check_access(current_setting('test.p')) #> '{error}',
  'the same message comes back from REST');

-- ---------- Errors carry no database details ----------
select is(public.ai_agent_whoami(current_setting('test.a1'), 'ftp') #> '{error}',
  '{"code":"invalid_input","message":"The request had an invalid value. Check the tool inputs and try again."}'::jsonb,
  'an unknown channel gets a plain invalid_input error');
reset role;
select is(private.ai_agent_denial_message('rate_limited'), 'Too many requests to GYMX2. Wait a minute and try again.',
  'rate_limited has a default message');
select is(private.ai_agent_denial_message('pending_approval'),
  'Your Nutritionist profile is pending approval. AI agents can connect once GYMX2 approves it.',
  'the pending-approval message is unchanged');

select * from finish();
rollback;
