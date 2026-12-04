begin;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id, email, raw_user_meta_data) values
  ('7c100000-0000-4000-8000-000000000001', 'test-author@example.test', '{"display_name":"Private Demo Nutritionist"}'),
  ('7c100000-0000-4000-8000-000000000002', 'test-admin@example.test', '{"display_name":"Review Admin"}'),
  ('7c100000-0000-4000-8000-000000000003', 'test-recipient@example.test', '{"display_name":"Allowed Demo Member"}'),
  ('7c100000-0000-4000-8000-000000000004', 'test-other@example.test', '{"display_name":"Other Linked Member"}'),
  ('7c100000-0000-4000-8000-000000000005', 'test-paid-only@example.test', '{"display_name":"Paid-only Member"}');
update public.profiles set role = 'coach', public_page = false
where id = '7c100000-0000-4000-8000-000000000001';
update public.profiles set role = 'admin' where id = '7c100000-0000-4000-8000-000000000002';
insert into private.nutrition_test_authoring_grants(
  user_id, status, granted_by, grant_note
) values (
  '7c100000-0000-4000-8000-000000000001', 'active',
  '7c100000-0000-4000-8000-000000000002', 'Synthetic scoped test author'
);
insert into public.coach_members(coach_id, member_id) values
  ('7c100000-0000-4000-8000-000000000001', '7c100000-0000-4000-8000-000000000003'),
  ('7c100000-0000-4000-8000-000000000001', '7c100000-0000-4000-8000-000000000004'),
  ('7c100000-0000-4000-8000-000000000001', '7c100000-0000-4000-8000-000000000005');
insert into public.platform_test_entitlements(member_id, tier, grant_reason, granted_by) values
  ('7c100000-0000-4000-8000-000000000003', 'regular', 'Synthetic test recipient', '7c100000-0000-4000-8000-000000000002'),
  ('7c100000-0000-4000-8000-000000000004', 'regular', 'Synthetic test recipient', '7c100000-0000-4000-8000-000000000002');
insert into public.platform_memberships(
  member_id, tier, stripe_subscription_id, stripe_customer_id, stripe_price_id,
  status, current_period_end
) values (
  '7c100000-0000-4000-8000-000000000005', 'regular', 'sub_test_paid_only_synthetic',
  'cus_test_paid_only_synthetic', 'price_test_paid_only_synthetic', 'active', now() + interval '30 days'
);

select ok(not private.nutrition_template_author_is_current('7c100000-0000-4000-8000-000000000001'),
  'test author has no verified professional capability');
select ok(not has_table_privilege('authenticated', 'private.nutrition_test_assignment_recipient_allowlist', 'select'),
  'authenticated users cannot read the operator allowlist table');
select ok(not has_function_privilege('authenticated',
  'private.grant_nutrition_test_assignment_recipient(uuid,uuid,uuid,text)', 'execute'),
  'authenticated users cannot grant test recipient access');
select ok(not has_function_privilege('service_role',
  'private.grant_nutrition_test_assignment_recipient(uuid,uuid,uuid,text)', 'execute'),
  'service role cannot grant test recipient access');

set local role authenticated;
set local request.jwt.claims = '{"sub":"7c100000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(public.get_my_nutrition_template_authoring_access(), 'none',
  'base private authoring grant without a current allowlisted recipient is not sharing access');
select set_config('test.plan_id', public.create_private_nutrition_meal_plan(
  'General demo template', 1, true
)::text, true);
select throws_ok($$select public.submit_nutrition_plan_template_for_review(
  current_setting('test.plan_id')::uuid, 1)$$, '42501', null,
  'test-authoring grant alone cannot submit a shareable version');
reset role;

select is(private.grant_nutrition_test_assignment_recipient(
  '7c100000-0000-4000-8000-000000000001', '7c100000-0000-4000-8000-000000000003',
  '7c100000-0000-4000-8000-000000000002', 'One synthetic recipient only'
), true, 'current Admin can grant one exact eligible author/member pair');
select is(private.grant_nutrition_test_assignment_recipient(
  '7c100000-0000-4000-8000-000000000001', '7c100000-0000-4000-8000-000000000003',
  '7c100000-0000-4000-8000-000000000002', 'Idempotent duplicate'
), true, 'repeating an active pair grant is harmless');
select is((select count(*)::integer from private.nutrition_test_assignment_recipient_events
  where author_id = '7c100000-0000-4000-8000-000000000001'
    and recipient_id = '7c100000-0000-4000-8000-000000000003'), 1,
  'duplicate pair grant does not append a second audit event');
select throws_ok($$select private.grant_nutrition_test_assignment_recipient(
  '7c100000-0000-4000-8000-000000000001', '7c100000-0000-4000-8000-000000000005',
  '7c100000-0000-4000-8000-000000000002', 'Not allowlisted yet')$$, '42501', null,
  'paid-only member cannot be allowlisted without an active platform test entitlement');
set local role authenticated;
set local request.jwt.claims = '{"sub":"7c100000-0000-4000-8000-000000000005","role":"authenticated"}';
select ok(private.has_platform_tier('7c100000-0000-4000-8000-000000000005', 'regular'),
  'paid-only fixture has current platform membership');
reset role;
select ok(not private.nutrition_test_assignment_pair_is_current(
  '7c100000-0000-4000-8000-000000000001', '7c100000-0000-4000-8000-000000000005'
), 'paid membership does not satisfy test-recipient pair eligibility');

set local role authenticated;
set local request.jwt.claims = '{"sub":"7c100000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(public.get_my_nutrition_template_authoring_access(), 'test_only',
  'active unpublished test author with an eligible pair receives only test-only status');
select set_config('test.version_id', public.submit_nutrition_plan_template_for_review(
  current_setting('test.plan_id')::uuid, 1
)::text, true);
select is((select is_test_resource from public.read_my_nutrition_template_version(
  current_setting('test.version_id')::uuid)), true,
  'submission stores the test-only lane immutably in the database');
select is((select can_assign from public.read_my_nutrition_template_version(
  current_setting('test.version_id')::uuid)), false,
  'pending test version is never assignable');
select throws_ok($$select id from public.list_nutrition_template_assignment_recipients(
  '00000000-0000-4000-8000-000000000099', 0, 50)$$, '42501', null,
  'picker cannot expose another authors version or an arbitrary linked-member directory');
reset role;

select throws_ok($$update public.nutrition_plan_template_versions set is_test_resource = false
  where id = current_setting('test.version_id')::uuid$$, '42501', null,
  'test version lane is immutable even for the trusted table owner');

set local role authenticated;
set local request.jwt.claims = '{"sub":"7c100000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select is_test_resource from public.read_admin_nutrition_plan_template_version(
  current_setting('test.version_id')::uuid)), true,
  'Admin review detail explicitly identifies a test resource');
select is((select is_test_resource from public.list_admin_nutrition_plan_template_reviews('submitted', 0, 50)
  where version_id = current_setting('test.version_id')::uuid), true,
  'Admin review list explicitly identifies a test resource');
select lives_ok($$select public.review_nutrition_plan_template_version(
  current_setting('test.version_id')::uuid, true, true, 'Synthetic general-education review')$$,
  'Admin can review the expressly submitted test snapshot');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"7c100000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::integer from public.list_nutrition_template_assignment_recipients(
  current_setting('test.version_id')::uuid, 0, 100)), 1,
  'version-scoped test picker returns only the exact allowlisted linked member');
select is((select id from public.list_nutrition_template_assignment_recipients(
  current_setting('test.version_id')::uuid, 0, 100)), '7c100000-0000-4000-8000-000000000003'::uuid,
  'scoped picker never includes another linked test-entitled member');
select is((select can_assign from public.read_my_nutrition_template_version(
  current_setting('test.version_id')::uuid)), true,
  'approved test version is assignable while its exact test tuple remains current');
select throws_ok($$select * from public.assign_nutrition_plan_template(
  current_setting('test.version_id')::uuid,
  array['7c100000-0000-4000-8000-000000000003'::uuid, '7c100000-0000-4000-8000-000000000004'::uuid],
  '7c900000-0000-4000-8000-000000000001'::uuid)$$, '42501', null,
  'mixed allowed and unallowed recipients fail before any assignment writes');
select throws_ok($$select * from public.assign_nutrition_plan_template(
  current_setting('test.version_id')::uuid,
  array['7c100000-0000-4000-8000-000000000005'::uuid],
  '7c900000-0000-4000-8000-000000000005'::uuid)$$, '42501', null,
  'paid membership alone cannot substitute for the manual test entitlement');
reset role;
select is((select count(*)::integer from public.nutrition_plan_assignments a
  where a.version_id = current_setting('test.version_id')::uuid), 0,
  'failed mixed batch creates no partial assignment');
select is((select count(*)::integer from public.nutrition_plan_assignment_requests r
  where r.author_id = '7c100000-0000-4000-8000-000000000001'
    and r.request_id = '7c900000-0000-4000-8000-000000000001'), 0,
  'failed mixed batch creates no idempotency request');
select is((select count(*)::integer from public.nutrition_plan_assignment_requests r
  where r.author_id = '7c100000-0000-4000-8000-000000000001'
    and r.request_id = '7c900000-0000-4000-8000-000000000005'), 0,
  'failed paid-only assignment creates no idempotency request');

set local role authenticated;
set local request.jwt.claims = '{"sub":"7c100000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::integer from public.assign_nutrition_plan_template(
  current_setting('test.version_id')::uuid,
  array['7c100000-0000-4000-8000-000000000003'::uuid],
  '7c900000-0000-4000-8000-000000000002'::uuid) where is_test_resource), 1,
  'assignment receipt carries its immutable test-only marker');
select set_config('test.assignment_id', (select assignment_id::text from public.assign_nutrition_plan_template(
  current_setting('test.version_id')::uuid,
  array['7c100000-0000-4000-8000-000000000003'::uuid],
  '7c900000-0000-4000-8000-000000000002'::uuid)), true);
select is((select can_assign from public.read_my_nutrition_template_version(
  current_setting('test.version_id')::uuid)), true,
  'test assignment keeps a server-calculated can-assign detail flag');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"7c100000-0000-4000-8000-000000000003","role":"authenticated"}';
select is(public.set_my_nutrition_resource_country('US'), 'US', 'member sets their own resource country');
select is((select is_test_resource from public.list_my_nutrition_plan_assignments(0, 50)), true,
  'member assignment history carries the test-only marker');
select is((select author_attribution from public.list_my_nutrition_plan_assignments(0, 50)), 'GYMX2 test account',
  'member assignment history never exposes the private coach identity');
select is((select access_state from public.read_my_nutrition_plan_assignment(
  current_setting('test.assignment_id')::uuid)), 'available',
  'eligible test recipient can read the approved body under existing country and membership gates');
select is((select is_test_resource from public.read_my_nutrition_plan_assignment(
  current_setting('test.assignment_id')::uuid)), true,
  'member detail carries the immutable test-only marker');
select ok((select snapshot->>'title' = 'General demo template' from public.read_my_nutrition_plan_assignment(
  current_setting('test.assignment_id')::uuid)), 'recipient sees the frozen educational snapshot');
reset role;

-- Upgrade the same author to a genuine synthetic verified capability. This must not broaden an old test version.
insert into public.coach_credentials(
  id, coach_id, kind, organization, title, status, expires_on,
  professional_classification, jurisdiction_country, jurisdiction_region, authorization_revision
) values (
  '7c200000-0000-4000-8000-000000000001', '7c100000-0000-4000-8000-000000000001',
  'education', 'Synthetic University', 'Verified nutrition degree', 'verified', null,
  'nutritionist', 'US', 'GA', 1
);
insert into public.coach_professional_capabilities(
  coach_id, capability, classification, status, jurisdiction_country, jurisdiction_region,
  credential_id, credential_revision, source, reviewed_at
) values (
  '7c100000-0000-4000-8000-000000000001', 'nutrition_education', 'nutritionist', 'approved',
  'US', 'GA', '7c200000-0000-4000-8000-000000000001', 1, 'nutrition_application', now()
);
set local role authenticated;
set local request.jwt.claims = '{"sub":"7c100000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(public.get_my_nutrition_template_authoring_access(), 'approved',
  'global new-submission lane can become approved after real credential review');
select is((select is_test_resource from public.read_my_nutrition_template_version(
  current_setting('test.version_id')::uuid)), true,
  'credential upgrade cannot rewrite the historical test-only version');
select is((select can_assign from public.read_my_nutrition_template_version(
  current_setting('test.version_id')::uuid)), true,
  'test version detail keeps lane-specific eligibility after credential upgrade');
select is((select count(*)::integer from public.list_nutrition_template_assignment_recipients(
  current_setting('test.version_id')::uuid, 0, 100)), 1,
  'verified upgrade still sees only the exact pair for this test version');
select throws_ok($$select * from public.assign_nutrition_plan_template(
  current_setting('test.version_id')::uuid,
  array['7c100000-0000-4000-8000-000000000004'::uuid],
  '7c900000-0000-4000-8000-000000000003'::uuid)$$, '42501', null,
  'verified upgrade cannot assign a test version to a second linked recipient');
reset role;
select is((select count(*)::integer from public.nutrition_plan_assignments a
  where a.version_id = current_setting('test.version_id')::uuid), 1,
  'test-only assignment guard leaves the original recipient count unchanged');

select is(private.revoke_nutrition_test_assignment_recipient(
  '7c100000-0000-4000-8000-000000000001', '7c100000-0000-4000-8000-000000000003',
  '7c100000-0000-4000-8000-000000000002', 'End scoped test delivery'
), true, 'current Admin can revoke an exact pair');
set local role authenticated;
set local request.jwt.claims = '{"sub":"7c100000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select can_assign from public.read_my_nutrition_template_version(
  current_setting('test.version_id')::uuid)), false,
  'approved global mode cannot override a revoked test pair');
select is((select count(*)::integer from public.assign_nutrition_plan_template(
  current_setting('test.version_id')::uuid,
  array['7c100000-0000-4000-8000-000000000003'::uuid],
  '7c900000-0000-4000-8000-000000000002'::uuid)), 1,
  'exact committed request retry returns only the original receipt after revocation');
select throws_ok($$select * from public.assign_nutrition_plan_template(
  current_setting('test.version_id')::uuid,
  array['7c100000-0000-4000-8000-000000000003'::uuid],
  '7c900000-0000-4000-8000-000000000004'::uuid)$$, '42501', null,
  'a new request after pair revocation cannot add or recreate delivery');
reset role;
select is((select count(*)::integer from public.nutrition_plan_assignments a
  where a.version_id = current_setting('test.version_id')::uuid), 1,
  'pair revocation does not delete or duplicate an already delivered plan');

select is(private.revoke_nutrition_test_authoring(
  '7c100000-0000-4000-8000-000000000001', '7c100000-0000-4000-8000-000000000002',
  'End private demo authoring'
), true, 'Admin can revoke the base test-authoring grant');
set local role authenticated;
set local request.jwt.claims = '{"sub":"7c100000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select can_assign from public.read_my_nutrition_template_version(
  current_setting('test.version_id')::uuid)), false,
  'base grant revocation disables new assignments even after credential upgrade');
reset role;

delete from public.nutrition_meal_plans where id = current_setting('test.plan_id')::uuid;
select is((select count(*)::integer from public.nutrition_plan_template_versions
  where id = current_setting('test.version_id')::uuid), 1,
  'deleting the private source plan leaves its immutable reviewed version');
delete from auth.users where id = '7c100000-0000-4000-8000-000000000001';
select is((select author_id from public.nutrition_plan_template_versions
  where id = current_setting('test.version_id')::uuid), null::uuid,
  'author account deletion preserves the frozen version while clearing its private owner reference');
select is((select count(*)::integer from private.nutrition_test_assignment_recipient_events
  where author_id = '7c100000-0000-4000-8000-000000000001'), 2,
  'account deletion preserves FK-free pair audit history');

set local role authenticated;
set local request.jwt.claims = '{"sub":"7c100000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select access_state from public.read_my_nutrition_plan_assignment(
  current_setting('test.assignment_id')::uuid)), 'available',
  'recipient retains access to already delivered content after author/source deletion');
select is((select author_attribution from public.read_my_nutrition_plan_assignment(
  current_setting('test.assignment_id')::uuid)), 'GYMX2 test account',
  'retained test delivery keeps generic attribution after account deletion');
select is((select is_test_resource from public.read_my_nutrition_plan_assignment(
  current_setting('test.assignment_id')::uuid)), true,
  'retained member DTO preserves the test-only flag after author deletion');
reset role;

select * from finish();
rollback;
