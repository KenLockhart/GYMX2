begin;
select plan(14);

insert into auth.users (id, email, raw_user_meta_data) values
  ('f0000000-0000-0000-0000-000000000002', 'pg-coach@example.test', '{"display_name":"Coach"}'),
  ('f0000000-0000-0000-0000-000000000003', 'pg-coach2@example.test', '{"display_name":"Coach Two"}'),
  ('f0000000-0000-0000-0000-000000000004', 'pg-member@example.test', '{"display_name":"Member"}'),
  ('f0000000-0000-0000-0000-000000000005', 'pg-other@example.test', '{"display_name":"Other"}');
update public.profiles set role = 'coach'
where id in ('f0000000-0000-0000-0000-000000000002', 'f0000000-0000-0000-0000-000000000003');
-- Since 20261202110000_nutrition_professional_capabilities, role = 'coach' alone does not grant
-- trainer access; seed the approved trainer capability that existing coaches received there.
insert into public.coach_professional_capabilities (
  coach_id, capability, classification, status, source, review_note, reviewed_at
)
select id, 'fitness_training', 'fitness_trainer', 'approved', 'legacy_seed',
  'Synthetic test trainer.', now()
from public.profiles
where id in ('f0000000-0000-0000-0000-000000000002', 'f0000000-0000-0000-0000-000000000003');
insert into public.coach_members (coach_id, member_id)
values ('f0000000-0000-0000-0000-000000000002', 'f0000000-0000-0000-0000-000000000004');

-- Since 20261202120000_paid_program_studio, programs are created through the Studio RPCs;
-- authenticated clients have no direct INSERT on programs.
set local role authenticated;
set local request.jwt.claims = '{"sub":"f0000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$insert into public.programs (coach_id, title) values ('f0000000-0000-0000-0000-000000000002', 'Direct insert')$$,
  '42501', null, 'a coach cannot insert a program directly (Studio RPCs only)'
);
reset role;

-- The coach's two-day draft program is seeded as a trusted fixture. New programs must carry a
-- paid offer, so it is a one-time offer for the joined member.
select set_config('request.jwt.claims', '', true);
insert into public.programs (
  id, coach_id, title, platform_owned, pricing_mode, price_cents, offer_revision, audience,
  payment_terms_accepted_at
) values (
  'f0000000-0000-0000-0000-0000000000a1', 'f0000000-0000-0000-0000-000000000002', 'Strong Start',
  true, 'one_time', 10000, 1, 'selected_members', now()
);
insert into public.program_audience_members (program_id, member_id)
values ('f0000000-0000-0000-0000-0000000000a1', 'f0000000-0000-0000-0000-000000000004');
insert into public.program_days (id, program_id, day_number, title, pillar) values
  ('f0000000-0000-0000-0000-0000000000d1', 'f0000000-0000-0000-0000-0000000000a1', 1, 'Day one', 'body'),
  ('f0000000-0000-0000-0000-0000000000d2', 'f0000000-0000-0000-0000-0000000000a1', 2, 'Day two', 'mind');

set local role authenticated;
set local request.jwt.claims = '{"sub":"f0000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is((select count(*)::int from public.programs), 0, 'members cannot see draft programs');
reset role;

select set_config('request.jwt.claims', '', true);
update public.programs set published = true where id = 'f0000000-0000-0000-0000-0000000000a1';

-- The joined member buys the program through the server checkout path (service-role JWT).
create temporary table pg_attempt (attempt_id uuid not null);
grant select, insert on pg_attempt to service_role;
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
insert into pg_attempt select id from public.reserve_program_checkout(
  'f0000000-0000-0000-0000-0000000000a1', 'f0000000-0000-0000-0000-000000000004',
  'acct_pgplatform', null, false, 'https://gymx2.example.test', 'aaaa0000-0000-4000-8000-0000000000a1'
);
select public.bind_program_checkout_session(
  (select attempt_id from pg_attempt), 'cs_pg_one', 'payment',
  'pi_pg_one', null, 'cus_pg_one', true, 10000, 'usd', 'acct_pgplatform', null, false
);
select public.grant_program_payment(
  (select attempt_id from pg_attempt), 'pi_pg_one', null,
  'cus_pg_one', null, 10000, 'usd', 'acct_pgplatform', null, false, 'payment', null,
  'evt_pg_one', 'checkout.session.completed'
);
reset role;
select set_config('request.jwt.claims', '', true);

set local role authenticated;
set local request.jwt.claims = '{"sub":"f0000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is((select count(*)::int from public.program_days), 2, 'a joined member sees published program days');
select throws_ok(
  $$insert into public.program_enrollments (program_id, member_id, started_on) values ('f0000000-0000-0000-0000-0000000000a1', 'f0000000-0000-0000-0000-000000000004', current_date - 30)$$,
  '42501', null, 'members cannot backdate a start to unlock days early'
);
select is(
  (select count(*)::int from public.program_enrollments
   where program_id = 'f0000000-0000-0000-0000-0000000000a1' and member_id = 'f0000000-0000-0000-0000-000000000004'
     and started_on = (now() at time zone 'America/New_York')::date),
  1, 'the paid grant starts the member enrollment today'
);
select set_config('test.enrollment', (select id::text from public.program_enrollments
  where program_id = 'f0000000-0000-0000-0000-0000000000a1' and member_id = 'f0000000-0000-0000-0000-000000000004'), true);
select lives_ok(
  $$insert into public.program_day_completions (enrollment_id, day_id, member_id) values (current_setting('test.enrollment')::uuid, 'f0000000-0000-0000-0000-0000000000d1', 'f0000000-0000-0000-0000-000000000004')$$,
  'day one can be completed on the first day'
);
select throws_ok(
  $$insert into public.program_day_completions (enrollment_id, day_id, member_id) values (current_setting('test.enrollment')::uuid, 'f0000000-0000-0000-0000-0000000000d2', 'f0000000-0000-0000-0000-000000000004')$$,
  '42501', null, 'day two stays locked until tomorrow'
);
select throws_ok(
  $$insert into public.program_days (program_id, day_number, title, pillar) values ('f0000000-0000-0000-0000-0000000000a1', 3, 'Mine', 'body')$$,
  '42501', null, 'members cannot add days to a coach''s program'
);
-- Group chat.
select lives_ok(
  $$insert into public.group_messages (coach_id, sender_id, body) values ('f0000000-0000-0000-0000-000000000002', 'f0000000-0000-0000-0000-000000000004', 'Hi team')$$,
  'a member posts in their coach''s group'
);
select throws_ok(
  $$insert into public.group_messages (coach_id, sender_id, body) values ('f0000000-0000-0000-0000-000000000003', 'f0000000-0000-0000-0000-000000000004', 'Hello?')$$,
  '42501', null, 'members cannot post in groups of coaches they did not join'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"f0000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is((select count(*)::int from public.group_messages), 0, 'outsiders cannot read a group');
select is((select count(*)::int from public.programs), 0, 'outsiders cannot see the program');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"f0000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.program_day_completions), 1, 'the coach sees members'' progress');
delete from public.group_messages where coach_id = 'f0000000-0000-0000-0000-000000000002';
select is((select count(*)::int from public.group_messages), 0, 'the coach can remove posts in their group');
reset role;

select * from finish();
rollback;
