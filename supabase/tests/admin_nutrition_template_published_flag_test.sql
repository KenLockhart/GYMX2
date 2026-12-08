-- The Admin detail read says whether a version was published by its author (20261215040000).
begin;
set local search_path = public, extensions;
grant usage on schema extensions to authenticated;
select plan(9);

-- Author (verified), pending author, admin, two linked members, one unlinked member.
insert into auth.users(id, email, raw_user_meta_data) values
  ('7c100000-0000-4000-8000-000000000001', 'flag-author@example.test', '{"display_name":"Publish Author"}'),
  ('7c100000-0000-4000-8000-000000000002', 'flag-pending@example.test', '{"display_name":"Pending Author"}'),
  ('7c100000-0000-4000-8000-000000000003', 'flag-admin@example.test', '{"display_name":"Publish Admin"}'),
  ('7c100000-0000-4000-8000-000000000004', 'flag-member-one@example.test', '{"display_name":"Member One"}'),
  ('7c100000-0000-4000-8000-000000000005', 'flag-member-two@example.test', '{"display_name":"Member Two"}'),
  ('7c100000-0000-4000-8000-000000000006', 'flag-unlinked@example.test', '{"display_name":"Unlinked"}');
update public.profiles set role = 'coach'
where id in ('7c100000-0000-4000-8000-000000000001', '7c100000-0000-4000-8000-000000000002');
update public.profiles set role = 'admin' where id = '7c100000-0000-4000-8000-000000000003';
insert into public.coach_credentials(
  id, coach_id, kind, organization, title, status, expires_on,
  professional_classification, jurisdiction_country, jurisdiction_region, authorization_revision
) values
  ('7c200000-0000-4000-8000-000000000001', '7c100000-0000-4000-8000-000000000001',
   'education', 'Synthetic University', 'Nutrition degree', 'verified', null, 'nutritionist', 'US', 'NY', 1);
insert into public.coach_professional_capabilities(
  coach_id, capability, classification, status, jurisdiction_country, jurisdiction_region,
  credential_id, credential_revision, source, reviewed_at
) values
  ('7c100000-0000-4000-8000-000000000001', 'nutrition_education', 'nutritionist', 'approved', 'US', 'NY',
   '7c200000-0000-4000-8000-000000000001', 1, 'nutrition_application', now()),
  ('7c100000-0000-4000-8000-000000000002', 'nutrition_education', 'nutritionist', 'requested', 'US', 'NY',
   null, null, 'nutrition_application', null);
insert into public.coach_profiles_public(coach_id, data) values
  ('7c100000-0000-4000-8000-000000000001', '{"bio":"General nutrition education."}');
insert into public.coach_members(coach_id, member_id) values
  ('7c100000-0000-4000-8000-000000000001', '7c100000-0000-4000-8000-000000000004'),
  ('7c100000-0000-4000-8000-000000000001', '7c100000-0000-4000-8000-000000000005'),
  ('7c100000-0000-4000-8000-000000000002', '7c100000-0000-4000-8000-000000000006');
insert into public.platform_test_entitlements(member_id, tier, grant_reason, granted_by) values
  ('7c100000-0000-4000-8000-000000000004', 'regular', 'Synthetic publish test', '7c100000-0000-4000-8000-000000000003'),
  ('7c100000-0000-4000-8000-000000000005', 'regular', 'Synthetic publish test', '7c100000-0000-4000-8000-000000000003'),
  ('7c100000-0000-4000-8000-000000000006', 'regular', 'Synthetic publish test', '7c100000-0000-4000-8000-000000000003');
insert into public.nutrition_foods(
  id, owner_id, name, brand, basis_kind, basis_amount, basis_unit, nutrients, allergen_statement
) values (
  '7c300000-0000-4000-8000-000000000001', '7c100000-0000-4000-8000-000000000001',
  'Rolled oats', 'Example Mill', 'per_100g', 100, 'g', '{"energy_kcal":380,"protein_g":13}', 'May contain wheat'
);

-- The verified author publishes one plan alone and sends one to Admin review.
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"7c100000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.recipe', public.save_private_nutrition_recipe(
  null, 'Simple oats', 'A general breakfast example.', 'Combine oats and water.', 1, 5, null,
  array['vegetarian'], 'Contains oats.',
  jsonb_build_array(jsonb_build_object('food_id','7c300000-0000-4000-8000-000000000001','amount',50,'unit','g')),
  false
)::text, true);
select set_config('test.plan_a', public.create_private_nutrition_meal_plan('Author published plan', 1, true)::text, true);
select set_config('test.plan_b', public.create_private_nutrition_meal_plan('Admin reviewed plan', 1, true)::text, true);
select * from public.add_private_nutrition_plan_meal(current_setting('test.plan_a')::uuid, current_setting('test.recipe')::uuid,
  (select revision from public.nutrition_meal_plans where id = current_setting('test.plan_a')::uuid), 1, 'breakfast', 1);
select * from public.add_private_nutrition_plan_meal(current_setting('test.plan_b')::uuid, current_setting('test.recipe')::uuid,
  (select revision from public.nutrition_meal_plans where id = current_setting('test.plan_b')::uuid), 1, 'breakfast', 1);
select set_config('test.version_a', public.publish_nutrition_plan_template(current_setting('test.plan_a')::uuid,
  (select revision from public.nutrition_meal_plans where id = current_setting('test.plan_a')::uuid), true)::text, true);
select set_config('test.version_b', public.submit_nutrition_plan_template_for_review(current_setting('test.plan_b')::uuid,
  (select revision from public.nutrition_meal_plans where id = current_setting('test.plan_b')::uuid))::text, true);

-- 1-2: while waiting, the submitted version is not an author publication.
set local request.jwt.claims = '{"sub":"7c100000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select review_status from public.read_admin_nutrition_plan_template_version(current_setting('test.version_b')::uuid)),
  'submitted', 'the Admin reads the submitted version');
select is((select published_by_author from public.read_admin_nutrition_plan_template_version(current_setting('test.version_b')::uuid)),
  false, 'a submitted version is not marked as published by its author');

-- 3-4: the author's publication is approved and flagged.
select is((select review_status from public.read_admin_nutrition_plan_template_version(current_setting('test.version_a')::uuid)),
  'approved', 'an author publication reads as approved');
select is((select published_by_author from public.read_admin_nutrition_plan_template_version(current_setting('test.version_a')::uuid)),
  true, 'an author publication is marked as published by its author');

-- 5-6: an Admin approval is not an author publication.
select lives_ok(format($$select public.review_nutrition_plan_template_version(%L, true, true, '')$$,
  current_setting('test.version_b')), 'the Admin approves the submitted version');
select is((select published_by_author from public.read_admin_nutrition_plan_template_version(current_setting('test.version_b')::uuid)),
  false, 'an Admin approval is not marked as published by its author');

-- 7-9: who can read it is unchanged.
set local request.jwt.claims = '{"sub":"7c100000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(format($$select * from public.read_admin_nutrition_plan_template_version(%L)$$,
  current_setting('test.version_a')), '42501', null, 'the author cannot use the Admin read');
reset role;
select ok(not has_function_privilege('anon', 'public.read_admin_nutrition_plan_template_version(uuid)', 'execute'),
  'signed-out visitors cannot call the Admin read');
select ok(has_function_privilege('authenticated', 'public.read_admin_nutrition_plan_template_version(uuid)', 'execute'),
  'signed-in callers can call it, and the function checks for an Admin');

select * from finish();
rollback;
