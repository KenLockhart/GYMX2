-- Public profile and credential APIs apply the Coach visibility rule and reveal no hidden account.
begin;
select plan(23);

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('fb0c0000-0000-4000-8000-0000000000a1', 'visibility-admin@example.test', now(), '{"display_name":"Admin","account_type":"member"}'),
  ('fb0c0000-0000-4000-8000-000000000001', 'visibility-legacy@example.test', now(), '{"display_name":"Legacy","account_type":"coach"}'),
  ('fb0c0000-0000-4000-8000-000000000002', 'visibility-inactive@example.test', now(), '{"display_name":"Inactive","account_type":"coach"}'),
  ('fb0c0000-0000-4000-8000-000000000003', 'visibility-lapsed@example.test', now(), '{"display_name":"Lapsed","account_type":"coach"}'),
  ('fb0c0000-0000-4000-8000-000000000004', 'visibility-active@example.test', now(), '{"display_name":"Active","account_type":"coach"}'),
  ('fb0c0000-0000-4000-8000-000000000005', 'visibility-former@example.test', now(), '{"display_name":"Former Coach","account_type":"member"}');

update public.profiles set role = 'admin'
where id = 'fb0c0000-0000-4000-8000-0000000000a1';
update public.profiles
set role = 'coach', public_page = true, public_slug = case id
  when 'fb0c0000-0000-4000-8000-000000000001' then 'legacy-visible'
  when 'fb0c0000-0000-4000-8000-000000000002' then 'inactive-hidden'
  when 'fb0c0000-0000-4000-8000-000000000003' then 'lapsed-hidden'
  when 'fb0c0000-0000-4000-8000-000000000004' then 'active-visible'
end
where id in (
  'fb0c0000-0000-4000-8000-000000000001', 'fb0c0000-0000-4000-8000-000000000002',
  'fb0c0000-0000-4000-8000-000000000003', 'fb0c0000-0000-4000-8000-000000000004'
);
update public.profiles set public_page = true, public_slug = 'former-hidden'
where id = 'fb0c0000-0000-4000-8000-000000000005';

insert into public.coach_activations (
  coach_id, plan, registered_at, onboarding_completed_at, activated_at, membership_lapsed_at
) values
  ('fb0c0000-0000-4000-8000-000000000002', 'coach', now() - interval '2 days', null, null, null),
  ('fb0c0000-0000-4000-8000-000000000003', 'coach', now() - interval '60 days', now() - interval '60 days', now() - interval '60 days', now() - interval '31 days'),
  ('fb0c0000-0000-4000-8000-000000000004', 'coach', now() - interval '2 days', now(), now(), null);
insert into public.platform_test_entitlements (member_id, tier, grant_reason, granted_by)
values ('fb0c0000-0000-4000-8000-000000000004', 'coach', 'Visibility test fixture', 'fb0c0000-0000-4000-8000-0000000000a1');

insert into public.coach_credentials (
  coach_id, kind, organization, title, document_path, status, verification_source, verified_by, verified_at
) values
  ('fb0c0000-0000-4000-8000-000000000001', 'certification', 'Test Issuer', 'Legacy Cert', 'legacy/cert.pdf', 'verified', 'test fixture', 'fb0c0000-0000-4000-8000-0000000000a1', now()),
  ('fb0c0000-0000-4000-8000-000000000002', 'certification', 'Test Issuer', 'Inactive Cert', 'inactive/cert.pdf', 'verified', 'test fixture', 'fb0c0000-0000-4000-8000-0000000000a1', now()),
  ('fb0c0000-0000-4000-8000-000000000003', 'certification', 'Test Issuer', 'Lapsed Cert', 'lapsed/cert.pdf', 'verified', 'test fixture', 'fb0c0000-0000-4000-8000-0000000000a1', now()),
  ('fb0c0000-0000-4000-8000-000000000004', 'certification', 'Test Issuer', 'Active Cert', 'active/cert.pdf', 'verified', 'test fixture', 'fb0c0000-0000-4000-8000-0000000000a1', now()),
  ('fb0c0000-0000-4000-8000-000000000005', 'certification', 'Test Issuer', 'Former Cert', 'former/cert.pdf', 'verified', 'test fixture', 'fb0c0000-0000-4000-8000-0000000000a1', now());

select ok(not has_function_privilege('anon', 'public.list_public_coach_pages(text)', 'EXECUTE'),
  'anonymous callers cannot execute the service-role page lookup');
select ok(not has_function_privilege('authenticated', 'public.list_public_coach_pages(text)', 'EXECUTE'),
  'authenticated callers cannot execute the service-role page lookup');
select ok(has_function_privilege('service_role', 'public.list_public_coach_pages(text)', 'EXECUTE'),
  'the service role can execute the public page lookup');
select ok((select proconfig @> array['search_path=""']
  from pg_proc where oid = 'public.list_public_coach_pages(text)'::regprocedure),
  'the page lookup pins its search_path');
select ok((select proconfig @> array['search_path=""']
  from pg_proc where oid = 'public.verified_coaches()'::regprocedure),
  'verified coach discovery pins its search_path');
select ok(not has_function_privilege('anon', 'public.verified_coaches()', 'EXECUTE'),
  'anonymous callers cannot execute verified coach discovery');
select ok(has_function_privilege('authenticated', 'public.verified_coaches()', 'EXECUTE'),
  'authenticated callers retain verified coach discovery');

set local role service_role;
select is((select count(*)::int from public.list_public_coach_pages(null)), 2,
  'only the visible opted-in legacy Coach and active Coach are listed');
select ok(exists (select 1 from public.list_public_coach_pages(null) where public_slug = 'legacy-visible'),
  'a legacy Coach without an activation remains visible');
select ok(exists (select 1 from public.list_public_coach_pages(null) where public_slug = 'active-visible'),
  'an activated Coach in good standing remains visible');
select ok(not exists (select 1 from public.list_public_coach_pages(null) where public_slug = 'inactive-hidden'),
  'an unactivated self-registered Coach is hidden');
select ok(not exists (select 1 from public.list_public_coach_pages(null) where public_slug = 'lapsed-hidden'),
  'a Coach more than 30 days past lapse is hidden');
select ok(not exists (select 1 from public.list_public_coach_pages(null) where public_slug = 'former-hidden'),
  'a former Coach role is not listed');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"fb0c0000-0000-4000-8000-000000000005","role":"authenticated"}';
select ok(exists (select 1 from public.verified_coaches() where coach_id = 'fb0c0000-0000-4000-8000-000000000001'),
  'verified legacy Coach credentials remain discoverable');
select ok(exists (select 1 from public.verified_coaches() where coach_id = 'fb0c0000-0000-4000-8000-000000000004'),
  'verified active Coach credentials remain discoverable');
select ok(not exists (select 1 from public.verified_coaches() where coach_id = 'fb0c0000-0000-4000-8000-000000000002'),
  'verified credentials for an unactivated Coach are hidden');
select ok(not exists (select 1 from public.verified_coaches() where coach_id = 'fb0c0000-0000-4000-8000-000000000003'),
  'verified credentials for a day-31-lapsed Coach are hidden');
select ok(not exists (select 1 from public.verified_coaches() where coach_id = 'fb0c0000-0000-4000-8000-000000000005'),
  'a legacy account no longer holding the Coach role is hidden');
select is((select count(*)::int from public.public_coach_credentials('fb0c0000-0000-4000-8000-000000000001')),
  1, 'the public credential detail RPC preserves legacy Coach credentials');
select is((select count(*)::int from public.public_coach_credentials('fb0c0000-0000-4000-8000-000000000004')),
  1, 'the public credential detail RPC returns active Coach credentials');
select is((select count(*)::int from public.public_coach_credentials('fb0c0000-0000-4000-8000-000000000002')),
  0, 'the public credential detail RPC hides unactivated Coaches');
select is((select count(*)::int from public.public_coach_credentials('fb0c0000-0000-4000-8000-000000000003')),
  0, 'the public credential detail RPC hides day-31-lapsed Coaches');
select is((select count(*)::int from public.public_coach_credentials('fb0c0000-0000-4000-8000-000000000005')),
  0, 'the public credential detail RPC hides former Coaches');
reset role;

select * from finish();
rollback;
