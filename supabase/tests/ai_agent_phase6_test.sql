begin;
set local search_path = public, extensions;
-- The clean schema-only bootstrap omits extension ACLs; these transaction-local grants expose pgTAP only while assertions run.
grant usage on schema extensions to authenticated, anon, service_role;
select no_plan();

-- Fixtures: admin, approved Nutritionists A and B, a pending Nutritionist C.
insert into auth.users (id, email, raw_user_meta_data) values
  ('a6600000-0000-4000-8000-000000000001', 'ai6-admin@example.test', '{"display_name":"AI6 Admin"}'),
  ('a6600000-0000-4000-8000-000000000002', 'ai6-nutri-a@example.test', '{"display_name":"AI6 Nutritionist A"}'),
  ('a6600000-0000-4000-8000-000000000003', 'ai6-nutri-b@example.test', '{"display_name":"AI6 Nutritionist B"}'),
  ('a6600000-0000-4000-8000-000000000004', 'ai6-pending@example.test', '{"display_name":"AI6 Pending"}');
update public.profiles set role = 'admin' where id = 'a6600000-0000-4000-8000-000000000001';
update public.profiles set role = 'coach', public_page = false where id in (
  'a6600000-0000-4000-8000-000000000002', 'a6600000-0000-4000-8000-000000000003',
  'a6600000-0000-4000-8000-000000000004');
insert into public.coach_credentials (
  id, coach_id, kind, organization, title, professional_classification,
  jurisdiction_country, jurisdiction_region, status, verification_source,
  verified_by, verified_at, expires_on
) values
  ('a6610000-0000-4000-8000-000000000002', 'a6600000-0000-4000-8000-000000000002',
   'education', 'Synthetic Board', 'Nutrition credential A', 'nutritionist', 'US', 'NY',
   'verified', 'synthetic fixture', 'a6600000-0000-4000-8000-000000000001', now(), null),
  ('a6610000-0000-4000-8000-000000000003', 'a6600000-0000-4000-8000-000000000003',
   'education', 'Synthetic Board', 'Nutrition credential B', 'nutritionist', 'US', 'NY',
   'verified', 'synthetic fixture', 'a6600000-0000-4000-8000-000000000001', now(), null);
insert into public.coach_professional_capabilities (
  coach_id, capability, classification, status, jurisdiction_country, jurisdiction_region,
  credential_id, credential_revision, source, reviewed_by, reviewed_at
) values
  ('a6600000-0000-4000-8000-000000000002', 'nutrition_education', 'nutritionist', 'approved',
   'US', 'NY', 'a6610000-0000-4000-8000-000000000002', 1, 'nutrition_application',
   'a6600000-0000-4000-8000-000000000001', now()),
  ('a6600000-0000-4000-8000-000000000003', 'nutrition_education', 'nutritionist', 'approved',
   'US', 'NY', 'a6610000-0000-4000-8000-000000000003', 1, 'nutrition_application',
   'a6600000-0000-4000-8000-000000000001', now()),
  ('a6600000-0000-4000-8000-000000000004', 'nutrition_education', 'nutritionist', 'requested',
   'US', 'NY', null, null, 'nutrition_application', null, null);

select set_config('test.core_nutrients',
  '{"energy_kcal":165,"protein_g":31,"carbohydrate_g":0,"fiber_g":0,"sugar_g":0,"fat_g":3.6,"saturated_fat_g":1,"sodium_mg":74}', true);
select set_config('test.full_nutrients', '{"1008":{"amount":165,"unit":"kcal","name":"Energy"}}', true);
select set_config('test.portions', '[{"label":"1 breast","grams":172}]', true);

set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select set_config('test.usda_id', public.import_usda_whole_food(jsonb_build_object(
  'fdcId', 99601, 'dataType', 'Foundation', 'name', 'AI6 chicken breast', 'category', 'poultry',
  'subcategory', null, 'nutrientsPer100g', current_setting('test.core_nutrients')::jsonb,
  'fullNutrients', current_setting('test.full_nutrients')::jsonb,
  'portionsGrams', current_setting('test.portions')::jsonb,
  'sourcePortions', '[]'::jsonb, 'importReviewFlags', '[]'::jsonb),
  jsonb_build_object('dataset', 'Foundation', 'release', '2026-10-29',
    'artifactSha256', repeat('a', 64), 'mappingVersion', 'gymx2-fdc-whole-food-v1',
    'recordSha256', repeat('d', 64)))::text, true);
reset role;
set local request.jwt.claims = '{}';
select set_config('test.usda_revision', (select catalog_revision::text from public.nutrition_foods
  where id = current_setting('test.usda_id')::uuid), true);

-- Privileges.
select ok(not has_function_privilege('anon', 'public.get_my_ai_agent_status()', 'execute'),
  'anon cannot read connector status');
select ok(not has_function_privilege('anon', 'public.list_my_ai_drafts(integer)', 'execute'),
  'anon cannot list AI drafts');
select ok(not has_function_privilege('anon',
  'public.admin_list_ai_agent_audit(uuid, uuid, text, timestamptz, timestamptz, timestamptz, uuid, integer)', 'execute'),
  'anon cannot read the audit log');
select ok(not has_function_privilege('service_role', 'public.admin_get_ai_agent_settings()', 'execute'),
  'service_role cannot read admin settings');
select ok(has_function_privilege('authenticated', 'public.get_my_ai_draft_review(uuid)', 'execute'),
  'signed-in users can call the review panel read');
select ok(not has_function_privilege('authenticated', 'private.ai_agent_draft_issues(uuid, uuid)', 'execute'),
  'the issue helper stays private');
select is((select prosecdef from pg_proc where oid = 'public.admin_list_ai_agent_audit(uuid, uuid, text, timestamptz, timestamptz, timestamptz, uuid, integer)'::regprocedure),
  true, 'the audit read is security definer');
select ok(pg_get_function_result('public.admin_list_ai_agent_audit(uuid, uuid, text, timestamptz, timestamptz, timestamptz, uuid, integer)'::regprocedure)
  !~ 'args_summary', 'the audit viewer returns no argument summaries');

-- Status before anything is turned on.
set local role authenticated;
set local request.jwt.claims = '{"sub":"a6600000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(public.get_my_ai_agent_status() ->> 'state', 'connector_disabled', 'the connector starts off');
select is(public.get_my_ai_agent_status() ->> 'approved', 'true', 'A is an approved Nutritionist');
select throws_ok($$ select public.admin_get_ai_agent_settings() $$, '42501', 'Admin access required',
  'a Nutritionist cannot read admin settings');
select throws_ok($$ select * from public.admin_list_ai_agent_audit() $$, '42501', 'Admin access required',
  'a Nutritionist cannot read the audit log');

set local request.jwt.claims = '{"sub":"a6600000-0000-4000-8000-000000000004","role":"authenticated"}';
select is(public.get_my_ai_agent_status() ->> 'approved', 'false', 'C is not approved');

set local request.jwt.claims = '{"sub":"a6600000-0000-4000-8000-000000000001","role":"authenticated"}';
select public.review_usda_whole_food(current_setting('test.usda_id')::uuid,
  current_setting('test.usda_revision')::integer,
  true, 'poultry', null, array[]::text[], true, 'AI6 review');
select is(public.admin_get_ai_agent_settings() ->> 'connector_enabled', 'false', 'admin sees the connector off');
select is(public.admin_set_ai_agent_connector_enabled(true), true, 'admin turns the connector on');
select is(public.admin_set_ai_agent_nutritionist_access('a6600000-0000-4000-8000-000000000002', true), true,
  'admin enables A');
select is(public.admin_set_ai_agent_nutritionist_access('a6600000-0000-4000-8000-000000000003', true), true,
  'admin enables B');

set local request.jwt.claims = '{"sub":"a6600000-0000-4000-8000-000000000004","role":"authenticated"}';
select is(public.get_my_ai_agent_status() ->> 'state', 'pending_approval', 'C sees pending approval');

set local request.jwt.claims = '{"sub":"a6600000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(public.get_my_ai_agent_status() ->> 'state', 'ready', 'A is ready once both switches are on');
select set_config('test.a_key_json', public.create_my_ai_agent_api_key('Claude')::text, true);
select set_config('test.a_key', current_setting('test.a_key_json')::jsonb ->> 'api_key', true);
select set_config('test.a_key_id', current_setting('test.a_key_json')::jsonb ->> 'api_key_id', true);
select set_config('test.a_builder_plan_id',
  public.create_private_nutrition_meal_plan('AI6 A builder plan', 1, false)::text, true);
select is((public.get_my_ai_agent_status() ->> 'active_keys')::integer, 1, 'status counts A''s active key');

set local request.jwt.claims = '{"sub":"a6600000-0000-4000-8000-000000000003","role":"authenticated"}';
select set_config('test.b_key', public.create_my_ai_agent_api_key('B agent')::jsonb ->> 'api_key', true);
reset role;
set local request.jwt.claims = '{}';

-- Drafts saved by the agents.
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select set_config('test.a_plan_id', public.ai_agent_create_meal_plan_draft(current_setting('test.a_key'), 'rest',
  jsonb_build_object('title', 'AI6 A draft', 'duration_days', 2, 'target_kcal_per_day', 1000,
    'days', jsonb_build_array(
      jsonb_build_object('day', 1, 'meals', jsonb_build_array(jsonb_build_object('slot', 'lunch',
        'items', jsonb_build_array(jsonb_build_object('food_id', current_setting('test.usda_id'), 'grams', 200))))),
      jsonb_build_object('day', 2, 'meals', jsonb_build_array(jsonb_build_object('slot', 'dinner',
        'items', jsonb_build_array(jsonb_build_object('food_id', current_setting('test.usda_id'), 'grams', 100))))))))
  #>> '{data,plan_id}', true);
select set_config('test.b_plan_id', public.ai_agent_create_meal_plan_draft(current_setting('test.b_key'), 'mcp',
  jsonb_build_object('title', 'AI6 B draft', 'duration_days', 1,
    'days', jsonb_build_array(jsonb_build_object('day', 1, 'meals', jsonb_build_array(jsonb_build_object('slot', 'lunch',
      'items', jsonb_build_array(jsonb_build_object('food_id', current_setting('test.usda_id'), 'grams', 50))))))))
  #>> '{data,plan_id}', true);
select throws_ok($$ select public.get_my_ai_agent_status() $$, '42501', null, 'anon cannot read status');
reset role;
set local request.jwt.claims = '{}';
select isnt(current_setting('test.a_plan_id', true), null, 'A''s agent saved a draft');

-- The AI Agents page reads for A.
set local role authenticated;
set local request.jwt.claims = '{"sub":"a6600000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*)::integer from public.list_my_ai_agent_connections()), 1, 'A sees one connection');
select is((select client_name || ':' || auth_type || ':' || drafts_created || ':' || last_four
  from public.list_my_ai_agent_connections()),
  'Claude:api_key:1:' || right(current_setting('test.a_key'), 4), 'the connection shows its key and draft count');
select ok((select last_used_at is not null from public.list_my_ai_agent_connections()),
  'the connection shows when it was last used');
select is((select count(*)::integer from public.list_my_ai_drafts(10)), 1, 'A sees only A''s AI draft');
select is((select title || ':' || source_app || ':' || status || ':' || version from public.list_my_ai_drafts(10)),
  'AI6 A draft:Claude:draft:1', 'the draft row names the app and status');
select is((select warning_count from public.list_my_ai_drafts(10)), 2,
  'both days more than 10% off the 1000 kcal target are counted as warnings');
select is((select error_count from public.list_my_ai_drafts(10)), 0, 'the draft has no errors');
select throws_ok($$ select * from public.list_my_ai_drafts(0) $$, '22023', null, 'the draft list limit is bounded');

select set_config('test.review', public.get_my_ai_draft_review(current_setting('test.a_plan_id')::uuid)::text, true);
select is(current_setting('test.review')::jsonb ->> 'source_app', 'Claude', 'the review names the source app');
select is(jsonb_array_length(current_setting('test.review')::jsonb -> 'days'), 2, 'the review has both days');
select is(current_setting('test.review')::jsonb #>> '{days,0,totals,energy_kcal}', '330.0', 'day 1 totals are computed');
select is(current_setting('test.review')::jsonb #>> '{days,1,totals,energy_kcal}', '165.0', 'day 2 totals are computed');
select is(current_setting('test.review')::jsonb #>> '{totals,daily_average,energy_kcal}', '247.5',
  'the daily average is computed');
select is(current_setting('test.review')::jsonb #>> '{warnings,0,code}', 'kcal_off_target', 'warnings are listed');
select is(current_setting('test.review')::jsonb #>> '{targets,target_kcal_per_day}', '1000', 'targets are shown');
select is(public.get_my_ai_draft_review(current_setting('test.b_plan_id')::uuid), null,
  'A cannot open the review for B''s draft');
select is(public.get_my_ai_draft_review(current_setting('test.a_builder_plan_id')::uuid), null,
  'builder plans have no AI review');

-- Revoking from the page shows on the next read.
select is(public.revoke_my_ai_agent_api_key(current_setting('test.a_key_id')::uuid), true, 'A revokes the key');
select ok((select revoked_at is not null from public.list_my_ai_agent_connections()), 'the connection shows revoked');
select is((public.get_my_ai_agent_status() ->> 'active_keys')::integer, 0, 'no active keys remain');

set local request.jwt.claims = '{"sub":"a6600000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*)::integer from public.list_my_ai_drafts(10) where plan_id = current_setting('test.a_plan_id')::uuid),
  0, 'B never sees A''s drafts');
select ok(not exists (select 1 from public.list_my_ai_agent_connections() where client_name = 'Claude'),
  'B never sees A''s connections');

-- Admin portal.
set local request.jwt.claims = '{"sub":"a6600000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.settings', public.admin_get_ai_agent_settings()::text, true);
select is(current_setting('test.settings')::jsonb ->> 'connector_enabled', 'true', 'admin sees the connector on');
select is(current_setting('test.settings')::jsonb ->> 'member_data_enabled', 'false', 'member data stays off');
select is((select n.value ->> 'ai_enabled' from jsonb_array_elements(current_setting('test.settings')::jsonb -> 'nutritionists') n
  where n.value ->> 'user_id' = 'a6600000-0000-4000-8000-000000000002'), 'true', 'admin sees A enabled');
select is((select n.value ->> 'drafts_created' from jsonb_array_elements(current_setting('test.settings')::jsonb -> 'nutritionists') n
  where n.value ->> 'user_id' = 'a6600000-0000-4000-8000-000000000002'), '1', 'admin sees A''s draft count');
select ok(not exists (select 1 from jsonb_array_elements(current_setting('test.settings')::jsonb -> 'nutritionists') n
  where n.value ->> 'user_id' = 'a6600000-0000-4000-8000-000000000004'), 'unapproved Nutritionists without controls are not listed');

select ok((select count(*) from public.admin_list_ai_agent_audit(p_user_id => 'a6600000-0000-4000-8000-000000000002')) > 0,
  'admin sees A''s audit rows');
select ok((select bool_and(user_id = 'a6600000-0000-4000-8000-000000000002')
  from public.admin_list_ai_agent_audit(p_user_id => 'a6600000-0000-4000-8000-000000000002')), 'the Nutritionist filter applies');
select ok((select bool_and(tool_name = 'create_meal_plan_draft')
  from public.admin_list_ai_agent_audit(p_tool => 'create_meal_plan_draft')), 'the tool filter applies');
select is((select count(*)::integer from public.admin_list_ai_agent_audit(p_from => now() + interval '1 day')), 0,
  'the date filter applies');
select is((select count(*)::integer from public.admin_list_ai_agent_audit(
  p_member_id => 'a6600000-0000-4000-8000-000000000002')), 0, 'the member filter applies');
select is((select channel || ':' || status from public.admin_list_ai_agent_audit(
  p_user_id => 'a6600000-0000-4000-8000-000000000002', p_tool => 'create_meal_plan_draft')), 'rest:ok',
  'audit rows show channel and status');
select throws_ok($$ select * from public.admin_list_ai_agent_audit(p_limit => 101) $$, '22023', null, 'page size is bounded');
select throws_ok($$ select * from public.admin_list_ai_agent_audit(p_tool => 'drop table') $$, '22023', null,
  'unknown tools are refused');
select throws_ok($$ select * from public.admin_list_ai_agent_audit(p_before_created_at => now()) $$, '22023', null,
  'a half cursor is refused');

-- Keyset pagination: page 2 starts after page 1 and never repeats a row.
create temporary table ai6_page1 on commit drop as
  select * from public.admin_list_ai_agent_audit(p_limit => 2);
select is((select count(*)::integer from ai6_page1), 2, 'page 1 has two rows');
select is((select count(*)::integer from public.admin_list_ai_agent_audit(
    p_before_created_at => (select created_at from ai6_page1 order by created_at, id limit 1),
    p_before_id => (select id from ai6_page1 order by created_at, id limit 1),
    p_limit => 100) a
  where a.id in (select id from ai6_page1)), 0, 'page 2 repeats nothing from page 1');
reset role;

select * from finish();
rollback;
