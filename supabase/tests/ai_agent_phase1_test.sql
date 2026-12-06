begin;
set local search_path = public, extensions;
grant usage on schema extensions to authenticated;
select no_plan();

insert into auth.users (id, email, raw_user_meta_data) values
  ('a6100000-0000-4000-8000-000000000001', 'ai-owner-a@example.test', '{"display_name":"AI Owner A"}'),
  ('a6100000-0000-4000-8000-000000000002', 'ai-member-a@example.test', '{"display_name":"AI Member A"}'),
  ('a6100000-0000-4000-8000-000000000003', 'ai-owner-b@example.test', '{"display_name":"AI Owner B"}'),
  ('a6100000-0000-4000-8000-000000000004', 'ai-member-b@example.test', '{"display_name":"AI Member B"}'),
  ('a6100000-0000-4000-8000-000000000005', 'ai-delete-owner@example.test', '{"display_name":"AI Delete Owner"}');
update public.profiles set role = 'coach'
where id in ('a6100000-0000-4000-8000-000000000001',
             'a6100000-0000-4000-8000-000000000003',
             'a6100000-0000-4000-8000-000000000005');
insert into public.coach_members (coach_id, member_id) values
  ('a6100000-0000-4000-8000-000000000001', 'a6100000-0000-4000-8000-000000000002'),
  ('a6100000-0000-4000-8000-000000000003', 'a6100000-0000-4000-8000-000000000002'),
  ('a6100000-0000-4000-8000-000000000001', 'a6100000-0000-4000-8000-000000000004');
insert into public.coach_professional_capabilities (
  coach_id, capability, classification, status, jurisdiction_country,
  jurisdiction_region, source
) values (
  'a6100000-0000-4000-8000-000000000001', 'nutrition_education', 'nutritionist',
  'requested', 'US', 'NY', 'nutrition_application'
);

select is((select connector_enabled from public.ai_agent_connector_controls where singleton), false,
  'the global connector control defaults off');
select is((select member_data_enabled from public.ai_agent_connector_controls where singleton), false,
  'member-data access has a distinct global control and defaults off');
insert into public.ai_agent_nutritionist_controls (user_id)
values ('a6100000-0000-4000-8000-000000000001');
select is((select ai_agent_disabled from public.ai_agent_nutritionist_controls
  where user_id = 'a6100000-0000-4000-8000-000000000001'), true,
  'per-Nutritionist control defaults disabled');

select ok(
  not exists (
    select 1
    from (values ('anon'::name), ('authenticated'::name), ('service_role'::name)) roles(role_name)
    cross join (values
      ('public.ai_agent_connector_controls'),
      ('public.ai_agent_nutritionist_controls'),
      ('public.ai_agent_connections'),
      ('public.ai_agent_api_keys'),
      ('public.member_ai_agent_consents'),
      ('public.ai_agent_food_requests'),
      ('public.ai_agent_audit_log'),
      ('public.ai_agent_plan_draft_payloads')
    ) tables(table_name)
    cross join (values
      ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')
    ) privileges(privilege)
    where has_table_privilege(roles.role_name, tables.table_name, privileges.privilege)
  ),
  'PUBLIC, anon, authenticated, and service_role have no direct privileges on new connector tables'
);
select ok(
  (select count(*) = 8 from pg_class c
   join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relname in (
       'ai_agent_connector_controls', 'ai_agent_nutritionist_controls',
       'ai_agent_connections', 'ai_agent_api_keys', 'member_ai_agent_consents',
       'ai_agent_food_requests', 'ai_agent_audit_log', 'ai_agent_plan_draft_payloads'
     ) and c.relrowsecurity),
  'RLS is enabled on every new public table'
);
select is((select count(*)::int from pg_policy p
  join pg_class c on c.oid = p.polrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname in (
    'ai_agent_connector_controls', 'ai_agent_nutritionist_controls',
    'ai_agent_connections', 'ai_agent_api_keys', 'member_ai_agent_consents',
    'ai_agent_food_requests', 'ai_agent_audit_log', 'ai_agent_plan_draft_payloads'
  )), 0, 'the inactive foundation adds no RLS policies');
select ok(not exists (
  select 1 from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) grant_entry
  where n.nspname = 'public'
    and c.relname in (
      'ai_agent_connector_controls', 'ai_agent_nutritionist_controls',
      'ai_agent_connections', 'ai_agent_api_keys', 'member_ai_agent_consents',
      'ai_agent_food_requests', 'ai_agent_audit_log', 'ai_agent_plan_draft_payloads'
    )
    and grant_entry.grantee = 0
), 'PUBLIC has no table ACL grants on the new tables');
set local role authenticated;
set local request.jwt.claims = '{"sub":"a6100000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$select * from public.ai_agent_connector_controls$$,
  '42501', null, 'authenticated cannot read connector controls');
select throws_ok($$update public.ai_agent_connector_controls set connector_enabled = true$$,
  '42501', null, 'authenticated cannot change connector controls');
reset role;
select ok(
  not has_function_privilege('anon', 'private.ai_agent_audit_summary_is_safe(jsonb)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'private.ai_agent_audit_summary_is_safe(jsonb)', 'EXECUTE')
  and not has_function_privilege('service_role', 'private.ai_agent_audit_summary_is_safe(jsonb)', 'EXECUTE')
  and not has_function_privilege('anon', 'private.ai_agent_plan_payload_has_bounded_shape(jsonb)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'private.ai_agent_plan_payload_has_bounded_shape(jsonb)', 'EXECUTE')
  and not has_function_privilege('service_role', 'private.ai_agent_plan_payload_has_bounded_shape(jsonb)', 'EXECUTE')
  and not has_function_privilege('anon', 'private.prevent_ai_agent_audit_mutation()', 'EXECUTE')
  and not has_function_privilege('authenticated', 'private.prevent_ai_agent_audit_mutation()', 'EXECUTE')
  and not has_function_privilege('service_role', 'private.prevent_ai_agent_audit_mutation()', 'EXECUTE'),
  'private validation and trigger functions are not directly executable by client or service roles'
);

insert into public.ai_agent_connections (id, user_id, client_id, client_name, auth_type) values
  ('a6200000-0000-4000-8000-000000000001', 'a6100000-0000-4000-8000-000000000001', 'synthetic-key-client-a', 'Synthetic Client A', 'api_key'),
  ('a6200000-0000-4000-8000-000000000002', 'a6100000-0000-4000-8000-000000000003', 'synthetic-oauth-client-b', 'Synthetic Client B', 'oauth'),
  ('a6200000-0000-4000-8000-000000000003', 'a6100000-0000-4000-8000-000000000001', 'synthetic-oauth-client-a', 'Synthetic OAuth Metadata', 'oauth');
insert into public.ai_agent_api_keys (id, user_id, connection_id, name, key_hash, last_four)
values ('a6300000-0000-4000-8000-000000000001', 'a6100000-0000-4000-8000-000000000001',
  'a6200000-0000-4000-8000-000000000001', 'Synthetic test key', repeat('a', 64), 'TEST');
select throws_ok($$insert into public.ai_agent_api_keys
  (user_id, connection_id, name, key_hash, last_four)
  values ('a6100000-0000-4000-8000-000000000001', 'a6200000-0000-4000-8000-000000000003',
    'Wrong auth type', repeat('b', 64), 'TEST')$$,
  '23503', null, 'an API key cannot attach to an OAuth metadata connection');
select throws_ok($$insert into public.ai_agent_api_keys
  (user_id, connection_id, name, key_hash, last_four)
  values ('a6100000-0000-4000-8000-000000000003', 'a6200000-0000-4000-8000-000000000001',
    'Wrong owner', repeat('c', 64), 'TEST')$$,
  '23503', null, 'an API key cannot attach across owner identities');
select ok(not exists (
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name in ('ai_agent_api_keys', 'ai_agent_connections')
    and column_name in ('key', 'raw_key', 'secret', 'access_token', 'refresh_token')
), 'the schema stores no raw API key or OAuth token column');

insert into public.ai_agent_food_requests
  (owner_id, connection_id, requested_name, requested_category, reason, requested_fdc_id)
values ('a6100000-0000-4000-8000-000000000001', 'a6200000-0000-4000-8000-000000000001',
  'Synthetic requested food', 'other', 'Synthetic request reason', 9000000000000000000);
select is((select count(*)::int from public.nutrition_foods where fdc_id = 9000000000000000000), 0,
  'a requested FDC identifier does not create an authoritative food catalog row');
select throws_ok($$insert into public.ai_agent_food_requests
  (owner_id, connection_id, requested_name, reason)
  values ('a6100000-0000-4000-8000-000000000001', 'a6200000-0000-4000-8000-000000000001',
    'Synthetic requested food', repeat('r', 1001))$$,
  '23514', null, 'request reason text is bounded separately from audit metadata');

select ok(private.ai_agent_audit_summary_is_safe(
  '{"query_length":7,"result_count":3,"limit":25,"has_member_id":false}'::jsonb),
  'audit summary accepts only the allowlisted typed fields');
select ok(not private.ai_agent_audit_summary_is_safe('[]'::jsonb),
  'audit summary validator safely rejects an array');
select ok(not private.ai_agent_audit_summary_is_safe('"private free text"'::jsonb),
  'audit summary validator safely rejects a scalar');
select ok(not private.ai_agent_audit_summary_is_safe('{"query":"chicken"}'::jsonb),
  'audit summary validator rejects arbitrary free text');
select ok(not private.ai_agent_audit_summary_is_safe('{"query_length":"seven"}'::jsonb),
  'audit summary validator rejects a wrong value type');
insert into public.ai_agent_audit_log (
  user_id, connection_id, api_key_id, channel, tool_name,
  target_member_id, target_plan_id, status, args_summary
) values (
  'a6100000-0000-4000-8000-000000000001',
  'a6200000-0000-4000-8000-000000000001',
  'a6300000-0000-4000-8000-000000000001',
  'mcp', 'search_foods',
  'a6ffff00-0000-4000-8000-000000000001',
  'a6ffff00-0000-4000-8000-000000000002',
  'ok', '{"query_length":7,"result_count":3}'
);
select throws_ok($$insert into public.ai_agent_audit_log
  (channel, tool_name, status)
  values ('rest', 'whoami', 'ok')$$,
  '23514', null, 'successful audit events require a known actor');
select lives_ok($$insert into public.ai_agent_audit_log
  (channel, tool_name, status, args_summary)
  values ('rest', 'whoami', 'denied', '{"has_member_id":false}')$$,
  'pre-auth denied events can be recorded without a known actor');
select throws_ok($$insert into public.ai_agent_audit_log
  (user_id, channel, tool_name, status, args_summary)
  values ('a6100000-0000-4000-8000-000000000001', 'rest', 'search_foods', 'ok', '[]'::jsonb)$$,
  '23514', null, 'non-object audit payloads are rejected without raising from the validator');
select throws_ok($$insert into public.ai_agent_audit_log
  (user_id, channel, tool_name, status, args_summary)
  values ('a6100000-0000-4000-8000-000000000001', 'rest', 'search_foods', 'ok', '{"query":"chicken"}')$$,
  '23514', null, 'free-text audit data is rejected');
select is((select count(*)::int from pg_constraint
  where conrelid = 'public.ai_agent_audit_log'::regclass and contype = 'f'), 0,
  'audit rows have no foreign keys that can block account deletion or mutate retained events');
select throws_ok($$update public.ai_agent_audit_log set status = 'error' where tool_name = 'search_foods'$$,
  '55000', 'AI agent audit events are append-only', 'audit rows cannot be updated');
select throws_ok($$delete from public.ai_agent_audit_log where tool_name = 'search_foods'$$,
  '55000', 'AI agent audit events are append-only', 'audit rows cannot be deleted');
select throws_ok($$truncate public.ai_agent_audit_log$$,
  '55000', 'AI agent audit events are append-only', 'audit rows cannot be truncated');

insert into public.member_ai_agent_consents (coach_id, member_id)
values ('a6100000-0000-4000-8000-000000000003', 'a6100000-0000-4000-8000-000000000002');
select is((select allow_ai_agent_access from public.member_ai_agent_consents
  where coach_id = 'a6100000-0000-4000-8000-000000000003'
    and member_id = 'a6100000-0000-4000-8000-000000000002'), false,
  'a new relationship consent is off by default');
insert into public.member_ai_agent_consents (
  coach_id, member_id, allow_ai_agent_access, consent_version, consented_at
) values (
  'a6100000-0000-4000-8000-000000000001', 'a6100000-0000-4000-8000-000000000002',
  true, 1, clock_timestamp()
);
delete from public.coach_members
where coach_id = 'a6100000-0000-4000-8000-000000000001'
  and member_id = 'a6100000-0000-4000-8000-000000000002';
select is((select count(*)::int from public.member_ai_agent_consents
  where coach_id = 'a6100000-0000-4000-8000-000000000001'
    and member_id = 'a6100000-0000-4000-8000-000000000002'), 0,
  'disconnect deletes consent for that exact coach-member pair');
insert into public.coach_members (coach_id, member_id)
values ('a6100000-0000-4000-8000-000000000001', 'a6100000-0000-4000-8000-000000000002');
select is((select count(*)::int from public.member_ai_agent_consents
  where coach_id = 'a6100000-0000-4000-8000-000000000001'
    and member_id = 'a6100000-0000-4000-8000-000000000002'), 0,
  'reconnecting cannot resurrect a prior consent');

select is((select data_type from information_schema.columns
  where table_schema = 'public' and table_name = 'nutrition_meal_plans' and column_name = 'version'),
  'integer', 'nutrition_meal_plans has a separate integer lineage version column');
insert into public.nutrition_meal_plans (id, owner_id, title, duration_days)
values
  ('a6400000-0000-4000-8000-000000000001', 'a6100000-0000-4000-8000-000000000001', 'Synthetic parent', 1),
  ('a6400000-0000-4000-8000-000000000002', 'a6100000-0000-4000-8000-000000000001', 'Synthetic AI draft target', 1),
  ('a6400000-0000-4000-8000-000000000003', 'a6100000-0000-4000-8000-000000000003', 'Other owner plan', 1);
select is((select source from public.nutrition_meal_plans
  where id = 'a6400000-0000-4000-8000-000000000001'), 'builder',
  'existing meal plans receive the compatible builder source default');
select is((select version from public.nutrition_meal_plans
  where id = 'a6400000-0000-4000-8000-000000000001'), 1,
  'existing plans receive lineage version one without changing CAS revision');
select is((select revision from public.nutrition_meal_plans
  where id = 'a6400000-0000-4000-8000-000000000001'), 1,
  'the legacy plan CAS revision is preserved');
update public.nutrition_meal_plans
set source = 'ai_agent', ai_connection_id = 'a6200000-0000-4000-8000-000000000001',
    version = 2, parent_plan_id = 'a6400000-0000-4000-8000-000000000001'
where id = 'a6400000-0000-4000-8000-000000000002';
select throws_ok($$update public.nutrition_meal_plans
  set parent_plan_id = 'a6400000-0000-4000-8000-000000000002'
  where id = 'a6400000-0000-4000-8000-000000000002'$$,
  '23514', null, 'a plan cannot be its own lineage parent');
select throws_ok($$update public.nutrition_meal_plans
  set parent_plan_id = 'a6400000-0000-4000-8000-000000000003'
  where id = 'a6400000-0000-4000-8000-000000000002'$$,
  '23503', null, 'lineage parents must belong to the same owner');
select throws_ok($$update public.nutrition_meal_plans
  set ai_connection_id = 'a6200000-0000-4000-8000-000000000002'
  where id = 'a6400000-0000-4000-8000-000000000002'$$,
  '23503', null, 'plan connection provenance must belong to the plan owner');

select ok(private.ai_agent_plan_payload_has_bounded_shape(
  '{"title":"Untrusted draft","days":[]}'::jsonb),
  'the staging validator accepts basic object shape without asserting a valid plan');
select ok(not private.ai_agent_plan_payload_has_bounded_shape('[]'::jsonb),
  'plan staging shape validator safely rejects arrays');
select ok(not private.ai_agent_plan_payload_has_bounded_shape('"scalar"'::jsonb),
  'plan staging shape validator safely rejects scalars');
select ok(not private.ai_agent_plan_payload_has_bounded_shape('{}'::jsonb),
  'plan staging shape validator requires the days array field');
select ok(not private.ai_agent_plan_payload_has_bounded_shape(
  '{"days":[],"computed_macros":{"kcal":1}}'::jsonb),
  'staging rejects undeclared computed nutrition fields');
insert into public.ai_agent_plan_draft_payloads (
  id, owner_id, plan_id, connection_id, expected_plan_revision, payload
) values (
  'a6500000-0000-4000-8000-000000000001',
  'a6100000-0000-4000-8000-000000000001',
  'a6400000-0000-4000-8000-000000000002',
  'a6200000-0000-4000-8000-000000000001',
  1,
  '{"title":"Untrusted draft","days":[]}'::jsonb
);
set local role authenticated;
set local request.jwt.claims = '{"sub":"a6100000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(public.update_private_nutrition_meal_plan(
  'a6400000-0000-4000-8000-000000000002', 1, 'Synthetic AI draft target updated', 1, false
), 2, 'the existing human meal-plan RPC advances CAS revision with an untrusted payload staged');
reset role;
select is((select revision from public.nutrition_meal_plans
  where id = 'a6400000-0000-4000-8000-000000000002'), 2,
  'a staged payload does not block a normal human CAS revision advance');
select is((select expected_plan_revision from public.ai_agent_plan_draft_payloads
  where id = 'a6500000-0000-4000-8000-000000000001'), 1,
  'the staging CAS snapshot remains the original integer rather than following the mutable revision');
select throws_ok($$insert into public.ai_agent_plan_draft_payloads
  (owner_id, plan_id, connection_id, expected_plan_revision, payload)
  values ('a6100000-0000-4000-8000-000000000001', 'a6400000-0000-4000-8000-000000000002',
    'a6200000-0000-4000-8000-000000000001', 1, '[]'::jsonb)$$,
  '23514', null, 'non-object draft payload is rejected without raising from the shape validator');
select throws_ok($$insert into public.ai_agent_plan_draft_payloads
  (owner_id, plan_id, connection_id, expected_plan_revision, payload)
  values ('a6100000-0000-4000-8000-000000000001', 'a6400000-0000-4000-8000-000000000002',
    'a6200000-0000-4000-8000-000000000001', 1,
    jsonb_build_object('days', '[]'::jsonb, 'notes', repeat('x', 262145)))$$,
  '23514', null, 'untrusted draft payload size is capped at 256 KiB');
select throws_ok($$insert into public.ai_agent_plan_draft_payloads
  (owner_id, plan_id, connection_id, expected_plan_revision, payload)
  values ('a6100000-0000-4000-8000-000000000003', 'a6400000-0000-4000-8000-000000000002',
    'a6200000-0000-4000-8000-000000000001', 1, '{"days":[]}'::jsonb)$$,
  '23503', null, 'staging cannot combine an owner, plan, and connection from different accounts');
delete from public.nutrition_meal_plans where id = 'a6400000-0000-4000-8000-000000000001';
select is((select count(*)::int from public.nutrition_meal_plans
  where id = 'a6400000-0000-4000-8000-000000000002'), 1,
  'deleting a lineage parent preserves the child plan');
select is((select parent_plan_id from public.nutrition_meal_plans
  where id = 'a6400000-0000-4000-8000-000000000002'), null::uuid,
  'deleting a lineage parent clears only the child reference');
select is((select owner_id from public.nutrition_meal_plans
  where id = 'a6400000-0000-4000-8000-000000000002'), 'a6100000-0000-4000-8000-000000000001'::uuid,
  'the child owner is unchanged after parent deletion');
select is((select revision from public.nutrition_meal_plans
  where id = 'a6400000-0000-4000-8000-000000000002'), 2,
  'the child CAS revision is unchanged after parent deletion');
delete from public.ai_agent_connections where id = 'a6200000-0000-4000-8000-000000000001';
select is((select count(*)::int from public.nutrition_meal_plans
  where id = 'a6400000-0000-4000-8000-000000000002'), 1,
  'deleting a connection preserves its AI-provenance plan');
select is((select owner_id from public.nutrition_meal_plans
  where id = 'a6400000-0000-4000-8000-000000000002'), 'a6100000-0000-4000-8000-000000000001'::uuid,
  'the plan owner is unchanged after connection deletion');
select is((select revision from public.nutrition_meal_plans
  where id = 'a6400000-0000-4000-8000-000000000002'), 2,
  'the plan CAS revision is unchanged after connection deletion');
select is((select ai_connection_id from public.nutrition_meal_plans
  where id = 'a6400000-0000-4000-8000-000000000002'), null::uuid,
  'connection deletion clears provenance metadata on the surviving plan');
select is((select count(*)::int from public.ai_agent_api_keys
  where user_id = 'a6100000-0000-4000-8000-000000000001'
    and connection_id = 'a6200000-0000-4000-8000-000000000001'), 0,
  'connection deletion removes its API-key hash metadata');
select is((select count(*)::int from public.ai_agent_food_requests
  where owner_id = 'a6100000-0000-4000-8000-000000000001'
    and requested_name = 'Synthetic requested food'), 0,
  'connection deletion removes its staged food requests');
select is((select count(*)::int from public.ai_agent_plan_draft_payloads
  where id = 'a6500000-0000-4000-8000-000000000001'), 0,
  'connection deletion removes its untrusted plan payload');
select is((select count(*)::int from public.ai_agent_audit_log
  where user_id = 'a6100000-0000-4000-8000-000000000001'
    and connection_id = 'a6200000-0000-4000-8000-000000000001'), 1,
  'connection deletion does not mutate or cascade retained audit');

insert into public.ai_agent_connections (id, user_id, client_id, client_name, auth_type)
values ('a6200000-0000-4000-8000-000000000005', 'a6100000-0000-4000-8000-000000000005',
  'synthetic-delete-client', 'Synthetic delete client', 'api_key');
insert into public.ai_agent_api_keys (user_id, connection_id, name, key_hash, last_four)
values ('a6100000-0000-4000-8000-000000000005', 'a6200000-0000-4000-8000-000000000005',
  'Delete test key', repeat('d', 64), 'DELT');
insert into public.ai_agent_nutritionist_controls (user_id)
values ('a6100000-0000-4000-8000-000000000005');
insert into public.ai_agent_food_requests (owner_id, connection_id, requested_name)
values ('a6100000-0000-4000-8000-000000000005', 'a6200000-0000-4000-8000-000000000005', 'Delete test request');
insert into public.nutrition_meal_plans (id, owner_id, title, duration_days, source, ai_connection_id)
values ('a6400000-0000-4000-8000-000000000005', 'a6100000-0000-4000-8000-000000000005',
  'Delete test plan', 1, 'ai_agent', 'a6200000-0000-4000-8000-000000000005');
insert into public.ai_agent_plan_draft_payloads (
  owner_id, plan_id, connection_id, expected_plan_revision, payload
) values ('a6100000-0000-4000-8000-000000000005', 'a6400000-0000-4000-8000-000000000005',
  'a6200000-0000-4000-8000-000000000005', 1, '{"days":[]}'::jsonb);
insert into public.ai_agent_audit_log (
  user_id, connection_id, channel, tool_name, target_plan_id, status
) values ('a6100000-0000-4000-8000-000000000005', 'a6200000-0000-4000-8000-000000000005',
  'rest', 'create_meal_plan_draft', 'a6400000-0000-4000-8000-000000000005', 'ok');
delete from auth.users where id = 'a6100000-0000-4000-8000-000000000005';
select is((select count(*)::int from public.ai_agent_connections
  where id = 'a6200000-0000-4000-8000-000000000005'), 0,
  'account deletion removes connector connection metadata');
select is((select count(*)::int from public.ai_agent_api_keys
  where user_id = 'a6100000-0000-4000-8000-000000000005'), 0,
  'account deletion removes hashed key metadata');
select is((select count(*)::int from public.ai_agent_nutritionist_controls
  where user_id = 'a6100000-0000-4000-8000-000000000005'), 0,
  'account deletion removes the per-user connector control');
select is((select count(*)::int from public.ai_agent_food_requests
  where owner_id = 'a6100000-0000-4000-8000-000000000005'), 0,
  'account deletion removes staged food request metadata');
select is((select count(*)::int from public.nutrition_meal_plans
  where id = 'a6400000-0000-4000-8000-000000000005'), 0,
  'account deletion continues to remove owned meal plans');
select is((select count(*)::int from public.ai_agent_plan_draft_payloads
  where owner_id = 'a6100000-0000-4000-8000-000000000005'), 0,
  'account deletion removes untrusted plan staging');
select is((select count(*)::int from public.ai_agent_audit_log
  where user_id = 'a6100000-0000-4000-8000-000000000005'), 1,
  'retained audit is not mutated or cascaded by account deletion');

select * from finish();
rollback;