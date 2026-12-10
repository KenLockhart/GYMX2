begin;
set local search_path = public, extensions;
grant usage on schema extensions to authenticated;
select no_plan();

-- Legacy author fixtures: create a valid, author-published version before self-service
-- activation so the same account exercises the Coach $40 gate and later $75 upgrade.
insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data) values
  ('8c100000-0000-4000-8000-000000000001', 'combined-upgrade-coach@example.test', now(), '{"display_name":"Upgrade Coach"}'),
  ('8c100000-0000-4000-8000-000000000002', 'combined-upgrade-unlicensed@example.test', now(), '{"display_name":"Unlicensed Coach"}'),
  ('8c100000-0000-4000-8000-000000000003', 'combined-upgrade-incomplete@example.test', now(), '{"display_name":"Incomplete Coach"}'),
  ('8c100000-0000-4000-8000-000000000004', 'combined-upgrade-pastdue@example.test', now(), '{"display_name":"Past Due Coach"}'),
  ('8c100000-0000-4000-8000-000000000005', 'combined-upgrade-nutritionist@example.test', now(), '{"display_name":"Nutritionist Coach"}'),
  ('8c100000-0000-4000-8000-000000000006', 'combined-upgrade-member-one@example.test', now(), '{"display_name":"Member One"}'),
  ('8c100000-0000-4000-8000-000000000007', 'combined-upgrade-member-two@example.test', now(), '{"display_name":"Member Two"}'),
  ('8c100000-0000-4000-8000-000000000008', 'combined-upgrade-member-three@example.test', now(), '{"display_name":"Member Three"}');

update public.profiles set role = 'coach'
where id in (
  '8c100000-0000-4000-8000-000000000001', '8c100000-0000-4000-8000-000000000002',
  '8c100000-0000-4000-8000-000000000003', '8c100000-0000-4000-8000-000000000004',
  '8c100000-0000-4000-8000-000000000005'
);

insert into public.coach_credentials (
  id, coach_id, kind, organization, title, professional_classification,
  jurisdiction_country, jurisdiction_region, status, authorization_revision, verified_at
) values
  ('8c200000-0000-4000-8000-000000000001', '8c100000-0000-4000-8000-000000000001',
   'education', 'Synthetic University', 'Verified Nutrition Degree', 'nutritionist', 'US', 'NY', 'verified', 1, now()),
  ('8c200000-0000-4000-8000-000000000005', '8c100000-0000-4000-8000-000000000005',
   'education', 'Synthetic University', 'Nutritionist Plan Degree', 'nutritionist', 'US', 'CA', 'verified', 1, now());

insert into public.coach_professional_capabilities (
  coach_id, capability, classification, status, jurisdiction_country, jurisdiction_region,
  credential_id, credential_revision, source, reviewed_at
) values
  ('8c100000-0000-4000-8000-000000000001', 'nutrition_education', 'nutritionist', 'approved', 'US', 'NY',
   '8c200000-0000-4000-8000-000000000001', 1, 'nutrition_application', now()),
  ('8c100000-0000-4000-8000-000000000002', 'nutrition_education', 'nutritionist', 'requested', 'US', 'NY',
   null, null, 'nutrition_application', null),
  ('8c100000-0000-4000-8000-000000000005', 'nutrition_education', 'nutritionist', 'approved', 'US', 'CA',
   '8c200000-0000-4000-8000-000000000005', 1, 'nutrition_application', now());

insert into public.coach_profiles_public(coach_id, data) values
  ('8c100000-0000-4000-8000-000000000001', '{"bio":"Combined membership test coach."}'),
  ('8c100000-0000-4000-8000-000000000002', '{"bio":"Unlicensed membership test coach."}'),
  ('8c100000-0000-4000-8000-000000000005', '{"bio":"Nutritionist plan grace test coach."}');
insert into public.coach_members(coach_id, member_id) values
  ('8c100000-0000-4000-8000-000000000001', '8c100000-0000-4000-8000-000000000006'),
  ('8c100000-0000-4000-8000-000000000001', '8c100000-0000-4000-8000-000000000007'),
  ('8c100000-0000-4000-8000-000000000001', '8c100000-0000-4000-8000-000000000008');

insert into public.nutrition_foods (
  id, owner_id, name, brand, basis_kind, basis_amount, basis_unit, nutrients, allergen_statement
) values (
  '8c300000-0000-4000-8000-000000000001', '8c100000-0000-4000-8000-000000000001',
  'Rolled oats', 'Example Mill', 'per_100g', 100, 'g', '{"energy_kcal":380,"protein_g":13}', 'May contain wheat'
);

-- A currently approved legacy professional can still publish before an activation row exists.
set local role authenticated;
set local request.jwt.claims = '{"sub":"8c100000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.recipe', public.save_private_nutrition_recipe(
  null, 'Simple oats', 'A general breakfast example.', 'Combine oats and water.', 1, 5, null,
  array['vegetarian'], 'Contains oats.',
  jsonb_build_array(jsonb_build_object('food_id','8c300000-0000-4000-8000-000000000001','amount',50,'unit','g')),
  false
)::text, true);
select set_config('test.plan', public.create_private_nutrition_meal_plan('Combined upgrade plan', 1, true)::text, true);
select * from public.add_private_nutrition_plan_meal(
  current_setting('test.plan')::uuid, current_setting('test.recipe')::uuid,
  (select revision from public.nutrition_meal_plans where id = current_setting('test.plan')::uuid),
  1, 'breakfast', 1
);
select set_config('test.version_legacy', public.publish_nutrition_plan_template(
  current_setting('test.plan')::uuid,
  (select revision from public.nutrition_meal_plans where id = current_setting('test.plan')::uuid), true
)::text, true);
reset role;

-- Self-service state begins on Coach. The other rows exercise membership-only, incomplete,
-- past-due and original Nutritionist-plan behavior without reproducing credential test matrices.
insert into public.coach_activations(coach_id, plan, onboarding_completed_at, activated_at) values
  ('8c100000-0000-4000-8000-000000000001', 'coach', now(), now()),
  ('8c100000-0000-4000-8000-000000000002', 'coach', now(), now()),
  ('8c100000-0000-4000-8000-000000000003', 'coach', now(), now()),
  ('8c100000-0000-4000-8000-000000000004', 'coach', now(), now()),
  ('8c100000-0000-4000-8000-000000000005', 'nutritionist', now(), now());
update public.coach_activations set membership_lapsed_at = now() - interval '29 days 23 hours'
where coach_id = '8c100000-0000-4000-8000-000000000005';

insert into public.platform_memberships (
  member_id, tier, stripe_subscription_id, stripe_customer_id, stripe_price_id, status, current_period_end
) values
  ('8c100000-0000-4000-8000-000000000001', 'coach', 'sub_upgrade_a', 'cus_upgrade_a', 'price_coach_40', 'active', now() + interval '30 days'),
  ('8c100000-0000-4000-8000-000000000002', 'coach_nutritionist', 'sub_upgrade_b', 'cus_upgrade_b', 'price_combined_75', 'active', now() + interval '30 days'),
  ('8c100000-0000-4000-8000-000000000003', 'coach_nutritionist', 'sub_upgrade_c', 'cus_upgrade_c', 'price_combined_75', 'incomplete', now() + interval '30 days'),
  ('8c100000-0000-4000-8000-000000000004', 'coach_nutritionist', 'sub_upgrade_d', 'cus_upgrade_d', 'price_combined_75', 'past_due', now() + interval '30 days');

select is((select plan from public.coach_activations where coach_id = '8c100000-0000-4000-8000-000000000001'),
  'coach', 'an active $40 Coach membership does not promote the Coach plan');
select is((select plan from public.coach_activations where coach_id = '8c100000-0000-4000-8000-000000000002'),
  'coach_nutritionist', 'a trusted active $75 combined membership promotes the Coach plan');
select is((select plan from public.coach_activations where coach_id = '8c100000-0000-4000-8000-000000000003'),
  'coach', 'an incomplete combined sync does not promote the Coach plan');
select is((select plan from public.coach_activations where coach_id = '8c100000-0000-4000-8000-000000000004'),
  'coach', 'a past-due combined sync does not promote the Coach plan');
select is((select role::text from public.profiles where id = '8c100000-0000-4000-8000-000000000002'),
  'coach', 'combined membership promotion does not change account role');
select is((select status from public.coach_professional_capabilities where coach_id = '8c100000-0000-4000-8000-000000000002'),
  'requested', 'combined membership alone does not approve a nutrition capability');

-- A's valid credential is not enough while the self-service account is still on $40.
set local role authenticated;
set local request.jwt.claims = '{"sub":"8c100000-0000-4000-8000-000000000006","role":"authenticated"}';
select is((select count(*)::integer from public.list_nutrition_education_profiles()
  where coach_id = '8c100000-0000-4000-8000-000000000001'), 0,
  'the directory hides an approved Nutritionist capability on a $40 Coach plan');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"8c100000-0000-4000-8000-000000000001","role":"authenticated"}';
select ok(public.can_manage_private_nutrition_drafts(),
  'the Coach can still manage private nutrition drafts on the $40 plan');
select throws_ok(format($$update public.coach_activations set plan = 'coach_nutritionist' where coach_id = %L$$,
  auth.uid()), '42501', null, 'a Coach cannot change the registered plan directly');
select throws_ok($$insert into public.platform_memberships(
  member_id, tier, stripe_subscription_id, stripe_customer_id, stripe_price_id, status, current_period_end
) values (auth.uid(), 'coach_nutritionist', 'sub_user_forged', 'cus_user_forged', 'price_combined_75', 'active', now() + interval '30 days')$$,
  '42501', null, 'a Coach cannot write trusted membership sync rows');
select ok(not has_function_privilege('authenticated', 'private.promote_current_combined_coach_plan()', 'EXECUTE'),
  'a Coach cannot call the internal promotion trigger');
select lives_ok(format($$select public.update_private_nutrition_meal_plan(%L, %s, 'Private $40 draft', 1, true)$$,
  current_setting('test.plan'), (select revision from public.nutrition_meal_plans where id = current_setting('test.plan')::uuid)),
  'private draft editing remains available on the $40 plan');
select set_config('test.rev40', (select revision::text from public.nutrition_meal_plans
  where id = current_setting('test.plan')::uuid), true);
select throws_ok(format($$select public.publish_nutrition_plan_template(%L, %s, true)$$,
  current_setting('test.plan'), current_setting('test.rev40')), '42501',
  'Current verified US nutrition education access required',
  'direct publication is denied while the Coach has only the $40 membership');
select throws_ok(format($$select * from public.assign_nutrition_plan_template(%L,
  array['8c100000-0000-4000-8000-000000000006'::uuid], '8c400000-0000-4000-8000-000000000001')$$,
  current_setting('test.version_legacy')), '42501',
  'Current verified US nutrition education access required',
  'direct new assignment is denied while the Coach has only the $40 membership');
select is((select review_status from public.read_my_nutrition_template_version(current_setting('test.version_legacy')::uuid)),
  'approved', 'the unpaid Coach can still read their own previously approved version');
reset role;

-- Updating the trusted active membership to $75 promotes the plan; it grants no credential.
update public.platform_memberships set tier = 'coach_nutritionist', stripe_price_id = 'price_combined_75'
where member_id = '8c100000-0000-4000-8000-000000000001';
select is((select plan from public.coach_activations where coach_id = '8c100000-0000-4000-8000-000000000001'),
  'coach_nutritionist', 'a trusted active $75 upgrade promotes the existing Coach plan');
select is((select status from public.coach_professional_capabilities where coach_id = '8c100000-0000-4000-8000-000000000001'),
  'approved', 'membership promotion preserves the existing approved credential capability');
set local role authenticated;
set local request.jwt.claims = '{"sub":"8c100000-0000-4000-8000-000000000006","role":"authenticated"}';
select is((select count(*)::integer from public.list_nutrition_education_profiles()
  where coach_id = '8c100000-0000-4000-8000-000000000001'), 1,
  'the approved Coach capability appears after current combined membership promotion');
select is((select count(*)::integer from public.list_nutrition_education_profiles()
  where coach_id = '8c100000-0000-4000-8000-000000000002'), 0,
  'combined membership without a verified approved credential stays out of the directory');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"8c100000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.version75', public.publish_nutrition_plan_template(
  current_setting('test.plan')::uuid, current_setting('test.rev40')::integer, true
)::text, true);
select is((select review_status from public.read_my_nutrition_template_version(current_setting('test.version75')::uuid)),
  'approved', 'direct publication succeeds after the trusted $75 upgrade');
select is((select count(*)::integer from public.assign_nutrition_plan_template(current_setting('test.version75')::uuid,
  array['8c100000-0000-4000-8000-000000000006'::uuid], '8c400000-0000-4000-8000-000000000002') where created), 1,
  'direct new assignment succeeds after the trusted $75 upgrade');
reset role;

-- Current lower-tier payment after upgrade preserves the combined-plan lapse and its original grace.
update public.platform_memberships set tier = 'coach', stripe_price_id = 'price_coach_40'
where member_id = '8c100000-0000-4000-8000-000000000001';
update public.coach_activations set membership_lapsed_at = now() - interval '29 days 23 hours'
where coach_id = '8c100000-0000-4000-8000-000000000001';
set local role authenticated;
set local request.jwt.claims = '{"sub":"8c100000-0000-4000-8000-000000000006","role":"authenticated"}';
select is((select count(*)::integer from public.list_nutrition_education_profiles()
  where coach_id = '8c100000-0000-4000-8000-000000000001'), 1,
  'the combined plan remains effective at 29 days 23 hours into its 30-day grace');
select is((select count(*)::integer from public.list_nutrition_education_profiles()
  where coach_id = '8c100000-0000-4000-8000-000000000005'), 1,
  'the original Nutritionist plan keeps its existing 30-day grace');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"8c100000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok(format($$select public.update_private_nutrition_meal_plan(%L, %s, 'Combined plan during grace', 1, true)$$,
  current_setting('test.plan'), (select revision from public.nutrition_meal_plans where id = current_setting('test.plan')::uuid)),
  'private draft editing remains available during combined-plan grace');
select set_config('test.rev_grace', (select revision::text from public.nutrition_meal_plans
  where id = current_setting('test.plan')::uuid), true);
select set_config('test.version_grace', public.publish_nutrition_plan_template(
  current_setting('test.plan')::uuid, current_setting('test.rev_grace')::integer, true
)::text, true);
select is((select count(*)::integer from public.assign_nutrition_plan_template(current_setting('test.version_grace')::uuid,
  array['8c100000-0000-4000-8000-000000000007'::uuid], '8c400000-0000-4000-8000-000000000003') where created), 1,
  'new publication and assignment remain available at 29 days 23 hours');
reset role;

update public.coach_activations set membership_lapsed_at = now() - interval '31 days'
where coach_id = '8c100000-0000-4000-8000-000000000001';
update public.coach_activations set membership_lapsed_at = now() - interval '31 days'
where coach_id = '8c100000-0000-4000-8000-000000000005';
select set_config('test.lapse_day31', (select membership_lapsed_at::text from public.coach_activations
  where coach_id = '8c100000-0000-4000-8000-000000000001'), true);
update public.platform_memberships set current_period_end = now() + interval '90 days'
where member_id = '8c100000-0000-4000-8000-000000000001';
select is((select membership_lapsed_at::text from public.coach_activations
  where coach_id = '8c100000-0000-4000-8000-000000000001'), current_setting('test.lapse_day31'),
  'an active lower-tier $40 payment does not clear the combined-plan lapse');
set local role authenticated;
set local request.jwt.claims = '{"sub":"8c100000-0000-4000-8000-000000000006","role":"authenticated"}';
select is((select count(*)::integer from public.list_nutrition_education_profiles()
  where coach_id = '8c100000-0000-4000-8000-000000000001'), 0,
  'the combined Coach is hidden from nutrition discovery on day 31');
select is((select count(*)::integer from public.list_nutrition_education_profiles()
  where coach_id = '8c100000-0000-4000-8000-000000000005'), 0,
  'the original Nutritionist plan remains hidden after day 30');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"8c100000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok(format($$select public.update_private_nutrition_meal_plan(%L, %s, 'Private day 31 draft', 1, true)$$,
  current_setting('test.plan'), (select revision from public.nutrition_meal_plans where id = current_setting('test.plan')::uuid)),
  'private draft editing remains available after day 30');
select is((select count(*)::integer from public.read_my_nutrition_template_version(current_setting('test.version_grace')::uuid)), 1,
  'the author keeps reading their own approved version after day 30');
select set_config('test.rev_day31', (select revision::text from public.nutrition_meal_plans
  where id = current_setting('test.plan')::uuid), true);
select throws_ok(format($$select public.publish_nutrition_plan_template(%L, %s, true)$$,
  current_setting('test.plan'), current_setting('test.rev_day31')), '42501',
  'Current verified US nutrition education access required',
  'direct publication is denied on day 31');
select throws_ok(format($$select * from public.assign_nutrition_plan_template(%L,
  array['8c100000-0000-4000-8000-000000000008'::uuid], '8c400000-0000-4000-8000-000000000004')$$,
  current_setting('test.version_grace')), '42501',
  'Current verified US nutrition education access required',
  'direct new assignment is denied on day 31');
reset role;

-- Membership sync alone does not approve an unlicensed account or grant a role.
set local role authenticated;
set local request.jwt.claims = '{"sub":"8c100000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok(format($$select public.publish_nutrition_plan_template(%L, %s, true)$$,
  current_setting('test.plan'), current_setting('test.rev_day31')), '42501',
  'Current verified US nutrition education access required',
  'a paid combined member without an approved credential cannot publish');
select throws_ok(format($$select public.review_nutrition_education_capability(%L, null, true, 'Self approval')$$,
  (select id from public.coach_professional_capabilities where coach_id = auth.uid())),
  '42501', 'Admin access required', 'combined membership does not permit self-approval');
select is((select status from public.coach_professional_capabilities where coach_id = auth.uid()),
  'requested', 'the unlicensed capability remains pending after membership promotion');
reset role;

select * from finish();
rollback;
