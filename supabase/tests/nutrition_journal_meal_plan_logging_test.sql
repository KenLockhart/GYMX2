begin;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id, email, raw_user_meta_data) values
  ('b9400000-0000-4000-8000-000000000001', 'meal-journal-member@example.test', '{"display_name":"Meal Journal Member"}'),
  ('b9400000-0000-4000-8000-000000000002', 'meal-journal-admin@example.test', '{"display_name":"Meal Journal Admin"}');
update public.profiles set role = 'admin' where id = 'b9400000-0000-4000-8000-000000000002';
select set_config('test.today', (statement_timestamp() at time zone 'America/New_York')::date::text, true);

set local role service_role;
insert into public.platform_test_entitlements(member_id, tier, grant_reason, granted_by)
values ('b9400000-0000-4000-8000-000000000001', 'regular', 'Synthetic meal journal test', 'b9400000-0000-4000-8000-000000000002');
insert into public.nutrition_resource_preferences(owner_id, self_reported_country)
values ('b9400000-0000-4000-8000-000000000001', 'US');
insert into public.nutrition_plan_template_versions(
  id, source_plan_id, source_revision, title, duration_days, snapshot, review_status
) values (
  'b9410000-0000-4000-8000-000000000001', 'b9410000-0000-4000-8000-000000000011', 4,
  'Published frozen plan', 1,
  '{"title":"Published frozen plan","duration_days":1,"days":[{"day_index":1,"day_type":"rest","meals":[{"slot":"lunch","position":1,"recipe":{"title":"Snapshot rice bowl"}}]}]}'::jsonb,
  'approved'
);
insert into public.nutrition_plan_assignments(id, version_id, recipient_id, request_id)
values (
  'b9420000-0000-4000-8000-000000000001',
  'b9410000-0000-4000-8000-000000000001',
  'b9400000-0000-4000-8000-000000000001',
  'b9430000-0000-4000-8000-000000000001'
);
insert into public.nutrition_meal_plans(id, owner_id, title, duration_days, revision)
values ('b9440000-0000-4000-8000-000000000001', 'b9400000-0000-4000-8000-000000000001', 'Private plan', 1, 1);
insert into public.nutrition_meal_plan_days(plan_id, owner_id, day_index, day_type)
values ('b9440000-0000-4000-8000-000000000001', 'b9400000-0000-4000-8000-000000000001', 1, 'rest');
insert into public.nutrition_plan_meals(
  id, plan_id, owner_id, day_index, slot, position, portions, recipe_snapshot
) values (
  'b9450000-0000-4000-8000-000000000001', 'b9440000-0000-4000-8000-000000000001',
  'b9400000-0000-4000-8000-000000000001', 1, 'pre_workout', 1, 1,
  '{"title":"Private oats","servings":1}'::jsonb
);
reset role;
set local role service_role;
select set_config('test.original_snapshot', snapshot::text, true)
from public.nutrition_plan_template_versions where id = 'b9410000-0000-4000-8000-000000000001';
reset role;
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"b9400000-0000-4000-8000-000000000001","role":"authenticated"}';

select set_config('test.assigned_entry', entry_id::text, true),
       set_config('test.assigned_created', created::text, true),
       set_config('test.assigned_revision', revision::text, true)
from public.mark_my_nutrition_plan_meal_eaten(
  'assigned', 'b9420000-0000-4000-8000-000000000001', null, null, current_setting('test.today')::date, 1, 'lunch', 1
);
select is(current_setting('test.assigned_created'), 'true', 'an available assigned meal is logged once');
select is((select food_snapshot->>'name' from public.nutrition_journal_entries where id = current_setting('test.assigned_entry')::uuid),
  'Snapshot rice bowl', 'the assigned journal title comes from the immutable authorized snapshot');
select is((select entry_type from public.nutrition_journal_entries where id = current_setting('test.assigned_entry')::uuid),
  'manual_food', 'meal logging creates a plain-language journal record');
select is((select amount from public.nutrition_journal_entries where id = current_setting('test.assigned_entry')::uuid),
  1::numeric, 'plain-language meal records use one serving');
select is((select amount_unit from public.nutrition_journal_entries where id = current_setting('test.assigned_entry')::uuid),
  'serving', 'plain-language meal records use serving units');
select is((select food_snapshot->'nutrients'->'energy_kcal' from public.nutrition_journal_entries where id = current_setting('test.assigned_entry')::uuid),
  'null'::jsonb, 'meal logging does not invent nutrient facts');
select is((select count(*)::integer from public.nutrition_journal_entries where owner_id = auth.uid()),
  1, 'the completion and journal record are both present after one call');
reset role;
set local role service_role;
select is((select snapshot::text from public.nutrition_plan_template_versions where id = 'b9410000-0000-4000-8000-000000000001'),
  current_setting('test.original_snapshot'), 'logging leaves the old assigned snapshot unchanged');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"b9400000-0000-4000-8000-000000000001","role":"authenticated"}';

select set_config('test.retry_created', created::text, true),
       set_config('test.retry_entry', entry_id::text, true),
       set_config('test.retry_revision', revision::text, true)
from public.mark_my_nutrition_plan_meal_eaten(
  'assigned', 'b9420000-0000-4000-8000-000000000001', null, null, current_setting('test.today')::date, 1, 'lunch', 1
);
select is(current_setting('test.retry_created'), 'false', 'a retry reports the existing completion');
select is(current_setting('test.retry_entry'), current_setting('test.assigned_entry'), 'a retry returns the same journal entry');
select is(current_setting('test.retry_revision'), current_setting('test.assigned_revision'), 'a retry does not advance the journal revision');
select is((select count(*)::integer from public.nutrition_journal_entries where owner_id = auth.uid()),
  1, 'double submission does not duplicate the diary entry');
select throws_ok($$select * from public.mark_my_nutrition_plan_meal_eaten(
  'assigned', 'b9420000-0000-4000-8000-000000000001', null, null, current_setting('test.today')::date - 1, 1, 'lunch', 1)$$,
  '22023', 'Journal changes are only allowed for today in Eastern Time',
  'a retry with yesterday''s form date is rejected instead of logging a second occurrence');
select throws_ok($$select * from public.mark_my_nutrition_plan_meal_eaten(
  'assigned', 'b9420000-0000-4000-8000-000000000001', null, null, current_setting('test.today')::date, 1, 'lunch', 2)$$,
  'P0002', 'Assigned meal not found', 'client coordinates cannot choose an arbitrary meal title');

select set_config('test.personal_entry', entry_id::text, true),
       set_config('test.personal_created', created::text, true)
from public.mark_my_nutrition_plan_meal_eaten(
  'personal', 'b9440000-0000-4000-8000-000000000001', 'b9450000-0000-4000-8000-000000000001', 1,
  current_setting('test.today')::date, 1, 'pre_workout', 1
);
select is(current_setting('test.personal_created'), 'true', 'an owned personal plan meal can be logged');
select is((select food_snapshot->>'name' from public.nutrition_journal_entries where id = current_setting('test.personal_entry')::uuid),
  'Private oats', 'the personal journal title comes from its owned recipe snapshot');
select is((select meal_slot from public.nutrition_journal_entries where id = current_setting('test.personal_entry')::uuid),
  'snack', 'pre-workout meals map to a supported journal slot');
select is((select revision from public.nutrition_meal_plans where id = 'b9440000-0000-4000-8000-000000000001'),
  1, 'logging does not mutate the personal plan revision');

reset role;
update public.nutrition_meal_plans
set title = 'Renamed private plan', revision = revision + 1, updated_at = clock_timestamp()
where id = 'b9440000-0000-4000-8000-000000000001'
  and owner_id = 'b9400000-0000-4000-8000-000000000001';
set local role authenticated;
set local request.jwt.claims = '{"sub":"b9400000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select revision from public.nutrition_meal_plans where id = 'b9440000-0000-4000-8000-000000000001'),
  2, 'fixture models a title-only plan revision without changing its meal row');
select is((select count(*)::integer from public.list_my_nutrition_plan_meal_completions(
  'personal', 'b9440000-0000-4000-8000-000000000001', 2
) where day_index = 1 and meal_slot = 'pre_workout' and meal_position = 1), 1,
  'an unchanged meal remains completed after a title-only plan save');
select set_config('test.personal_retry_created', created::text, true),
       set_config('test.personal_retry_entry', entry_id::text, true)
from public.mark_my_nutrition_plan_meal_eaten(
  'personal', 'b9440000-0000-4000-8000-000000000001', 'b9450000-0000-4000-8000-000000000001', 2,
  current_setting('test.today')::date, 1, 'pre_workout', 1
);
select is(current_setting('test.personal_retry_created'), 'false',
  'logging the same stable meal after a revision returns its existing completion');
select is(current_setting('test.personal_retry_entry'), current_setting('test.personal_entry'),
  'the revised plan retry returns the original journal entry');
select is((select count(*)::integer from public.nutrition_journal_entries where owner_id = auth.uid()), 2,
  'a title-only plan save cannot create a duplicate journal entry');

reset role;
set local role service_role;
update public.nutrition_resource_preferences set self_reported_country = 'other'
  where owner_id = 'b9400000-0000-4000-8000-000000000001';
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"b9400000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$select * from public.mark_my_nutrition_plan_meal_eaten(
  'assigned', 'b9420000-0000-4000-8000-000000000001', null, null, current_setting('test.today')::date, 1, 'lunch', 1)$$,
  '42501', 'Assigned meal plan is unavailable', 'country availability gates meal logging');
select throws_ok($$select * from public.mark_my_nutrition_plan_meal_eaten(
  'personal', 'b9440000-0000-4000-8000-000000000001', 'b9450000-0000-4000-8000-000000000001', 1,
  current_setting('test.today')::date, 1, 'pre_workout', 1)$$,
  '40001', 'Private meal plan changed', 'stale personal plan revisions cannot be logged');

reset role;
set local role service_role;
update public.nutrition_resource_preferences set self_reported_country = 'US'
  where owner_id = 'b9400000-0000-4000-8000-000000000001';
delete from public.platform_test_entitlements where member_id = 'b9400000-0000-4000-8000-000000000001';
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"b9400000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$select * from public.mark_my_nutrition_plan_meal_eaten(
  'assigned', 'b9420000-0000-4000-8000-000000000001', null, null, current_setting('test.today')::date, 1, 'lunch', 1)$$,
  '42501', 'Assigned meal plan is unavailable', 'active member access gates meal logging');

select is((select count(*)::integer from public.nutrition_plan_meal_completions where owner_id = auth.uid()),
  2, 'the journal keeps both successful completion records after rejected attempts');
select * from finish();
rollback;
