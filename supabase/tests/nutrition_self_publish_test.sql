begin;
set local search_path = public, extensions;
grant usage on schema extensions to authenticated;
select plan(38);

-- Author (verified), pending author, admin, two linked members, one unlinked member.
insert into auth.users(id, email, raw_user_meta_data) values
  ('7b100000-0000-4000-8000-000000000001', 'publish-author@example.test', '{"display_name":"Publish Author"}'),
  ('7b100000-0000-4000-8000-000000000002', 'publish-pending@example.test', '{"display_name":"Pending Author"}'),
  ('7b100000-0000-4000-8000-000000000003', 'publish-admin@example.test', '{"display_name":"Publish Admin"}'),
  ('7b100000-0000-4000-8000-000000000004', 'publish-member-one@example.test', '{"display_name":"Member One"}'),
  ('7b100000-0000-4000-8000-000000000005', 'publish-member-two@example.test', '{"display_name":"Member Two"}'),
  ('7b100000-0000-4000-8000-000000000006', 'publish-unlinked@example.test', '{"display_name":"Unlinked"}');
update public.profiles set role = 'coach'
where id in ('7b100000-0000-4000-8000-000000000001', '7b100000-0000-4000-8000-000000000002');
update public.profiles set role = 'admin' where id = '7b100000-0000-4000-8000-000000000003';
insert into public.coach_credentials(
  id, coach_id, kind, organization, title, status, expires_on,
  professional_classification, jurisdiction_country, jurisdiction_region, authorization_revision
) values
  ('7b200000-0000-4000-8000-000000000001', '7b100000-0000-4000-8000-000000000001',
   'education', 'Synthetic University', 'Nutrition degree', 'verified', null, 'nutritionist', 'US', 'NY', 1);
insert into public.coach_professional_capabilities(
  coach_id, capability, classification, status, jurisdiction_country, jurisdiction_region,
  credential_id, credential_revision, source, reviewed_at
) values
  ('7b100000-0000-4000-8000-000000000001', 'nutrition_education', 'nutritionist', 'approved', 'US', 'NY',
   '7b200000-0000-4000-8000-000000000001', 1, 'nutrition_application', now()),
  ('7b100000-0000-4000-8000-000000000002', 'nutrition_education', 'nutritionist', 'requested', 'US', 'NY',
   null, null, 'nutrition_application', null);
insert into public.coach_profiles_public(coach_id, data) values
  ('7b100000-0000-4000-8000-000000000001', '{"bio":"General nutrition education."}');
insert into public.coach_members(coach_id, member_id) values
  ('7b100000-0000-4000-8000-000000000001', '7b100000-0000-4000-8000-000000000004'),
  ('7b100000-0000-4000-8000-000000000001', '7b100000-0000-4000-8000-000000000005'),
  ('7b100000-0000-4000-8000-000000000002', '7b100000-0000-4000-8000-000000000006');
insert into public.platform_test_entitlements(member_id, tier, grant_reason, granted_by) values
  ('7b100000-0000-4000-8000-000000000004', 'regular', 'Synthetic publish test', '7b100000-0000-4000-8000-000000000003'),
  ('7b100000-0000-4000-8000-000000000005', 'regular', 'Synthetic publish test', '7b100000-0000-4000-8000-000000000003'),
  ('7b100000-0000-4000-8000-000000000006', 'regular', 'Synthetic publish test', '7b100000-0000-4000-8000-000000000003');
insert into public.nutrition_foods(
  id, owner_id, name, brand, basis_kind, basis_amount, basis_unit, nutrients, allergen_statement
) values (
  '7b300000-0000-4000-8000-000000000001', '7b100000-0000-4000-8000-000000000001',
  'Rolled oats', 'Example Mill', 'per_100g', 100, 'g', '{"energy_kcal":380,"protein_g":13}', 'May contain wheat'
);

-- The verified author builds three one-day templates.
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"7b100000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.recipe', public.save_private_nutrition_recipe(
  null, 'Simple oats', 'A general breakfast example.', 'Combine oats and water.', 1, 5, null,
  array['vegetarian'], 'Contains oats.',
  jsonb_build_array(jsonb_build_object('food_id','7b300000-0000-4000-8000-000000000001','amount',50,'unit','g')),
  false
)::text, true);
select set_config('test.plan_a', public.create_private_nutrition_meal_plan('Published breakfast plan', 1, true)::text, true);
select set_config('test.plan_b', public.create_private_nutrition_meal_plan('Reviewed breakfast plan', 1, true)::text, true);
select set_config('test.plan_c', public.create_private_nutrition_meal_plan('Rejected breakfast plan', 1, true)::text, true);
select * from public.add_private_nutrition_plan_meal(current_setting('test.plan_a')::uuid, current_setting('test.recipe')::uuid,
  (select revision from public.nutrition_meal_plans where id = current_setting('test.plan_a')::uuid), 1, 'breakfast', 1);
select * from public.add_private_nutrition_plan_meal(current_setting('test.plan_b')::uuid, current_setting('test.recipe')::uuid,
  (select revision from public.nutrition_meal_plans where id = current_setting('test.plan_b')::uuid), 1, 'breakfast', 1);
select * from public.add_private_nutrition_plan_meal(current_setting('test.plan_c')::uuid, current_setting('test.recipe')::uuid,
  (select revision from public.nutrition_meal_plans where id = current_setting('test.plan_c')::uuid), 1, 'breakfast', 1);
select set_config('test.rev_a', (select revision::text from public.nutrition_meal_plans where id = current_setting('test.plan_a')::uuid), true);

-- 1-3: the author must confirm general education.
select throws_ok(format($$select public.publish_nutrition_plan_template(%L, %s, false)$$,
  current_setting('test.plan_a'), current_setting('test.rev_a')), '22023',
  'Confirm this plan is general nutrition education before publishing',
  'publishing needs the general-education confirmation');
select throws_ok(format($$select public.publish_nutrition_plan_template(%L, %s, null)$$,
  current_setting('test.plan_a'), current_setting('test.rev_a')), '22023', null,
  'a missing confirmation is refused');
reset role;
select is((select count(*)::integer from public.nutrition_plan_template_versions
  where source_plan_id = current_setting('test.plan_a')::uuid), 0,
  'a refused publication saves no version');
set local role authenticated;
set local request.jwt.claims = '{"sub":"7b100000-0000-4000-8000-000000000001","role":"authenticated"}';

-- 4-9: the author publishes alone.
select set_config('test.version_a', public.publish_nutrition_plan_template(
  current_setting('test.plan_a')::uuid, current_setting('test.rev_a')::integer, true)::text, true);
select is((select review_status from public.read_my_nutrition_template_version(current_setting('test.version_a')::uuid)),
  'approved', 'the published version is ready to assign without Admin review');
select ok((select can_assign from public.read_my_nutrition_template_version(current_setting('test.version_a')::uuid)),
  'the author can assign it straight away');
select is(public.publish_nutrition_plan_template(
  current_setting('test.plan_a')::uuid, current_setting('test.rev_a')::integer, true)::text,
  current_setting('test.version_a'), 'publishing the same revision again returns the same version');
select throws_ok(format($$select public.publish_nutrition_plan_template(%L, 1, true)$$, current_setting('test.plan_a')),
  '40001', null, 'a stale revision cannot be published');
select throws_ok(format($$update public.nutrition_plan_template_versions set snapshot = '{}'::jsonb where id = %L$$,
  current_setting('test.version_a')), '42501', null, 'the published snapshot stays frozen');
select throws_ok(format($$update public.nutrition_plan_template_versions set published_by_author = false where id = %L$$,
  current_setting('test.version_a')), '42501', null, 'the author cannot change the publication record directly');

reset role;
-- 10-13: what was recorded.
select ok((select published_by_author from public.nutrition_plan_template_versions
  where id = current_setting('test.version_a')::uuid), 'the version is marked as published by its author');
select is((select array_agg(action order by id) from public.nutrition_plan_template_review_events
  where version_id = current_setting('test.version_a')::uuid), array['submitted', 'published'],
  'the log records the submission and the publication, once');
select is((select actor_id from public.nutrition_plan_template_review_events
  where version_id = current_setting('test.version_a')::uuid and action = 'published'),
  '7b100000-0000-4000-8000-000000000001'::uuid, 'the publication is logged against the author');
select ok((select note like '%confirmed this is general nutrition education%' from public.nutrition_plan_template_review_events
  where version_id = current_setting('test.version_a')::uuid and action = 'published'),
  'the log records the author''s general-education confirmation');

-- 14-17: assignment still goes only to the author's own linked members.
set local role authenticated;
set local request.jwt.claims = '{"sub":"7b100000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(format($$select * from public.assign_nutrition_plan_template(%L,
  array['7b100000-0000-4000-8000-000000000006'::uuid], '7b400000-0000-4000-8000-000000000001')$$,
  current_setting('test.version_a')), '42501', null, 'an unlinked member cannot be sent a published plan');
select is((select count(*)::integer from public.assign_nutrition_plan_template(current_setting('test.version_a')::uuid,
  array['7b100000-0000-4000-8000-000000000004'::uuid, '7b100000-0000-4000-8000-000000000005'::uuid],
  '7b400000-0000-4000-8000-000000000002') where created), 2,
  'the author sends the published plan to all of their linked members at once');
set local request.jwt.claims = '{"sub":"7b100000-0000-4000-8000-000000000004","role":"authenticated"}';
select is((select count(*)::integer from public.list_my_nutrition_plan_assignments(0, 50)), 1,
  'a linked member sees the plan sent to them');
set local request.jwt.claims = '{"sub":"7b100000-0000-4000-8000-000000000006","role":"authenticated"}';
select is((select count(*)::integer from public.list_my_nutrition_plan_assignments(0, 50)), 0,
  'an unlinked member sees nothing');

-- 18-21: who cannot publish.
set local request.jwt.claims = '{"sub":"7b100000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok(format($$select public.publish_nutrition_plan_template(%L, %s, true)$$,
  current_setting('test.plan_a'), current_setting('test.rev_a')), '42501',
  'Current verified US nutrition education access required',
  'a Nutritionist still waiting for approval cannot publish');
set local request.jwt.claims = '{"sub":"7b100000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_ok(format($$select public.publish_nutrition_plan_template(%L, %s, true)$$,
  current_setting('test.plan_a'), current_setting('test.rev_a')), '42501', null,
  'a member cannot publish');
set local request.jwt.claims = '{"sub":"7b100000-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_ok(format($$select public.publish_nutrition_plan_template(%L, %s, true)$$,
  current_setting('test.plan_a'), current_setting('test.rev_a')), '42501', null,
  'an Admin cannot publish someone else''s plan');
reset role;
select ok(not has_function_privilege('anon', 'public.publish_nutrition_plan_template(uuid, integer, boolean)', 'execute'),
  'signed-out visitors cannot call publish');

-- 22-25: plans already waiting for review, and rejected ones.
set local role authenticated;
set local request.jwt.claims = '{"sub":"7b100000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.version_b', public.submit_nutrition_plan_template_for_review(current_setting('test.plan_b')::uuid,
  (select revision from public.nutrition_meal_plans where id = current_setting('test.plan_b')::uuid))::text, true);
select set_config('test.version_c', public.submit_nutrition_plan_template_for_review(current_setting('test.plan_c')::uuid,
  (select revision from public.nutrition_meal_plans where id = current_setting('test.plan_c')::uuid))::text, true);
select is((select review_status from public.read_my_nutrition_template_version(current_setting('test.version_b')::uuid)),
  'submitted', 'submitting for Admin review still works and waits for an Admin');
set local request.jwt.claims = '{"sub":"7b100000-0000-4000-8000-000000000003","role":"authenticated"}';
select lives_ok(format($$select public.review_nutrition_plan_template_version(%L, false, false, 'Not general education.')$$,
  current_setting('test.version_c')), 'an Admin can still reject a submitted version');
set local request.jwt.claims = '{"sub":"7b100000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(format($$select public.publish_nutrition_plan_template(%L, %s, true)$$,
  current_setting('test.plan_c'), (select revision from public.nutrition_meal_plans where id = current_setting('test.plan_c')::uuid)),
  '22023', 'An Admin rejected this revision. Edit the plan and publish the new revision',
  'the author cannot publish a revision an Admin rejected');
select is(public.publish_nutrition_plan_template(current_setting('test.plan_b')::uuid,
  (select revision from public.nutrition_meal_plans where id = current_setting('test.plan_b')::uuid), true)::text,
  current_setting('test.version_b'), 'the author can publish a revision that was waiting for review');

-- 26-31: Admins see publications and keep stop and recall.
set local request.jwt.claims = '{"sub":"7b100000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select array_agg(title order by title) from public.list_admin_nutrition_plan_template_reviews('published', 0, 50)),
  array['Published breakfast plan', 'Reviewed breakfast plan'], 'the Admin list of author publications shows both');
select is((select count(*)::integer from public.list_admin_nutrition_plan_template_reviews('approved', 0, 50)), 0,
  'the Admin-approved list leaves out author publications');
select is((select count(*)::integer from public.list_admin_nutrition_plan_template_reviews('submitted', 0, 50)), 0,
  'nothing published is left in the review queue');
select is((select snapshot->>'title' from public.read_admin_nutrition_plan_template_version(current_setting('test.version_a')::uuid)),
  'Published breakfast plan', 'an Admin can read a published plan');
select lives_ok(format($$select public.recall_nutrition_plan_template_version(%L, 'Synthetic safety recall.')$$,
  current_setting('test.version_a')), 'an Admin can recall a plan the author published');
select throws_ok(format($$select public.review_nutrition_plan_template_version(%L, false, false, 'Too late.')$$,
  current_setting('test.version_b')), 'P0001', null, 'a published version is not back in review');
set local request.jwt.claims = '{"sub":"7b100000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(format($$select * from public.assign_nutrition_plan_template(%L,
  array['7b100000-0000-4000-8000-000000000004'::uuid], '7b400000-0000-4000-8000-000000000003')$$,
  current_setting('test.version_a')), '42501', null, 'a recalled plan cannot be sent again');

-- 32-33: the outside-payment check still applies.
select lives_ok(format($$select public.update_private_nutrition_meal_plan(%L, %s, 'Pay me directly via venmo: coach', 1, true)$$,
  current_setting('test.plan_a'), (select revision from public.nutrition_meal_plans where id = current_setting('test.plan_a')::uuid)),
  'the author edits the source plan');
select throws_ok(format($$select public.publish_nutrition_plan_template(%L, %s, true)$$,
  current_setting('test.plan_a'), (select revision from public.nutrition_meal_plans where id = current_setting('test.plan_a')::uuid)),
  '22023', null, 'a plan asking members to pay outside GYMX2 cannot be published');

-- 34-37: the publication record can't be forged, even by the database owner.
reset role;
select throws_ok(format($$update public.nutrition_plan_template_versions set published_by_author = false where id = %L$$,
  current_setting('test.version_b')), '42501', null, 'a publication record cannot be removed');
select lives_ok($$insert into public.nutrition_plan_template_review_events(version_id, actor_id, action)
  select id, author_id, 'published' from public.nutrition_plan_template_versions limit 0$$,
  'the log accepts the published action');
select throws_ok($$insert into public.nutrition_plan_template_review_events(version_id, actor_id, action)
  select id, author_id, 'self_approved' from public.nutrition_plan_template_versions limit 1$$,
  '23514', null, 'the log refuses unknown actions');
select is((select count(*)::integer from public.nutrition_plan_template_versions
  where published_by_author and review_status <> 'approved'), 0,
  'every author publication is an approved version');

select * from finish();
rollback;
