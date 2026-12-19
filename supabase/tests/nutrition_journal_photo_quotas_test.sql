begin;
set local search_path = public, extensions;
select no_plan();

insert into auth.users (id, email, raw_user_meta_data) values
  ('c7000000-0000-4000-8000-000000000001', 'photo-basic@example.test', '{"display_name":"Photo Basic"}'),
  ('c7000000-0000-4000-8000-000000000002', 'photo-basic-two@example.test', '{"display_name":"Photo Basic Two"}'),
  ('c7000000-0000-4000-8000-000000000003', 'photo-premium@example.test', '{"display_name":"Photo Premium"}'),
  ('c7000000-0000-4000-8000-000000000004', 'photo-admin@example.test', '{"display_name":"Photo Admin"}');
update public.profiles set role = 'admin' where id = 'c7000000-0000-4000-8000-000000000004';

select is((select basic_weekly_limit from public.nutrition_journal_photo_quota_settings where singleton), 3,
  'Basic starts at three analyses per week');
select is((select premium_daily_limit from public.nutrition_journal_photo_quota_settings where singleton), 10,
  'Premium starts at ten analyses per day');
select ok(not has_table_privilege('authenticated', 'public.nutrition_journal_photo_analysis_reservations', 'select')
  and not has_table_privilege('authenticated', 'public.nutrition_journal_photo_quota_settings', 'select'),
  'authenticated users cannot read private quota records or settings directly');
select ok(not has_function_privilege('authenticated',
  'public.reserve_nutrition_journal_photo_analysis(uuid, uuid, text, boolean)', 'execute'),
  'authenticated users cannot reserve quota directly');
select ok(has_function_privilege('service_role',
  'public.reserve_nutrition_journal_photo_analysis(uuid, uuid, text, boolean)', 'execute')
  and has_function_privilege('service_role', 'public.begin_nutrition_journal_photo_analysis(uuid, uuid)', 'execute')
  and has_function_privilege('service_role', 'public.finish_nutrition_journal_photo_analysis(uuid, uuid, boolean)', 'execute'),
  'the server role can use the reservation lifecycle');
select ok(not exists (
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'nutrition_journal_photo_analysis_reservations'
    and column_name in ('photo', 'raw_prompt', 'provider_response')
), 'quota records contain no photo, prompt, or provider response');

set local role service_role;

select is(public.reserve_nutrition_journal_photo_analysis(
  'c7000000-0000-4000-8000-000000000001', 'c7100000-0000-4000-8000-000000000001', 'basic', false
)->>'status', 'reserved', 'a member can reserve a Basic weekly attempt');
select ok(public.begin_nutrition_journal_photo_analysis(
  'c7000000-0000-4000-8000-000000000001', 'c7100000-0000-4000-8000-000000000001'
), 'begin marks the request as provider-dispatched');
select ok(public.finish_nutrition_journal_photo_analysis(
  'c7000000-0000-4000-8000-000000000001', 'c7100000-0000-4000-8000-000000000001', true
), 'a provider-dispatched attempt becomes charged');
select is(public.reserve_nutrition_journal_photo_analysis(
  'c7000000-0000-4000-8000-000000000001', 'c7100000-0000-4000-8000-000000000001', 'basic', false
)->>'status', 'already_submitted', 'a retry cannot dispatch a charged request ID again');

select is(public.reserve_nutrition_journal_photo_analysis(
  'c7000000-0000-4000-8000-000000000001', 'c7100000-0000-4000-8000-000000000002', 'basic', false
)->>'status', 'reserved', 'a second request reserves another Basic attempt');
select is(public.reserve_nutrition_journal_photo_analysis(
  'c7000000-0000-4000-8000-000000000001', 'c7100000-0000-4000-8000-000000000002', 'basic', false
)->>'status', 'in_progress', 'an active reservation cannot be run twice concurrently');
select ok(public.finish_nutrition_journal_photo_analysis(
  'c7000000-0000-4000-8000-000000000001', 'c7100000-0000-4000-8000-000000000002', false
), 'a request that was never dispatched releases its reservation');
select is(public.reserve_nutrition_journal_photo_analysis(
  'c7000000-0000-4000-8000-000000000001', 'c7100000-0000-4000-8000-000000000002', 'basic', false
)->>'status', 'reserved', 'a released request can retry without charging quota');
select ok(public.begin_nutrition_journal_photo_analysis(
  'c7000000-0000-4000-8000-000000000001', 'c7100000-0000-4000-8000-000000000002'
), 'the retried request can begin provider dispatch');
select ok(public.finish_nutrition_journal_photo_analysis(
  'c7000000-0000-4000-8000-000000000001', 'c7100000-0000-4000-8000-000000000002', true
), 'the retried provider dispatch consumes quota');

select is(public.reserve_nutrition_journal_photo_analysis(
  'c7000000-0000-4000-8000-000000000001', 'c7100000-0000-4000-8000-000000000003', 'basic', false
)->>'status', 'reserved', 'active reservations also count toward Basic quota');
select is(public.reserve_nutrition_journal_photo_analysis(
  'c7000000-0000-4000-8000-000000000001', 'c7100000-0000-4000-8000-000000000004', 'basic', false
)->>'status', 'limited', 'Basic is blocked after three active or provider-dispatched attempts');
select is(public.reserve_nutrition_journal_photo_analysis(
  'c7000000-0000-4000-8000-000000000002', 'c7100000-0000-4000-8000-000000000001', 'basic', false
)->>'status', 'reserved', 'Basic quota is isolated by account');

with premium_attempts as materialized (
  select public.reserve_nutrition_journal_photo_analysis(
    'c7000000-0000-4000-8000-000000000003', gen_random_uuid(), 'premium', false
  ) as result
  from generate_series(1, 10)
)
select is((select count(*)::integer from premium_attempts where result->>'status' = 'reserved'), 10,
  'Premium can reserve ten daily attempts');
select is(public.reserve_nutrition_journal_photo_analysis(
  'c7000000-0000-4000-8000-000000000003', 'c7100000-0000-4000-8000-000000000010', 'premium', false
)->>'status', 'limited', 'Premium is blocked after ten active attempts in its day');

update public.nutrition_journal_photo_quota_settings
set basic_weekly_limit = 0, premium_daily_limit = 0
where singleton = true;
select is(public.reserve_nutrition_journal_photo_analysis(
  'c7000000-0000-4000-8000-000000000004', 'c7100000-0000-4000-8000-000000000011', 'premium', true
)->>'status', 'reserved', 'administrator override bypasses a zero member limit');
select throws_ok($$select public.reserve_nutrition_journal_photo_analysis(
  'c7000000-0000-4000-8000-000000000001', 'c7100000-0000-4000-8000-000000000012', 'basic', true
)$$, '42501', null, 'a member cannot claim the administrator override');
select throws_ok($$select public.reserve_nutrition_journal_photo_analysis(
  'c7000000-0000-4000-8000-000000000004', 'c7100000-0000-4000-8000-000000000013', 'premium', false
)$$, '42501', null, 'an admin without override cannot reserve as a member');
select throws_ok($$select public.reserve_nutrition_journal_photo_analysis(
  'c7000000-0000-4000-8000-000000000001', 'c7100000-0000-4000-8000-000000000014', null, false
)$$, '22023', null, 'a missing tier is refused');

reset role;
select * from finish();
rollback;
