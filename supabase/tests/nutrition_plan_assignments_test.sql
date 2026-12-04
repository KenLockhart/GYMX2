begin;
set local search_path = public, extensions;
grant usage on schema extensions to authenticated;
select no_plan();

insert into auth.users(id, email, raw_user_meta_data) values
  ('7a100000-0000-4000-8000-000000000001', 'template-author@example.test', '{"display_name":"Template Author"}'),
  ('7a100000-0000-4000-8000-000000000002', 'template-hybrid@example.test', '{"display_name":"Hybrid Author"}'),
  ('7a100000-0000-4000-8000-000000000003', 'template-admin@example.test', '{"display_name":"Review Admin"}'),
  ('7a100000-0000-4000-8000-000000000004', 'template-member-one@example.test', '{"display_name":"Member One"}'),
  ('7a100000-0000-4000-8000-000000000005', 'template-member-two@example.test', '{"display_name":"Member Two"}'),
  ('7a100000-0000-4000-8000-000000000006', 'template-member-three@example.test', '{"display_name":"Member Three"}'),
  ('7a100000-0000-4000-8000-000000000007', 'template-member-four@example.test', '{"display_name":"Member Four"}'),
  ('7a100000-0000-4000-8000-000000000008', 'template-unlinked@example.test', '{"display_name":"Unlinked Member"}'),
  ('7a100000-0000-4000-8000-000000000009', 'template-pending@example.test', '{"display_name":"Pending Author"}');
update public.profiles set role = 'coach'
where id in ('7a100000-0000-4000-8000-000000000001', '7a100000-0000-4000-8000-000000000002', '7a100000-0000-4000-8000-000000000009');
update public.profiles set role = 'admin' where id = '7a100000-0000-4000-8000-000000000003';
insert into public.coach_credentials(
  id, coach_id, kind, organization, title, status, expires_on,
  professional_classification, jurisdiction_country, jurisdiction_region, authorization_revision
) values
  ('7a200000-0000-4000-8000-000000000001', '7a100000-0000-4000-8000-000000000001',
   'education', 'Synthetic University', 'Nutrition degree', 'verified', null, 'nutritionist', 'US', 'NY', 1),
  ('7a200000-0000-4000-8000-000000000002', '7a100000-0000-4000-8000-000000000002',
   'education', 'Synthetic University', 'Nutrition degree', 'verified', null, 'nutritionist', 'US', 'CA', 2),
  ('7a200000-0000-4000-8000-000000000003', '7a100000-0000-4000-8000-000000000001',
   'education', 'Synthetic University', 'Second nutrition degree', 'verified', null, 'nutritionist', 'US', 'TX', 1);
insert into public.coach_professional_capabilities(
  coach_id, capability, classification, status, jurisdiction_country, jurisdiction_region,
  credential_id, credential_revision, source, reviewed_at
) values
  ('7a100000-0000-4000-8000-000000000001', 'nutrition_education', 'nutritionist', 'approved', 'US', 'NY', '7a200000-0000-4000-8000-000000000001', 1, 'nutrition_application', now()),
  ('7a100000-0000-4000-8000-000000000002', 'nutrition_education', 'nutritionist', 'approved', 'US', 'CA', '7a200000-0000-4000-8000-000000000002', 2, 'nutrition_application', now()),
  ('7a100000-0000-4000-8000-000000000001', 'nutrition_education', 'nutritionist', 'approved', 'US', 'TX', '7a200000-0000-4000-8000-000000000003', 1, 'nutrition_application', now()),
  ('7a100000-0000-4000-8000-000000000009', 'nutrition_education', 'nutritionist', 'requested', 'US', 'NY', null, null, 'nutrition_application', null);
insert into public.coach_profiles_public(coach_id, data) values
  ('7a100000-0000-4000-8000-000000000001', '{"bio":"General fitness education."}');
insert into public.coach_members(coach_id, member_id) values
  ('7a100000-0000-4000-8000-000000000001', '7a100000-0000-4000-8000-000000000004'),
  ('7a100000-0000-4000-8000-000000000001', '7a100000-0000-4000-8000-000000000005'),
  ('7a100000-0000-4000-8000-000000000001', '7a100000-0000-4000-8000-000000000007'),
  ('7a100000-0000-4000-8000-000000000002', '7a100000-0000-4000-8000-000000000006');
insert into public.platform_test_entitlements(member_id, tier, grant_reason, granted_by) values
  ('7a100000-0000-4000-8000-000000000004', 'regular', 'Synthetic assignment access test', '7a100000-0000-4000-8000-000000000003'),
  ('7a100000-0000-4000-8000-000000000005', 'regular', 'Synthetic assignment access test', '7a100000-0000-4000-8000-000000000003'),
  ('7a100000-0000-4000-8000-000000000006', 'regular', 'Synthetic assignment access test', '7a100000-0000-4000-8000-000000000003');
insert into public.nutrition_foods(
  id, owner_id, name, brand, basis_kind, basis_amount, basis_unit, nutrients, allergen_statement
) values (
  '7a300000-0000-4000-8000-000000000001', '7a100000-0000-4000-8000-000000000001',
  'Rolled oats', 'Example Mill', 'per_100g', 100, 'g', '{"energy_kcal":null,"protein_g":13}', 'May contain wheat'
);

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.recipe_id', public.save_private_nutrition_recipe(
  null, 'Simple oats', 'A general breakfast example.', 'Combine oats and milk.', 1, 5, null,
  array['vegetarian'], 'Contains oats.',
  jsonb_build_array(jsonb_build_object('food_id','7a300000-0000-4000-8000-000000000001','amount',50,'unit','g')),
  false
)::text, true);
select set_config('test.plan_a', public.create_private_nutrition_meal_plan('General breakfast plan', 1, true)::text, true);
select set_config('test.meal_revision_a', (select revision::text from public.nutrition_meal_plans where id = current_setting('test.plan_a')::uuid), true);
select lives_ok($$select * from public.add_private_nutrition_plan_meal(
  current_setting('test.plan_a')::uuid, current_setting('test.recipe_id')::uuid,
  current_setting('test.meal_revision_a')::integer, 1, 'breakfast', 1)$$,
  'approved nutrition professional builds the private template source');
select set_config('test.plan_revision_a', (select revision::text from public.nutrition_meal_plans where id = current_setting('test.plan_a')::uuid), true);
select set_config('test.version_a', public.submit_nutrition_plan_template_for_review(
  current_setting('test.plan_a')::uuid, current_setting('test.plan_revision_a')::integer
)::text, true);
select is((select review_status from public.read_my_nutrition_template_version(current_setting('test.version_a')::uuid)),
  'submitted', 'submission stores one pending immutable version');
select is(public.submit_nutrition_plan_template_for_review(
  current_setting('test.plan_a')::uuid, current_setting('test.plan_revision_a')::integer
)::text, current_setting('test.version_a'), 'repeating the same plan revision returns the original version');
select throws_ok($$select public.submit_nutrition_plan_template_for_review(
  current_setting('test.plan_a')::uuid, 1)$$, '40001', null,
  'stale source revision cannot be submitted');
select ok(not ((select snapshot from public.read_my_nutrition_template_version(current_setting('test.version_a')::uuid))
  ? 'source_plan_id'), 'frozen content does not contain the source plan id');
select ok((select (snapshot->'days'->0->'meals'->0) ? 'recipe_id' = false
  from public.read_my_nutrition_template_version(current_setting('test.version_a')::uuid)),
  'frozen meal does not contain its private recipe id');
select ok((select (snapshot->'days'->0->'meals'->0->'ingredients'->0) ? 'source_food_id' = false
  from public.read_my_nutrition_template_version(current_setting('test.version_a')::uuid)),
  'frozen ingredient does not contain its private food id');
select is((select snapshot->'days'->0->'meals'->0->'ingredients'->0->'facts'->'nutrients'->>'energy_kcal'
  from public.read_my_nutrition_template_version(current_setting('test.version_a')::uuid)), null,
  'unknown nutrient facts remain unknown in the frozen version');
select throws_ok($$update public.nutrition_plan_template_versions set snapshot='{}'::jsonb
  where id=current_setting('test.version_a')::uuid$$, '42501', null,
  'authenticated author cannot rewrite the frozen snapshot directly');

reset role;
update public.nutrition_meal_plans set title = 'Edited private source', revision = revision + 1
where id = current_setting('test.plan_a')::uuid;
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*)::integer from public.list_admin_nutrition_plan_template_reviews('submitted',0,50)),
  1, 'admin review queue lists only the explicitly submitted version metadata');
select ok(not ((select to_jsonb(q) from public.list_admin_nutrition_plan_template_reviews('submitted',0,50) q limit 1) ? 'snapshot'),
  'admin queue pages metadata only and requires a separate detail read');
select is((select author_attribution from public.list_admin_nutrition_plan_template_reviews('submitted',0,50) limit 1),
  'Template Author', 'admin metadata identifies submitter only by the frozen display-name attribution');
select is((select assignment_stopped from public.list_admin_nutrition_plan_template_reviews('submitted',0,50) limit 1),
  false, 'admin metadata distinguishes an active submission');
select is((select snapshot->>'title' from public.read_admin_nutrition_plan_template_version(current_setting('test.version_a')::uuid)),
  'General breakfast plan', 'admin detail reads the exact frozen submission after source edits');
select ok(not ((select snapshot::text from public.read_admin_nutrition_plan_template_version(current_setting('test.version_a')::uuid))
  like '%source_food_id%'), 'review detail excludes private source ids');
select is((select author_attribution from public.read_admin_nutrition_plan_template_version(current_setting('test.version_a')::uuid)),
  'Template Author', 'admin detail retains the immutable submitter attribution');
select throws_ok($$select public.review_nutrition_plan_template_version(
  current_setting('test.version_a')::uuid, true, false, '')$$,
  '22023', 'Confirm general-education scope and provide any required review note',
  'approval requires explicit general-education confirmation');
select lives_ok($$select public.review_nutrition_plan_template_version(
  current_setting('test.version_a')::uuid, true, true, 'Reviewed as general education.')$$,
  'admin approves only the submitted frozen version');
select is((select review_status from public.read_admin_nutrition_plan_template_version(current_setting('test.version_a')::uuid)),
  'approved', 'approved version state is persisted');
select throws_ok($$update public.nutrition_plan_template_versions set snapshot='{}'::jsonb
  where id=current_setting('test.version_a')::uuid$$, '42501', null,
  'reviewed snapshot remains immutable');

reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::integer from public.list_linked_member_identities_for_assignment(0,100)),
  3, 'nutrition author receives only current linked member identities');
select throws_ok($$select * from public.list_linked_member_identities_for_assignment(0,101)$$,
  '22023', 'Invalid linked member page', 'recipient identity page has a bounded size');
select throws_ok($$select * from public.assign_nutrition_plan_template(
  current_setting('test.version_a')::uuid,
  array['7a100000-0000-4000-8000-000000000005'::uuid,'7a100000-0000-4000-8000-000000000008'::uuid],
  '7a400000-0000-4000-8000-000000000001')$$, '42501', 'Every recipient must remain linked to you',
  'one unrelated recipient rejects the entire atomic batch');
select is((select assignment_count::integer from public.list_my_nutrition_template_assignment_status(0,100)
  where version_id=current_setting('test.version_a')::uuid),
  0, 'failed batch wrote no partial assignments');
select throws_ok($$select * from public.assign_nutrition_plan_template(
  current_setting('test.version_a')::uuid,
  array['7a100000-0000-4000-8000-000000000004'::uuid,'7a100000-0000-4000-8000-000000000004'::uuid],
  '7a400000-0000-4000-8000-000000000002')$$, '22023', 'Choose each linked member only once',
  'duplicate recipients are rejected before writes');
select set_config('test.first_request', '7a400000-0000-4000-8000-000000000003', true);
select is((select count(*)::integer from public.assign_nutrition_plan_template(
  current_setting('test.version_a')::uuid,
  array['7a100000-0000-4000-8000-000000000005'::uuid,'7a100000-0000-4000-8000-000000000004'::uuid,'7a100000-0000-4000-8000-000000000007'::uuid],
  current_setting('test.first_request')::uuid)), 3, 'approved version is assigned atomically to three linked members');
select is((select count(*)::integer from public.assign_nutrition_plan_template(
  current_setting('test.version_a')::uuid,
  array['7a100000-0000-4000-8000-000000000007'::uuid,'7a100000-0000-4000-8000-000000000005'::uuid,'7a100000-0000-4000-8000-000000000004'::uuid],
  current_setting('test.first_request')::uuid) where created), 0,
  'same idempotency key and canonical recipient set safely replays without duplicates');
select throws_ok($$select * from public.assign_nutrition_plan_template(
  current_setting('test.version_a')::uuid,
  array['7a100000-0000-4000-8000-000000000004'::uuid],
  current_setting('test.first_request')::uuid)$$, '23505',
  'Assignment request key was already used for different recipients or content',
  'request key cannot be reused for a different recipient set');
select is((select count(*)::integer from public.assign_nutrition_plan_template(
  current_setting('test.version_a')::uuid,
  array['7a100000-0000-4000-8000-000000000004'::uuid],
  '7a400000-0000-4000-8000-000000000004') where not created), 1,
  'different request key cannot duplicate a version/member assignment');
select is((select assignment_count::integer from public.list_my_nutrition_template_assignment_status(0,100)
  where version_id=current_setting('test.version_a')::uuid),
  3, 'each source version/member pair remains unique');
select is((select count(*)::integer from public.list_my_nutrition_template_assignment_status(0,100)),
  1, 'author delivery status shows only the author own version');
select ok(not ((select to_jsonb(s) from public.list_my_nutrition_template_assignment_status(0,100) s limit 1)
  ? 'recipient_id'), 'author delivery status excludes recipient identity and activity');
select throws_ok($$select * from public.nutrition_plan_assignments$$, '42501', null,
  'recipients cannot query the private assignment table directly');

reset role;
delete from public.coach_members where coach_id='7a100000-0000-4000-8000-000000000001'
  and member_id='7a100000-0000-4000-8000-000000000005';
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$select * from public.assign_nutrition_plan_template(
  current_setting('test.version_a')::uuid,
  array['7a100000-0000-4000-8000-000000000005'::uuid],
  '7a400000-0000-4000-8000-000000000005')$$, '42501', 'Every recipient must remain linked to you',
  'unlinked member cannot receive a new assignment');
select is((select assignment_count::integer from public.list_my_nutrition_template_assignment_status(0,100)
  where version_id=current_setting('test.version_a')::uuid),
  3, 'unlinking does not revoke or duplicate an already delivered version');

reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000004","role":"authenticated"}';
select is((select access_state from public.read_my_nutrition_plan_assignment(
  (select assignment_id from public.list_my_nutrition_plan_assignments(0,100) limit 1))),
  'country_required', 'member sees assigned metadata but not body before self-reporting country');
select is((select snapshot from public.read_my_nutrition_plan_assignment(
  (select assignment_id from public.list_my_nutrition_plan_assignments(0,100) limit 1))),
  null::jsonb, 'country-required response contains no content');
select ok(not ((select to_jsonb(a) from public.list_my_nutrition_plan_assignments(0,100) a limit 1)
  ? 'snapshot'), 'recipient assignment list contains metadata only');
select is(public.set_my_nutrition_resource_country('unknown'), 'unknown',
  'member can store the explicit unknown response in the owner-only preference');
select is((select access_state from public.read_my_nutrition_plan_assignment(
  (select assignment_id from public.list_my_nutrition_plan_assignments(0,100) limit 1))),
  'country_unavailable', 'unknown country keeps plan body blocked');
select is(public.set_my_nutrition_resource_country('US'), 'US', 'owner may update their self-reported country selection');
select is((select access_state from public.read_my_nutrition_plan_assignment(
  (select assignment_id from public.list_my_nutrition_plan_assignments(0,100) limit 1))),
  'available', 'active member with US self-report can read the assigned content');
select set_config('test.member_snapshot', (select snapshot::text from public.read_my_nutrition_plan_assignment(
  (select assignment_id from public.list_my_nutrition_plan_assignments(0,100) limit 1))), true);
select is(current_setting('test.member_snapshot')::jsonb->>'title', 'General breakfast plan',
  'member receives the exact approved source revision after source edit');
select ok(current_setting('test.member_snapshot') !~ '(owner_id|source_plan_id|recipe_id|food_id)',
  'member snapshot contains no source or owner identifiers');
select throws_ok($$select * from public.nutrition_plan_assignments$$, '42501', null,
  'member cannot query other recipients or assignment internals');

reset role;
select set_config('test.assignment_member_four', (select id::text from public.nutrition_plan_assignments
  where version_id=current_setting('test.version_a')::uuid and recipient_id='7a100000-0000-4000-8000-000000000007'), true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000007","role":"authenticated"}';
select set_my_nutrition_resource_country('US');
select is((select access_state from public.read_my_nutrition_plan_assignment(
  current_setting('test.assignment_member_four')::uuid)),
  'membership_required', 'self-reported country does not bypass current platform membership');
select is((select snapshot from public.read_my_nutrition_plan_assignment(
  current_setting('test.assignment_member_four')::uuid)),
  null::jsonb, 'membership-required response contains no content');

reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000002","role":"authenticated"}';
select set_config('test.plan_b', public.create_private_nutrition_meal_plan('Review fixture', 1, true)::text, true);
select set_config('test.revision_b', (select revision::text from public.nutrition_meal_plans where id=current_setting('test.plan_b')::uuid), true);
select set_config('test.version_b', public.submit_nutrition_plan_template_for_review(
  current_setting('test.plan_b')::uuid, current_setting('test.revision_b')::integer)::text, true);
select throws_ok($$select public.assign_nutrition_plan_template(current_setting('test.version_b')::uuid,
  array['7a100000-0000-4000-8000-000000000006'::uuid], '7a400000-0000-4000-8000-000000000006')$$,
  '42501', 'This approved version is not currently available to assign', 'pending version cannot be assigned');
reset role;
update public.profiles set role='admin' where id='7a100000-0000-4000-8000-000000000002';
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$select public.review_nutrition_plan_template_version(
  current_setting('test.version_b')::uuid, true, true, 'self review')$$,
  '42501', 'Authors cannot approve their own template version', 'author promoted to admin cannot self-approve');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000003","role":"authenticated"}';
select lives_ok($$select public.review_nutrition_plan_template_version(
  current_setting('test.version_b')::uuid, true, true, 'General education review passed.')$$,
  'independent admin can approve another author submitted version');
reset role;
update public.profiles set role='coach' where id='7a100000-0000-4000-8000-000000000002';
insert into public.coach_members(coach_id, member_id)
  values ('7a100000-0000-4000-8000-000000000002','7a100000-0000-4000-8000-000000000006');
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*)::integer from public.assign_nutrition_plan_template(
  current_setting('test.version_b')::uuid, array['7a100000-0000-4000-8000-000000000006'::uuid],
  '7a400000-0000-4000-8000-000000000007')), 1, 'current approved author can assign an approved version');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000006","role":"authenticated"}';
select set_my_nutrition_resource_country('US');
select is((select author_attribution from public.read_my_nutrition_plan_assignment(
  (select assignment_id from public.list_my_nutrition_plan_assignments(0,100) limit 1))),
  'Your nutrition professional', 'unpublished professional profile uses neutral recipient attribution');
reset role;
update public.coach_credentials set expires_on='2020-01-01'
where id='7a200000-0000-4000-8000-000000000002';
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$select * from public.assign_nutrition_plan_template(
  current_setting('test.version_b')::uuid, array['7a100000-0000-4000-8000-000000000006'::uuid],
  '7a400000-0000-4000-8000-000000000008')$$,
  '42501', 'Current verified US nutrition education access required', 'expired credential blocks new assignments');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000006","role":"authenticated"}';
select is((select access_state from public.read_my_nutrition_plan_assignment(
  (select assignment_id from public.list_my_nutrition_plan_assignments(0,100) limit 1))),
  'available', 'author credential expiry does not revoke a prior member delivery');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok($$select public.stop_nutrition_plan_template_assignments(current_setting('test.version_b')::uuid)$$,
  'author can stop future assignments after professional expiry');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$select public.stop_nutrition_plan_template_assignments(current_setting('test.version_b')::uuid)$$,
  'P0002', 'Approved template version not found', 'a different owner cannot stop the version');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000003","role":"authenticated"}';
select lives_ok($$select public.stop_nutrition_plan_template_assignments(current_setting('test.version_b')::uuid)$$,
  'current admin can stop new assignments for an expressly reviewed version');
reset role;
update public.profiles set role='admin' where id='7a100000-0000-4000-8000-000000000002';
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok($$select public.stop_nutrition_plan_template_assignments(current_setting('test.version_b')::uuid)$$,
  'role-promoted historical author can still stop their own version');
select lives_ok($$select public.recall_nutrition_plan_template_version(
  current_setting('test.version_b')::uuid, 'Safety review requires removal from ordinary access.')$$,
  'admin may safety-recall their own historical version after role promotion');
select is((select assignment_stopped from public.read_admin_nutrition_plan_template_version(
  current_setting('test.version_b')::uuid)), true,
  'admin detail marks recalled historical version as stopped for new assignments');
select is((select recalled from public.read_admin_nutrition_plan_template_version(
  current_setting('test.version_b')::uuid)), true,
  'admin detail marks the exact version as recalled');
select is((select recalled from public.read_my_nutrition_template_version(current_setting('test.version_b')::uuid)),
  true, 'safety recall is recorded separately from stop-new-assignment');
select throws_ok($$update public.nutrition_plan_template_versions set recalled_at=null, recalled_by=null
  where id=current_setting('test.version_b')::uuid$$, '42501', null,
  'recalled version cannot be restored');

reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000006","role":"authenticated"}';
select set_my_nutrition_resource_country('US');
select is((select access_state from public.read_my_nutrition_plan_assignment(
  (select assignment_id from public.list_my_nutrition_plan_assignments(0,100) limit 1))),
  'recalled', 'recalled assignment displays a safety notice state');
select is((select snapshot from public.read_my_nutrition_plan_assignment(
  (select assignment_id from public.list_my_nutrition_plan_assignments(0,100) limit 1))),
  null::jsonb, 'recalled assignment content and print source are blocked');

reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.pending_plan_a', public.create_private_nutrition_meal_plan('Pending deletion fixture', 1, true)::text, true);
select set_config('test.pending_revision_a', (select revision::text from public.nutrition_meal_plans
  where id=current_setting('test.pending_plan_a')::uuid), true);
select set_config('test.pending_version_a', public.submit_nutrition_plan_template_for_review(
  current_setting('test.pending_plan_a')::uuid, current_setting('test.pending_revision_a')::integer)::text, true);
select set_config('test.rejected_plan_a', public.create_private_nutrition_meal_plan('Rejected review fixture', 1, true)::text, true);
select set_config('test.rejected_revision_a', (select revision::text from public.nutrition_meal_plans
  where id=current_setting('test.rejected_plan_a')::uuid), true);
select set_config('test.rejected_version_a', public.submit_nutrition_plan_template_for_review(
  current_setting('test.rejected_plan_a')::uuid, current_setting('test.rejected_revision_a')::integer)::text, true);
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000003","role":"authenticated"}';
select lives_ok($$select public.review_nutrition_plan_template_version(
  current_setting('test.rejected_version_a')::uuid, false, false, 'Needs clearer scope for review.')$$,
  'admin records a first rejection with a required reason');
select is((select count(*)::integer from public.list_admin_nutrition_plan_template_reviews('rejected',0,50)),
  1, 'admin can retrieve metadata for the rejected review history');
select is((select review_status from public.read_admin_nutrition_plan_template_version(
  current_setting('test.rejected_version_a')::uuid)),
  'rejected', 'admin can read the exact rejected snapshot');
select is((select author_attribution from public.read_admin_nutrition_plan_template_version(
  current_setting('test.rejected_version_a')::uuid)),
  'Template Author', 'rejected detail retains its safe submitter attribution');
select is((select assignment_stopped from public.read_admin_nutrition_plan_template_version(
  current_setting('test.rejected_version_a')::uuid)), false,
  'rejected detail reports that assignments were never enabled');

reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok($$select public.delete_private_nutrition_meal_plan(current_setting('test.plan_a')::uuid)$$,
  'author can delete their private source plan without deleting the reviewed version');
reset role;
select lives_ok($$delete from auth.users where id='7a100000-0000-4000-8000-000000000005'$$,
  'recipient deletion removes that member and its delivery from the isolated fixture');
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$select * from public.assign_nutrition_plan_template(
  current_setting('test.version_a')::uuid,
  array['7a100000-0000-4000-8000-000000000007'::uuid,'7a100000-0000-4000-8000-000000000005'::uuid,'7a100000-0000-4000-8000-000000000004'::uuid],
  current_setting('test.first_request')::uuid)$$, '42501', 'Every recipient must be a current linked member account',
  'canonical-key replay after recipient deletion fails closed without returning a partial prior batch');
select is((select assignment_count::integer from public.list_my_nutrition_template_assignment_status(0,100)
  where version_id=current_setting('test.version_a')::uuid), 2,
  'recipient deletion cascades only that recipient delivery and replay creates no replacement');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000003","role":"authenticated"}';
select lives_ok($$select public.stop_nutrition_plan_template_assignments(current_setting('test.version_a')::uuid)$$,
  'current admin can stop new assignments on an active approved version');
select is((select assignment_stopped from public.read_admin_nutrition_plan_template_version(
  current_setting('test.version_a')::uuid)), true,
  'admin stop-new action records the one-way stopped state');
reset role;
select is((select count(*)::integer from public.nutrition_plan_assignments
  where version_id=current_setting('test.version_a')::uuid), 2,
  'admin stop-new preserves previously delivered assignments');
select lives_ok($$delete from public.coach_credentials where id='7a200000-0000-4000-8000-000000000001'$$,
  'ordinary credential deletion remains available before account deletion');
select is((select count(*)::integer from public.coach_professional_capabilities
  where coach_id='7a100000-0000-4000-8000-000000000001' and jurisdiction_region='NY' and status='revoked'),
  1, 'ordinary credential deletion immediately revokes its approved capability');
select is((select count(*)::integer from public.coach_professional_capability_events e
  join public.coach_professional_capabilities c on c.id=e.capability_id
  where c.coach_id='7a100000-0000-4000-8000-000000000001' and c.jurisdiction_region='NY'
    and e.action='revoked'), 1, 'ordinary credential deletion retains the existing revocation audit');
select lives_ok($$delete from auth.users where id='7a100000-0000-4000-8000-000000000001'$$,
  'profile deletion may null a pending version author without changing immutable review state');
select is((select count(*)::integer from public.nutrition_plan_template_versions
  where id=current_setting('test.pending_version_a')::uuid and author_id is null and review_status='submitted'),
  1, 'pending frozen version and submitted status survive author removal');
select is((select count(*)::integer from public.nutrition_plan_template_review_events
  where version_id=current_setting('test.pending_version_a')::uuid and action='submitted' and actor_id is null),
  1, 'append-only review receipt survives its author actor being nulled');
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000003","role":"authenticated"}';
select lives_ok($$select public.review_nutrition_plan_template_version(
  current_setting('test.pending_version_a')::uuid, false, false, 'Review remains possible after author account removal.')$$,
  'admin can reject an orphaned pending snapshot without requiring author capability');
select is((select author_attribution from public.read_admin_nutrition_plan_template_version(
  current_setting('test.pending_version_a')::uuid)),
  'Template Author', 'admin retains the bounded author display-name snapshot after account removal');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"7a100000-0000-4000-8000-000000000004","role":"authenticated"}';
select is((select access_state from public.read_my_nutrition_plan_assignment(
  (select assignment_id from public.list_my_nutrition_plan_assignments(0,100) limit 1))),
  'available', 'source and author account deletion preserve an earlier delivered version');
select is((select author_attribution from public.read_my_nutrition_plan_assignment(
  (select assignment_id from public.list_my_nutrition_plan_assignments(0,100) limit 1))),
  'Template Author', 'recipient sees the frozen published professional label without private ids');
select is((select country from public.get_my_nutrition_resource_country() country),
  'US', 'owner country preference remains separate and private after self-reported update');

select finish();
rollback;
