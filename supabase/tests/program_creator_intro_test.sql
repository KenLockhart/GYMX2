begin;
select plan(31);

insert into auth.users (id, email, raw_user_meta_data) values
  ('e1000000-0000-0000-0000-000000000001', 'program-admin@example.test', '{"display_name":"Program Admin"}'),
  ('e1000000-0000-0000-0000-000000000002', 'program-coach@example.test', '{"display_name":"Program Coach"}'),
  ('e1000000-0000-0000-0000-000000000003', 'program-rival@example.test', '{"display_name":"Program Rival"}'),
  ('e1000000-0000-0000-0000-000000000004', 'program-member@example.test', '{"display_name":"Program Member"}'),
  ('e1000000-0000-0000-0000-000000000005', 'program-no-access@example.test', '{"display_name":"No Program Access"}');

update public.profiles set role = 'admin'
where id = 'e1000000-0000-0000-0000-000000000001';
update public.profiles set role = 'coach'
where id in (
  'e1000000-0000-0000-0000-000000000002',
  'e1000000-0000-0000-0000-000000000003'
);

insert into public.platform_test_entitlements (member_id, tier, grant_reason, granted_by)
values (
  'e1000000-0000-0000-0000-000000000004',
  'regular',
  'Programs intro access test',
  'e1000000-0000-0000-0000-000000000001'
);

insert into public.videos (id, coach_id, cloudflare_uid, title, description, status, visibility, category) values
  ('e2000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000001', 'admin-intro-ready', 'Admin intro', 'Intro description', 'ready', 'private', 'Program Videos'),
  ('e2000000-0000-0000-0000-000000000002', 'e1000000-0000-0000-0000-000000000002', 'coach-intro-ready', 'Coach intro', '', 'ready', 'private', 'Program Videos'),
  ('e2000000-0000-0000-0000-000000000003', 'e1000000-0000-0000-0000-000000000003', 'rival-video-ready', 'Rival video', '', 'ready', 'private', 'Program Videos'),
  ('e2000000-0000-0000-0000-000000000004', 'e1000000-0000-0000-0000-000000000001', 'admin-intro-processing', 'Processing intro', '', 'processing', 'private', 'Program Videos'),
  ('e2000000-0000-0000-0000-000000000006', 'e1000000-0000-0000-0000-000000000001', 'admin-intro-legacy', 'Legacy category intro', '', 'ready', 'private', 'Nutrition');

create temporary table program_fixture_ids (
  fixture_key text primary key,
  program_id uuid not null unique
);
grant select, insert on program_fixture_ids to authenticated;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$insert into program_fixture_ids (fixture_key, program_id)
    select 'platform', public.create_or_update_program_studio(
      null, 'GYMX2 Program', '', 'e2000000-0000-0000-0000-000000000001',
      'one_time', 1000, 'everyone', '{}'::uuid[], false, true
    )$$,
  'an admin creates a paid Program through the supported creator RPC'
);
select is(
  (select p.platform_owned from public.programs p join program_fixture_ids f on f.program_id = p.id where f.fixture_key = 'platform'),
  true,
  'the creator RPC binds the admin-created Program to the platform'
);
select throws_ok(
  $$select public.create_or_update_program_studio(
      null, 'Direct publish attempt', '', null,
      'one_time', 1000, 'everyone', '{}'::uuid[], true, true
    )$$,
  '22023', 'save a draft before publishing',
  'the creator RPC requires a draft before publishing a new Program'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok(
  $$insert into program_fixture_ids (fixture_key, program_id)
    select 'coach', public.create_or_update_program_studio(
      null, 'Coach Program', '', 'e2000000-0000-0000-0000-000000000002',
      'one_time', 1000, 'coach_members', '{}'::uuid[], false, true
    )$$,
  'a coach creates a paid Program through the supported creator RPC'
);
select is(
  (select p.platform_owned is false and p.audience = 'coach_members' from public.programs p join program_fixture_ids f on f.program_id = p.id where f.fixture_key = 'coach'),
  true,
  'the creator RPC keeps the coach Program owned and audience-limited to coach members'
);
select throws_ok(
  $$select public.create_or_update_program_studio(
      (select program_id from program_fixture_ids where fixture_key = 'platform'),
      'Cross-owner edit', '', null, 'one_time', 1000,
      'everyone', '{}'::uuid[], false, true
    )$$,
  '42501', null,
  'a coach cannot edit the admin-owned platform Program'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select public.create_or_update_program_studio(
      (select program_id from program_fixture_ids where fixture_key = 'coach'),
      'Cross-owner edit', '', null, 'one_time', 1000,
      'everyone', '{}'::uuid[], false, true
    )$$,
  '42501', null,
  'an admin cannot edit the coach-owned Program'
);
reset role;

insert into public.program_days (id, program_id, day_number, title, instructions, pillar)
values
  ('e4000000-0000-0000-0000-000000000001', (select program_id from program_fixture_ids where fixture_key = 'platform'), 1, 'Platform day', '', 'body'),
  ('e4000000-0000-0000-0000-000000000002', (select program_id from program_fixture_ids where fixture_key = 'coach'), 1, 'Coach day', '', 'mind');

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$select public.set_program_studio_published(
      (select program_id from program_fixture_ids where fixture_key = 'platform'), true
    )$$,
  'an admin publishes the supported paid Program after adding its day'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok(
  $$select public.set_program_studio_published(
      (select program_id from program_fixture_ids where fixture_key = 'coach'), true
    )$$,
  'the coach publishes the supported paid Program after adding its day'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$select public.create_or_update_program_studio(
      null, 'Coach foreign intro', '', 'e2000000-0000-0000-0000-000000000001',
      'one_time', 1000, 'everyone', '{}'::uuid[], false, true
    )$$,
  '22023', 'intro video is unavailable',
  'the creator RPC denies a coach using an intro owned by someone else'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is(
  (select count(*)::int from public.programs where id = (select program_id from program_fixture_ids where fixture_key = 'platform')),
  1,
  'a signed-in member can view the platform paid Program marketing card before purchase'
);
select is(
  (select count(*)::int from public.program_days where program_id = (select program_id from program_fixture_ids where fixture_key = 'platform')),
  0,
  'an unpaid member cannot read the platform paid Program curriculum'
);
select is(
  (select count(*)::int from public.videos where id = 'e2000000-0000-0000-0000-000000000001'),
  0,
  'the program preview does not grant direct access to a private Library video'
);
select is(
  (select intro_video_id from public.programs where id = (select program_id from program_fixture_ids where fixture_key = 'platform')),
  'e2000000-0000-0000-0000-000000000001'::uuid,
  'the member can see which single intro is attached to the visible program'
);
select throws_ok(
  $$insert into public.program_enrollments (program_id, member_id, started_on)
    values ((select program_id from program_fixture_ids where fixture_key = 'platform'), 'e1000000-0000-0000-0000-000000000004', (now() at time zone 'America/New_York')::date)$$,
  '42501', 'paid program access is required',
  'direct enrollment cannot grant unpaid access to the platform paid Program'
);
select is(
  (select count(*)::int from public.programs where id = (select program_id from program_fixture_ids where fixture_key = 'coach')),
  0,
  'a coach-member Program is not listed before the member joins that coach'
);
select lives_ok(
  $$insert into public.coach_members (coach_id, member_id)
    values ('e1000000-0000-0000-0000-000000000002', 'e1000000-0000-0000-0000-000000000004')$$,
  'a member can join the coach as before'
);
select is(
  (select count(*)::int from public.programs where id = (select program_id from program_fixture_ids where fixture_key = 'coach')),
  1,
  'joining the coach makes the paid coach-member Program marketing card visible'
);
select is(
  (select count(*)::int from public.program_days where program_id = (select program_id from program_fixture_ids where fixture_key = 'coach')),
  0,
  'joining the coach does not grant unpaid access to the paid Program curriculum'
);
select throws_ok(
  $$insert into public.program_enrollments (program_id, member_id, started_on)
    values ((select program_id from program_fixture_ids where fixture_key = 'coach'), 'e1000000-0000-0000-0000-000000000004', (now() at time zone 'America/New_York')::date)$$,
  '42501', 'paid program access is required',
  'joining the coach cannot bypass payment for the paid coach-member Program'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"e1000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is(
  ((select count(*) from public.programs where id = (select program_id from program_fixture_ids where fixture_key = 'platform')) = 1
    and (select count(*) from public.program_days where program_id = (select program_id from program_fixture_ids where fixture_key = 'platform')) = 0),
  true,
  'a member without a Program purchase sees marketing details but not paid curriculum'
);
reset role;

select throws_ok(
  $$update public.programs set intro_video_id = 'e2000000-0000-0000-0000-000000000003'
    where id = (select program_id from program_fixture_ids where fixture_key = 'platform')$$,
  '23514', 'Choose a ready Program video that belongs to this program creator',
  'the database rejects an intro owned by another creator'
);
select throws_ok(
  $$update public.programs set intro_video_id = 'e2000000-0000-0000-0000-000000000004'
    where id = (select program_id from program_fixture_ids where fixture_key = 'platform')$$,
  '23514', 'Choose a ready Program video that belongs to this program creator',
  'the database rejects an intro that has not finished processing'
);
select throws_ok(
  $$update public.programs set intro_video_id = 'e2000000-0000-0000-0000-000000000006'
    where id = (select program_id from program_fixture_ids where fixture_key = 'platform')$$,
  '23514', 'Choose a ready Program video that belongs to this program creator',
  'the database rejects a new intro outside Program Videos'
);
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
update public.videos set category = 'Nutrition'
where id = 'e2000000-0000-0000-0000-000000000001';
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"e1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$select public.create_or_update_program_studio(
      (select program_id from program_fixture_ids where fixture_key = 'platform'),
      'GYMX2 Program', '', 'e2000000-0000-0000-0000-000000000001',
      'one_time', 1000, 'everyone', '{}'::uuid[], false, true
    )$$,
  'an existing exact ready intro remains safe when its old category is preserved'
);
reset role;
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
update public.videos set status = 'processing'
where id = 'e2000000-0000-0000-0000-000000000001';
reset role;
select throws_ok(
  $$update public.programs
    set intro_video_id = 'e2000000-0000-0000-0000-000000000001'
    where id = (select program_id from program_fixture_ids where fixture_key = 'platform')$$,
  '23514', 'Choose a ready Program video that belongs to this program creator',
  'an unchanged legacy intro must still be ready'
);
set local role authenticated;
set local request.jwt.claims = '{"sub":"e1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select public.create_or_update_program_studio(
      (select program_id from program_fixture_ids where fixture_key = 'platform'),
      'GYMX2 Program', '', 'e2000000-0000-0000-0000-000000000001',
      'one_time', 1000, 'everyone', '{}'::uuid[], false, true
    )$$,
  '22023', 'intro video is unavailable',
  'an unchanged legacy intro that becomes processing is rejected for its admin'
);
reset role;
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
update public.videos set status = 'ready', coach_id = 'e1000000-0000-0000-0000-000000000003'
where id = 'e2000000-0000-0000-0000-000000000001';
reset role;
select throws_ok(
  $$update public.programs
    set intro_video_id = 'e2000000-0000-0000-0000-000000000001'
    where id = (select program_id from program_fixture_ids where fixture_key = 'platform')$$,
  '23514', 'Choose a ready Program video that belongs to this program creator',
  'an unchanged legacy intro must still belong to the program creator'
);
set local role authenticated;
set local request.jwt.claims = '{"sub":"e1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select public.create_or_update_program_studio(
      (select program_id from program_fixture_ids where fixture_key = 'platform'),
      'GYMX2 Program', '', 'e2000000-0000-0000-0000-000000000001',
      'one_time', 1000, 'everyone', '{}'::uuid[], false, true
    )$$,
  '22023', 'intro video is unavailable',
  'an unchanged legacy intro moved to another creator is rejected for its admin'
);
reset role;
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
update public.videos set coach_id = 'e1000000-0000-0000-0000-000000000001', paid_program_exclusive = true
where id = 'e2000000-0000-0000-0000-000000000001';
reset role;
select throws_ok(
  $$update public.programs
    set intro_video_id = 'e2000000-0000-0000-0000-000000000001'
    where id = (select program_id from program_fixture_ids where fixture_key = 'platform')$$,
  '23514', 'Choose a ready Program video that belongs to this program creator',
  'an unchanged legacy intro must not become an exclusive lesson video'
);
set local role authenticated;
set local request.jwt.claims = '{"sub":"e1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select public.create_or_update_program_studio(
      (select program_id from program_fixture_ids where fixture_key = 'platform'),
      'GYMX2 Program', '', 'e2000000-0000-0000-0000-000000000001',
      'one_time', 1000, 'everyone', '{}'::uuid[], false, true
    )$$,
  '22023', 'intro video is unavailable',
  'an unchanged legacy intro made lesson-exclusive is rejected for its admin'
);
reset role;
select * from finish();
rollback;
