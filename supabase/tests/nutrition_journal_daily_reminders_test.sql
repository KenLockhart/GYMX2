begin;
set local search_path = public, extensions;
grant usage on schema public, private, auth, extensions to authenticated, service_role;
grant execute on function auth.uid() to authenticated, service_role;
select no_plan();

insert into auth.users (id, email, raw_user_meta_data) values
  ('b7300000-0000-4000-8000-000000000001', 'journal-reminder-one@example.test', '{"display_name":"Reminder One"}'),
  ('b7300000-0000-4000-8000-000000000002', 'journal-reminder-two@example.test', '{"display_name":"Reminder Two"}'),
  ('b7300000-0000-4000-8000-000000000003', 'journal-reminder-coach@example.test', '{"display_name":"Reminder Coach"}'),
  ('b7300000-0000-4000-8000-000000000004', 'journal-reminder-default@example.test', '{"display_name":"Reminder Default"}');
update public.profiles set role = 'coach' where id = 'b7300000-0000-4000-8000-000000000003';

set local role service_role;
insert into public.nutrition_journal_preferences(owner_id, hide_calorie_amounts) values
  ('b7300000-0000-4000-8000-000000000001', true),
  ('b7300000-0000-4000-8000-000000000002', false);
insert into public.nutrition_journal_preferences(owner_id)
values ('b7300000-0000-4000-8000-000000000004');
insert into public.platform_test_entitlements(member_id, tier, grant_reason, granted_by)
values ('b7300000-0000-4000-8000-000000000002', 'regular', 'Reminder test access', 'b7300000-0000-4000-8000-000000000001');
reset role;

select is((select daily_reminder_enabled from public.nutrition_journal_preferences
  where owner_id = 'b7300000-0000-4000-8000-000000000004'), false,
  'the daily reminder preference defaults to off');

set local role authenticated;
set local request.jwt.claims = '{"sub":"b7300000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(public.set_nutrition_journal_daily_reminder(true), true, 'a member can opt in');
select is((select daily_reminder_enabled from public.nutrition_journal_preferences
  where owner_id = 'b7300000-0000-4000-8000-000000000001'), true, 'the opt-in is persisted');
select is((select hide_calorie_amounts from public.nutrition_journal_preferences
  where owner_id = 'b7300000-0000-4000-8000-000000000001'), true, 'opting in preserves an explicit hidden-calories choice');
select is(public.set_nutrition_journal_daily_reminder(false), false, 'a member can opt out');
select is((select hide_calorie_amounts from public.nutrition_journal_preferences
  where owner_id = 'b7300000-0000-4000-8000-000000000001'), true, 'opting out also preserves calorie visibility');
select throws_ok(
  $$select public.set_nutrition_journal_daily_reminder(null)$$,
  '22023', null, 'null is not a valid preference'
);
select throws_ok(
  $$update public.nutrition_journal_preferences set daily_reminder_enabled = true
    where owner_id = 'b7300000-0000-4000-8000-000000000001'$$,
  '42501', null, 'members cannot bypass the preference function'
);

reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"b7300000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(public.set_nutrition_journal_daily_reminder(true), true, 'a second member can opt in');
select is((select hide_calorie_amounts from public.nutrition_journal_preferences
  where owner_id = 'b7300000-0000-4000-8000-000000000002'), false, 'an explicit visible-calories choice is preserved');

reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"b7300000-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_ok(
  $$select public.set_nutrition_journal_daily_reminder(true)$$,
  '42501', null, 'a non-member cannot change journal reminder preferences'
);

reset role;
set local role authenticated;
set local request.jwt.claims = '{}';
select throws_ok(
  $$select public.set_nutrition_journal_daily_reminder(true)$$,
  '42501', null, 'an anonymous caller cannot change journal reminder preferences'
);

reset role;
set local role service_role;
select is(public.claim_nutrition_journal_reminder(
  'b7300000-0000-4000-8000-000000000002', '2026-12-21'
), true, 'an opted-in entitled member can claim one neutral reminder');
select is(public.claim_nutrition_journal_reminder(
  'b7300000-0000-4000-8000-000000000002', '2026-12-21'
), false, 'a repeated same-day claim is ignored');

insert into public.nutrition_journal_days(owner_id, entry_date, entry_count)
values ('b7300000-0000-4000-8000-000000000002', '2026-12-22', 1);
select is(public.claim_nutrition_journal_reminder(
  'b7300000-0000-4000-8000-000000000002', '2026-12-22'
), false, 'a day with a food or water entry is skipped');

insert into public.nutrition_journal_days(owner_id, entry_date, entry_count, hunger, energy, personal_notes)
values ('b7300000-0000-4000-8000-000000000002', '2026-12-23', 0, 3, 4, 'Private reflection');
select is(public.claim_nutrition_journal_reminder(
  'b7300000-0000-4000-8000-000000000002', '2026-12-23'
), true, 'a reflection-only day is not treated as a food log');

reset role;
update public.profiles set email_updates = false
where id = 'b7300000-0000-4000-8000-000000000002';
set local role service_role;
select is(public.claim_nutrition_journal_reminder(
  'b7300000-0000-4000-8000-000000000002', '2026-12-24'
), false, 'the atomic claim honors the global email preference');

insert into public.reminder_log(user_id, kind, ref) values
  ('b7300000-0000-4000-8000-000000000001', 'session', 'legacy-session'),
  ('b7300000-0000-4000-8000-000000000001', 'task', 'legacy-task'),
  ('b7300000-0000-4000-8000-000000000001', 'streak', 'legacy-streak'),
  ('b7300000-0000-4000-8000-000000000001', 'weekly', 'legacy-weekly'),
  ('b7300000-0000-4000-8000-000000000001', 'program', 'legacy-program'),
  ('b7300000-0000-4000-8000-000000000001', 'checkin', 'legacy-checkin'),
  ('b7300000-0000-4000-8000-000000000001', 'nutrition_journal', '2026-12-21');
select is((select count(*)::integer from public.reminder_log
  where user_id = 'b7300000-0000-4000-8000-000000000001'), 7,
  'the new kind coexists with every existing reminder kind');
insert into public.reminder_log(user_id, kind, ref)
values ('b7300000-0000-4000-8000-000000000001', 'nutrition_journal', '2026-12-21')
on conflict (user_id, kind, ref) do nothing;
select is((select count(*)::integer from public.reminder_log
  where user_id = 'b7300000-0000-4000-8000-000000000001' and kind = 'nutrition_journal'), 1,
  'the same member-day reminder claim is unique');

reset role;
select * from finish();
rollback;