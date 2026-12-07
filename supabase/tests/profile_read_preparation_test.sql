begin;
set local search_path = public, extensions;
select extensions.no_plan();

insert into auth.users (id, email, raw_user_meta_data) values
  ('a5200000-0000-4000-8000-000000000001', 'profile-owner@example.test', '{"display_name":"Preference Owner"}'),
  ('a5200000-0000-4000-8000-000000000002', 'profile-trainer@example.test', '{"display_name":"Approved Trainer"}'),
  ('a5200000-0000-4000-8000-000000000003', 'profile-nutrition@example.test', '{"display_name":"Approved Nutritionist"}'),
  ('a5200000-0000-4000-8000-000000000004', 'profile-hybrid@example.test', '{"display_name":"Approved Hybrid"}'),
  ('a5200000-0000-4000-8000-000000000005', 'profile-pending@example.test', '{"display_name":"Pending Nutritionist"}'),
  ('a5200000-0000-4000-8000-000000000006', 'profile-expired@example.test', '{"display_name":"Expired Nutritionist"}'),
  ('a5200000-0000-4000-8000-000000000007', 'profile-revoked@example.test', '{"display_name":"Revoked Nutritionist"}'),
  ('a5200000-0000-4000-8000-000000000008', 'profile-target@example.test', '{"display_name":"Linked Target"}'),
  ('a5200000-0000-4000-8000-000000000009', 'profile-unlinked@example.test', '{"display_name":"Unlinked Target"}'),
  ('a5200000-0000-4000-8000-000000000010', 'profile-admin@example.test', '{"display_name":"Admin"}'),
  ('a5200000-0000-4000-8000-000000000011', 'profile-moderator@example.test', '{"display_name":"Moderator"}'),
  ('a5200000-0000-4000-8000-000000000012', 'profile-unqualified@example.test', '{"display_name":"Unqualified Coach"}');

update public.profiles set role = 'coach'
where id in (
  'a5200000-0000-4000-8000-000000000002',
  'a5200000-0000-4000-8000-000000000003',
  'a5200000-0000-4000-8000-000000000004',
  'a5200000-0000-4000-8000-000000000005',
  'a5200000-0000-4000-8000-000000000006',
  'a5200000-0000-4000-8000-000000000007',
  'a5200000-0000-4000-8000-000000000012'
);
update public.profiles set role = 'admin' where id = 'a5200000-0000-4000-8000-000000000010';
update public.profiles set role = 'moderator' where id = 'a5200000-0000-4000-8000-000000000011';

update public.profiles
set share_tracking = false, protein_target_g = 0, calorie_target = null
where id = 'a5200000-0000-4000-8000-000000000001';
update public.profiles
set share_tracking = true, protein_target_g = 145, calorie_target = 2050
where id = 'a5200000-0000-4000-8000-000000000008';

insert into public.coach_credentials (
  id, coach_id, kind, organization, title, status, verification_source,
  verified_at, professional_classification, jurisdiction_country,
  jurisdiction_region, authorization_revision, expires_on
) values
  ('a5210000-0000-4000-8000-000000000003', 'a5200000-0000-4000-8000-000000000003',
   'education', 'Synthetic Board', 'Nutrition Certificate', 'verified', 'Synthetic test',
   now(), 'nutritionist', 'US', 'NY', 1, null),
  ('a5210000-0000-4000-8000-000000000004', 'a5200000-0000-4000-8000-000000000004',
   'education', 'Synthetic Board', 'Hybrid Nutrition Certificate', 'verified', 'Synthetic test',
   now(), 'nutritionist', 'US', 'NY', 1, null),
  ('a5210000-0000-4000-8000-000000000006', 'a5200000-0000-4000-8000-000000000006',
   'education', 'Synthetic Board', 'Expired Nutrition Certificate', 'verified', 'Synthetic test',
   now(), 'nutritionist', 'US', 'NY', 1, current_date - 1),
  ('a5210000-0000-4000-8000-000000000007', 'a5200000-0000-4000-8000-000000000007',
   'education', 'Synthetic Board', 'Revoked Nutrition Certificate', 'verified', 'Synthetic test',
   now(), 'nutritionist', 'US', 'NY', 1, null);

insert into public.coach_professional_capabilities (
  coach_id, capability, classification, status, jurisdiction_country,
  jurisdiction_region, credential_id, credential_revision, source, reviewed_at
) values
  ('a5200000-0000-4000-8000-000000000002', 'fitness_training', 'fitness_trainer', 'approved',
   null, 'US', null, null, 'legacy_seed', now()),
  ('a5200000-0000-4000-8000-000000000003', 'nutrition_education', 'nutritionist', 'approved',
   'US', 'NY', 'a5210000-0000-4000-8000-000000000003', 1, 'nutrition_application', now()),
  ('a5200000-0000-4000-8000-000000000004', 'nutrition_education', 'nutritionist', 'approved',
   'US', 'NY', 'a5210000-0000-4000-8000-000000000004', 1, 'nutrition_application', now()),
  ('a5200000-0000-4000-8000-000000000004', 'fitness_training', 'fitness_trainer', 'approved',
   null, 'US', null, null, 'legacy_seed', now()),
  ('a5200000-0000-4000-8000-000000000005', 'nutrition_education', 'nutritionist', 'requested',
   'US', 'NY', null, null, 'nutrition_application', null),
  ('a5200000-0000-4000-8000-000000000006', 'nutrition_education', 'nutritionist', 'approved',
   'US', 'NY', 'a5210000-0000-4000-8000-000000000006', 1, 'nutrition_application', now()),
  ('a5200000-0000-4000-8000-000000000007', 'nutrition_education', 'nutritionist', 'revoked',
   'US', 'NY', null, null, 'nutrition_application', null);

insert into public.coach_members (coach_id, member_id) values
  ('a5200000-0000-4000-8000-000000000002', 'a5200000-0000-4000-8000-000000000008'),
  ('a5200000-0000-4000-8000-000000000003', 'a5200000-0000-4000-8000-000000000008'),
  ('a5200000-0000-4000-8000-000000000004', 'a5200000-0000-4000-8000-000000000008'),
  ('a5200000-0000-4000-8000-000000000005', 'a5200000-0000-4000-8000-000000000008'),
  ('a5200000-0000-4000-8000-000000000006', 'a5200000-0000-4000-8000-000000000008'),
  ('a5200000-0000-4000-8000-000000000007', 'a5200000-0000-4000-8000-000000000008'),
  ('a5200000-0000-4000-8000-000000000012', 'a5200000-0000-4000-8000-000000000008');

select extensions.is(
  pg_get_function_result('public.list_linked_member_identities()'::regprocedure),
  'TABLE(id uuid, display_name text)',
  'identity RPC exposes only a minimal name projection'
);
select extensions.is(
  pg_get_function_arguments('public.list_linked_member_identities()'::regprocedure),
  '',
  'identity RPC accepts no caller-selected IDs'
);
select extensions.ok(
  (select prosecdef from pg_proc where oid = 'public.read_my_profile_tracking_preferences()'::regprocedure),
  'owner preference RPC is security definer'
);
select extensions.ok(
  has_function_privilege('authenticated', 'public.read_my_profile_tracking_preferences()', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.read_linked_member_tracking_preferences(uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.list_linked_member_identities()', 'EXECUTE'),
  'authenticated callers can execute the scoped RPCs'
);
select extensions.ok(
  not has_function_privilege('anon', 'public.read_my_profile_tracking_preferences()', 'EXECUTE')
  and not has_function_privilege('anon', 'public.read_linked_member_tracking_preferences(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.list_linked_member_identities()', 'EXECUTE'),
  'anonymous callers cannot execute the scoped RPCs'
);select extensions.ok(
  not has_function_privilege('service_role', 'public.read_my_profile_tracking_preferences()', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.read_linked_member_tracking_preferences(uuid)', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.list_linked_member_identities()', 'EXECUTE'),
  'the scoped RPCs do not grant service-role execution'
);
-- Stage A originally left direct profile SELECT open; Stage B
-- (20261202201000_profile_tracking_read_enforcement) now runs after it and closes it.
select extensions.ok(
  not has_column_privilege('authenticated', 'public.profiles', 'share_tracking', 'SELECT'),
  'Stage B has closed direct share_tracking reads that Stage A left compatible'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"a5200000-0000-4000-8000-000000000001","role":"authenticated"}';
select extensions.ok(
  (select share_tracking from public.read_my_profile_tracking_preferences()) is false,
  'owner RPC preserves a false preference'
);
select extensions.ok(
  (select protein_target_g from public.read_my_profile_tracking_preferences()) = 0,
  'owner RPC preserves a zero preference'
);
select extensions.ok(
  (select calorie_target from public.read_my_profile_tracking_preferences()) is null,
  'owner RPC preserves a null preference'
);
select extensions.is(
  (select count(*)::integer from public.list_linked_member_identities()),
  0,
  'member identities are unavailable to an unlinked owner'
);

set local request.jwt.claims = '{"sub":"a5200000-0000-4000-8000-000000000002","role":"authenticated"}';
select extensions.is(
  (select protein_target_g from public.read_linked_member_tracking_preferences('a5200000-0000-4000-8000-000000000008')),
  145,
  'an approved linked trainer with sharing enabled can read scoped preferences'
);
select extensions.is(
  (select count(*)::integer from public.list_linked_member_identities()),
  1,
  'an approved trainer gets only the currently linked member identity'
);
select extensions.is(
  (select id from public.list_linked_member_identities()),
  'a5200000-0000-4000-8000-000000000008'::uuid,
  'trainer identity projection returns the exact linked member'
);
select extensions.is(
  (select display_name from public.list_linked_member_identities()),
  'Linked Target',
  'trainer identity projection returns the member display name'
);
reset role;

update public.profiles set share_tracking = false, protein_target_g = 0, calorie_target = null
where id = 'a5200000-0000-4000-8000-000000000008';
set local role authenticated;
set local request.jwt.claims = '{"sub":"a5200000-0000-4000-8000-000000000002","role":"authenticated"}';
select extensions.is(
  (select count(*)::integer from public.read_linked_member_tracking_preferences('a5200000-0000-4000-8000-000000000008')),
  0,
  'trainer cannot read preferences after the member turns sharing off'
);
reset role;
update public.profiles set share_tracking = true, protein_target_g = 145, calorie_target = 2050
where id = 'a5200000-0000-4000-8000-000000000008';

set local role authenticated;
set local request.jwt.claims = '{"sub":"a5200000-0000-4000-8000-000000000003","role":"authenticated"}';
select extensions.is(
  (select count(*)::integer from public.read_linked_member_tracking_preferences('a5200000-0000-4000-8000-000000000008')),
  0,
  'approved nutrition-only professional cannot read tracking preferences'
);
select extensions.is(
  (select count(*)::integer from public.read_linked_member_tracking_preferences('a5200000-0000-4000-8000-000000000009')),
  0,
  'nutrition preference RPC denies an unlinked target'
);
select extensions.is(
  (select count(*)::integer from public.list_linked_member_identities()),
  1,
  'approved nutrition-only professional gets only the current linked identity'
);
select extensions.is(
  (select id from public.list_linked_member_identities()),
  'a5200000-0000-4000-8000-000000000008'::uuid,
  'nutrition identity list does not become an unrelated member directory'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"a5200000-0000-4000-8000-000000000004","role":"authenticated"}';
select extensions.is(
  (select count(*)::integer from public.read_linked_member_tracking_preferences('a5200000-0000-4000-8000-000000000008')),
  1,
  'an approved hybrid receives trainer-scoped preferences only through fitness capability'
);
select extensions.is(
  (select count(*)::integer from public.list_linked_member_identities()),
  1,
  'an approved hybrid receives the exact current linked identity'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"a5200000-0000-4000-8000-000000000005","role":"authenticated"}';
select extensions.is((select count(*)::integer from public.list_linked_member_identities()), 0,
  'pending nutrition capability does not grant identities');
select extensions.is((select count(*)::integer from public.read_linked_member_tracking_preferences('a5200000-0000-4000-8000-000000000008')), 0,
  'pending nutrition capability does not grant tracking preferences');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"a5200000-0000-4000-8000-000000000006","role":"authenticated"}';
select extensions.is((select count(*)::integer from public.list_linked_member_identities()), 0,
  'expired nutrition credential does not grant identities');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"a5200000-0000-4000-8000-000000000007","role":"authenticated"}';
select extensions.is((select count(*)::integer from public.list_linked_member_identities()), 0,
  'revoked nutrition capability does not grant identities');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"a5200000-0000-4000-8000-000000000010","role":"authenticated"}';
select extensions.is((select count(*)::integer from public.read_linked_member_tracking_preferences('a5200000-0000-4000-8000-000000000008')), 0,
  'admin has no linked preference bypass');
select extensions.is((select count(*)::integer from public.list_linked_member_identities()), 0,
  'admin cannot use the linked identity RPC as a directory');
select extensions.ok((select share_tracking from public.read_my_profile_tracking_preferences()) is false,
  'admin may still read only their own preference row');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"a5200000-0000-4000-8000-000000000011","role":"authenticated"}';
select extensions.is((select count(*)::integer from public.list_linked_member_identities()), 0,
  'moderator has no linked identity access');
select extensions.is((select count(*)::integer from public.read_linked_member_tracking_preferences('a5200000-0000-4000-8000-000000000008')), 0,
  'moderator has no tracking preference access');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"a5200000-0000-4000-8000-000000000012","role":"authenticated"}';
select extensions.is((select count(*)::integer from public.list_linked_member_identities()), 0,
  'an unqualified coach cannot read linked identities');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"a5200000-0000-4000-8000-000000000008","role":"authenticated"}';
select extensions.is((select protein_target_g from public.read_my_profile_tracking_preferences()), 145,
  'target member retains owner access to preferences');
select lives_ok($$delete from public.coach_members
  where coach_id = 'a5200000-0000-4000-8000-000000000003'
    and member_id = 'a5200000-0000-4000-8000-000000000008'$$,
  'member can revoke a current nutrition coach link through the owner delete policy');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"a5200000-0000-4000-8000-000000000003","role":"authenticated"}';
select extensions.is((select count(*)::integer from public.list_linked_member_identities()), 0,
  'identity projection stops immediately after link removal');
select extensions.is((select count(*)::integer from public.read_linked_member_tracking_preferences('a5200000-0000-4000-8000-000000000008')), 0,
  'preference projection stops immediately after link removal');
reset role;

select * from finish();
rollback;
