-- Trusted publication boundary: an authenticated owner writes their own draft and invokes the
-- public RPC. Failed activation must not grant activation/capabilities or publish a profile.
begin;
select plan(118);

set local role service_role;
insert into storage.objects (bucket_id, name, owner, metadata) values
  ('coach-photos', 'fa0c0000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000001.jpg', 'fa0c0000-0000-4000-8000-000000000001', '{"mimetype":"image/jpeg","size":1024}'::jsonb),
  ('coach-photos', 'fa0c0000-0000-4000-8000-000000000002/20000000-0000-4000-8000-000000000001.jpg', 'fa0c0000-0000-4000-8000-000000000002', '{"mimetype":"image/jpeg","size":1024}'::jsonb),
  ('coach-photos', 'fa0c0000-0000-4000-8000-000000000003/20000000-0000-4000-8000-000000000001.jpg', 'fa0c0000-0000-4000-8000-000000000003', '{"mimetype":"image/jpeg","size":1024}'::jsonb),
  ('coach-photos', 'fa0c0000-0000-4000-8000-000000000004/20000000-0000-4000-8000-000000000001.jpg', 'fa0c0000-0000-4000-8000-000000000004', '{"mimetype":"image/jpeg","size":1024}'::jsonb),
  ('coach-photos', 'fa0c0000-0000-4000-8000-000000000005/20000000-0000-4000-8000-000000000001.jpg', 'fa0c0000-0000-4000-8000-000000000005', '{"mimetype":"image/jpeg","size":1024}'::jsonb),
  ('coach-photos', 'fa0c0000-0000-4000-8000-000000000006/20000000-0000-4000-8000-000000000001.jpg', 'fa0c0000-0000-4000-8000-000000000006', '{"mimetype":"image/jpeg","size":1024}'::jsonb),
  ('coach-photos', 'fa0c0000-0000-4000-8000-000000000007/20000000-0000-4000-8000-000000000001.jpg', 'fa0c0000-0000-4000-8000-000000000007', '{"mimetype":"image/jpeg","size":1024}'::jsonb),
  ('coach-photos', 'fa0c0000-0000-4000-8000-000000000008/20000000-0000-4000-8000-000000000001.jpg', 'fa0c0000-0000-4000-8000-000000000008', '{"mimetype":"image/jpeg","size":1024}'::jsonb),
  ('coach-photos', 'fa0c0000-0000-4000-8000-000000000009/20000000-0000-4000-8000-000000000001.jpg', 'fa0c0000-0000-4000-8000-000000000009', '{"mimetype":"image/jpeg","size":1024}'::jsonb),
  ('coach-photos', 'fa0c0000-0000-4000-8000-00000000000a/20000000-0000-4000-8000-000000000001.jpg', 'fa0c0000-0000-4000-8000-00000000000a', '{"mimetype":"image/jpeg","size":1024}'::jsonb),
  ('coach-photos', 'fa0c0000-0000-4000-8000-00000000000b/20000000-0000-4000-8000-000000000001.jpg', 'fa0c0000-0000-4000-8000-00000000000b', '{"mimetype":"image/jpeg","size":1024}'::jsonb),
  ('coach-photos', 'fa0c0000-0000-4000-8000-00000000000c/20000000-0000-4000-8000-000000000001.jpg', 'fa0c0000-0000-4000-8000-00000000000c', '{"mimetype":"image/jpeg","size":1024}'::jsonb),
  ('coach-photos', 'fa0c0000-0000-4000-8000-00000000000d/20000000-0000-4000-8000-000000000001.jpg', 'fa0c0000-0000-4000-8000-00000000000d', '{"mimetype":"image/jpeg","size":1024}'::jsonb),
  ('coach-photos', 'fa0c0000-0000-4000-8000-00000000000e/20000000-0000-4000-8000-000000000001.jpg', 'fa0c0000-0000-4000-8000-00000000000e', '{"mimetype":"image/jpeg","size":1024}'::jsonb),
  ('coach-photos', 'fa0c0000-0000-4000-8000-00000000000f/20000000-0000-4000-8000-000000000001.jpg', 'fa0c0000-0000-4000-8000-00000000000f', '{"mimetype":"image/jpeg","size":1024}'::jsonb),
  ('coach-photos', 'fa0c0000-0000-4000-8000-000000000010/20000000-0000-4000-8000-000000000001.jpg', 'fa0c0000-0000-4000-8000-000000000010', '{"mimetype":"image/jpeg","size":1024}'::jsonb),
  ('coach-photos', 'fa0c0000-0000-4000-8000-000000000009/20000000-0000-4000-8000-000000000003.svg', 'fa0c0000-0000-4000-8000-000000000009', '{"mimetype":"image/jpeg","size":1024}'::jsonb);
reset role;

create function pg_temp.valid_coach_draft() returns jsonb
language sql immutable as $$
  select jsonb_build_object(
    'headline', 'Strength coaching',
    'location', 'New York',
    'formats', jsonb_build_array('online'),
    'experienceYears', 0,
    'specialties', jsonb_build_array('Strength'),
    'about', jsonb_build_object(
      'intro', 'I help people build strength with patient coaching, thoughtful plans, and steady progress.'
    ),
    'populations', jsonb_build_array(jsonb_build_object('label', 'Complete beginners')),
    'style', jsonb_build_object(
      'motivation', jsonb_build_object('primary', 'encouraging'),
      'structure', jsonb_build_object('primary', 'moderate'),
      'communication', jsonb_build_object('primary', 'educational'),
      'accountability', jsonb_build_object('primary', 'weekly'),
      'relationship', jsonb_build_object('primary', 'mentor')
    ),
    'loveLanguages', jsonb_build_object('primary', 'encouragement'),
    'coaching', jsonb_build_object('included', jsonb_build_array('Personalized training plans')),
    'packages', jsonb_build_array(jsonb_build_object(
      'name', 'Starter', 'kind', 'monthly', 'priceCents', 10000
    )),
    'policies', jsonb_build_object('cancellation', 'Cancel any time with notice.')
  );
$$;
grant execute on function pg_temp.valid_coach_draft() to authenticated;

select ok(not has_function_privilege('authenticated', 'private.publish_coach_draft(uuid)', 'EXECUTE'),
  'authenticated owners cannot call the private publishing helper');

select set_config('request.jwt.claims', '{"role":"service_role"}', true);
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('fa0c0000-0000-4000-8000-0000000000a1', 'publish-admin@example.test', now(), '{"display_name":"Admin","account_type":"member"}'),
  ('fa0c0000-0000-4000-8000-000000000001', 'publish-01@example.test', now(), '{"display_name":"Owner 01","account_type":"coach"}'),
  ('fa0c0000-0000-4000-8000-000000000002', 'publish-02@example.test', now(), '{"display_name":"Owner 02","account_type":"coach"}'),
  ('fa0c0000-0000-4000-8000-000000000003', 'publish-03@example.test', now(), '{"display_name":"Owner 03","account_type":"coach"}'),
  ('fa0c0000-0000-4000-8000-000000000004', 'publish-04@example.test', now(), '{"display_name":"Owner 04","account_type":"coach"}'),
  ('fa0c0000-0000-4000-8000-000000000005', 'publish-05@example.test', now(), '{"display_name":"Owner 05","account_type":"coach"}'),
  ('fa0c0000-0000-4000-8000-000000000006', 'publish-06@example.test', now(), '{"display_name":"Owner 06","account_type":"coach"}'),
  ('fa0c0000-0000-4000-8000-000000000007', 'publish-07@example.test', now(), '{"display_name":"Owner 07","account_type":"coach"}'),
  ('fa0c0000-0000-4000-8000-000000000008', 'publish-08@example.test', now(), '{"display_name":"Owner 08","account_type":"coach"}'),
  ('fa0c0000-0000-4000-8000-000000000009', 'publish-09@example.test', now(), '{"display_name":"Owner 09","account_type":"coach"}'),
  ('fa0c0000-0000-4000-8000-00000000000a', 'publish-10@example.test', now(), '{"display_name":"Owner 10","account_type":"coach"}'),
  ('fa0c0000-0000-4000-8000-00000000000b', 'publish-11@example.test', now(), '{"display_name":"Owner 11","account_type":"coach"}'),
  ('fa0c0000-0000-4000-8000-00000000000c', 'publish-12@example.test', now(), '{"display_name":"Owner 12","account_type":"coach"}'),
  ('fa0c0000-0000-4000-8000-00000000000d', 'publish-13@example.test', now(), '{"display_name":"Owner 13","account_type":"coach"}'),
  ('fa0c0000-0000-4000-8000-00000000000e', 'publish-14@example.test', now(), '{"display_name":"Owner 14","account_type":"coach"}'),
  ('fa0c0000-0000-4000-8000-00000000000f', 'publish-15@example.test', now(), '{"display_name":"Owner 15","account_type":"coach"}'),
  ('fa0c0000-0000-4000-8000-000000000010', 'publish-16@example.test', now(), '{"display_name":"Owner 16","account_type":"coach"}');
update public.profiles set role = 'coach' where id in (
  'fa0c0000-0000-4000-8000-000000000001', 'fa0c0000-0000-4000-8000-000000000002',
  'fa0c0000-0000-4000-8000-000000000003', 'fa0c0000-0000-4000-8000-000000000004',
  'fa0c0000-0000-4000-8000-000000000005', 'fa0c0000-0000-4000-8000-000000000006',
  'fa0c0000-0000-4000-8000-000000000007', 'fa0c0000-0000-4000-8000-000000000008',
  'fa0c0000-0000-4000-8000-000000000009', 'fa0c0000-0000-4000-8000-00000000000a',
  'fa0c0000-0000-4000-8000-00000000000b', 'fa0c0000-0000-4000-8000-00000000000c',
  'fa0c0000-0000-4000-8000-00000000000d', 'fa0c0000-0000-4000-8000-00000000000e',
  'fa0c0000-0000-4000-8000-00000000000f', 'fa0c0000-0000-4000-8000-000000000010'
);
insert into public.coach_activations (coach_id, plan)
select id, 'coach' from (values
  ('fa0c0000-0000-4000-8000-000000000001'::uuid), ('fa0c0000-0000-4000-8000-000000000002'::uuid),
  ('fa0c0000-0000-4000-8000-000000000003'::uuid), ('fa0c0000-0000-4000-8000-000000000004'::uuid),
  ('fa0c0000-0000-4000-8000-000000000005'::uuid), ('fa0c0000-0000-4000-8000-000000000006'::uuid),
  ('fa0c0000-0000-4000-8000-000000000007'::uuid), ('fa0c0000-0000-4000-8000-000000000008'::uuid),
  ('fa0c0000-0000-4000-8000-000000000009'::uuid), ('fa0c0000-0000-4000-8000-00000000000a'::uuid),
  ('fa0c0000-0000-4000-8000-00000000000b'::uuid), ('fa0c0000-0000-4000-8000-00000000000c'::uuid),
  ('fa0c0000-0000-4000-8000-00000000000d'::uuid), ('fa0c0000-0000-4000-8000-00000000000e'::uuid),
  ('fa0c0000-0000-4000-8000-00000000000f'::uuid), ('fa0c0000-0000-4000-8000-000000000010'::uuid)
) as owners(id);
insert into public.platform_test_entitlements (member_id, tier, grant_reason, granted_by)
select id, 'coach', 'Local publish-validation fixture', 'fa0c0000-0000-4000-8000-0000000000a1'
from (values
  ('fa0c0000-0000-4000-8000-000000000001'::uuid), ('fa0c0000-0000-4000-8000-000000000002'::uuid),
  ('fa0c0000-0000-4000-8000-000000000003'::uuid), ('fa0c0000-0000-4000-8000-000000000004'::uuid),
  ('fa0c0000-0000-4000-8000-000000000005'::uuid), ('fa0c0000-0000-4000-8000-000000000006'::uuid),
  ('fa0c0000-0000-4000-8000-000000000007'::uuid), ('fa0c0000-0000-4000-8000-000000000008'::uuid),
  ('fa0c0000-0000-4000-8000-000000000009'::uuid), ('fa0c0000-0000-4000-8000-00000000000a'::uuid),
  ('fa0c0000-0000-4000-8000-00000000000b'::uuid), ('fa0c0000-0000-4000-8000-00000000000c'::uuid),
  ('fa0c0000-0000-4000-8000-00000000000d'::uuid), ('fa0c0000-0000-4000-8000-00000000000e'::uuid),
  ('fa0c0000-0000-4000-8000-00000000000f'::uuid), ('fa0c0000-0000-4000-8000-000000000010'::uuid)
) as owners(id);

-- Incomplete/malformed groups, blank photos and blocked claims cannot activate or grant tools.
set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok($$insert into public.coach_profile_drafts (coach_id, data, photo_path)
  values ('fa0c0000-0000-4000-8000-000000000001', jsonb_set(pg_temp.valid_coach_draft(), '{headline}', to_jsonb(' '::text)),
  'fa0c0000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000001.jpg')$$, 'owner 01 writes an incomplete draft');
select throws_ok($$select public.activate_coach_account()$$, 'P0001', 'Finish every required profile section before publishing',
  'missing headline blocks activation');
reset role;
select ok(not exists (select 1 from public.coach_activations where coach_id = 'fa0c0000-0000-4000-8000-000000000001' and activated_at is not null), 'missing headline leaves activation incomplete');
select is((select count(*)::int from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-000000000001'), 0, 'missing headline publishes no profile');
select is((select count(*)::int from public.coach_professional_capabilities where coach_id = 'fa0c0000-0000-4000-8000-000000000001' and capability = 'fitness_training' and status = 'approved'), 0, 'missing headline grants no trainer capability');

set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok($$insert into public.coach_profile_drafts (coach_id, data, photo_path)
  values ('fa0c0000-0000-4000-8000-000000000002', jsonb_set(pg_temp.valid_coach_draft(), '{packages,0,priceCents}', '"free"'::jsonb),
  'fa0c0000-0000-4000-8000-000000000002/20000000-0000-4000-8000-000000000001.jpg')$$, 'owner 02 writes a malformed package');
select throws_ok($$select public.activate_coach_account()$$, 'P0001', 'Finish every required profile section before publishing',
  'malformed package price blocks activation instead of being reset by readDraft');
reset role;
select ok(not exists (select 1 from public.coach_activations where coach_id = 'fa0c0000-0000-4000-8000-000000000002' and activated_at is not null), 'malformed package leaves activation incomplete');
select is((select count(*)::int from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-000000000002'), 0, 'malformed package publishes no profile');
select is((select count(*)::int from public.coach_professional_capabilities where coach_id = 'fa0c0000-0000-4000-8000-000000000002' and capability = 'fitness_training' and status = 'approved'), 0, 'malformed package grants no trainer capability');

set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-000000000003","role":"authenticated"}';
select lives_ok($$insert into public.coach_profile_drafts (coach_id, data, photo_path)
  values ('fa0c0000-0000-4000-8000-000000000003', pg_temp.valid_coach_draft() - 'formats',
  'fa0c0000-0000-4000-8000-000000000003/20000000-0000-4000-8000-000000000001.jpg')$$, 'owner 03 writes a draft with formats omitted');
select throws_ok($$select public.activate_coach_account()$$, 'P0001', 'Finish every required profile section before publishing',
  'missing formats block activation');
reset role;
select ok(not exists (select 1 from public.coach_activations where coach_id = 'fa0c0000-0000-4000-8000-000000000003' and activated_at is not null), 'missing formats leave activation incomplete');
select is((select count(*)::int from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-000000000003'), 0, 'missing formats publish no profile');
select is((select count(*)::int from public.coach_professional_capabilities where coach_id = 'fa0c0000-0000-4000-8000-000000000003' and capability = 'fitness_training' and status = 'approved'), 0, 'missing formats grant no trainer capability');

set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-000000000004","role":"authenticated"}';
select lives_ok($$insert into public.coach_profile_drafts (coach_id, data, photo_path)
  values ('fa0c0000-0000-4000-8000-000000000004', jsonb_set(pg_temp.valid_coach_draft(), '{style,motivation}', '{"secondary":"calm"}'::jsonb),
  'fa0c0000-0000-4000-8000-000000000004/20000000-0000-4000-8000-000000000001.jpg')$$, 'owner 04 writes a draft without a style primary');
select throws_ok($$select public.activate_coach_account()$$, 'P0001', 'Finish every required profile section before publishing',
  'missing style primary blocks activation');
reset role;
select ok(not exists (select 1 from public.coach_activations where coach_id = 'fa0c0000-0000-4000-8000-000000000004' and activated_at is not null), 'missing style primary leaves activation incomplete');
select is((select count(*)::int from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-000000000004'), 0, 'missing style primary publishes no profile');
select is((select count(*)::int from public.coach_professional_capabilities where coach_id = 'fa0c0000-0000-4000-8000-000000000004' and capability = 'fitness_training' and status = 'approved'), 0, 'missing style primary grants no trainer capability');

set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-000000000005","role":"authenticated"}';
select lives_ok($$insert into public.coach_profile_drafts (coach_id, data, photo_path)
  values ('fa0c0000-0000-4000-8000-000000000005', jsonb_set(pg_temp.valid_coach_draft(), '{loveLanguages}', '{"secondary":"tough_love"}'::jsonb),
  'fa0c0000-0000-4000-8000-000000000005/20000000-0000-4000-8000-000000000001.jpg')$$, 'owner 05 writes a draft without a primary love language');
select throws_ok($$select public.activate_coach_account()$$, 'P0001', 'Finish every required profile section before publishing',
  'missing primary love language blocks activation');
reset role;
select ok(not exists (select 1 from public.coach_activations where coach_id = 'fa0c0000-0000-4000-8000-000000000005' and activated_at is not null), 'missing love language leaves activation incomplete');
select is((select count(*)::int from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-000000000005'), 0, 'missing love language publishes no profile');
select is((select count(*)::int from public.coach_professional_capabilities where coach_id = 'fa0c0000-0000-4000-8000-000000000005' and capability = 'fitness_training' and status = 'approved'), 0, 'missing love language grants no trainer capability');

set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-000000000006","role":"authenticated"}';
select lives_ok($$insert into public.coach_profile_drafts (coach_id, data, photo_path)
  values ('fa0c0000-0000-4000-8000-000000000006', pg_temp.valid_coach_draft(), '')$$, 'owner 06 writes an empty photo path');
select throws_ok($$select public.activate_coach_account()$$, 'P0001', 'Finish your profile and add a photo first', 'empty photo path blocks activation');
reset role;
select ok(not exists (select 1 from public.coach_activations where coach_id = 'fa0c0000-0000-4000-8000-000000000006' and activated_at is not null), 'empty photo leaves activation incomplete');
select is((select count(*)::int from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-000000000006'), 0, 'empty photo publishes no profile');
select is((select count(*)::int from public.coach_professional_capabilities where coach_id = 'fa0c0000-0000-4000-8000-000000000006' and capability = 'fitness_training' and status = 'approved'), 0, 'empty photo grants no trainer capability');

set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-000000000007","role":"authenticated"}';
select lives_ok($$insert into public.coach_profile_drafts (coach_id, data, photo_path)
  values ('fa0c0000-0000-4000-8000-000000000007', pg_temp.valid_coach_draft(), '   ')$$, 'owner 07 writes a whitespace-only photo path');
select throws_ok($$select public.activate_coach_account()$$, 'P0001', 'Finish your profile and add a photo first', 'whitespace photo path blocks activation');
reset role;
select ok(not exists (select 1 from public.coach_activations where coach_id = 'fa0c0000-0000-4000-8000-000000000007' and activated_at is not null), 'whitespace photo leaves activation incomplete');
select is((select count(*)::int from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-000000000007'), 0, 'whitespace photo publishes no profile');
select is((select count(*)::int from public.coach_professional_capabilities where coach_id = 'fa0c0000-0000-4000-8000-000000000007' and capability = 'fitness_training' and status = 'approved'), 0, 'whitespace photo grants no trainer capability');

set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-000000000008","role":"authenticated"}';
select lives_ok($$insert into public.coach_profile_drafts (coach_id, data, photo_path)
  values ('fa0c0000-0000-4000-8000-000000000008', jsonb_set(pg_temp.valid_coach_draft(), '{about,intro}', to_jsonb('I have diagnos1 expertise and help people build strength with patient coaching over time.'::text), true),
  'fa0c0000-0000-4000-8000-000000000008/20000000-0000-4000-8000-000000000001.jpg')$$, 'owner 08 writes text matching the existing medical-claim pattern');
select throws_ok($$select public.activate_coach_account()$$, 'P0001', 'Remove claims GYMX2 does not allow before publishing',
  'existing diagnos word pattern blocks activation');
reset role;
select ok(not exists (select 1 from public.coach_activations where coach_id = 'fa0c0000-0000-4000-8000-000000000008' and activated_at is not null), 'blocked claim leaves activation incomplete');
select is((select count(*)::int from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-000000000008'), 0, 'blocked claim publishes no profile');
select is((select count(*)::int from public.coach_professional_capabilities where coach_id = 'fa0c0000-0000-4000-8000-000000000008' and capability = 'fitness_training' and status = 'approved'), 0, 'blocked claim grants no trainer capability');

set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-00000000000d","role":"authenticated"}';
select lives_ok($$insert into public.coach_profile_drafts (coach_id, data, photo_path)
  values ('fa0c0000-0000-4000-8000-00000000000d', jsonb_set(pg_temp.valid_coach_draft(), '{headline}', to_jsonb(chr(160) || chr(65279)), true),
  'fa0c0000-0000-4000-8000-00000000000d/20000000-0000-4000-8000-000000000001.jpg')$$, 'owner 13 writes NBSP and BOM as the headline');
select throws_ok($$select public.activate_coach_account()$$, 'P0001', 'Finish every required profile section before publishing',
  'JS-trim whitespace blocks activation');
reset role;
select ok(not exists (select 1 from public.coach_activations where coach_id = 'fa0c0000-0000-4000-8000-00000000000d' and activated_at is not null), 'NBSP and BOM headline leave activation incomplete');
select is((select count(*)::int from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-00000000000d'), 0, 'NBSP and BOM headline publishes no profile');
select is((select count(*)::int from public.coach_professional_capabilities where coach_id = 'fa0c0000-0000-4000-8000-00000000000d' and capability = 'fitness_training' and status = 'approved'), 0, 'NBSP and BOM headline grants no trainer capability');

set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-00000000000e","role":"authenticated"}';
select lives_ok($$insert into public.coach_profile_drafts (coach_id, data, photo_path)
  values ('fa0c0000-0000-4000-8000-00000000000e', jsonb_set(pg_temp.valid_coach_draft(), '{headline}', to_jsonb(repeat('😀', 81)), true),
  'fa0c0000-0000-4000-8000-00000000000e/20000000-0000-4000-8000-000000000001.jpg')$$, 'owner 14 writes an 81-emoji headline');
select throws_ok($$select public.activate_coach_account()$$, 'P0001', 'Finish every required profile section before publishing',
  'headline over 160 JS UTF-16 units blocks activation');
reset role;
select ok(not exists (select 1 from public.coach_activations where coach_id = 'fa0c0000-0000-4000-8000-00000000000e' and activated_at is not null), 'long emoji headline leaves activation incomplete');
select is((select count(*)::int from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-00000000000e'), 0, 'long emoji headline publishes no profile');
select is((select count(*)::int from public.coach_professional_capabilities where coach_id = 'fa0c0000-0000-4000-8000-00000000000e' and capability = 'fitness_training' and status = 'approved'), 0, 'long emoji headline grants no trainer capability');

-- Already-active owners can republish valid edits; invalid edits cannot replace their public copy.
set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-000000000009","role":"authenticated"}';
select lives_ok($$insert into public.coach_profile_drafts (coach_id, data, photo_path) values ('fa0c0000-0000-4000-8000-000000000009', pg_temp.valid_coach_draft(), 'fa0c0000-0000-4000-8000-000000000009/20000000-0000-4000-8000-000000000001.jpg')$$, 'owner 09 writes a complete draft');
select lives_ok($$select public.activate_coach_account()$$, 'owner 09 activates with a complete draft');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-00000000000a","role":"authenticated"}';
select lives_ok($$insert into public.coach_profile_drafts (coach_id, data, photo_path) values ('fa0c0000-0000-4000-8000-00000000000a', pg_temp.valid_coach_draft(), 'fa0c0000-0000-4000-8000-00000000000a/20000000-0000-4000-8000-000000000001.jpg')$$, 'owner 10 writes a complete draft');
select lives_ok($$select public.activate_coach_account()$$, 'owner 10 activates with a complete draft');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-00000000000b","role":"authenticated"}';
select lives_ok($$insert into public.coach_profile_drafts (coach_id, data, photo_path) values ('fa0c0000-0000-4000-8000-00000000000b', pg_temp.valid_coach_draft(), 'fa0c0000-0000-4000-8000-00000000000b/20000000-0000-4000-8000-000000000001.jpg')$$, 'owner 11 writes a complete draft');
select lives_ok($$select public.activate_coach_account()$$, 'owner 11 activates with a complete draft');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-00000000000f","role":"authenticated"}';
select lives_ok($$insert into public.coach_profile_drafts (coach_id, data, photo_path) values ('fa0c0000-0000-4000-8000-00000000000f', pg_temp.valid_coach_draft(), 'fa0c0000-0000-4000-8000-00000000000f/20000000-0000-4000-8000-000000000001.jpg')$$, 'owner 15 writes a complete draft');
select lives_ok($$select public.activate_coach_account()$$, 'owner 15 activates with a complete draft');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-000000000009","role":"authenticated"}';
select lives_ok($$update public.coach_profile_drafts set data = pg_temp.valid_coach_draft() - 'formats' where coach_id = 'fa0c0000-0000-4000-8000-000000000009'$$, 'owner 09 removes required formats');
select throws_ok($$select public.publish_my_coach_profile()$$, 'P0001', 'Finish every required profile section before publishing', 'incomplete republish is rejected');
reset role;
select is((select data from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-000000000009'), pg_temp.valid_coach_draft() - 'identity', 'incomplete republish leaves public data intact');
select is((select status from public.coach_profile_drafts where coach_id = 'fa0c0000-0000-4000-8000-000000000009'), 'draft', 'incomplete republish leaves the edited draft unapproved');
select is((select count(*)::int from public.coach_professional_capabilities where coach_id = 'fa0c0000-0000-4000-8000-000000000009' and capability = 'fitness_training'), 1, 'incomplete republish leaves the existing capability intact');

set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-00000000000a","role":"authenticated"}';
select lives_ok($$update public.coach_profile_drafts set data = jsonb_set(pg_temp.valid_coach_draft(), '{about,intro}', to_jsonb('I guarantee results while helping people build strength with patient coaching and steady progress over time.'::text), true) where coach_id = 'fa0c0000-0000-4000-8000-00000000000a'$$, 'owner 10 writes a draft with a risky claim');
select throws_ok($$select public.publish_my_coach_profile()$$, 'P0001', 'Remove claims GYMX2 does not allow before publishing', 'guaranteed-results republish is rejected');
reset role;
select is((select data from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-00000000000a'), pg_temp.valid_coach_draft() - 'identity', 'risky republish leaves public data intact');
select is((select status from public.coach_profile_drafts where coach_id = 'fa0c0000-0000-4000-8000-00000000000a'), 'draft', 'risky republish leaves the edited draft unapproved');
select is((select count(*)::int from public.coach_professional_capabilities where coach_id = 'fa0c0000-0000-4000-8000-00000000000a' and capability = 'fitness_training'), 1, 'risky republish leaves the existing capability intact');

set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-00000000000b","role":"authenticated"}';
select lives_ok($$update public.coach_profile_drafts set data = jsonb_set(pg_temp.valid_coach_draft(), '{headline}', to_jsonb('Top-rated coach'::text), true) where coach_id = 'fa0c0000-0000-4000-8000-00000000000b'$$, 'owner 11 writes an uncheckable ranking claim');
select throws_ok($$select public.publish_my_coach_profile()$$, 'P0001', 'Remove claims GYMX2 does not allow before publishing', 'top-rated republish is rejected');
reset role;
select is((select data from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-00000000000b'), pg_temp.valid_coach_draft() - 'identity', 'uncheckable republish leaves public data intact');
select is((select status from public.coach_profile_drafts where coach_id = 'fa0c0000-0000-4000-8000-00000000000b'), 'draft', 'uncheckable republish leaves the edited draft unapproved');
select is((select count(*)::int from public.coach_professional_capabilities where coach_id = 'fa0c0000-0000-4000-8000-00000000000b' and capability = 'fitness_training'), 1, 'uncheckable republish leaves the existing capability intact');

set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-00000000000f","role":"authenticated"}';
select lives_ok($$update public.coach_profile_drafts set data = jsonb_set(pg_temp.valid_coach_draft(), '{headline}', to_jsonb(repeat('😀', 81)), true) where coach_id = 'fa0c0000-0000-4000-8000-00000000000f'$$, 'owner 15 writes an 81-emoji headline edit');
select throws_ok($$select public.publish_my_coach_profile()$$, 'P0001', 'Finish every required profile section before publishing', 'overlong UTF-16 headline republish is rejected');
reset role;
select is((select data from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-00000000000f'), pg_temp.valid_coach_draft() - 'identity', 'overlong headline republish leaves public data intact');
select is((select status from public.coach_profile_drafts where coach_id = 'fa0c0000-0000-4000-8000-00000000000f'), 'draft', 'overlong headline republish leaves draft unapproved');
select is((select count(*)::int from public.coach_professional_capabilities where coach_id = 'fa0c0000-0000-4000-8000-00000000000f' and capability = 'fitness_training'), 1, 'overlong headline republish leaves capability intact');

set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-00000000000f","role":"authenticated"}';
select lives_ok($$update public.coach_profile_drafts set data = jsonb_set(pg_temp.valid_coach_draft(), '{about,intro}', to_jsonb('I use an édoctor approach to fitness, with patient plans and steady progress over time.'::text), true) where coach_id = 'fa0c0000-0000-4000-8000-00000000000f'$$, 'owner 15 writes a draft with a non-ASCII word boundary');
select throws_ok($$select public.publish_my_coach_profile()$$, 'P0001', 'Remove claims GYMX2 does not allow before publishing', 'ASCII word-boundary claim parity rejects édoctor');
reset role;
select is((select data from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-00000000000f'), pg_temp.valid_coach_draft() - 'identity', 'ASCII-boundary claim leaves public data intact');
select is((select status from public.coach_profile_drafts where coach_id = 'fa0c0000-0000-4000-8000-00000000000f'), 'draft', 'ASCII-boundary claim leaves draft unapproved');
select is((select count(*)::int from public.coach_professional_capabilities where coach_id = 'fa0c0000-0000-4000-8000-00000000000f' and capability = 'fitness_training'), 1, 'ASCII-boundary claim leaves capability intact');

-- The original #1 rule has no leading word-boundary; Coach#10 must remain allowed.
set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-000000000010","role":"authenticated"}';
select lives_ok($$insert into public.coach_profile_drafts (coach_id, data, photo_path)
  values ('fa0c0000-0000-4000-8000-000000000010', jsonb_set(pg_temp.valid_coach_draft(), '{headline}', to_jsonb('Coach#1'::text), true),
  'fa0c0000-0000-4000-8000-000000000010/20000000-0000-4000-8000-000000000001.jpg')$$, 'owner 16 writes a Coach#1 draft');
select throws_ok($$select public.activate_coach_account()$$, 'P0001', 'Remove claims GYMX2 does not allow before publishing', 'Coach#1 is rejected at activation');
reset role;
select ok(not exists (select 1 from public.coach_activations where coach_id = 'fa0c0000-0000-4000-8000-000000000010' and activated_at is not null), 'Coach#1 leaves activation incomplete');
select is((select count(*)::int from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-000000000010'), 0, 'Coach#1 publishes no profile');
select is((select count(*)::int from public.coach_professional_capabilities where coach_id = 'fa0c0000-0000-4000-8000-000000000010' and capability = 'fitness_training' and status = 'approved'), 0, 'Coach#1 grants no trainer capability');

set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-000000000010","role":"authenticated"}';
select lives_ok($$update public.coach_profile_drafts set data = jsonb_set(pg_temp.valid_coach_draft(), '{headline}', to_jsonb('Coach# 1'::text), true) where coach_id = 'fa0c0000-0000-4000-8000-000000000010'$$, 'owner 16 writes Coach# space 1');
select throws_ok($$select public.activate_coach_account()$$, 'P0001', 'Remove claims GYMX2 does not allow before publishing', 'Coach# space 1 is rejected at activation');
reset role;
select ok(not exists (select 1 from public.coach_activations where coach_id = 'fa0c0000-0000-4000-8000-000000000010' and activated_at is not null), 'Coach# space 1 leaves activation incomplete');
select is((select count(*)::int from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-000000000010'), 0, 'Coach# space 1 publishes no profile');
select is((select count(*)::int from public.coach_professional_capabilities where coach_id = 'fa0c0000-0000-4000-8000-000000000010' and capability = 'fitness_training' and status = 'approved'), 0, 'Coach# space 1 grants no trainer capability');

set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-000000000010","role":"authenticated"}';
update public.coach_profile_drafts
set data = pg_temp.valid_coach_draft(),
    photo_path = 'fa0c0000-0000-4000-8000-000000000010/20000000-0000-4000-8000-000000000002.jpg'
where coach_id = 'fa0c0000-0000-4000-8000-000000000010';
select throws_ok($$select public.activate_coach_account()$$, 'P0001', 'Upload your own profile photo before publishing',
  'a first activation rejects an owned path with no stored object');
reset role;
select ok(not exists (select 1 from public.coach_activations where coach_id = 'fa0c0000-0000-4000-8000-000000000010' and activated_at is not null),
  'a failed photo check leaves the Coach unactivated');
select is((select count(*)::int from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-000000000010'), 0,
  'a failed photo check publishes no profile');
select is((select count(*)::int from public.coach_professional_capabilities where coach_id = 'fa0c0000-0000-4000-8000-000000000010' and capability = 'fitness_training' and status = 'approved'), 0,
  'a failed photo check grants no trainer capability');

set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-000000000010","role":"authenticated"}';
select lives_ok($$update public.coach_profile_drafts set data = jsonb_set(pg_temp.valid_coach_draft(), '{headline}', to_jsonb('Coach#10'::text), true), photo_path = 'fa0c0000-0000-4000-8000-000000000010/20000000-0000-4000-8000-000000000001.jpg' where coach_id = 'fa0c0000-0000-4000-8000-000000000010'$$, 'owner 16 writes Coach#10 with their uploaded photo');
select is(public.activate_coach_account(), 'activated', 'Coach#10 remains publishable');
reset role;
select is((select data->>'headline' from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-000000000010'), 'Coach#10', 'Coach#10 reaches the public profile');
select ok((select activated_at is not null from public.coach_activations where coach_id = 'fa0c0000-0000-4000-8000-000000000010'), 'valid Coach#10 activation completes');

-- A complete valid draft remains publishable at activation and at owner self-publish.
set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-00000000000c","role":"authenticated"}';
select lives_ok($$insert into public.coach_profile_drafts (coach_id, data, photo_path) values ('fa0c0000-0000-4000-8000-00000000000c', jsonb_set(pg_temp.valid_coach_draft(), '{headline}', to_jsonb(repeat('😀', 80)), true), 'fa0c0000-0000-4000-8000-00000000000c/20000000-0000-4000-8000-000000000001.jpg')$$, 'owner 12 writes a boundary-length 80-emoji headline');
select is(public.activate_coach_account(), 'activated', 'a complete owner draft activates');
reset role;
select is((select data from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-00000000000c'), jsonb_set(pg_temp.valid_coach_draft(), '{headline}', to_jsonb(repeat('😀', 80)), true) - 'identity', 'valid boundary-length activation publishes the public data');
select ok((select activated_at is not null and onboarding_completed_at is not null from public.coach_activations where coach_id = 'fa0c0000-0000-4000-8000-00000000000c'), 'valid activation completes onboarding');
set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-00000000000c","role":"authenticated"}';
select lives_ok($$update public.coach_profile_drafts set data = jsonb_set(pg_temp.valid_coach_draft(), '{headline}', to_jsonb('Strength and mobility'::text), true) where coach_id = 'fa0c0000-0000-4000-8000-00000000000c'$$, 'owner 12 writes a valid profile edit');
select lives_ok($$select public.publish_my_coach_profile()$$, 'valid owner self-publish remains available');
reset role;
select is((select data->>'headline' from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-00000000000c'), 'Strength and mobility', 'valid edit replaces the public headline');

-- Publishing rejects foreign, missing and unsupported photo paths without changing activation,
-- capabilities or the previously published snapshot.
set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-000000000009","role":"authenticated"}';
update public.coach_profile_drafts
set data = pg_temp.valid_coach_draft(),
    photo_path = 'fa0c0000-0000-4000-8000-00000000000a/20000000-0000-4000-8000-000000000001.jpg'
where coach_id = 'fa0c0000-0000-4000-8000-000000000009';
select throws_ok($$select public.publish_my_coach_profile()$$, 'P0001', 'Upload your own profile photo before publishing',
  'an existing object under another Coach path cannot be published');
reset role;
select ok((select data = pg_temp.valid_coach_draft() - 'identity'
  and photo_path = 'fa0c0000-0000-4000-8000-000000000009/20000000-0000-4000-8000-000000000001.jpg'
  from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-000000000009'),
  'rejecting a foreign photo leaves the public snapshot unchanged');
select ok((select a.activated_at is not null and c.status = 'approved'
  from public.coach_activations a
  join public.coach_professional_capabilities c on c.coach_id = a.coach_id
  where a.coach_id = 'fa0c0000-0000-4000-8000-000000000009'
    and c.capability = 'fitness_training'),
  'rejecting a foreign photo leaves activation and capabilities unchanged');

set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-000000000009","role":"authenticated"}';
update public.coach_profile_drafts
set photo_path = 'fa0c0000-0000-4000-8000-000000000009/20000000-0000-4000-8000-000000000002.jpg'
where coach_id = 'fa0c0000-0000-4000-8000-000000000009';
select throws_ok($$select public.publish_my_coach_profile()$$, 'P0001', 'Upload your own profile photo before publishing',
  'a valid own path with no stored object cannot be published');
update public.coach_profile_drafts
set photo_path = 'fa0c0000-0000-4000-8000-000000000009/20000000-0000-4000-8000-000000000003.svg'
where coach_id = 'fa0c0000-0000-4000-8000-000000000009';
select throws_ok($$select public.publish_my_coach_profile()$$, 'P0001', 'Upload your own profile photo before publishing',
  'an existing object with an unsupported extension cannot be published');
reset role;

-- The legacy Admin review path validates the object only for approval, not for requesting changes.
update public.profiles set role = 'admin'
where id = 'fa0c0000-0000-4000-8000-0000000000a1';
set local role service_role;
update public.coach_profile_drafts
set data = pg_temp.valid_coach_draft(),
    photo_path = 'fa0c0000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000002.jpg',
    status = 'submitted'
where coach_id = 'fa0c0000-0000-4000-8000-000000000001';
update public.coach_profile_drafts
set data = pg_temp.valid_coach_draft(),
    photo_path = 'fa0c0000-0000-4000-8000-000000000002/20000000-0000-4000-8000-000000000002.jpg',
    status = 'submitted'
where coach_id = 'fa0c0000-0000-4000-8000-000000000002';
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-0000000000a1","role":"authenticated"}';
select throws_ok($$select public.review_coach_profile('fa0c0000-0000-4000-8000-000000000001', true, '')$$,
  'P0001', 'Upload your own profile photo before publishing',
  'legacy Admin approval rejects a missing photo object');
reset role;
select ok((select status = 'submitted' from public.coach_profile_drafts where coach_id = 'fa0c0000-0000-4000-8000-000000000001')
  and not exists (select 1 from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-000000000001'),
  'failed Admin approval leaves the submitted draft and public snapshot unchanged');
set local role authenticated;
set local request.jwt.claims = '{"sub":"fa0c0000-0000-4000-8000-0000000000a1","role":"authenticated"}';
select lives_ok($$select public.review_coach_profile('fa0c0000-0000-4000-8000-000000000002', false, 'Please add a photo')$$,
  'Admin can request changes while the photo object is unavailable');
reset role;
select ok((select status = 'changes_requested' from public.coach_profile_drafts where coach_id = 'fa0c0000-0000-4000-8000-000000000002')
  and not exists (select 1 from public.coach_profiles_public where coach_id = 'fa0c0000-0000-4000-8000-000000000002'),
  'requesting changes preserves legacy review behavior without approving a photo');

select * from finish();
rollback;
