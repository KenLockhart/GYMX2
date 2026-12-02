begin;
set local search_path = public, extensions;
select extensions.no_plan();

-- Synthetic actors cover ownership, every capability state, public-coach metadata, and admin.
insert into auth.users (id, email, raw_user_meta_data) values
  ('b5200000-0000-4000-8000-000000000001', 'profile-owner@example.test', '{"display_name":"Owner Member"}'),
  ('b5200000-0000-4000-8000-000000000002', 'profile-unrelated@example.test', '{"display_name":"Unrelated Member"}'),
  ('b5200000-0000-4000-8000-000000000003', 'profile-trainer@example.test', '{"display_name":"Approved Trainer"}'),
  ('b5200000-0000-4000-8000-000000000004', 'profile-nutrition@example.test', '{"display_name":"Approved Nutritionist"}'),
  ('b5200000-0000-4000-8000-000000000005', 'profile-hybrid@example.test', '{"display_name":"Approved Hybrid"}'),
  ('b5200000-0000-4000-8000-000000000006', 'profile-pending@example.test', '{"display_name":"Pending Nutritionist"}'),
  ('b5200000-0000-4000-8000-000000000007', 'profile-expired@example.test', '{"display_name":"Expired Nutritionist"}'),
  ('b5200000-0000-4000-8000-000000000008', 'profile-revoked@example.test', '{"display_name":"Revoked Nutritionist"}'),
  ('b5200000-0000-4000-8000-000000000009', 'profile-admin@example.test', '{"display_name":"Admin"}'),
  ('b5200000-0000-4000-8000-000000000010', 'profile-moderator@example.test', '{"display_name":"Moderator"}'),
  ('b5200000-0000-4000-8000-000000000011', 'profile-unqualified@example.test', '{"display_name":"Unqualified Coach"}'),
  ('b5200000-0000-4000-8000-000000000012', 'profile-public-coach@example.test', '{"display_name":"Public Coach"}'),
  ('b5200000-0000-4000-8000-000000000013', 'profile-unlinked-trainer@example.test', '{"display_name":"Unlinked Trainer"}');

update public.profiles set role = 'coach'
where id in (
  'b5200000-0000-4000-8000-000000000003',
  'b5200000-0000-4000-8000-000000000004',
  'b5200000-0000-4000-8000-000000000005',
  'b5200000-0000-4000-8000-000000000006',
  'b5200000-0000-4000-8000-000000000007',
  'b5200000-0000-4000-8000-000000000008',
  'b5200000-0000-4000-8000-000000000011',
  'b5200000-0000-4000-8000-000000000012',
  'b5200000-0000-4000-8000-000000000013'
);
update public.profiles set role = 'admin' where id = 'b5200000-0000-4000-8000-000000000009';
update public.profiles set role = 'moderator' where id = 'b5200000-0000-4000-8000-000000000010';
update public.profiles
set display_name = 'Private Target Name', bio = 'Synthetic member bio', goals = array['eat_better']::text[],
    share_tracking = true, protein_target_g = 145, calorie_target = 2050
where id = 'b5200000-0000-4000-8000-000000000001';

insert into public.coach_credentials (
  id, coach_id, kind, organization, title, status, verification_source,
  verified_at, professional_classification, jurisdiction_country,
  jurisdiction_region, authorization_revision, expires_on
) values
  ('b5210000-0000-4000-8000-000000000004', 'b5200000-0000-4000-8000-000000000004',
   'education', 'Synthetic Board', 'Nutrition Certificate', 'verified', 'Synthetic test',
   now(), 'nutritionist', 'US', 'NY', 1, null),
  ('b5210000-0000-4000-8000-000000000005', 'b5200000-0000-4000-8000-000000000005',
   'education', 'Synthetic Board', 'Hybrid Nutrition Certificate', 'verified', 'Synthetic test',
   now(), 'nutritionist', 'US', 'NY', 1, null),
  ('b5210000-0000-4000-8000-000000000006', 'b5200000-0000-4000-8000-000000000006',
   'education', 'Synthetic Board', 'Pending Nutrition Certificate', 'verified', 'Synthetic test',
   now(), 'nutritionist', 'US', 'NY', 1, null),
  ('b5210000-0000-4000-8000-000000000007', 'b5200000-0000-4000-8000-000000000007',
   'education', 'Synthetic Board', 'Expired Nutrition Certificate', 'verified', 'Synthetic test',
   now(), 'nutritionist', 'US', 'NY', 1, current_date - 1),
  ('b5210000-0000-4000-8000-000000000008', 'b5200000-0000-4000-8000-000000000008',
   'education', 'Synthetic Board', 'Revoked Nutrition Certificate', 'verified', 'Synthetic test',
   now(), 'nutritionist', 'US', 'NY', 1, null);

insert into public.coach_professional_capabilities (
  coach_id, capability, classification, status, jurisdiction_country,
  jurisdiction_region, credential_id, credential_revision, source, reviewed_at
) values
  ('b5200000-0000-4000-8000-000000000003', 'fitness_training', 'fitness_trainer', 'approved',
   null, 'US', null, null, 'legacy_seed', now()),
  ('b5200000-0000-4000-8000-000000000004', 'nutrition_education', 'nutritionist', 'approved',
   'US', 'NY', 'b5210000-0000-4000-8000-000000000004', 1, 'nutrition_application', now()),
  ('b5200000-0000-4000-8000-000000000005', 'nutrition_education', 'nutritionist', 'approved',
   'US', 'NY', 'b5210000-0000-4000-8000-000000000005', 1, 'nutrition_application', now()),
  ('b5200000-0000-4000-8000-000000000005', 'fitness_training', 'fitness_trainer', 'approved',
   null, 'US', null, null, 'legacy_seed', now()),
  ('b5200000-0000-4000-8000-000000000006', 'nutrition_education', 'nutritionist', 'requested',
   'US', 'NY', null, null, 'nutrition_application', null),
  ('b5200000-0000-4000-8000-000000000007', 'nutrition_education', 'nutritionist', 'approved',
   'US', 'NY', 'b5210000-0000-4000-8000-000000000007', 1, 'nutrition_application', now()),
  ('b5200000-0000-4000-8000-000000000008', 'nutrition_education', 'nutritionist', 'revoked',
   'US', 'NY', null, null, 'nutrition_application', null),
  ('b5200000-0000-4000-8000-000000000013', 'fitness_training', 'fitness_trainer', 'approved',
   null, 'US', null, null, 'legacy_seed', now());

insert into public.coach_members (coach_id, member_id) values
  ('b5200000-0000-4000-8000-000000000003', 'b5200000-0000-4000-8000-000000000001'),
  ('b5200000-0000-4000-8000-000000000004', 'b5200000-0000-4000-8000-000000000001'),
  ('b5200000-0000-4000-8000-000000000005', 'b5200000-0000-4000-8000-000000000001'),
  ('b5200000-0000-4000-8000-000000000006', 'b5200000-0000-4000-8000-000000000001'),
  ('b5200000-0000-4000-8000-000000000007', 'b5200000-0000-4000-8000-000000000001'),
  ('b5200000-0000-4000-8000-000000000008', 'b5200000-0000-4000-8000-000000000001'),
  ('b5200000-0000-4000-8000-000000000011', 'b5200000-0000-4000-8000-000000000001');

-- ACL projection and known definer/view return paths.
select extensions.ok(
  not has_table_privilege('authenticated', 'public.profiles', 'SELECT')
  and not has_table_privilege('anon', 'public.profiles', 'SELECT')
  and not has_table_privilege('service_role', 'public.profiles', 'SELECT')
  and not has_column_privilege('service_role', 'public.profiles', 'share_tracking', 'SELECT')
  and not has_column_privilege('service_role', 'public.profiles', 'protein_target_g', 'SELECT')
  and not has_column_privilege('service_role', 'public.profiles', 'calorie_target', 'SELECT'),
  'authenticated and anonymous have no broad SELECT; this schema-only clone also retains its preexisting service_role no-direct-SELECT ACL'
);
select extensions.is(
  (select array_agg(column_name::text order by column_name)
   from information_schema.column_privileges
   where table_schema = 'public' and table_name = 'profiles'
     and grantee = 'authenticated' and privilege_type = 'SELECT'),
  array[
    'bio','coach_requested','created_at','display_name','email_updates','experience','focus','goals','id',
    'instagram_url','join_mode','locale','onboarded_at','public_page','public_slug',
    'requested_professional_classification','requested_professional_region','role','specialties',
    'tiktok_url','updated_at','website_url','x_url','youtube_url'
  ]::text[],
  'authenticated SELECT is the static safe profile projection'
);
select extensions.ok(
  not has_column_privilege('authenticated', 'public.profiles', 'share_tracking', 'SELECT')
  and not has_column_privilege('authenticated', 'public.profiles', 'protein_target_g', 'SELECT')
  and not has_column_privilege('authenticated', 'public.profiles', 'calorie_target', 'SELECT')
  and not has_column_privilege('anon', 'public.profiles', 'share_tracking', 'SELECT')
  and not has_column_privilege('anon', 'public.profiles', 'protein_target_g', 'SELECT')
  and not has_column_privilege('anon', 'public.profiles', 'calorie_target', 'SELECT'),
  'no authenticated or anonymous column privilege exposes private tracking preferences'
);
select extensions.ok(
  has_column_privilege('authenticated', 'public.profiles', 'share_tracking', 'UPDATE')
  and has_column_privilege('authenticated', 'public.profiles', 'protein_target_g', 'UPDATE')
  and has_column_privilege('authenticated', 'public.profiles', 'calorie_target', 'UPDATE')
  and has_table_privilege('postgres', 'public.profiles', 'SELECT')
  and has_table_privilege('postgres', 'public.profiles', 'UPDATE'),
  'owner updates and trusted database-owner privileges remain intact'
);
select extensions.is(
  (select count(*)::integer from information_schema.columns
   where table_schema = 'public' and table_name = 'public_armory_catalog'
     and column_name in ('share_tracking', 'protein_target_g', 'calorie_target')),
  0,
  'the public Armory catalog remains a safe projection'
);
select extensions.ok(
  not exists (
    select 1 from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('admin_list_users', 'list_trainer_profiles', 'list_nutrition_education_profiles')
      and pg_get_function_result(p.oid) ~* '(share_tracking|protein_target_g|calorie_target)'
  ),
  'safe profile roster RPC result shapes omit private tracking preferences'
);
select extensions.ok(
  has_function_privilege('authenticated', 'public.read_my_profile_tracking_preferences()', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.read_linked_member_tracking_preferences(uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.list_linked_member_identities()', 'EXECUTE')
  and not has_function_privilege('anon', 'public.read_my_profile_tracking_preferences()', 'EXECUTE')
  and not has_function_privilege('anon', 'public.read_linked_member_tracking_preferences(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.list_linked_member_identities()', 'EXECUTE'),
  'Stage A scoped RPC grants remain authenticated-only'
);

-- Anonymous discovery remains through the existing explicit safe view, not profiles.
set local role anon;
select extensions.throws_ok(
  $$select id from public.profiles$$::text,
  '42501'::character(5), null::text,
  'anonymous users cannot read profiles'
);
select extensions.throws_ok(
  $$select share_tracking from public.profiles$$::text,
  '42501'::character(5), null::text,
  'anonymous users cannot read tracking preferences'
);
select extensions.lives_ok(
  $$select item.id, item.seller_label from public.public_armory_catalog item limit 1$$::text,
  'anonymous Armory discovery remains available through its safe view'
);
reset role;

-- Owner can read safe metadata and use the scoped RPC, but cannot directly project private columns.
set local role authenticated;
set local request.jwt.claims = '{"sub":"b5200000-0000-4000-8000-000000000001","role":"authenticated"}';
select extensions.is(
  (select count(*)::integer from public.profiles where id = 'b5200000-0000-4000-8000-000000000001'),
  1,
  'members can read their own safe profile projection'
);
select extensions.lives_ok(
  $$select id, role, display_name, bio, goals, experience, focus, public_slug, locale
    from public.profiles where id = 'b5200000-0000-4000-8000-000000000001'$$::text,
  'owner auth and export-safe named profile projections remain readable'
);
select extensions.throws_ok(
  $$select share_tracking from public.profiles where id = 'b5200000-0000-4000-8000-000000000001'$$::text,
  '42501'::character(5), null::text,
  'owner cannot directly select a private preference column'
);
select extensions.throws_ok(
  $$select share_tracking, protein_target_g, calorie_target
    from public.profiles where id = 'b5200000-0000-4000-8000-000000000001'$$::text,
  '42501'::character(5), null::text,
  'owner cannot directly select any private preference columns'
);
select extensions.throws_ok(
  $$select * from public.profiles where id = 'b5200000-0000-4000-8000-000000000001'$$::text,
  '42501'::character(5), null::text,
  'whole-row star cannot reconstruct private preference columns'
);
select extensions.throws_ok(
  $$select to_jsonb(p) from public.profiles p where p.id = 'b5200000-0000-4000-8000-000000000001'$$::text,
  '42501'::character(5), null::text,
  'whole-row JSON cannot reconstruct private preference columns'
);
select extensions.lives_ok(
  $$update public.profiles
    set share_tracking = false, protein_target_g = 0, calorie_target = null
    where id = 'b5200000-0000-4000-8000-000000000001'$$::text,
  'owner can update private preferences without a returning projection'
);
select extensions.is(
  (select share_tracking from public.read_my_profile_tracking_preferences()),
  false,
  'owner RPC preserves false after the direct-read restriction'
);
select extensions.is(
  (select protein_target_g from public.read_my_profile_tracking_preferences()),
  0,
  'owner RPC preserves zero after the direct-read restriction'
);
select extensions.is(
  (select calorie_target from public.read_my_profile_tracking_preferences()),
  null::integer,
  'owner RPC preserves null after the direct-read restriction'
);
reset role;

-- Unrelated members cannot read another member's safe row or private columns.
set local role authenticated;
set local request.jwt.claims = '{"sub":"b5200000-0000-4000-8000-000000000002","role":"authenticated"}';
select extensions.is(
  (select count(*)::integer from public.profiles where id = 'b5200000-0000-4000-8000-000000000001'),
  0,
  'unrelated members do not gain a safe-profile row through the link branch'
);
select extensions.throws_ok(
  $$select protein_target_g from public.profiles where id = 'b5200000-0000-4000-8000-000000000001'$$::text,
  '42501'::character(5), null::text,
  'unrelated members cannot directly read private preferences'
);
select extensions.is(
  (select count(*)::integer from public.profiles where id = 'b5200000-0000-4000-8000-000000000012'),
  1,
  'safe public coach metadata remains discoverable'
);
select extensions.throws_ok(
  $$select calorie_target from public.profiles where id = 'b5200000-0000-4000-8000-000000000012'$$::text,
  '42501'::character(5), null::text,
  'public coach visibility does not reveal private preferences'
);
reset role;

-- Restore the shared positive fixture after the owner RPC/update test above.
set local role authenticated;
set local request.jwt.claims = '{"sub":"b5200000-0000-4000-8000-000000000001","role":"authenticated"}';
update public.profiles set share_tracking = true, protein_target_g = 145, calorie_target = 2050
where id = 'b5200000-0000-4000-8000-000000000001';
reset role;

-- A linked approved trainer keeps safe metadata access even when sharing is off; the private
-- tracking RPC continues to require sharing and the trainer cannot update the member row.
set local role authenticated;
set local request.jwt.claims = '{"sub":"b5200000-0000-4000-8000-000000000003","role":"authenticated"}';
select extensions.is(
  (select count(*)::integer from public.profiles
   where id = 'b5200000-0000-4000-8000-000000000001' and bio = 'Synthetic member bio'),
  1,
  'linked approved trainers retain only the existing safe member metadata branch'
);
select extensions.throws_ok(
  $$select share_tracking from public.profiles where id = 'b5200000-0000-4000-8000-000000000001'$$::text,
  '42501'::character(5), null::text,
  'linked trainers cannot directly select private preferences even when shared'
);
select extensions.throws_ok(
  $$select p.protein_target_g
    from public.profiles p
    join public.coach_members cm on cm.member_id = p.id
    where cm.coach_id = 'b5200000-0000-4000-8000-000000000003'
      and p.id = 'b5200000-0000-4000-8000-000000000001'$$::text,
  '42501'::character(5), null::text,
  'ordinary authenticated joins cannot project private preference columns'
);
select extensions.is(
  (select protein_target_g from public.read_linked_member_tracking_preferences('b5200000-0000-4000-8000-000000000001')),
  145,
  'approved linked trainers retain the shared-preference RPC'
);
select extensions.lives_ok(
  $$update public.profiles set protein_target_g = 999
    where id = 'b5200000-0000-4000-8000-000000000001'$$::text,
  'trainer updates are safely filtered by the existing owner-only update policy'
);
select extensions.throws_ok(
  $$select to_jsonb(p) from public.profiles p where p.id = 'b5200000-0000-4000-8000-000000000001'$$::text,
  '42501'::character(5), null::text,
  'linked trainers cannot reconstruct private fields through whole-row JSON'
);
reset role;
select extensions.is(
  (select protein_target_g from public.profiles where id = 'b5200000-0000-4000-8000-000000000001'),
  145,
  'trainer update cannot change the member preference value'
);

-- The member turns sharing off. Safe linked metadata remains, but the existing tracking RPC closes.
set local role authenticated;
set local request.jwt.claims = '{"sub":"b5200000-0000-4000-8000-000000000001","role":"authenticated"}';
update public.profiles set share_tracking = false, protein_target_g = 0, calorie_target = null
where id = 'b5200000-0000-4000-8000-000000000001';
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"b5200000-0000-4000-8000-000000000003","role":"authenticated"}';
select extensions.is(
  (select count(*)::integer from public.profiles
   where id = 'b5200000-0000-4000-8000-000000000001' and display_name = 'Private Target Name'),
  1,
  'safe trainer metadata remains available when preference sharing is off'
);
select extensions.is(
  (select count(*)::integer from public.read_linked_member_tracking_preferences('b5200000-0000-4000-8000-000000000001')),
  0,
  'share-off closes the existing linked tracking preference RPC'
);
select extensions.is(
  (select count(*)::integer from public.list_linked_member_identities()),
  1,
  'share-off does not remove the separately scoped identity projection'
);
reset role;

-- Restore sharing for subsequent capability checks using the owner path.
set local role authenticated;
set local request.jwt.claims = '{"sub":"b5200000-0000-4000-8000-000000000001","role":"authenticated"}';
update public.profiles set share_tracking = true, protein_target_g = 145, calorie_target = 2050
where id = 'b5200000-0000-4000-8000-000000000001';
reset role;

-- Nutrition-only professionals receive only the Stage A identity projection, not the member row.
set local role authenticated;
set local request.jwt.claims = '{"sub":"b5200000-0000-4000-8000-000000000004","role":"authenticated"}';
select extensions.is(
  (select count(*)::integer from public.profiles where id = 'b5200000-0000-4000-8000-000000000001'),
  0,
  'nutrition-only capability does not grant direct linked member profile rows'
);
select extensions.is(
  (select count(*)::integer from public.list_linked_member_identities()),
  1,
  'nutrition-only professionals retain the minimal current-linked identity RPC'
);
select extensions.is(
  (select display_name from public.list_linked_member_identities()),
  'Private Target Name',
  'nutrition identity RPC exposes the linked display name only'
);
select extensions.is(
  (select count(*)::integer from public.read_linked_member_tracking_preferences('b5200000-0000-4000-8000-000000000001')),
  0,
  'nutrition-only capability does not gain trainer tracking access'
);
reset role;

-- A credential revision change immediately removes the nutrition-only identity grant.
update public.coach_credentials set authorization_revision = 2
where id = 'b5210000-0000-4000-8000-000000000004';
set local role authenticated;
set local request.jwt.claims = '{"sub":"b5200000-0000-4000-8000-000000000004","role":"authenticated"}';
select extensions.is(
  (select count(*)::integer from public.list_linked_member_identities()),
  0,
  'changed credential revision immediately closes identity access'
);
reset role;

-- Hybrid access follows its approved fitness capability, while pending/expired/revoked/unqualified
-- and unlinked profiles do not qualify for the member metadata branch.
set local role authenticated;
set local request.jwt.claims = '{"sub":"b5200000-0000-4000-8000-000000000005","role":"authenticated"}';
select extensions.is(
  (select count(*)::integer from public.profiles where id = 'b5200000-0000-4000-8000-000000000001'),
  1,
  'approved hybrid retains trainer-scoped safe metadata access'
);
select extensions.is(
  (select protein_target_g from public.read_linked_member_tracking_preferences('b5200000-0000-4000-8000-000000000001')),
  145,
  'approved hybrid retains tracker access through fitness capability'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"b5200000-0000-4000-8000-000000000006","role":"authenticated"}';
select extensions.is((select count(*)::integer from public.profiles where id = 'b5200000-0000-4000-8000-000000000001'), 0,
  'pending professional cannot read linked member metadata');
select extensions.is((select count(*)::integer from public.list_linked_member_identities()), 0,
  'pending professional receives no identity RPC rows');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"b5200000-0000-4000-8000-000000000007","role":"authenticated"}';
select extensions.is((select count(*)::integer from public.profiles where id = 'b5200000-0000-4000-8000-000000000001'), 0,
  'expired professional cannot read linked member metadata');
select extensions.is((select count(*)::integer from public.list_linked_member_identities()), 0,
  'expired professional receives no identity RPC rows');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"b5200000-0000-4000-8000-000000000008","role":"authenticated"}';
select extensions.is((select count(*)::integer from public.profiles where id = 'b5200000-0000-4000-8000-000000000001'), 0,
  'revoked professional cannot read linked member metadata');
select extensions.is((select count(*)::integer from public.list_linked_member_identities()), 0,
  'revoked professional receives no identity RPC rows');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"b5200000-0000-4000-8000-000000000011","role":"authenticated"}';
select extensions.is((select count(*)::integer from public.profiles where id = 'b5200000-0000-4000-8000-000000000001'), 0,
  'unqualified coach link does not grant member metadata');
select extensions.is((select count(*)::integer from public.list_linked_member_identities()), 0,
  'unqualified coach receives no identity RPC rows');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"b5200000-0000-4000-8000-000000000013","role":"authenticated"}';
select extensions.is((select count(*)::integer from public.profiles where id = 'b5200000-0000-4000-8000-000000000001'), 0,
  'approved but unlinked trainer cannot read the member profile');
select extensions.is((select count(*)::integer from public.list_linked_member_identities()), 0,
  'approved but unlinked trainer gets no identity rows');
reset role;

-- Admins preserve safe metadata visibility but have no private preference or identity-RPC bypass.
set local role authenticated;
set local request.jwt.claims = '{"sub":"b5200000-0000-4000-8000-000000000009","role":"authenticated"}';
select extensions.is(
  (select count(*)::integer from public.profiles),
  13,
  'admins retain safe metadata visibility across profiles'
);
select extensions.throws_ok(
  $$select calorie_target from public.profiles where id = 'b5200000-0000-4000-8000-000000000001'$$::text,
  '42501'::character(5), null::text,
  'admin safe metadata access does not expose private preferences'
);
select extensions.is((select count(*)::integer from public.list_linked_member_identities()), 0,
  'admin cannot use the scoped identity RPC as a member directory');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"b5200000-0000-4000-8000-000000000010","role":"authenticated"}';
select extensions.is(
  (select count(*)::integer from public.profiles where id = 'b5200000-0000-4000-8000-000000000010'),
  1,
  'moderators retain their own safe profile row'
);
select extensions.is(
  (select count(*)::integer from public.profiles where id = 'b5200000-0000-4000-8000-000000000001'),
  0,
  'moderators do not receive admin profile visibility'
);
select extensions.throws_ok(
  $$select share_tracking from public.profiles where id = 'b5200000-0000-4000-8000-000000000010'$$::text,
  '42501'::character(5), null::text,
  'moderators cannot read even their own private preferences directly'
);
reset role;

-- A role downgrade or owner link withdrawal immediately removes the linked safe metadata branch.
update public.profiles set role = 'member' where id = 'b5200000-0000-4000-8000-000000000003';
set local role authenticated;
set local request.jwt.claims = '{"sub":"b5200000-0000-4000-8000-000000000003","role":"authenticated"}';
select extensions.is(
  (select count(*)::integer from public.profiles where id = 'b5200000-0000-4000-8000-000000000001'),
  0,
  'role downgrade removes linked metadata access'
);
select extensions.is((select count(*)::integer from public.list_linked_member_identities()), 0,
  'role downgrade removes scoped identity access');
reset role;
update public.profiles set role = 'coach' where id = 'b5200000-0000-4000-8000-000000000003';
insert into public.coach_professional_capabilities (
  coach_id, capability, classification, status, jurisdiction_country, jurisdiction_region, source
) values (
  'b5200000-0000-4000-8000-000000000003', 'fitness_training', 'fitness_trainer', 'approved', null, 'US', 'legacy_seed'
)
on conflict (coach_id, capability, classification, jurisdiction_region)
do update set status = 'approved', credential_id = null, credential_revision = null, source = 'legacy_seed';
insert into public.coach_members (coach_id, member_id)
values ('b5200000-0000-4000-8000-000000000003', 'b5200000-0000-4000-8000-000000000001')
on conflict (coach_id, member_id) do nothing;
select extensions.ok(
  private.has_professional_capability('b5200000-0000-4000-8000-000000000003', 'fitness_training'),
  'synthetic trainer capability is restored for the next independent link test'
);
select extensions.is(
  (select count(*)::integer from public.coach_members
   where coach_id = 'b5200000-0000-4000-8000-000000000003'
     and member_id = 'b5200000-0000-4000-8000-000000000001'),
  1,
  'exact trainer-member link exists after role restoration'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"b5200000-0000-4000-8000-000000000003","role":"authenticated"}';
select extensions.is(
  (select count(*)::integer from public.profiles where id = 'b5200000-0000-4000-8000-000000000001'),
  1,
  'restored approved trainer successfully reads the linked safe profile before withdrawal'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"b5200000-0000-4000-8000-000000000001","role":"authenticated"}';
delete from public.coach_members
where member_id = 'b5200000-0000-4000-8000-000000000001'
  and coach_id = 'b5200000-0000-4000-8000-000000000003'
returning coach_id, member_id;
reset role;
select extensions.is(
  (select count(*)::integer from public.coach_members
   where coach_id = 'b5200000-0000-4000-8000-000000000003'
     and member_id = 'b5200000-0000-4000-8000-000000000001'),
  0,
  'owner DELETE RETURNING removes the one exact current link'
);
set local role authenticated;
set local request.jwt.claims = '{"sub":"b5200000-0000-4000-8000-000000000003","role":"authenticated"}';
select extensions.is(
  (select count(*)::integer from public.profiles where id = 'b5200000-0000-4000-8000-000000000001'),
  0,
  'withdrawn link immediately removes safe member metadata access'
);
select extensions.is((select count(*)::integer from public.list_linked_member_identities()), 0,
  'withdrawn link immediately removes identity RPC access');
select extensions.is(
  (select count(*)::integer from public.read_linked_member_tracking_preferences('b5200000-0000-4000-8000-000000000001')),
  0,
  'withdrawn link immediately removes scoped tracker preference access'
);
reset role;

select * from extensions.finish();
rollback;
