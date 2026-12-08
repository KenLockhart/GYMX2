begin;
set local search_path = public, extensions;
-- The clean schema-only bootstrap omits extension ACLs; these transaction-local grants expose pgTAP only while assertions run.
grant usage on schema extensions to authenticated, anon;
select no_plan();

-- Fixtures: admin, approved Nutritionists A and B, a pending Nutritionist, a trainer-only coach.
insert into auth.users (id, email, raw_user_meta_data) values
  ('a6200000-0000-4000-8000-000000000001', 'ai2-admin@example.test', '{"display_name":"AI2 Admin"}'),
  ('a6200000-0000-4000-8000-000000000002', 'ai2-nutri-a@example.test', '{"display_name":"AI2 Nutritionist A"}'),
  ('a6200000-0000-4000-8000-000000000003', 'ai2-nutri-b@example.test', '{"display_name":"AI2 Nutritionist B"}'),
  ('a6200000-0000-4000-8000-000000000004', 'ai2-pending@example.test', '{"display_name":"AI2 Pending"}'),
  ('a6200000-0000-4000-8000-000000000005', 'ai2-trainer@example.test', '{"display_name":"AI2 Trainer"}');
update public.profiles set role = 'admin' where id = 'a6200000-0000-4000-8000-000000000001';
update public.profiles set role = 'coach', public_page = false where id in (
  'a6200000-0000-4000-8000-000000000002', 'a6200000-0000-4000-8000-000000000003',
  'a6200000-0000-4000-8000-000000000004', 'a6200000-0000-4000-8000-000000000005');
insert into public.coach_credentials (
  id, coach_id, kind, organization, title, professional_classification,
  jurisdiction_country, jurisdiction_region, status, verification_source,
  verified_by, verified_at, expires_on
) values
  ('a6210000-0000-4000-8000-000000000002', 'a6200000-0000-4000-8000-000000000002',
   'education', 'Synthetic Board', 'Nutrition credential A', 'nutritionist', 'US', 'NY',
   'verified', 'synthetic fixture', 'a6200000-0000-4000-8000-000000000001', now(), null),
  ('a6210000-0000-4000-8000-000000000003', 'a6200000-0000-4000-8000-000000000003',
   'education', 'Synthetic Board', 'Nutrition credential B', 'nutritionist', 'US', 'NY',
   'verified', 'synthetic fixture', 'a6200000-0000-4000-8000-000000000001', now(), null);
insert into public.coach_professional_capabilities (
  coach_id, capability, classification, status, jurisdiction_country, jurisdiction_region,
  credential_id, credential_revision, source, reviewed_by, reviewed_at
) values
  ('a6200000-0000-4000-8000-000000000002', 'nutrition_education', 'nutritionist', 'approved',
   'US', 'NY', 'a6210000-0000-4000-8000-000000000002', 1, 'nutrition_application',
   'a6200000-0000-4000-8000-000000000001', now()),
  ('a6200000-0000-4000-8000-000000000003', 'nutrition_education', 'nutritionist', 'approved',
   'US', 'NY', 'a6210000-0000-4000-8000-000000000003', 1, 'nutrition_application',
   'a6200000-0000-4000-8000-000000000001', now()),
  ('a6200000-0000-4000-8000-000000000004', 'nutrition_education', 'nutritionist', 'requested',
   'US', 'NY', null, null, 'nutrition_application', null, null),
  ('a6200000-0000-4000-8000-000000000005', 'fitness_training', 'fitness_trainer', 'approved',
   null, 'US', null, null, 'legacy_seed', 'a6200000-0000-4000-8000-000000000001', now());

select set_config('test.core_nutrients',
  '{"energy_kcal":165,"protein_g":31,"carbohydrate_g":0,"fiber_g":0,"sugar_g":0,"fat_g":3.6,"saturated_fat_g":1,"sodium_mg":74}', true);
select set_config('test.full_nutrients', '{"1008":{"amount":165,"unit":"kcal","name":"Energy"}}', true);
select set_config('test.portions', '[{"label":"1 breast","grams":172}]', true);

-- Privileges: tools are anon-only; key management and admin switches are authenticated-only.
select ok(has_function_privilege('anon', 'public.ai_agent_whoami(text, text)', 'execute'),
  'anon can execute the whoami tool');
select ok(has_function_privilege('anon', 'public.ai_agent_search_foods(text, text, text, text, integer)', 'execute'),
  'anon can execute the search_foods tool');
select ok(not has_function_privilege('authenticated', 'public.ai_agent_whoami(text, text)', 'execute'),
  'authenticated sessions cannot call connector tools directly');
select ok(not has_function_privilege('service_role', 'public.ai_agent_get_food(text, text, uuid)', 'execute'),
  'service_role cannot call connector tools');
select ok(not has_function_privilege('anon', 'public.create_my_ai_agent_api_key(text)', 'execute'),
  'anon cannot create API keys');
select ok(not has_function_privilege('anon', 'public.admin_set_ai_agent_connector_enabled(boolean)', 'execute'),
  'anon cannot flip the connector switch');
select ok(not has_function_privilege('authenticated', 'private.ai_agent_resolve_api_key(text)', 'execute'),
  'authenticated cannot resolve keys directly');
select ok(not has_function_privilege('anon', 'private.ai_agent_write_audit(uuid, uuid, uuid, text, text, text, jsonb, uuid, uuid)', 'execute'),
  'anon cannot write audit rows directly');
select ok(not has_table_privilege('anon', 'public.ai_agent_api_keys', 'select'),
  'anon still has no table access to API keys');
select ok(not has_table_privilege('authenticated', 'public.ai_agent_api_keys', 'select'),
  'authenticated still has no table access to API keys');

-- Key generation: format, uniqueness and alphabet.
select ok((select bool_and(k ~ '^gx2_live_[A-Za-z0-9]{32}$') from (
  select private.ai_agent_generate_api_key() as k from generate_series(1, 200)) keys),
  'generated keys are gx2_live_ plus 32 base62 characters');
select is((select count(distinct k)::integer from (
  select private.ai_agent_generate_api_key() as k from generate_series(1, 200)) keys), 200,
  'generated keys do not repeat');
select is(private.ai_agent_hash_api_key('gx2_live_abc'),
  encode(extensions.digest('gx2_live_abc', 'sha256'), 'hex'),
  'key hashing is plain SHA-256 hex of the UTF-8 key');

-- Food and recipe fixtures, created through the existing RPCs.
set local role authenticated;
set local request.jwt.claims = '{"sub":"a6200000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.catalog_food_id', public.create_admin_whole_food(
  'Chicken breast 100% skinless', 'poultry', null, array[]::text[],
  current_setting('test.core_nutrients')::jsonb, current_setting('test.full_nutrients')::jsonb,
  current_setting('test.portions')::jsonb)::text, true);
select set_config('test.catalog_food_two_id', public.create_admin_whole_food(
  'Chicken thigh', 'poultry', null, array[]::text[],
  current_setting('test.core_nutrients')::jsonb, current_setting('test.full_nutrients')::jsonb,
  current_setting('test.portions')::jsonb)::text, true);

set local request.jwt.claims = '{"sub":"a6200000-0000-4000-8000-000000000002","role":"authenticated"}';
select set_config('test.a_food_id', public.create_private_whole_food(
  'A private quinoa', 'whole_grains', null, array['unknown']::text[], 'unknown', true,
  current_setting('test.core_nutrients')::jsonb, current_setting('test.full_nutrients')::jsonb,
  current_setting('test.portions')::jsonb)::text, true);
select set_config('test.a_recipe_id', public.save_private_nutrition_recipe(
  null, 'A quinoa bowl', 'Warm bowl', 'Cook the quinoa.', 2, 5, 15, array['vegetarian'], 'Check labels.',
  jsonb_build_array(jsonb_build_object('food_id', current_setting('test.a_food_id'), 'amount', 150, 'unit', 'g')),
  false)::text, true);

set local request.jwt.claims = '{"sub":"a6200000-0000-4000-8000-000000000003","role":"authenticated"}';
select set_config('test.b_food_id', public.create_private_whole_food(
  'B private quinoa', 'whole_grains', null, array['unknown']::text[], 'unknown', true,
  current_setting('test.core_nutrients')::jsonb, current_setting('test.full_nutrients')::jsonb,
  current_setting('test.portions')::jsonb)::text, true);
select set_config('test.b_recipe_id', public.save_private_nutrition_recipe(
  null, 'B quinoa bowl', 'Warm bowl', 'Cook the quinoa.', 2, 5, 15, array['vegetarian'], 'Check labels.',
  jsonb_build_array(jsonb_build_object('food_id', current_setting('test.b_food_id'), 'amount', 150, 'unit', 'g')),
  false)::text, true);

-- Switches: everything starts off, and only admins can turn things on.
set local request.jwt.claims = '{"sub":"a6200000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$select public.create_my_ai_agent_api_key('Claude')$$, '42501',
  'The GYMX2 AI agent connector is turned off right now. Try again later.',
  'no key can be created while the global connector is off');
select throws_ok($$select public.admin_set_ai_agent_connector_enabled(true)$$, '42501',
  'Admin access required', 'a Nutritionist cannot turn the connector on');
select throws_ok($$select public.admin_set_ai_agent_nutritionist_access(
  'a6200000-0000-4000-8000-000000000002', true)$$, '42501',
  'Admin access required', 'a Nutritionist cannot enable their own access');

set local request.jwt.claims = '{"sub":"a6200000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(public.admin_set_ai_agent_connector_enabled(true), true, 'admin turns the connector on');

set local request.jwt.claims = '{"sub":"a6200000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$select public.create_my_ai_agent_api_key('Claude')$$, '42501',
  'AI agent access is turned off for your GYMX2 account. Contact GYMX2 support to turn it on.',
  'a missing per-Nutritionist control row means disabled');

set local request.jwt.claims = '{"sub":"a6200000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(public.admin_set_ai_agent_nutritionist_access('a6200000-0000-4000-8000-000000000002', true), true,
  'admin enables Nutritionist A');
select is(public.admin_set_ai_agent_nutritionist_access('a6200000-0000-4000-8000-000000000003', true), true,
  'admin enables Nutritionist B');
select is(public.admin_set_ai_agent_nutritionist_access('a6200000-0000-4000-8000-000000000004', true), true,
  'admin enables the pending Nutritionist row');
select is(public.admin_set_ai_agent_nutritionist_access('a6200000-0000-4000-8000-000000000005', true), true,
  'admin enables the trainer-only coach row');

-- Key creation.
set local request.jwt.claims = '{"sub":"a6200000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_ok($$select public.create_my_ai_agent_api_key('Claude')$$, '42501',
  'Your Nutritionist profile is pending approval. AI agents can connect once GYMX2 approves it.',
  'a pending Nutritionist sees the pending-approval message');
set local request.jwt.claims = '{"sub":"a6200000-0000-4000-8000-000000000005","role":"authenticated"}';
-- Coach programs: a trainer-only Coach the admin enabled may now create a key; the
-- Nutritionist-only tools still refuse them (ai_agent_coach_programs_test.sql).
select ok((public.create_my_ai_agent_api_key('Claude')::jsonb ->> 'api_key') like 'gx2_live_%',
  'a trainer-only coach the admin enabled can create keys');

set local request.jwt.claims = '{"sub":"a6200000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$select public.create_my_ai_agent_api_key('   ')$$, '22023',
  'Name the key with 1 to 80 characters', 'a key needs a name');
select set_config('test.a_key_json', public.create_my_ai_agent_api_key('  Claude desktop  ')::text, true);
select set_config('test.a_key', current_setting('test.a_key_json')::jsonb ->> 'api_key', true);
select set_config('test.a_key_id', current_setting('test.a_key_json')::jsonb ->> 'api_key_id', true);
select ok(current_setting('test.a_key') ~ '^gx2_live_[A-Za-z0-9]{32}$', 'the new key is shown once in the documented format');
select is(current_setting('test.a_key_json')::jsonb ->> 'name', 'Claude desktop', 'the key name is trimmed');
select is(current_setting('test.a_key_json')::jsonb ->> 'last_four', right(current_setting('test.a_key'), 4),
  'last_four matches the key');
select is((select count(*)::integer from public.list_my_ai_agent_api_keys()), 1,
  'the owner lists their key');
select is((select name from public.list_my_ai_agent_api_keys()), 'Claude desktop', 'the list shows the name');

set local request.jwt.claims = '{"sub":"a6200000-0000-4000-8000-000000000003","role":"authenticated"}';
select set_config('test.b_key', public.create_my_ai_agent_api_key('B agent')::jsonb ->> 'api_key', true);
select is((select count(*)::integer from public.list_my_ai_agent_api_keys()), 1,
  'Nutritionist B lists only their own key');
select is(public.revoke_my_ai_agent_api_key(current_setting('test.a_key_id')::uuid), false,
  'Nutritionist B cannot revoke A''s key');
reset role;

select is((select key_hash from public.ai_agent_api_keys where id = current_setting('test.a_key_id')::uuid),
  encode(extensions.digest(current_setting('test.a_key'), 'sha256'), 'hex'),
  'only the SHA-256 hash is stored');
select ok(not exists (
  select 1 from public.ai_agent_api_keys k, jsonb_each_text(to_jsonb(k)) as col(key, value)
  where col.value = current_setting('test.a_key')),
  'the raw key is not stored in any key column');
select ok(not exists (
  select 1 from public.ai_agent_connections c, jsonb_each_text(to_jsonb(c)) as col(key, value)
  where col.value = current_setting('test.a_key')),
  'the raw key is not stored in any connection column');
select is((select c.auth_type || ':' || c.client_name from public.ai_agent_api_keys k
  join public.ai_agent_connections c on c.id = k.connection_id
  where k.id = current_setting('test.a_key_id')::uuid), 'api_key:Claude desktop',
  'each key has its own api_key connection');
select is((select last_used_at from public.ai_agent_api_keys where id = current_setting('test.a_key_id')::uuid),
  null, 'a new key has not been used');

-- Pending fixture key, inserted directly so the pending path can be tested end to end.
insert into public.ai_agent_connections (id, user_id, client_id, client_name, auth_type)
values ('a6220000-0000-4000-8000-000000000004', 'a6200000-0000-4000-8000-000000000004',
  'api_key:fixture', 'Pending fixture', 'api_key');
insert into public.ai_agent_api_keys (user_id, connection_id, name, key_hash, last_four)
values ('a6200000-0000-4000-8000-000000000004', 'a6220000-0000-4000-8000-000000000004', 'Pending fixture',
  private.ai_agent_hash_api_key('gx2_live_PendingPendingPendingPendingPend'), 'Pend');

select set_config('test.audit_before', (select count(*)::text from public.ai_agent_audit_log), true);

-- Tools, called as the anon role with only the key.
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';

select is(public.ai_agent_check_access(current_setting('test.a_key')) ->> 'ok', 'true',
  'the access check accepts a valid key');
select is(public.ai_agent_check_access('gx2_live_' || repeat('x', 32)) #>> '{error,code}', 'invalid_key',
  'the access check rejects an unknown key');
select is(public.ai_agent_check_access('Bearer nonsense') #>> '{error,code}', 'invalid_key',
  'the access check rejects a malformed key');
select is(public.ai_agent_check_access(null) #>> '{error,code}', 'invalid_key',
  'the access check rejects a missing key');

select is(public.ai_agent_whoami(current_setting('test.a_key'), 'mcp') #>> '{data,name}', 'AI2 Nutritionist A',
  'whoami returns the Nutritionist name');
select is(public.ai_agent_whoami(current_setting('test.a_key'), 'mcp') #>> '{data,approval_status}', 'approved',
  'whoami returns approval status');
select is(public.ai_agent_whoami(current_setting('test.a_key'), 'mcp') #>> '{data,credentials,0,jurisdiction}', 'US-NY',
  'whoami returns the approved credential jurisdiction');
select is(public.ai_agent_whoami(current_setting('test.a_key'), 'smtp') #>> '{error,code}', 'invalid_input',
  'an unknown channel is rejected');
select is(public.ai_agent_whoami('gx2_live_' || repeat('y', 32), 'mcp') #>> '{error,code}', 'invalid_key',
  'whoami rejects an unknown key');
select is(public.ai_agent_whoami('gx2_live_PendingPendingPendingPendingPend', 'mcp') #>> '{error,message}',
  'Your Nutritionist profile is pending approval. AI agents can connect once GYMX2 approves it.',
  'a pending Nutritionist''s key gets the pending-approval message');

select is(jsonb_array_length(public.ai_agent_search_foods(current_setting('test.a_key'), 'mcp', 'quinoa', null, 25)
  #> '{data,foods}'), 1, 'search_foods shows A''s own private food but not B''s');
select is(public.ai_agent_search_foods(current_setting('test.a_key'), 'mcp', 'quinoa', null, 25)
  #>> '{data,foods,0,food_id}', current_setting('test.a_food_id'), 'the visible private food is A''s');
select is(public.ai_agent_search_foods(current_setting('test.a_key'), 'mcp', 'quinoa', null, 25)
  #>> '{data,foods,0,private}', 'true', 'own foods are flagged private');
select is(public.ai_agent_search_foods(current_setting('test.a_key'), 'mcp', 'chicken', 'poultry', 25)
  #>> '{data,foods,0,per_100g,protein_g}', '31', 'catalog foods include per-100 g macros');
select is(jsonb_array_length(public.ai_agent_search_foods(current_setting('test.a_key'), 'mcp', '100%', null, 25)
  #> '{data,foods}'), 1, 'a % in the query matches literally, not as a wildcard');
select is(jsonb_array_length(public.ai_agent_search_foods(current_setting('test.a_key'), 'mcp', 'chicken', null, 1)
  #> '{data,foods}'), 1, 'search_foods honours the limit');
select is(public.ai_agent_search_foods(current_setting('test.a_key'), 'mcp', 'chicken', null, 26)
  #>> '{error,code}', 'invalid_input', 'search_foods rejects a limit over 25');
select is(public.ai_agent_search_foods(current_setting('test.a_key'), 'mcp', 'chicken', 'candy', 10)
  #>> '{error,code}', 'invalid_input', 'search_foods rejects an unknown category');

select is(public.ai_agent_get_food(current_setting('test.a_key'), 'mcp', current_setting('test.catalog_food_id')::uuid)
  #>> '{data,full_nutrients,1008,amount}', '165', 'get_food returns full nutrient detail');
select is(public.ai_agent_get_food(current_setting('test.a_key'), 'mcp', current_setting('test.b_food_id')::uuid)
  #>> '{error,code}', 'not_found', 'get_food hides another Nutritionist''s private food');
select ok(public.ai_agent_get_food(current_setting('test.a_key'), 'mcp', gen_random_uuid())
  #>> '{error,message}' like '%use only IDs returned by search_foods%',
  'an unknown food_id tells the agent to use search_foods');

select is(jsonb_array_length(public.ai_agent_search_recipes(current_setting('test.a_key'), 'mcp', 'quinoa', null, 25)
  #> '{data,recipes}'), 1, 'search_recipes shows only A''s recipes');
select is(public.ai_agent_search_recipes(current_setting('test.a_key'), 'mcp', '', array['vegetarian'], 25)
  #>> '{data,recipes,0,recipe_id}', current_setting('test.a_recipe_id'), 'search_recipes filters by tag');
select is(jsonb_array_length(public.ai_agent_search_recipes(current_setting('test.a_key'), 'mcp', '', array['vegan'], 25)
  #> '{data,recipes}'), 0, 'a tag the recipe lacks filters it out');
select is(public.ai_agent_search_recipes(current_setting('test.a_key'), 'mcp', '', null, 0)
  #>> '{error,code}', 'invalid_input', 'search_recipes rejects a zero limit');
select is(public.ai_agent_get_recipe(current_setting('test.a_key'), 'mcp', current_setting('test.a_recipe_id')::uuid)
  #>> '{data,ingredients,0,food_id}', current_setting('test.a_food_id'), 'get_recipe returns ingredient food IDs');
select is(public.ai_agent_get_recipe(current_setting('test.a_key'), 'mcp', current_setting('test.a_recipe_id')::uuid)
  #>> '{data,instructions}', 'Cook the quinoa.', 'get_recipe returns the steps');
select is(public.ai_agent_get_recipe(current_setting('test.a_key'), 'mcp', current_setting('test.b_recipe_id')::uuid)
  #>> '{error,code}', 'not_found', 'get_recipe hides another Nutritionist''s recipe');
reset role;

-- Audit: successful and failed calls of resolved users are logged; unknown keys are not.
select is((select count(*)::integer from public.ai_agent_audit_log
  where user_id = 'a6200000-0000-4000-8000-000000000002' and tool_name = 'whoami' and status = 'ok'), 3,
  'each successful whoami is audited');
select is((select count(*)::integer from public.ai_agent_audit_log
  where user_id = 'a6200000-0000-4000-8000-000000000004' and tool_name = 'whoami' and status = 'denied'), 1,
  'the pending Nutritionist''s denial is audited');
select is((select count(*)::integer from public.ai_agent_audit_log where user_id is null), 0,
  'calls with unknown keys write no audit rows');
select ok(exists (select 1 from public.ai_agent_audit_log
  where user_id = 'a6200000-0000-4000-8000-000000000002' and tool_name = 'search_foods' and status = 'ok'
    and args_summary = '{"limit": 25, "query_length": 6, "result_count": 1}'::jsonb),
  'search audit keeps only lengths and counts, not the query');
select ok(not exists (select 1 from public.ai_agent_audit_log
  where args_summary::text ilike '%quinoa%' or args_summary::text ilike '%chicken%'),
  'no audit summary contains the search words');
select is((select count(*)::integer from public.ai_agent_audit_log
  where user_id = 'a6200000-0000-4000-8000-000000000002' and tool_name = 'get_food' and status = 'error'), 2,
  'not-found food lookups are audited as errors');
select ok((select last_used_at is not null from public.ai_agent_api_keys
  where id = current_setting('test.a_key_id')::uuid), 'a successful call stamps last_used_at on the key');
select ok((select c.last_used_at is not null from public.ai_agent_api_keys k
  join public.ai_agent_connections c on c.id = k.connection_id
  where k.id = current_setting('test.a_key_id')::uuid), 'a successful call stamps last_used_at on the connection');

-- Kill switches act on the next call.
set local role authenticated;
set local request.jwt.claims = '{"sub":"a6200000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(public.admin_set_ai_agent_nutritionist_access('a6200000-0000-4000-8000-000000000002', false), false,
  'admin disables Nutritionist A');
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is(public.ai_agent_whoami(current_setting('test.a_key'), 'mcp') #>> '{error,code}', 'nutritionist_disabled',
  'a disabled Nutritionist is blocked on the next call');
select is(public.ai_agent_whoami(current_setting('test.b_key'), 'mcp') #>> '{data,name}', 'AI2 Nutritionist B',
  'disabling A leaves B working');
set local role authenticated;
set local request.jwt.claims = '{"sub":"a6200000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(public.admin_set_ai_agent_nutritionist_access('a6200000-0000-4000-8000-000000000002', true), true,
  'admin re-enables Nutritionist A');
select is(public.admin_set_ai_agent_connector_enabled(false), false, 'admin turns the connector off');
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is(public.ai_agent_search_foods(current_setting('test.b_key'), 'mcp', 'chicken', null, 5) #>> '{error,code}',
  'connector_disabled', 'the global switch blocks every Nutritionist on the next call');
set local role authenticated;
set local request.jwt.claims = '{"sub":"a6200000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(public.admin_set_ai_agent_connector_enabled(true), true, 'admin turns the connector back on');
reset role;

-- Losing approval blocks the next call.
update public.coach_professional_capabilities set status = 'revoked', credential_revision = null
where coach_id = 'a6200000-0000-4000-8000-000000000003' and capability = 'nutrition_education';
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is(public.ai_agent_whoami(current_setting('test.b_key'), 'mcp') #>> '{error,code}', 'not_approved',
  'a Nutritionist who loses approval is blocked on the next call');
reset role;

-- A revoked connection blocks its key even if the key row is untouched.
update public.ai_agent_connections set revoked_at = now()
where id = (select connection_id from public.ai_agent_api_keys where user_id = 'a6200000-0000-4000-8000-000000000003');
update public.coach_professional_capabilities set status = 'approved', credential_revision = 1
where coach_id = 'a6200000-0000-4000-8000-000000000003' and capability = 'nutrition_education';
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is(public.ai_agent_whoami(current_setting('test.b_key'), 'mcp') #>> '{error,code}', 'invalid_key',
  'a revoked connection blocks its key');

-- Owner revocation blocks the key on the next request.
set local role authenticated;
set local request.jwt.claims = '{"sub":"a6200000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(public.revoke_my_ai_agent_api_key(current_setting('test.a_key_id')::uuid), true, 'the owner revokes the key');
select ok((select revoked_at is not null from public.list_my_ai_agent_api_keys()
  where api_key_id = current_setting('test.a_key_id')::uuid), 'the revoked key shows a revoked date');
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is(public.ai_agent_whoami(current_setting('test.a_key'), 'mcp') #>> '{error,code}', 'invalid_key',
  'a revoked key is rejected on the next call');
select is(public.ai_agent_check_access(current_setting('test.a_key')) #>> '{error,code}', 'invalid_key',
  'a revoked key fails the endpoint access check');

-- At most 10 active keys per Nutritionist.
set local role authenticated;
set local request.jwt.claims = '{"sub":"a6200000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok($$select public.create_my_ai_agent_api_key('Key ' || n) from generate_series(1, 10) as n$$,
  'ten active keys are allowed');
select throws_ok($$select public.create_my_ai_agent_api_key('Key 11')$$, '54000',
  'You already have 10 active API keys. Revoke one before creating another',
  'an eleventh active key is refused');
reset role;

select * from finish();
rollback;
