begin;
set local search_path = public, extensions;
-- The clean schema-only bootstrap omits extension ACLs; these transaction-local grants expose pgTAP only while assertions run.
grant usage on schema extensions to authenticated, anon;
select no_plan();

-- Fixtures: admin, Nutritionist A, Nutritionist B, a trainer-only coach, members M1 and M2.
insert into auth.users (id, email, raw_user_meta_data) values
  ('a6400000-0000-4000-8000-000000000001', 'ai4-admin@example.test', '{"display_name":"AI4 Admin"}'),
  ('a6400000-0000-4000-8000-000000000002', 'ai4-nutri-a@example.test', '{"display_name":"AI4 Nutritionist A"}'),
  ('a6400000-0000-4000-8000-000000000003', 'ai4-nutri-b@example.test', '{"display_name":"AI4 Nutritionist B"}'),
  ('a6400000-0000-4000-8000-000000000004', 'ai4-trainer@example.test', '{"display_name":"AI4 Trainer"}'),
  ('a6400000-0000-4000-8000-000000000011', 'ai4-m1@example.test', '{"display_name":"AI4 Member One"}'),
  ('a6400000-0000-4000-8000-000000000012', 'ai4-m2@example.test', '{"display_name":"AI4 Member Two"}');
update public.profiles set role = 'admin' where id = 'a6400000-0000-4000-8000-000000000001';
update public.profiles set role = 'coach', public_page = false where id in (
  'a6400000-0000-4000-8000-000000000002', 'a6400000-0000-4000-8000-000000000003',
  'a6400000-0000-4000-8000-000000000004');
update public.profiles set role = 'member' where id in (
  'a6400000-0000-4000-8000-000000000011', 'a6400000-0000-4000-8000-000000000012');
insert into public.coach_credentials (
  id, coach_id, kind, organization, title, professional_classification,
  jurisdiction_country, jurisdiction_region, status, verification_source,
  verified_by, verified_at, expires_on
) values
  ('a6410000-0000-4000-8000-000000000002', 'a6400000-0000-4000-8000-000000000002',
   'education', 'Synthetic Board', 'Nutrition credential A', 'nutritionist', 'US', 'NY',
   'verified', 'synthetic fixture', 'a6400000-0000-4000-8000-000000000001', now(), null),
  ('a6410000-0000-4000-8000-000000000003', 'a6400000-0000-4000-8000-000000000003',
   'education', 'Synthetic Board', 'Nutrition credential B', 'nutritionist', 'US', 'NY',
   'verified', 'synthetic fixture', 'a6400000-0000-4000-8000-000000000001', now(), null);
insert into public.coach_professional_capabilities (
  coach_id, capability, classification, status, jurisdiction_country, jurisdiction_region,
  credential_id, credential_revision, source, reviewed_by, reviewed_at
) values
  ('a6400000-0000-4000-8000-000000000002', 'nutrition_education', 'nutritionist', 'approved',
   'US', 'NY', 'a6410000-0000-4000-8000-000000000002', 1, 'nutrition_application',
   'a6400000-0000-4000-8000-000000000001', now()),
  ('a6400000-0000-4000-8000-000000000003', 'nutrition_education', 'nutritionist', 'approved',
   'US', 'NY', 'a6410000-0000-4000-8000-000000000003', 1, 'nutrition_application',
   'a6400000-0000-4000-8000-000000000001', now()),
  ('a6400000-0000-4000-8000-000000000004', 'fitness_training', 'fitness_trainer', 'approved',
   null, 'US', null, null, 'legacy_seed', 'a6400000-0000-4000-8000-000000000001', now());
-- M1 is connected to Nutritionist A and the trainer; M2 only to Nutritionist B.
insert into public.coach_members (coach_id, member_id) values
  ('a6400000-0000-4000-8000-000000000002', 'a6400000-0000-4000-8000-000000000011'),
  ('a6400000-0000-4000-8000-000000000004', 'a6400000-0000-4000-8000-000000000011'),
  ('a6400000-0000-4000-8000-000000000003', 'a6400000-0000-4000-8000-000000000012');

-- Privileges.
select ok(has_function_privilege('authenticated', 'public.set_my_ai_agent_consent(uuid, boolean)', 'execute'),
  'signed-in members can set their consent');
select ok(not has_function_privilege('anon', 'public.set_my_ai_agent_consent(uuid, boolean)', 'execute'),
  'anon cannot set consent');
select ok(not has_function_privilege('anon', 'public.list_my_ai_agent_consents()', 'execute'),
  'anon cannot list consents');
select ok(not has_function_privilege('anon', 'public.admin_set_ai_agent_member_data_enabled(boolean)', 'execute'),
  'anon cannot flip the member-data switch');
select ok(not has_function_privilege('authenticated', 'private.ai_agent_member_access_denial(uuid, uuid)', 'execute'),
  'authenticated cannot call the member gate directly');
select ok(not has_function_privilege('anon', 'private.ai_agent_member_access_denial(uuid, uuid)', 'execute'),
  'anon cannot call the member gate directly');
select ok(not has_table_privilege('authenticated', 'public.member_ai_agent_consents', 'select'),
  'consent rows are not readable directly');
select ok(not has_table_privilege('authenticated', 'public.member_ai_agent_consents', 'insert'),
  'consent rows are not writable directly');
select is((select array_agg(p.proname::text order by p.proname) from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname like 'ai\_agent\_%'
    and has_function_privilege('anon', p.oid, 'execute')),
  array['ai_agent_check_access', 'ai_agent_create_meal_plan_draft', 'ai_agent_create_program_draft',
    'ai_agent_create_recipe', 'ai_agent_get_food', 'ai_agent_get_meal_plan', 'ai_agent_get_member_context',
    'ai_agent_get_program', 'ai_agent_get_program_draft', 'ai_agent_get_recipe',
    'ai_agent_list_my_meal_plans', 'ai_agent_list_my_members', 'ai_agent_list_my_programs',
    'ai_agent_request_food', 'ai_agent_search_foods', 'ai_agent_search_recipes',
    'ai_agent_update_meal_plan_draft', 'ai_agent_update_program_draft',
    'ai_agent_validate_meal_plan', 'ai_agent_validate_program', 'ai_agent_whoami'],
  'the member tools are the only connector tools that read member data (Program tools read none)');

-- Defaults: every switch and consent starts off.
select is((select member_data_enabled from public.ai_agent_connector_controls), false,
  'the member-data switch starts off');
select is(private.ai_agent_member_access_denial('a6400000-0000-4000-8000-000000000002',
  'a6400000-0000-4000-8000-000000000011'), 'member_data_disabled',
  'with the switch off, member data is denied');

set local role authenticated;
set local request.jwt.claims = '{"sub":"a6400000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$select public.admin_set_ai_agent_member_data_enabled(true)$$, '42501',
  'Admin access required', 'a Nutritionist cannot turn member data on');
set local request.jwt.claims = '{"sub":"a6400000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$select public.admin_set_ai_agent_member_data_enabled(null)$$, '22023',
  'Choose on or off', 'the switch needs a value');
select is(public.admin_set_ai_agent_member_data_enabled(true), true, 'admin turns member data on');
reset role;
select is((select member_data_enabled from public.ai_agent_connector_controls), true, 'the switch is on');

select is(private.ai_agent_member_access_denial('a6400000-0000-4000-8000-000000000002',
  'a6400000-0000-4000-8000-000000000011'), 'member_not_opted_in',
  'a connected member who has not opted in is denied');
select is(private.ai_agent_member_access_denial('a6400000-0000-4000-8000-000000000002',
  'a6400000-0000-4000-8000-000000000012'), 'member_not_connected',
  'a member of another Nutritionist is denied');
select is(private.ai_agent_member_access_denial('a6400000-0000-4000-8000-000000000002', null),
  'member_not_connected', 'a missing member id is denied');

-- Member opt-in.
set local role authenticated;
set local request.jwt.claims = '{"sub":"a6400000-0000-4000-8000-000000000011","role":"authenticated"}';
select is((select array_agg(coach_display_name || ':' || allow_ai_agent_access order by coach_display_name)
  from public.list_my_ai_agent_consents()), array['AI4 Nutritionist A:false'],
  'a member sees each connected Nutritionist, off by default, and no trainer-only coach');
select throws_ok($$select public.set_my_ai_agent_consent('a6400000-0000-4000-8000-000000000003', true)$$,
  '42501', 'You are not connected to this Nutritionist',
  'a member cannot opt in for a Nutritionist they are not connected to');
select throws_ok($$select public.set_my_ai_agent_consent('a6400000-0000-4000-8000-000000000004', true)$$,
  '42501', 'Only approved GYMX2 Nutritionists can use AI agents',
  'a member cannot opt in for a trainer-only coach');
select throws_ok($$select public.set_my_ai_agent_consent(null, true)$$, '22023',
  'Choose a Nutritionist and on or off', 'opt-in needs a Nutritionist');
select is(public.set_my_ai_agent_consent('a6400000-0000-4000-8000-000000000002', false), false,
  'turning off with no consent on record is a no-op');
select is(public.set_my_ai_agent_consent('a6400000-0000-4000-8000-000000000002', true), true,
  'M1 opts in for Nutritionist A');
select is((select allow_ai_agent_access from public.list_my_ai_agent_consents()
  where coach_id = 'a6400000-0000-4000-8000-000000000002'), true, 'the list shows the opt-in');
reset role;
select is((select allow_ai_agent_access::text || ':' || (consented_at is not null)::text || ':' ||
    coalesce(revoked_at::text, 'none') || ':' || consent_version
  from public.member_ai_agent_consents
  where coach_id = 'a6400000-0000-4000-8000-000000000002' and member_id = 'a6400000-0000-4000-8000-000000000011'),
  'true:true:none:1', 'the opt-in records when it was given');
select is(private.ai_agent_member_access_denial('a6400000-0000-4000-8000-000000000002',
  'a6400000-0000-4000-8000-000000000011'), null, 'switch, link and consent together allow access');
select is(private.ai_agent_member_access_denial('a6400000-0000-4000-8000-000000000003',
  'a6400000-0000-4000-8000-000000000011'), 'member_not_connected',
  'consent for A does not extend to B');

set local role authenticated;
set local request.jwt.claims = '{"sub":"a6400000-0000-4000-8000-000000000012","role":"authenticated"}';
select throws_ok($$select public.set_my_ai_agent_consent('a6400000-0000-4000-8000-000000000002', false)$$,
  '42501', 'You are not connected to this Nutritionist', 'another member cannot change M1''s consent');
set local request.jwt.claims = '{"sub":"a6400000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$select public.set_my_ai_agent_consent('a6400000-0000-4000-8000-000000000002', true)$$,
  '42501', 'You are not connected to this Nutritionist', 'a Nutritionist cannot opt in for a member');
reset role;

-- Revocation takes effect on the next check.
set local role authenticated;
set local request.jwt.claims = '{"sub":"a6400000-0000-4000-8000-000000000011","role":"authenticated"}';
select is(public.set_my_ai_agent_consent('a6400000-0000-4000-8000-000000000002', false), false,
  'M1 turns AI access off');
reset role;
select is(private.ai_agent_member_access_denial('a6400000-0000-4000-8000-000000000002',
  'a6400000-0000-4000-8000-000000000011'), 'member_not_opted_in', 'a revoked opt-in is denied at once');
select ok((select revoked_at is not null and not allow_ai_agent_access from public.member_ai_agent_consents
  where coach_id = 'a6400000-0000-4000-8000-000000000002' and member_id = 'a6400000-0000-4000-8000-000000000011'),
  'the revocation is recorded');

set local role authenticated;
set local request.jwt.claims = '{"sub":"a6400000-0000-4000-8000-000000000011","role":"authenticated"}';
select is(public.set_my_ai_agent_consent('a6400000-0000-4000-8000-000000000002', true), true,
  'M1 can opt in again');
reset role;
select is(private.ai_agent_member_access_denial('a6400000-0000-4000-8000-000000000002',
  'a6400000-0000-4000-8000-000000000011'), null, 'a renewed opt-in allows access');

-- The admin switch overrides consent.
set local role authenticated;
set local request.jwt.claims = '{"sub":"a6400000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(public.admin_set_ai_agent_member_data_enabled(false), false, 'admin turns member data off');
reset role;
select is(private.ai_agent_member_access_denial('a6400000-0000-4000-8000-000000000002',
  'a6400000-0000-4000-8000-000000000011'), 'member_data_disabled', 'the switch overrides consent');
update public.ai_agent_connector_controls set member_data_enabled = true;

-- Leaving the Nutritionist removes the consent with the connection.
set local role authenticated;
set local request.jwt.claims = '{"sub":"a6400000-0000-4000-8000-000000000011","role":"authenticated"}';
delete from public.coach_members where coach_id = 'a6400000-0000-4000-8000-000000000002'
  and member_id = 'a6400000-0000-4000-8000-000000000011';
reset role;
select is((select count(*)::integer from public.member_ai_agent_consents
  where member_id = 'a6400000-0000-4000-8000-000000000011'), 0,
  'leaving a Nutritionist deletes the consent');
select is(private.ai_agent_member_access_denial('a6400000-0000-4000-8000-000000000002',
  'a6400000-0000-4000-8000-000000000011'), 'member_not_connected', 'a former member is denied');
insert into public.coach_members (coach_id, member_id)
values ('a6400000-0000-4000-8000-000000000002', 'a6400000-0000-4000-8000-000000000011');
select is(private.ai_agent_member_access_denial('a6400000-0000-4000-8000-000000000002',
  'a6400000-0000-4000-8000-000000000011'), 'member_not_opted_in', 're-joining starts with AI access off');

select * from finish();
rollback;
