begin;
select extensions.plan(20);grant usage on schema extensions to authenticated, service_role;
grant execute on function extensions.is(anyelement, anyelement, text),
  extensions.throws_ok(text, character, text, text) to authenticated, service_role;

insert into auth.users (id, email, raw_user_meta_data) values
  ('f9100000-0000-4000-8000-000000000001', 'role-buyer@example.test', '{"display_name":"Role Buyer"}'),
  ('f9100000-0000-4000-8000-000000000002', 'role-foreign@example.test', '{"display_name":"Foreign Viewer"}'),
  ('f9100000-0000-4000-8000-000000000003', 'role-creator@example.test', '{"display_name":"Role Creator"}');
update public.profiles set role = 'admin' where id = 'f9100000-0000-4000-8000-000000000003';

insert into public.coach_members (coach_id, member_id) values
  ('f9100000-0000-4000-8000-000000000003', 'f9100000-0000-4000-8000-000000000001'),
  ('f9100000-0000-4000-8000-000000000003', 'f9100000-0000-4000-8000-000000000002');
insert into public.programs (
  id, coach_id, title, description, published, platform_owned,
  pricing_mode, price_cents, offer_revision, audience, payment_terms_accepted_at
) values
  ('f9200000-0000-4000-8000-000000000001', 'f9100000-0000-4000-8000-000000000003', 'Role continuity one-time', 'Synthetic test.', true, true, 'one_time', 10000, 1, 'selected_members', now()),
  ('f9200000-0000-4000-8000-000000000002', 'f9100000-0000-4000-8000-000000000003', 'Role continuity monthly', 'Synthetic test.', true, true, 'monthly', 12000, 1, 'selected_members', now());
-- Model a pre-migration legacy row. The guard is restored before any assertions run.
alter table public.programs disable trigger programs_require_paid_offer;
insert into public.programs (id, coach_id, title, description, published, platform_owned, audience)
values ('f9200000-0000-4000-8000-000000000003', 'f9100000-0000-4000-8000-000000000003', 'Role continuity legacy', 'Synthetic legacy test.', true, true, 'coach_members');
alter table public.programs enable trigger programs_require_paid_offer;
insert into public.program_audience_members (program_id, member_id) values
  ('f9200000-0000-4000-8000-000000000001', 'f9100000-0000-4000-8000-000000000001'),
  ('f9200000-0000-4000-8000-000000000002', 'f9100000-0000-4000-8000-000000000001'),
  ('f9200000-0000-4000-8000-000000000001', 'f9100000-0000-4000-8000-000000000002');
insert into public.program_days (id, program_id, day_number, title, instructions, pillar) values
  ('f9300000-0000-4000-8000-000000000001', 'f9200000-0000-4000-8000-000000000001', 1, 'One-time lesson', 'Synthetic lesson.', 'body'),
  ('f9300000-0000-4000-8000-000000000002', 'f9200000-0000-4000-8000-000000000002', 1, 'Monthly lesson', 'Synthetic lesson.', 'mind'),
  ('f9300000-0000-4000-8000-000000000003', 'f9200000-0000-4000-8000-000000000003', 1, 'Legacy lesson', 'Synthetic lesson.', 'spirit');
grant insert on public.videos to service_role;
grant update on public.program_days to service_role;
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
insert into public.videos (id, coach_id, cloudflare_uid, title, status, visibility, paid_program_exclusive)
values ('f9400000-0000-4000-8000-000000000001', 'f9100000-0000-4000-8000-000000000003', 'role-continuity-private-uid', 'Private lesson', 'ready', 'private', true);
reset role;
update public.program_days set video_id = 'f9400000-0000-4000-8000-000000000001';

select extensions.is((select role::text from public.profiles where id = 'f9100000-0000-4000-8000-000000000001'), 'member', 'fixture begins as a member before role promotion');
create temporary table role_attempts (kind text primary key, attempt_id uuid not null);
grant select, insert on role_attempts to service_role;
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
insert into role_attempts select 'one_time', id from public.reserve_program_checkout(
  'f9200000-0000-4000-8000-000000000001', 'f9100000-0000-4000-8000-000000000001',
  'acct_roleplatform', null, false, 'https://gymx2.example.test', 'aaaa0000-0000-4000-8000-000000000001'
);
select extensions.is(public.bind_program_checkout_session(
  (select attempt_id from role_attempts where kind = 'one_time'), 'cs_role_one', 'payment',
  'pi_role_one', null, 'cus_role_one', true, 10000, 'usd', 'acct_roleplatform', null, false
), true, 'synthetic one-time Checkout binds');
select extensions.is(public.grant_program_payment(
  (select attempt_id from role_attempts where kind = 'one_time'), 'pi_role_one', null,
  'cus_role_one', null, 10000, 'usd', 'acct_roleplatform', null, false, 'payment', null,
  'evt_role_one', 'checkout.session.completed'
), true, 'synthetic one-time payment grants access before promotion');
insert into role_attempts select 'monthly', id from public.reserve_program_checkout(
  'f9200000-0000-4000-8000-000000000002', 'f9100000-0000-4000-8000-000000000001',
  'acct_roleplatform', null, false, 'https://gymx2.example.test', 'aaaa0000-0000-4000-8000-000000000002'
);
select extensions.is(public.bind_program_checkout_session(
  (select attempt_id from role_attempts where kind = 'monthly'), 'cs_role_monthly', 'subscription',
  null, 'sub_role_monthly', 'cus_role_monthly', false, 12000, 'usd', 'acct_roleplatform', null, false
), true, 'synthetic monthly Checkout binds');
select extensions.is(public.grant_program_payment(
  (select attempt_id from role_attempts where kind = 'monthly'), 'pi_role_monthly', 'in_role_monthly',
  'cus_role_monthly', 'sub_role_monthly', 12000, 'usd', 'acct_roleplatform', null, false, 'subscription', now() + interval '30 days',
  'evt_role_monthly', 'invoice.paid'
), true, 'synthetic monthly invoice grants access before promotion');
reset role;

update public.profiles set role = 'coach' where id in ('f9100000-0000-4000-8000-000000000001', 'f9100000-0000-4000-8000-000000000002');
delete from public.coach_members where member_id = 'f9100000-0000-4000-8000-000000000001';
-- Model a grandfathered enrollment created before the paid-only start trigger existed.
alter table public.program_enrollments disable trigger program_enrollment_requires_paid_access;
insert into public.program_enrollments (program_id, member_id, started_on)
values ('f9200000-0000-4000-8000-000000000003', 'f9100000-0000-4000-8000-000000000001', (now() at time zone 'America/New_York')::date);
insert into public.program_legacy_enrollments (enrollment_id, program_id, member_id)
select e.id, e.program_id, e.member_id from public.program_enrollments e
where e.program_id = 'f9200000-0000-4000-8000-000000000003'
  and e.member_id = 'f9100000-0000-4000-8000-000000000001';
alter table public.program_enrollments enable trigger program_enrollment_requires_paid_access;

set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select extensions.is(public.ensure_program_enrollment(
  'f9200000-0000-4000-8000-000000000001', 'f9100000-0000-4000-8000-000000000001'
), (select id from public.program_enrollments where program_id = 'f9200000-0000-4000-8000-000000000001' and member_id = 'f9100000-0000-4000-8000-000000000001'), 'coach role still repairs the exact owner''s active paid enrollment');
select extensions.is(public.authorize_program_video_playback(
  'f9200000-0000-4000-8000-000000000001', 'f9300000-0000-4000-8000-000000000001',
  'f9400000-0000-4000-8000-000000000001', 'f9100000-0000-4000-8000-000000000001', 'role-continuity-private-uid'
), true, 'promoted buyer can sign only their purchased private lesson');
select extensions.is(public.authorize_program_video_playback(
  'f9200000-0000-4000-8000-000000000001', 'f9300000-0000-4000-8000-000000000001',
  'f9400000-0000-4000-8000-000000000001', 'f9100000-0000-4000-8000-000000000002', 'role-continuity-private-uid'
), false, 'different account cannot use the promoted buyer grant');
select extensions.throws_ok(
  $$select public.ensure_program_enrollment('f9200000-0000-4000-8000-000000000001', 'f9100000-0000-4000-8000-000000000002')$$,
  '42501', null, 'service repair rejects a foreign account without its own paid grant'
);
reset role;

grant select on public.programs, public.program_days, public.program_enrollments,
  public.program_access_grants, public.program_day_completions to authenticated;
grant insert on public.program_day_completions to authenticated;
grant usage on schema private to authenticated;
grant execute on function private.has_program_paid_access(uuid, uuid), private.can_view_program_curriculum(uuid) to authenticated;
set local role authenticated;
set local request.jwt.claims = '{"sub":"f9100000-0000-4000-8000-000000000001","role":"authenticated"}';
select extensions.is((select count(*)::int from public.program_days where program_id = 'f9200000-0000-4000-8000-000000000001'), 1, 'promoted coach retains curriculum access through the paid grant, without audience membership');
insert into public.program_day_completions (enrollment_id, day_id, member_id)
select e.id, 'f9300000-0000-4000-8000-000000000001', 'f9100000-0000-4000-8000-000000000001'
from public.program_enrollments e
where e.program_id = 'f9200000-0000-4000-8000-000000000001' and e.member_id = 'f9100000-0000-4000-8000-000000000001';
select extensions.is((select count(*)::int from public.program_day_completions where day_id = 'f9300000-0000-4000-8000-000000000001' and member_id = 'f9100000-0000-4000-8000-000000000001'), 1, 'promoted coach can save progress only for their own unlocked enrollment');
set local role authenticated;
set local request.jwt.claims = '{"sub":"f9100000-0000-4000-8000-000000000002","role":"authenticated"}';
select extensions.is((select count(*)::int from public.program_days where program_id = 'f9200000-0000-4000-8000-000000000001'), 0, 'a coach linked in the selected audience cannot use audience membership as paid access');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"f9100000-0000-4000-8000-000000000001","role":"authenticated"}';
select extensions.is((select count(*)::int from public.program_days where program_id = 'f9200000-0000-4000-8000-000000000003'), 1, 'a promoted buyer retains grandfathered legacy curriculum access under its account');
reset role;
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select extensions.is(public.authorize_program_video_playback(
  'f9200000-0000-4000-8000-000000000003', 'f9300000-0000-4000-8000-000000000003',
  'f9400000-0000-4000-8000-000000000001', 'f9100000-0000-4000-8000-000000000001', 'role-continuity-private-uid'
), true, 'a promoted buyer can keep viewing their grandfathered legacy lesson');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"f9100000-0000-4000-8000-000000000001","role":"authenticated"}';
select extensions.is(private.can_view_program_curriculum('f9200000-0000-4000-8000-000000000001'), true, 'the exact current grant is visible to its promoted owner');
reset role;

set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select extensions.is(public.hold_program_payment(
  (select attempt_id from role_attempts where kind = 'one_time'), 'cs_role_one', 'pi_role_one', null,
  'cus_role_one', 10000, 'usd', 'acct_roleplatform', null, false, 'evt_role_hold', 'charge.refunded'
), true, 'synthetic refund hold marks promoted buyer grant held');
select extensions.is(public.authorize_program_video_playback(
  'f9200000-0000-4000-8000-000000000001', 'f9300000-0000-4000-8000-000000000001',
  'f9400000-0000-4000-8000-000000000001', 'f9100000-0000-4000-8000-000000000001', 'role-continuity-private-uid'
), false, 'held paid grant blocks promoted buyer media');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"f9100000-0000-4000-8000-000000000001","role":"authenticated"}';
select extensions.is((select count(*)::int from public.program_days where program_id = 'f9200000-0000-4000-8000-000000000001'), 0, 'held grant no longer exposes paid curriculum');
reset role;

update public.program_access_grants set paid_through = now() - interval '1 second'
where source_attempt_id = (select attempt_id from role_attempts where kind = 'monthly');
update public.program_checkout_attempts set paid_through = now() - interval '1 second'
where id = (select attempt_id from role_attempts where kind = 'monthly');
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select extensions.is(public.authorize_program_video_playback(
  'f9200000-0000-4000-8000-000000000002', 'f9300000-0000-4000-8000-000000000002',
  'f9400000-0000-4000-8000-000000000001', 'f9100000-0000-4000-8000-000000000001', 'role-continuity-private-uid'
), false, 'expired monthly grant cannot authorize a promoted buyer video');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"f9100000-0000-4000-8000-000000000001","role":"authenticated"}';
select extensions.is((select count(*)::int from public.program_days where program_id = 'f9200000-0000-4000-8000-000000000002'), 0, 'expired monthly grant blocks promoted buyer curriculum');
reset role;
select * from extensions.finish();
rollback;