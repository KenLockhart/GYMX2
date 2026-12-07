begin;
set local search_path = public, extensions;
grant usage on schema extensions to authenticated;
select no_plan();

insert into auth.users(id, email, raw_user_meta_data) values
  ('c5200000-0000-4000-8000-000000000701', 'test-approved@example.test', '{"display_name":"Approved Author"}'),
  ('c5200000-0000-4000-8000-000000000702', 'test-grantee@example.test', '{"display_name":"Test Author"}'),
  ('c5200000-0000-4000-8000-000000000703', 'test-ungranted@example.test', '{"display_name":"Un-granted Coach"}'),
  ('c5200000-0000-4000-8000-000000000704', 'test-admin-one@example.test', '{"display_name":"Test Admin One"}'),
  ('c5200000-0000-4000-8000-000000000705', 'test-admin-two@example.test', '{"display_name":"Test Admin Two"}'),
  ('c5200000-0000-4000-8000-000000000706', 'test-trainer@example.test', '{"display_name":"Trainer Only"}'),
  ('c5200000-0000-4000-8000-000000000707', 'test-published@example.test', '{"display_name":"Published Coach"}'),
  ('c5200000-0000-4000-8000-000000000708', 'test-moderator@example.test', '{"display_name":"Moderator"}');
update public.profiles set role = 'coach'
where id in (
  'c5200000-0000-4000-8000-000000000701',
  'c5200000-0000-4000-8000-000000000702',
  'c5200000-0000-4000-8000-000000000703',
  'c5200000-0000-4000-8000-000000000706',
  'c5200000-0000-4000-8000-000000000707'
);
update public.profiles set role = 'admin'
where id in ('c5200000-0000-4000-8000-000000000704','c5200000-0000-4000-8000-000000000705');
update public.profiles set role = 'moderator' where id = 'c5200000-0000-4000-8000-000000000708';
update public.profiles set public_page = true where id = 'c5200000-0000-4000-8000-000000000707';

insert into public.coach_credentials(
  id, coach_id, kind, organization, title, status, professional_classification,
  jurisdiction_country, jurisdiction_region, authorization_revision
) values (
  'c5100000-0000-4000-8000-000000000701',
  'c5200000-0000-4000-8000-000000000701',
  'education', 'Synthetic University', 'Nutrition degree', 'verified',
  'nutritionist', 'US', 'GA', 1
);
insert into public.coach_professional_capabilities(
  coach_id, capability, classification, status, jurisdiction_country, jurisdiction_region,
  credential_id, credential_revision, source, reviewed_at
) values
  ('c5200000-0000-4000-8000-000000000701', 'nutrition_education', 'nutritionist', 'approved',
   'US', 'GA', 'c5100000-0000-4000-8000-000000000701', 1, 'nutrition_application', now()),
  ('c5200000-0000-4000-8000-000000000702', 'nutrition_education', 'nutritionist', 'requested',
   'US', 'GA', null, null, 'nutrition_application', null),
  ('c5200000-0000-4000-8000-000000000703', 'nutrition_education', 'nutritionist', 'requested',
   'US', 'GA', null, null, 'nutrition_application', null),
  ('c5200000-0000-4000-8000-000000000706', 'fitness_training', 'fitness_trainer', 'approved',
   null, 'US', null, null, 'legacy_seed', now());
insert into public.coach_profiles_public(coach_id, data) values
  ('c5200000-0000-4000-8000-000000000707', '{"bio":"Published synthetic coach."}');

-- The ordinary approved professional remains eligible through the original strict capability.
set local role authenticated;
set local request.jwt.claims = '{"sub":"c5200000-0000-4000-8000-000000000701","role":"authenticated"}';
select ok(public.can_author_private_nutrition_content(),
  'approved current nutrition professional remains an author without a test grant');
select throws_ok($$select * from private.nutrition_test_authoring_grants
  where user_id='c5200000-0000-4000-8000-000000000701'$$,
  '42501',null,'approved author cannot directly inspect the private test-grant table');
select lives_ok($$insert into public.nutrition_foods
  (owner_id, name, basis_kind, basis_amount, basis_unit, nutrients)
  values ('c5200000-0000-4000-8000-000000000701', 'Approved author food', 'per_100g', 100, 'g', '{"protein_g":10}')$$,
  'approved author retains Food insert access');
select set_config('test.approved_food_id', (
  select id::text from public.nutrition_foods
  where owner_id='c5200000-0000-4000-8000-000000000701'
), true);
select set_config('test.approved_recipe_id', public.save_private_nutrition_recipe(
  null, 'Approved author recipe', '', 'Mix.', 1, null, null, '{}', '',
  jsonb_build_array(jsonb_build_object('food_id',current_setting('test.approved_food_id'),'amount',40,'unit','g')), false
)::text, true);
select set_config('test.approved_plan_id', public.create_private_nutrition_meal_plan(
  'Approved author plan', 1, true
)::text, true);
reset role;
select is((select count(*)::integer from private.nutrition_test_authoring_grants
  where user_id = 'c5200000-0000-4000-8000-000000000701'), 0,
  'approved author retains eligibility without a test-grant row');

-- Since 20261205010000_nutritionist_workspace a requested Nutrition application is itself an
-- owner-only private draft entitlement (still no authoring/publication capability, asserted above).
-- Trainer-only accounts remain denied before any explicit test access.
set local role authenticated;
set local request.jwt.claims = '{"sub":"c5200000-0000-4000-8000-000000000703","role":"authenticated"}';
select is(public.can_author_private_nutrition_content(), false,
  'pending nutrition application without a test grant is not an authoring capability');
select is(private.has_professional_capability('c5200000-0000-4000-8000-000000000703', 'nutrition_education'), false,
  'a test grant has not modified the strict capability resolver');
select lives_ok($$insert into public.nutrition_foods
  (owner_id,name,basis_kind,basis_amount,basis_unit,nutrients)
  values ('c5200000-0000-4000-8000-000000000703','Pending draft','per_100g',100,'g','{}')$$,
  'pending applicant can insert an owner-only private Food draft without a test grant');
select ok(public.create_private_nutrition_meal_plan('Pending draft',1,false) is not null,
  'pending applicant can create an owner-only private Plan draft without a test grant');
set local request.jwt.claims = '{"sub":"c5200000-0000-4000-8000-000000000706","role":"authenticated"}';
select is(public.can_author_private_nutrition_content(), false,
  'fitness trainer capability alone does not grant nutrition authoring');
select throws_ok($$select public.save_private_nutrition_recipe(
  null,'Denied','','Mix.',1,null,null,'{}','', '[{"food_id":"c5300000-0000-4000-8000-000000000701","amount":1,"unit":"g"}]'::jsonb,false)$$,
  '42501', 'Private Nutritionist draft access required', 'trainer-only account cannot use recipe RPC');
reset role;

-- Operator grants validate a live Admin actor and an unpublished coach; no client gets execute.
select throws_ok($$select private.grant_nutrition_test_authoring(
  'c5200000-0000-4000-8000-000000000702','c5200000-0000-4000-8000-000000000702','self grant')$$,
  '42501', 'Current Admin actor required', 'a coach cannot act as the Admin grantor');
select throws_ok($$select private.grant_nutrition_test_authoring(
  'c5200000-0000-4000-8000-000000000702','c5200000-0000-4000-8000-000000000704',' ')$$,
  '22023', 'A target, current Admin actor, and grant note are required', 'grant requires an audit note');
select throws_ok($$select private.grant_nutrition_test_authoring(
  'c5200000-0000-4000-8000-000000000707','c5200000-0000-4000-8000-000000000704','published target')$$,
  '42501', 'Test authoring is limited to unpublished coach accounts', 'published coach target cannot receive a test grant');
update public.profiles set public_page = false where id = 'c5200000-0000-4000-8000-000000000707';
select throws_ok($$select private.grant_nutrition_test_authoring(
  'c5200000-0000-4000-8000-000000000707','c5200000-0000-4000-8000-000000000704','snapshot target')$$,
  '42501', 'Test authoring is limited to unpublished coach accounts', 'existing public profile snapshot blocks test grant');
select lives_ok($$select private.grant_nutrition_test_authoring(
  'c5200000-0000-4000-8000-000000000702','c5200000-0000-4000-8000-000000000704','Private demo authoring test.')$$,
  'current Admin can issue a scoped, audited grant to an unpublished coach');
select is((select count(*)::integer from private.nutrition_test_authoring_events
  where target_user_id='c5200000-0000-4000-8000-000000000702' and actor_id='c5200000-0000-4000-8000-000000000704'
    and action='granted' and note='Private demo authoring test.'), 1,
  'grant audit records the target, current Admin actor, action, and reason');
select is((select count(*)::integer from public.coach_credentials
  where coach_id='c5200000-0000-4000-8000-000000000702'), 0,
  'test authoring does not create or verify a credential');
select is((select status from public.coach_professional_capabilities
  where coach_id='c5200000-0000-4000-8000-000000000702' and capability='nutrition_education'),
  'requested', 'test authoring does not approve a nutrition capability');
select is(private.has_professional_capability(
  'c5200000-0000-4000-8000-000000000702', 'nutrition_education'), false,
  'test authoring remains outside strict nutrition capability checks');
select is((select count(*)::integer from public.list_nutrition_education_profiles()
  where coach_id='c5200000-0000-4000-8000-000000000702'), 0,
  'test grant does not add the unpublished account to professional discovery');
select ok(not has_table_privilege('authenticated','private.nutrition_test_authoring_grants','SELECT')
  and not has_table_privilege('authenticated','private.nutrition_test_authoring_grants','INSERT')
  and not has_table_privilege('service_role','private.nutrition_test_authoring_grants','SELECT')
  and not has_table_privilege('service_role','private.nutrition_test_authoring_grants','INSERT'),
  'grant state is inaccessible to authenticated and service-role table clients');
select ok(not has_function_privilege('authenticated','private.grant_nutrition_test_authoring(uuid,uuid,text)','EXECUTE')
  and not has_function_privilege('service_role','private.grant_nutrition_test_authoring(uuid,uuid,text)','EXECUTE')
  and not has_function_privilege('authenticated','private.revoke_nutrition_test_authoring(uuid,uuid,text)','EXECUTE')
  and not has_function_privilege('service_role','private.revoke_nutrition_test_authoring(uuid,uuid,text)','EXECUTE'),
  'grant/revoke operator functions have no client or service-role execution');
select ok(not has_function_privilege('authenticated','private.has_nutrition_test_authoring_access()','EXECUTE'),
  'test-grant predicate is not directly callable by an app client');

-- The test-only branch authorizes only the grantee's own private authoring operations.
set local role authenticated;
set local request.jwt.claims = '{"sub":"c5200000-0000-4000-8000-000000000702","role":"authenticated"}';
select ok(public.can_author_private_nutrition_content(),
  'unpublished test coach with an active operator grant can author private content');
select is(private.has_professional_capability('c5200000-0000-4000-8000-000000000702', 'nutrition_education'), false,
  'test grant does not change the strict capability result');
select throws_ok($$select * from private.nutrition_test_authoring_grants$$,
  '42501', null, 'authenticated client cannot read the private grant table');
select throws_ok($$select private.grant_nutrition_test_authoring(
  'c5200000-0000-4000-8000-000000000702','c5200000-0000-4000-8000-000000000702','self grant')$$,
  '42501', null, 'authenticated client cannot grant itself access');
select ok(not has_table_privilege('service_role','private.nutrition_test_authoring_events','SELECT')
  and not has_table_privilege('service_role','private.nutrition_test_authoring_events','INSERT'),
  'service role cannot read or write test-grant audit events');
select lives_ok($$insert into public.nutrition_foods
  (owner_id,name,basis_kind,basis_amount,basis_unit,nutrients)
  values ('c5200000-0000-4000-8000-000000000702','Test-only food','per_100g',100,'g','{"protein_g":12}')$$,
  'test grantee can create an owned private Food through RLS');
select set_config('test.grantee_food_id',(
  select id::text from public.nutrition_foods
  where owner_id='c5200000-0000-4000-8000-000000000702' and name='Test-only food'
),true);
select lives_ok($$update public.nutrition_foods set nutrients='{"protein_g":14}'
  where id=current_setting('test.grantee_food_id')::uuid$$,
  'test grantee can update their own private Food');
select set_config('test.grantee_recipe_id',public.save_private_nutrition_recipe(
  null,'Test-only recipe','','Stir.',1,null,null,'{}','',
  jsonb_build_array(jsonb_build_object('food_id',current_setting('test.grantee_food_id'),'amount',50,'unit','g')),false
)::text,true);
select is((select count(*)::integer from public.nutrition_recipe_ingredients
  where recipe_id=current_setting('test.grantee_recipe_id')::uuid
    and owner_id='c5200000-0000-4000-8000-000000000702'),1,
  'test grantee can create a recipe using only their own Food');
select set_config('test.grantee_ingredient_id',(
  select id::text from public.nutrition_recipe_ingredients
  where recipe_id=current_setting('test.grantee_recipe_id')::uuid
    and owner_id='c5200000-0000-4000-8000-000000000702'
),true);
select is(public.save_private_nutrition_recipe(
  current_setting('test.grantee_recipe_id')::uuid,'Updated test recipe','','Stir.',1,null,null,'{}','',
  jsonb_build_array(jsonb_build_object('id',current_setting('test.grantee_ingredient_id'),
    'food_id',current_setting('test.grantee_food_id'),'amount',60,'unit','g')),false
)::text,current_setting('test.grantee_recipe_id'),
  'test grantee can update their own Recipe through its guarded RPC');
select is(public.refresh_private_nutrition_recipe_facts(
  current_setting('test.grantee_recipe_id')::uuid),1,
  'test grantee can refresh facts on their own Recipe');
select ok(public.duplicate_private_nutrition_recipe(
  current_setting('test.grantee_recipe_id')::uuid) is not null,
  'test grantee can duplicate their own Recipe');
select set_config('test.grantee_plan_id',public.create_private_nutrition_meal_plan(
  'Test-only plan',1,true)::text,true);
select is(public.update_private_nutrition_meal_plan(
  current_setting('test.grantee_plan_id')::uuid,1,'Updated test-only plan',1,true),2,
  'test grantee can update their own private Plan');
select is(public.set_private_nutrition_meal_day_type(
  current_setting('test.grantee_plan_id')::uuid,2,1,'training'),3,
  'test grantee can edit their own Plan structure');
select lives_ok($$select * from public.add_private_nutrition_plan_meal(
  current_setting('test.grantee_plan_id')::uuid,current_setting('test.grantee_recipe_id')::uuid,
  3,1,'breakfast',1)$$,
  'test grantee can add their own Recipe to their own Plan');
select ok(public.duplicate_private_nutrition_meal_plan(
  current_setting('test.grantee_plan_id')::uuid,'Test-only plan copy',false) is not null,
  'test grantee can duplicate their own private Plan');

-- A test grant does not bypass ownership in existing unchecked CRUD implementations.
select throws_ok($$select public.save_private_nutrition_recipe(
  current_setting('test.approved_recipe_id')::uuid,'Foreign edit','','Mix.',1,null,null,'{}','',
  jsonb_build_array(jsonb_build_object('food_id',current_setting('test.approved_food_id'),'amount',1,'unit','g')),false)$$,
  'P0002','Recipe not found','test grantee cannot edit another account Recipe');
select throws_ok($$select public.duplicate_private_nutrition_recipe(current_setting('test.approved_recipe_id')::uuid)$$,
  'P0002','Recipe not found','test grantee cannot duplicate another account Recipe');
select throws_ok($$select public.refresh_private_nutrition_recipe_facts(current_setting('test.approved_recipe_id')::uuid)$$,
  'P0002','Recipe not found','test grantee cannot refresh another account Recipe');
select throws_ok($$select public.update_private_nutrition_meal_plan(
  current_setting('test.approved_plan_id')::uuid,1,'Foreign edit',1,true)$$,
  'P0002','Meal plan not found','test grantee cannot update another account Plan');
select throws_ok($$select public.duplicate_private_nutrition_meal_plan(
  current_setting('test.approved_plan_id')::uuid,'Foreign copy',false)$$,
  'P0002','Meal plan not found','test grantee cannot duplicate another account Plan');
select lives_ok($$update public.nutrition_foods set name='Foreign Food edit'
  where id=current_setting('test.approved_food_id')::uuid$$,
  'RLS filters a foreign Food update without granting row visibility');
reset role;
select is((select name from public.nutrition_foods
  where id=current_setting('test.approved_food_id')::uuid), 'Approved author food',
  'foreign Food remains unchanged after the filtered update');
set local role authenticated;
set local request.jwt.claims = '{"sub":"c5200000-0000-4000-8000-000000000702","role":"authenticated"}';
select throws_ok($$select private.save_private_nutrition_recipe_unchecked(
  null,'Unchecked','','Mix.',1,null,null,'{}','', '[]'::jsonb,false)$$,
  '42501',null,'private unchecked recipe mutator remains inaccessible');

reset role;
-- Isolate the test-grant path: withdraw 702's own requested application, which would otherwise
-- keep owner-only draft access (20261205010000) regardless of the test grant.
update public.coach_professional_capabilities set status = 'revoked'
where coach_id='c5200000-0000-4000-8000-000000000702' and capability='nutrition_education';
update public.profiles set public_page = true where id='c5200000-0000-4000-8000-000000000702';
set local role authenticated;
set local request.jwt.claims = '{"sub":"c5200000-0000-4000-8000-000000000702","role":"authenticated"}';
select is(public.can_author_private_nutrition_content(),false,
  'published-page flag suspends test-only authoring access');
select throws_ok($$insert into public.nutrition_foods
  (owner_id,name,basis_kind,basis_amount,basis_unit,nutrients)
  values ('c5200000-0000-4000-8000-000000000702','Published denied','per_100g',100,'g','{}')$$,
  '42501',null,'published test grantee cannot insert Food');
reset role;
update public.profiles set public_page = false where id='c5200000-0000-4000-8000-000000000702';
insert into public.coach_profiles_public(coach_id,data)
values ('c5200000-0000-4000-8000-000000000702','{"bio":"Synthetic published copy."}');
set local role authenticated;
set local request.jwt.claims = '{"sub":"c5200000-0000-4000-8000-000000000702","role":"authenticated"}';
select is(public.can_author_private_nutrition_content(),false,
  'public coach snapshot independently suspends test-only authoring');
reset role;
delete from public.coach_profiles_public where coach_id='c5200000-0000-4000-8000-000000000702';

update public.profiles set role='member' where id='c5200000-0000-4000-8000-000000000702';
set local role authenticated;
set local request.jwt.claims = '{"sub":"c5200000-0000-4000-8000-000000000702","role":"authenticated"}';
select is(public.can_author_private_nutrition_content(),false,
  'role change away from coach immediately removes test-only authoring');
select throws_ok($$select public.create_private_nutrition_meal_plan('Role changed',1,false)$$,
  '42501','Private Nutritionist draft access required','role-changed grantee cannot create Plans');
reset role;
update public.profiles set role='coach' where id='c5200000-0000-4000-8000-000000000702';

select throws_ok($$update private.nutrition_test_authoring_events set note='tampered'
  where target_user_id='c5200000-0000-4000-8000-000000000702'$$,
  '42501','Nutrition test authoring events are append-only','operator cannot rewrite grant audit events');
select lives_ok($$delete from auth.users where id='c5200000-0000-4000-8000-000000000704'$$,
  'deleting a grant actor account does not block an existing grant or its audit');
select is((select count(*)::integer from private.nutrition_test_authoring_events
  where target_user_id='c5200000-0000-4000-8000-000000000702'
    and actor_id='c5200000-0000-4000-8000-000000000704' and action='granted'),1,
  'grant audit preserves explicit actor identity after that actor account is deleted');
select is((select granted_by::text from private.nutrition_test_authoring_grants
  where user_id='c5200000-0000-4000-8000-000000000702'),
  'c5200000-0000-4000-8000-000000000704',
  'grant row does not block Admin actor deletion');
select lives_ok($$select private.revoke_nutrition_test_authoring(
  'c5200000-0000-4000-8000-000000000702','c5200000-0000-4000-8000-000000000705','Demo authoring test complete.')$$,
  'second current Admin can revoke the scoped test grant with a reason');
select is((select status from private.nutrition_test_authoring_grants
  where user_id='c5200000-0000-4000-8000-000000000702'),'revoked',
  'revocation status is stored separately from professional capability status');
select is((select count(*)::integer from private.nutrition_test_authoring_events
  where target_user_id='c5200000-0000-4000-8000-000000000702'),2,
  'append-only audit retains distinct grant and revoke events');
set local role authenticated;
set local request.jwt.claims = '{"sub":"c5200000-0000-4000-8000-000000000702","role":"authenticated"}';
select is(public.can_author_private_nutrition_content(),false,
  'revoked test grant immediately denies further private authoring');
select throws_ok($$insert into public.nutrition_foods
  (owner_id,name,basis_kind,basis_amount,basis_unit,nutrients)
  values ('c5200000-0000-4000-8000-000000000702','Revoked denied','per_100g',100,'g','{}')$$,
  '42501',null,'revoked grantee cannot insert Food');
reset role;
select lives_ok($$delete from auth.users where id='c5200000-0000-4000-8000-000000000702'$$,
  'target account deletion cascades its grant without blocking on audit rows');
select is((select count(*)::integer from private.nutrition_test_authoring_grants
  where user_id='c5200000-0000-4000-8000-000000000702'),0,
  'deleted target leaves no active grant row');
select is((select count(*)::integer from private.nutrition_test_authoring_events
  where target_user_id='c5200000-0000-4000-8000-000000000702'),2,
  'grant and revoke audit remain after target account deletion');

select * from finish();
rollback;
