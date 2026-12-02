begin;
set local search_path = public, extensions;
select no_plan();

insert into auth.users (id, email, raw_user_meta_data) values
  ('a2000000-0000-0000-0000-000000000001', 'nutrition-admin@example.test', '{"display_name":"Synthetic Admin"}'),
  ('a2000000-0000-0000-0000-000000000002', 'nutrition-trainer@example.test', '{"display_name":"Synthetic Trainer"}'),
  ('a2000000-0000-0000-0000-000000000003', 'nutrition-only@example.test', '{"display_name":"Synthetic Nutrition Educator"}'),
  ('a2000000-0000-0000-0000-000000000004', 'nutrition-member@example.test', '{"display_name":"Synthetic Member"}'),
  ('a2000000-0000-0000-0000-000000000005', 'nutrition-moderator@example.test', '{"display_name":"Synthetic Moderator"}');

update public.profiles set role = 'admin'
where id = 'a2000000-0000-0000-0000-000000000001';
update public.profiles set role = 'moderator'
where id = 'a2000000-0000-0000-0000-000000000005';
update public.profiles
set requested_professional_classification = 'registered_dietitian',
    requested_professional_region = 'CA'
where id = 'a2000000-0000-0000-0000-000000000003';

-- Promotion uses trusted admin functions and creates a positive trainer grant or a pending
-- nutrition application, never an inferred capability from role or profile metadata.
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a2000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$select public.admin_set_user_role_with_classification(
    'a2000000-0000-0000-0000-000000000002', 'coach', 'fitness_trainer')$$,
  'an administrator can promote a trainer with an explicit trainer capability'
);
select lives_ok(
  $$select public.admin_set_user_role_with_classification(
    'a2000000-0000-0000-0000-000000000003', 'coach', 'fitness_trainer')$$,
  'a historical professional starts as an explicitly approved trainer'
);
select is(
  (select status from public.coach_professional_capabilities
   where coach_id = 'a2000000-0000-0000-0000-000000000003'
     and capability = 'fitness_training'),
  'approved',
  'admin trainer promotion records the explicit trainer capability'
);
select ok(
  private.has_professional_capability('a2000000-0000-0000-0000-000000000003', 'fitness_training'),
  'the legacy trainer path is active before role change'
);
reset role;

insert into public.coach_members (coach_id, member_id) values
  ('a2000000-0000-0000-0000-000000000002', 'a2000000-0000-0000-0000-000000000004'),
  ('a2000000-0000-0000-0000-000000000003', 'a2000000-0000-0000-0000-000000000004');
update public.profiles set share_tracking = true
where id = 'a2000000-0000-0000-0000-000000000004';
insert into public.body_logs (user_id, day, weight_lb)
values ('a2000000-0000-0000-0000-000000000004', current_date, 180.0);
insert into public.nutrition_logs (user_id, day, protein_g, calories, water_glasses)
values ('a2000000-0000-0000-0000-000000000004', current_date, 120, 2200, 7);
insert into public.member_daily_checkins (member_id, day, energy, sleep, stress, motivation)
values ('a2000000-0000-0000-0000-000000000004', private.current_daily_checkin_day(), 4, 4, 2, 4);
insert into public.checkins (member_id, week_start, energy, sleep, stress, motivation)
values ('a2000000-0000-0000-0000-000000000004', private.current_week_start(), 4, 4, 2, 4);
insert into public.member_intakes (
  id, member_id, status, current_step, answers, current_weight_lbs, height_in, age,
  training_location, plan_style, consent_at, completed_at
) values (
  'a2000000-0000-0000-0000-000000000101',
  'a2000000-0000-0000-0000-000000000004', 'completed', 8, '{"synthetic":true}',
  180, 70, 30, 'gym', 'balanced', now(), now()
);
insert into public.intake_coach_access (intake_id, coach_id, booking_id)
values
  ('a2000000-0000-0000-0000-000000000101', 'a2000000-0000-0000-0000-000000000002', 'a2000000-0000-0000-0000-000000000201'),
  ('a2000000-0000-0000-0000-000000000101', 'a2000000-0000-0000-0000-000000000003', 'a2000000-0000-0000-0000-000000000202');
insert into public.coach_profiles_public (coach_id, data, photo_path)
values ('a2000000-0000-0000-0000-000000000003', '{"headline":"Synthetic education profile"}', 'a2000000-0000-0000-0000-000000000301.jpg');
insert into public.coach_intro_slots (id, coach_id, starts_at, minutes, format)
values ('a2000000-0000-0000-0000-000000000401', 'a2000000-0000-0000-0000-000000000003', now() + interval '3 days', 30, 'online');
insert into public.calendar_sessions (id, coach_id, title, starts_at, ends_at)
values
  ('a2000000-0000-0000-0000-000000000402', 'a2000000-0000-0000-0000-000000000003', 'Synthetic existing nutrition session', now() + interval '3 days', now() + interval '3 days 1 hour'),
  ('a2000000-0000-0000-0000-000000000403', 'a2000000-0000-0000-0000-000000000002', 'Synthetic existing trainer session', now() + interval '3 days', now() + interval '3 days 1 hour');
insert into public.session_invites (session_id, member_id, response)
values
  ('a2000000-0000-0000-0000-000000000402', 'a2000000-0000-0000-0000-000000000004', 'going'),
  ('a2000000-0000-0000-0000-000000000403', 'a2000000-0000-0000-0000-000000000004', 'going');
insert into public.memos (user_id, memo_date, body, shared_with_coaches)
values ('a2000000-0000-0000-0000-000000000004', current_date, 'Synthetic private health note', true);
insert into public.videos (id, coach_id, cloudflare_uid, title, status, duration_seconds, category)
values ('a2000000-0000-0000-0000-000000000601', 'a2000000-0000-0000-0000-000000000002',
  'synthetic-trainer-task-video', 'Synthetic trainer task video', 'ready', 30, 'Nutrition'),
  ('a2000000-0000-0000-0000-000000000602', 'a2000000-0000-0000-0000-000000000003',
  'synthetic-nutrition-task-video', 'Synthetic nutrition educator video', 'ready', 30, 'Nutrition');

-- A past trainer relationship, member link and explicit intake grant survive role changes.
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a2000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$select public.admin_set_user_role_with_classification(
    'a2000000-0000-0000-0000-000000000003', 'member', 'keep')$$,
  'an administrator can demote the previous trainer'
);
select lives_ok(
  $$select public.admin_set_user_role_with_classification(
    'a2000000-0000-0000-0000-000000000003', 'coach', 'registered_dietitian')$$,
  'an administrator can reclassify the linked former trainer as nutrition-only'
);
select is(
  (select status from public.coach_professional_capabilities
   where coach_id = 'a2000000-0000-0000-0000-000000000003'
     and capability = 'nutrition_education' and classification = 'registered_dietitian'),
  'requested',
  'reclassified nutrition capability starts pending admin review'
);
select ok(
  not private.has_professional_capability('a2000000-0000-0000-0000-000000000003', 'fitness_training'),
  'the reclassified coach has no trainer fallback after demotion'
);
reset role;

-- The old coach/member relationship is removed on demotion. Restore it through the real member
-- insert path so the nutrition-only privacy assertions exercise a current linked relationship.
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a2000000-0000-0000-0000-000000000004","role":"authenticated"}';
select lives_ok(
  $$insert into public.coach_members (coach_id, member_id)
    values ('a2000000-0000-0000-0000-000000000003', 'a2000000-0000-0000-0000-000000000004')
    on conflict do nothing$$,
  'a member can create the basic link to the nutrition-only coach'
);
select is((select count(*)::int from public.coach_members
   where coach_id = 'a2000000-0000-0000-0000-000000000003'
     and member_id = 'a2000000-0000-0000-0000-000000000004'),
  1, 'the synthetic member is currently linked to the nutrition-only coach');
reset role;

insert into public.coach_credentials (
  id, coach_id, kind, organization, title, professional_classification,
  jurisdiction_country, jurisdiction_region, status, verification_source,
  verified_by, verified_at, expires_on
) values
  ('a2000000-0000-0000-0000-000000000501', 'a2000000-0000-0000-0000-000000000003',
   'license', 'Synthetic Licensing Board', 'RD credential in CA', 'registered_dietitian',
   'US', 'CA', 'verified', 'synthetic fixture', 'a2000000-0000-0000-0000-000000000001', now(), current_date + 30),
  ('a2000000-0000-0000-0000-000000000502', 'a2000000-0000-0000-0000-000000000003',
   'license', 'Synthetic Licensing Board', 'RD credential in NY', 'registered_dietitian',
   'US', 'NY', 'verified', 'synthetic fixture', 'a2000000-0000-0000-0000-000000000001', now(), current_date - 1),
  ('a2000000-0000-0000-0000-000000000503', 'a2000000-0000-0000-0000-000000000003',
   'certification', 'Synthetic Coaching Board', 'Nutrition coach in CA', 'certified_nutrition_coach',
   'US', 'CA', 'verified', 'synthetic fixture', 'a2000000-0000-0000-0000-000000000001', now(), current_date + 30);

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a2000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok(
  $$select public.apply_for_nutrition_education('registered_dietitian', 'CA')$$,
  'the coach can submit a general education application for a US state'
);
select set_config('test.nutrition_capability_id', (
  select id::text from public.coach_professional_capabilities
  where coach_id = 'a2000000-0000-0000-0000-000000000003'
    and capability = 'nutrition_education'
    and classification = 'registered_dietitian'
    and jurisdiction_region = 'CA'
), true);
select is(
  (select count(*)::int from public.list_nutrition_education_profiles()
   where coach_id = 'a2000000-0000-0000-0000-000000000003'),
  0,
  'a published profile is not in nutrition discovery before admin approval'
);
select throws_ok(
  $$insert into public.coach_professional_capabilities
    (coach_id, capability, classification, status, jurisdiction_country, jurisdiction_region, source)
    values ('a2000000-0000-0000-0000-000000000003', 'fitness_training', 'fitness_trainer', 'approved', null, 'US', 'admin_role')$$,
  '42501', null,
  'a coach cannot forge a trainer capability row'
);
select throws_ok(
  $$delete from public.coach_professional_capabilities
    where coach_id = 'a2000000-0000-0000-0000-000000000003' and capability = 'nutrition_education'$$,
  '42501', null,
  'a coach cannot delete the nutrition classification to obtain trainer fallback'
);
select throws_ok(
  $$select public.admin_set_user_role_with_classification(
    'a2000000-0000-0000-0000-000000000003', 'coach', 'fitness_trainer')$$,
  '42501', 'Admin access required',
  'a coach cannot self-approve or change their professional classification'
);
select throws_ok(
  $$update public.coach_credentials set status = 'verified'
    where id = 'a2000000-0000-0000-0000-000000000501'$$,
  '42501', null,
  'a coach cannot mark their own qualification verified'
);
select throws_ok(
  $$select public.review_nutrition_education_capability(
    current_setting('test.nutrition_capability_id')::uuid,
    'a2000000-0000-0000-0000-000000000501', true, 'synthetic self review')$$,
  '42501', 'Admin access required',
  'a coach cannot approve their own qualification application'
);
select throws_ok(
  $$insert into public.coach_intro_slots (coach_id, starts_at, minutes, format)
    values ('a2000000-0000-0000-0000-000000000003', now() + interval '4 days', 30, 'online')$$,
  '42501', null,
  'nutrition education alone cannot publish consultation times through direct SQL'
);
select throws_ok(
  $$select public.create_session('Nutrition consult', '', '', '', now() + interval '3 days', now() + interval '3 days 1 hour', array['a2000000-0000-0000-0000-000000000004'::uuid])$$,
  '42501', 'Trainer capability required',
  'nutrition education alone cannot create individual sessions through its RPC'
);
select throws_ok(
  $$select public.create_task('a2000000-0000-0000-0000-000000000602', 'Nutrition plan', '', current_date, array['a2000000-0000-0000-0000-000000000004'::uuid], 'body'::public.pillar)$$,
  '42501', 'Trainer capability required',
  'nutrition education alone cannot assign a training task through its RPC'
);
select is((select count(*)::int from public.body_logs), 0,
  'nutrition-only coaches cannot read linked members body logs');
select is((select count(*)::int from public.nutrition_logs), 0,
  'nutrition-only coaches cannot inherit linked members nutrition logs');
select is((select count(*)::int from public.member_daily_checkins), 0,
  'nutrition-only coaches cannot read daily wellbeing check-ins');
select is((select count(*)::int from public.checkins), 0,
  'nutrition-only coaches cannot read weekly check-ins');
select is((select count(*)::int from public.member_intakes), 0,
  'nutrition-only coaches cannot inherit explicit trainer intake access');
select is((select count(*)::int from public.intake_coach_access), 0,
  'nutrition-only coaches cannot read historical explicit intake access rows');
select throws_ok(
  $$select public.coach_member_intake_status('a2000000-0000-0000-0000-000000000004')$$,
  '42501', 'Trainer capability required',
  'nutrition-only coaches cannot query member intake status'
);
select throws_ok(
  $$select * from public.coach_session_intake_status('a2000000-0000-0000-0000-000000000402')$$,
  '42501', 'Trainer capability required',
  'nutrition-only coaches cannot query session intake status'
);
select is((select count(*)::int from public.memos), 0,
  'nutrition-only coaches cannot read a linked member memo shared with coaches');
select is((select count(*)::int from public.coach_credentials), 3,
  'a nutrition professional can read their own private credentials');
set local request.jwt.claims = '{"sub":"a2000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is((select count(*)::int from public.coach_credentials), 0,
  'a member cannot read another professional private credentials');
set local request.jwt.claims = '{"sub":"a2000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is((select count(*)::int from public.calendar_sessions), 0,
  'nutrition-only coaches cannot read legacy trainer sessions through direct SQL');
select is((select count(*)::int from public.session_invites), 0,
  'nutrition-only coaches cannot read legacy trainer session invite rows');
select ok(not private.in_session('a2000000-0000-0000-0000-000000000402'),
  'nutrition-only coaches cannot read live-session data through the owner branch');
select ok(not private.can_read_session_live('a2000000-0000-0000-0000-000000000402'),
  'nutrition-only coaches cannot read session playback through the owner branch');
select is((select count(*)::int from public.open_intro_slots('a2000000-0000-0000-0000-000000000003')), 0,
  'members cannot see intro times for a nutrition-only coach');
reset role;

-- Reject both a wrong classification/state and an expired credential before approval.
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a2000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select public.review_nutrition_education_capability(
    current_setting('test.nutrition_capability_id')::uuid,
    'a2000000-0000-0000-0000-000000000503', true, 'synthetic review')$$,
  'P0001', 'Choose a current verified credential for this exact qualification and state',
  'a different professional class cannot authorize the nutrition application'
);
select throws_ok(
  $$select public.review_nutrition_education_capability(
    current_setting('test.nutrition_capability_id')::uuid,
    'a2000000-0000-0000-0000-000000000502', true, 'synthetic review')$$,
  'P0001', 'Choose a current verified credential for this exact qualification and state',
  'an expired credential from another US state cannot authorize the application'
);
select lives_ok(
  $$select public.review_nutrition_education_capability(
    current_setting('test.nutrition_capability_id')::uuid,
    'a2000000-0000-0000-0000-000000000501', true, 'synthetic review')$$,
  'the administrator can approve only a matching current verified qualification'
);
reset role;

-- A stale capability row bound to a different class must never leak into discovery.
insert into public.coach_professional_capabilities (
  coach_id, capability, classification, status, jurisdiction_country, jurisdiction_region,
  credential_id, credential_revision, source, reviewed_by, reviewed_at, review_note
) values (
  'a2000000-0000-0000-0000-000000000003', 'nutrition_education', 'certified_nutrition_coach',
  'approved', 'US', 'CA', 'a2000000-0000-0000-0000-000000000501', 1,
  'nutrition_application', 'a2000000-0000-0000-0000-000000000001', now(), 'Synthetic stale mismatch'
);

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a2000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is(
  (select count(*)::int from public.list_nutrition_education_profiles()
   where coach_id = 'a2000000-0000-0000-0000-000000000003'),
  1,
  'signed-in discovery returns only the exact matching current qualification'
);
select is(
  (select classification from public.list_nutrition_education_profiles()
   where coach_id = 'a2000000-0000-0000-0000-000000000003'),
  'registered_dietitian',
  'discovery labels the approved credential class, not a stale other class'
);
reset role;

-- Trainer and hybrid accounts retain exactly their legacy-consented readers.
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a2000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.body_logs), 1, 'approved trainers retain shared body-log access');
select is((select count(*)::int from public.nutrition_logs), 1, 'approved trainers retain shared nutrition-log access');
select is((select count(*)::int from public.member_daily_checkins), 1, 'approved trainers retain daily check-in access');
select is((select count(*)::int from public.checkins), 1, 'approved trainers retain weekly check-in access');
select is((select count(*)::int from public.member_intakes), 1, 'approved trainers retain explicitly granted intake access');
select is((select count(*)::int from public.intake_coach_access), 1, 'approved trainers retain their explicit intake grant row');
select is((select count(*)::int from public.memos), 1, 'approved trainers retain shared memo access');
select is((select count(*)::int from public.coach_professional_capabilities
   where coach_id = 'a2000000-0000-0000-0000-000000000002' and capability = 'fitness_training' and status = 'approved'),
  1,
  'an approved trainer has the expected single positive capability');
select is(public.coach_member_intake_status('a2000000-0000-0000-0000-000000000004'),
  'complete', 'an approved trainer retains completed intake status access');
select is((select count(*)::int from public.coach_session_intake_status('a2000000-0000-0000-0000-000000000403')),
  1, 'an approved trainer retains session intake status access');
select ok(private.in_session('a2000000-0000-0000-0000-000000000403'),
  'an approved trainer retains the live-session owner branch');
select ok(private.can_read_session_live('a2000000-0000-0000-0000-000000000403'),
  'an approved trainer retains legacy broadcast visibility');
select lives_ok(
  $$select public.create_task(
    'a2000000-0000-0000-0000-000000000601', 'Synthetic trainer task', 'No PHI', current_date,
    array['a2000000-0000-0000-0000-000000000004'::uuid], 'body'::public.pillar)$$,
  'an approved trainer retains the effective six-argument task RPC'
);
reset role;

select is((select pillar from public.tasks where title = 'Synthetic trainer task'),
  'body'::public.pillar, 'the trainer RPC retains the requested task pillar');

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a2000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.body_logs), 0, 'admins do not inherit member body-health reads');
select is((select count(*)::int from public.nutrition_logs), 0, 'admins do not inherit member nutrition-log reads');
reset role;
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a2000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is((select count(*)::int from public.body_logs), 0, 'moderators do not inherit member body-health reads');
reset role;
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a2000000-0000-0000-0000-000000000004","role":"authenticated"}';
select ok(private.in_session('a2000000-0000-0000-0000-000000000403'),
  'invited members retain their live-session branch after coach capability fencing');
reset role;

-- Editing jurisdiction invalidates both the credential and its bound capability. Re-verification
-- alone does not restore permission: a new application and a fresh admin approval are required.
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a2000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok(
  $$update public.coach_credentials set jurisdiction_region = 'NY'
    where id = 'a2000000-0000-0000-0000-000000000501'$$,
  'the owner may update their own service jurisdiction'
);
select is((select status from public.coach_professional_capabilities
   where id = current_setting('test.nutrition_capability_id')::uuid),
  'revoked', 'a credential jurisdiction edit revokes the old capability binding');
select is((select status from public.coach_credentials
   where id = 'a2000000-0000-0000-0000-000000000501'),
  'unverified', 'a jurisdiction edit resets credential verification');
select is((select authorization_revision from public.coach_credentials
   where id = 'a2000000-0000-0000-0000-000000000501'),
  2, 'a jurisdiction edit increments the authorization revision');
reset role;

update public.coach_credentials
set status = 'verified', verified_by = 'a2000000-0000-0000-0000-000000000001',
    verified_at = now(), verification_source = 'synthetic re-verification'
where id = 'a2000000-0000-0000-0000-000000000501';
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a2000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is((select count(*)::int from public.list_nutrition_education_profiles()
   where coach_id = 'a2000000-0000-0000-0000-000000000003'),
  0, 'credential re-verification alone does not restore nutrition discovery');
select lives_ok(
  $$select public.apply_for_nutrition_education('registered_dietitian', 'NY')$$,
  'the owner can submit a fresh application after credential re-verification'
);
select is((select status from public.coach_professional_capabilities
   where coach_id = 'a2000000-0000-0000-0000-000000000003'
     and capability = 'nutrition_education' and classification = 'registered_dietitian'
     and jurisdiction_region = 'NY'),
  'requested', 'a new application waits for another admin review');
select set_config('test.nutrition_ny_capability_id', (
  select id::text from public.coach_professional_capabilities
  where coach_id = 'a2000000-0000-0000-0000-000000000003'
    and capability = 'nutrition_education' and classification = 'registered_dietitian'
    and jurisdiction_region = 'NY'
), true);
reset role;
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a2000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$select public.review_nutrition_education_capability(
    current_setting('test.nutrition_ny_capability_id')::uuid,
    'a2000000-0000-0000-0000-000000000501', true, 'synthetic re-review')$$,
  'a second administrator review restores only the newly requested state'
);
reset role;

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"a2000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok(
  $$delete from public.coach_credentials where id = 'a2000000-0000-0000-0000-000000000501'$$,
  'an owner can remove a credential after its bound capability is safely revoked'
);
select is((select status from public.coach_professional_capabilities
   where id = current_setting('test.nutrition_ny_capability_id')::uuid),
  'revoked', 'deleting an approved credential records a revoked capability');
select is((select count(*)::int from public.list_nutrition_education_profiles()
   where coach_id = 'a2000000-0000-0000-0000-000000000003'),
  0, 'credential deletion immediately removes the educator from discovery');
reset role;

select throws_ok(
  $$delete from public.profiles where id = 'a2000000-0000-0000-0000-000000000003'$$,
  '42501', 'Reserve video deletion through the Library action first',
  'account deletion is safely blocked until its owned video is reserved for deletion'
);
select ok(
  exists (select 1 from public.profiles where id = 'a2000000-0000-0000-0000-000000000003')
    and exists (select 1 from public.coach_professional_capabilities where coach_id = 'a2000000-0000-0000-0000-000000000003'),
  'a blocked account deletion leaves the synthetic professional and capability records intact'
);

select ok(
  not has_table_privilege('anon', 'public.coach_profiles_public', 'SELECT')
    and not has_function_privilege('anon', 'public.list_nutrition_education_profiles()', 'EXECUTE'),
  'nutrition discovery and profile snapshots are not available to anonymous visitors'
);
select ok(
  (select public = false from storage.buckets where id = 'coach-photos')
    and (select public = false from storage.buckets where id = 'credential-docs'),
  'published coach photos and private credential documents stay in non-public buckets'
);
select * from finish();
rollback;
