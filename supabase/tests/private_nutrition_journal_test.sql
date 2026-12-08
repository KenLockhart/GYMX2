begin;
set local search_path = public, extensions;
grant usage on schema public, private, auth, extensions to authenticated, service_role;
grant execute on function auth.uid() to authenticated, service_role;
grant execute on function private.valid_nutrition_values(jsonb), private.valid_nutrition_tags(text[]) to service_role;
grant select, delete on public.coach_members, public.profiles to service_role;
select no_plan();

insert into auth.users (id, email, raw_user_meta_data) values
  ('b7000000-0000-4000-8000-000000000001', 'journal-member@example.test', '{"display_name":"Journal Member"}'),
  ('b7000000-0000-4000-8000-000000000002', 'journal-coach@example.test', '{"display_name":"Journal Coach"}'),
  ('b7000000-0000-4000-8000-000000000003', 'journal-admin@example.test', '{"display_name":"Journal Admin"}'),
  ('b7000000-0000-4000-8000-000000000004', 'journal-moderator@example.test', '{"display_name":"Journal Moderator"}');
update public.profiles set role = 'coach' where id = 'b7000000-0000-4000-8000-000000000002';
update public.profiles set role = 'admin' where id = 'b7000000-0000-4000-8000-000000000003';
update public.profiles set role = 'moderator' where id = 'b7000000-0000-4000-8000-000000000004';
insert into public.coach_members(coach_id, member_id)
  values ('b7000000-0000-4000-8000-000000000002', 'b7000000-0000-4000-8000-000000000001');
select set_config('test.today', private.current_nutrition_journal_day()::text, true);
-- Owner-scoped legacy Foods are trusted fixtures: since 20261205110000_whole_food_catalog the
-- service role may only insert ownerless USDA rows.
insert into public.nutrition_foods(id, owner_id, name, brand, basis_kind, basis_amount, basis_unit, nutrients, allergen_statement)
values
  ('b7100000-0000-4000-8000-000000000001', 'b7000000-0000-4000-8000-000000000001', 'Legacy oats', '', 'per_100g', 100, 'g', '{"energy_kcal":400,"protein_g":10}', 'Contains wheat'),
  ('b7100000-0000-4000-8000-000000000002', 'b7000000-0000-4000-8000-000000000002', 'Coach private food', '', 'per_100g', 100, 'g', '{"energy_kcal":300}', 'Unknown');
set local role service_role;
insert into public.nutrition_recipes(id, owner_id, title, description, instructions, servings)
values ('b7200000-0000-4000-8000-000000000001', 'b7000000-0000-4000-8000-000000000001', 'Legacy oat bowl', 'Old recipe', 'Mix.', 2);
insert into public.nutrition_recipe_ingredients(
  id, owner_id, recipe_id, food_id, amount, amount_unit, food_name_snapshot, food_brand_snapshot,
  basis_kind_snapshot, basis_amount_snapshot, basis_unit_snapshot, nutrients_snapshot,
  allergen_statement_snapshot, dietary_tags_snapshot
) values (
  'b7200000-0000-4000-8000-000000000002', 'b7000000-0000-4000-8000-000000000001',
  'b7200000-0000-4000-8000-000000000001', 'b7100000-0000-4000-8000-000000000001',
  80, 'g', 'Legacy oats', '', 'per_100g', 100, 'g', '{"energy_kcal":400,"protein_g":10}',
  'Contains wheat', '{}'
);
with day_seeds as (
  select (current_setting('test.today')::date - number)::date as entry_date,
    case when number <= 5 then 167 else 166 end as entry_count
  from generate_series(1, 6) as day_number(number)
), history_days as (
  insert into public.nutrition_journal_days(owner_id, entry_date, entry_count)
  select 'b7000000-0000-4000-8000-000000000001', entry_date, entry_count
  from day_seeds
  returning id, entry_count
)
insert into public.nutrition_journal_entries(
  day_id, owner_id, entry_type, meal_slot, amount, amount_unit, food_snapshot
)
select history_day.id, 'b7000000-0000-4000-8000-000000000001', 'manual_food', 'snack', 0.0001, 'g',
  '{"foodId":null,"name":"History seed","brand":"","basis":"per_100g","basisAmount":100,"basisUnit":"g","servingMassG":null,"servingVolumeMl":null,"nutrients":{"energy_kcal":1},"allergenStatement":"Unknown","dietaryTags":[]}'::jsonb
from history_days as history_day
cross join lateral generate_series(1, history_day.entry_count);
select set_config('test.history_day', (
  select id::text from public.nutrition_journal_days
  where owner_id = 'b7000000-0000-4000-8000-000000000001'
    and entry_date < current_setting('test.today')::date order by entry_date desc limit 1
), true);
select set_config('test.history_entry', (
  select id::text from public.nutrition_journal_entries
  where day_id = current_setting('test.history_day')::uuid order by id limit 1
), true);
reset role;

set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"b7000000-0000-4000-8000-000000000001","role":"authenticated"}';

select set_config('test.manual_entry', entry_id::text, true),
       set_config('test.member_day', day_id::text, true)
from public.add_private_nutrition_journal_manual_entry(
  current_setting('test.today')::date, 0, 'Oatmeal', 'Kitchen', 'breakfast', 125, 'g',
  'per_100g', 100, 'g', null, null,
  '{"energy_kcal":71.5,"protein_g":2.5}', 'May contain wheat', 'A private note'
);
select is((select entry_type from public.nutrition_journal_entries where id = current_setting('test.manual_entry')::uuid),
  'manual_food', 'manual food stays a journal-only entry type');
select is((select food_snapshot->>'name' from public.nutrition_journal_entries where id = current_setting('test.manual_entry')::uuid),
  'Oatmeal', 'manual food name is stored in the immutable private snapshot');
select is((select food_snapshot->'foodId' from public.nutrition_journal_entries where id = current_setting('test.manual_entry')::uuid),
  'null'::jsonb, 'manual food snapshot has no catalog source id');
select is((select food_snapshot->'nutrients'->>'energy_kcal' from public.nutrition_journal_entries where id = current_setting('test.manual_entry')::uuid),
  '71.5', 'optional label facts are saved in the journal snapshot');
reset role;
set local role service_role;
select is((select count(*)::integer from public.nutrition_foods where owner_id = 'b7000000-0000-4000-8000-000000000001' and name = 'Oatmeal'),
  0, 'manual journal logging does not create a Food Library record');
reset role;
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"b7000000-0000-4000-8000-000000000001","role":"authenticated"}';
select set_config('test.original_snapshot', (select food_snapshot::text from public.nutrition_journal_entries where id = current_setting('test.manual_entry')::uuid), true);

select is(public.update_private_nutrition_journal_entry(
  current_setting('test.today')::date, current_setting('test.member_day')::uuid,
  current_setting('test.manual_entry')::uuid, 1, 'snack', 0.0001, 'g', null, 'Updated quantity'
), 2, 'today amount and note edits advance the parent revision');
select is((select amount from public.nutrition_journal_entries where id = current_setting('test.manual_entry')::uuid),
  0.0001::numeric, 'minimum supported food quantities are stored without rounding');
select is((select food_snapshot::text from public.nutrition_journal_entries where id = current_setting('test.manual_entry')::uuid),
  current_setting('test.original_snapshot'), 'editing a manual entry preserves the captured facts');
select throws_ok($$select public.update_private_nutrition_journal_entry(
  current_setting('test.today')::date, current_setting('test.member_day')::uuid,
  current_setting('test.manual_entry')::uuid, 1, 'snack', 200, 'g', null, 'stale'
)$$, '40001', 'Journal changed; reload and try again', 'stale concurrent writes roll back');
select throws_ok($$select public.update_private_nutrition_journal_entry(
  current_setting('test.today')::date, current_setting('test.member_day')::uuid,
  current_setting('test.manual_entry')::uuid, 2, 'snack', 0.000099, 'g', null, 'too small'
)$$, '22023', 'Invalid food or recipe quantity', 'sub-minimum food amounts are rejected');
select throws_ok($$select public.add_private_nutrition_journal_manual_entry(
  current_setting('test.today')::date, 2, 'Bad label', '', 'snack', 10, 'g', null, null, null,
  null, null, '{"energy_kcal":10}', '', ''
)$$, '22023', 'Choose a label basis for nutrition facts', 'facts without a declared basis are rejected');
select throws_ok($$select public.add_private_nutrition_journal_manual_entry(
  current_setting('test.today')::date - 1, 2, 'Yesterday', '', 'snack', 1, 'serving', null, null, null,
  null, null, '{}', '', ''
)$$, '22023', 'Journal changes are only allowed for today in Eastern Time', 'past journal day writes are rejected');
select throws_ok($$select public.add_private_nutrition_journal_manual_entry(
  current_setting('test.today')::date + 1, 2, 'Tomorrow', '', 'snack', 1, 'serving', null, null, null,
  null, null, '{}', '', ''
)$$, '22023', 'Journal changes are only allowed for today in Eastern Time', 'future journal day writes are rejected');
select throws_ok($$insert into public.nutrition_journal_entries(day_id, owner_id, entry_type)
  values (current_setting('test.member_day')::uuid, 'b7000000-0000-4000-8000-000000000001', 'manual_food')$$,
  '42501', 'permission denied for table nutrition_journal_entries', 'authenticated owners cannot bypass journal RPC validation');
select throws_ok($$select public.update_private_nutrition_journal_entry(
  current_setting('test.today')::date, current_setting('test.history_day')::uuid,
  current_setting('test.history_entry')::uuid, 0, 'snack', 10, 'g', null, 'forged today'
)$$, 'P0002', 'Journal day not found', 'forged today does not edit an existing historical entry');
select throws_ok($$select public.delete_private_nutrition_journal_entry(
  current_setting('test.today')::date, current_setting('test.history_day')::uuid,
  current_setting('test.history_entry')::uuid, 0
)$$, 'P0002', 'Journal day not found', 'forged today does not delete an existing historical entry');
select is((select count(*)::integer from public.nutrition_journal_entries where day_id = current_setting('test.history_day')::uuid),
  167, 'historical entries remain unchanged after forged current-day update and delete');
select is((select count(*)::integer from public.nutrition_journal_entries where owner_id = auth.uid()
  and day_id in (select id from public.nutrition_journal_days where entry_date < current_setting('test.today')::date)),
  1001, 'complete history includes all 1,001 synthetic owner rows');

select set_config('test.water_entry', entry_id::text, true)
from public.add_private_nutrition_journal_entry(
  current_setting('test.today')::date, 2, 'water', null, null, null, null, 750, 'Water note'
);
select is((select water_ml from public.nutrition_journal_entries where id = current_setting('test.water_entry')::uuid),
  750::numeric, 'water is stored in canonical millilitres');
select set_config('test.saved_source_entry', entry_id::text, true)
from public.add_private_nutrition_journal_entry(
  current_setting('test.today')::date, 3, 'food', 'b7100000-0000-4000-8000-000000000001', 'lunch', 50, 'g', null, 'Legacy source note'
);
select set_config('test.saved_recipe_entry', entry_id::text, true)
from public.add_private_nutrition_journal_entry(
  current_setting('test.today')::date, 4, 'recipe', 'b7200000-0000-4000-8000-000000000001', 'dinner', 1, 'serving', null, 'Legacy recipe note'
);
select is((select food_snapshot->>'name' from public.nutrition_journal_entries where id = current_setting('test.saved_source_entry')::uuid),
  'Legacy oats', 'an owner may journal from an existing own saved food snapshot');
select is((select food_snapshot->'nutrients'->>'energy_kcal' from public.nutrition_journal_entries where id = current_setting('test.saved_source_entry')::uuid),
  '400', 'saved source nutrition facts are copied into the journal snapshot');
select throws_ok($$select public.add_private_nutrition_journal_entry(
  current_setting('test.today')::date, 5, 'food', 'b7100000-0000-4000-8000-000000000002', 'lunch', 50, 'g', null, ''
)$$, '42501', 'Choose one of your own saved foods', 'journal RPC rejects another account food id');
select is((select recipe_snapshot->>'title' from public.nutrition_journal_entries where id = current_setting('test.saved_recipe_entry')::uuid),
  'Legacy oat bowl', 'saved recipe title is captured in a private journal snapshot');
select is((select recipe_snapshot->'ingredients'->0->'food'->'nutrients'->>'energy_kcal' from public.nutrition_journal_entries where id = current_setting('test.saved_recipe_entry')::uuid),
  '400', 'saved recipe snapshots preserve ingredient facts');
reset role;
-- Edit the owner-scoped legacy Food as a trusted fixture (no JWT caller), then continue as service role.
select set_config('request.jwt.claims', '', true);
update public.nutrition_foods set nutrients = '{"energy_kcal":999}'
where id = 'b7100000-0000-4000-8000-000000000001';
set local role service_role;
delete from public.nutrition_recipes where id = 'b7200000-0000-4000-8000-000000000001';
delete from public.nutrition_foods where id = 'b7100000-0000-4000-8000-000000000001';
reset role;
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"b7000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select food_snapshot->>'name' from public.nutrition_journal_entries where id = current_setting('test.saved_source_entry')::uuid),
  'Legacy oats', 'source deletion does not change a saved journal snapshot');
select is((select food_snapshot->'nutrients'->>'energy_kcal' from public.nutrition_journal_entries where id = current_setting('test.saved_source_entry')::uuid),
  '400', 'later catalog edits or deletion cannot rewrite captured facts');
select is((select recipe_snapshot->>'title' from public.nutrition_journal_entries where id = current_setting('test.saved_recipe_entry')::uuid),
  'Legacy oat bowl', 'recipe deletion does not change its journal snapshot');
select is((select recipe_snapshot->'ingredients'->0->'food'->'nutrients'->>'energy_kcal' from public.nutrition_journal_entries where id = current_setting('test.saved_recipe_entry')::uuid),
  '400', 'recipe snapshot ingredient facts survive later source edits and deletion');
select is((select entry_count::integer from public.nutrition_journal_days where id = current_setting('test.member_day')::uuid),
  4, 'entry count matches the complete owner day');
select is(public.set_nutrition_journal_calorie_visibility(true), true, 'owner can enable calorie redaction');
select is((select hide_calorie_amounts from public.nutrition_journal_preferences where owner_id = auth.uid()),
  true, 'calorie redaction preference is persisted for the owner');

-- A linked coach and global staff roles still cannot read the member diary.
reset role;
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"b7000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*)::integer from public.nutrition_journal_entries where owner_id = 'b7000000-0000-4000-8000-000000000001'),
  0, 'linked coach cannot read a member journal');
select is((select count(*)::integer from public.nutrition_journal_preferences where owner_id = 'b7000000-0000-4000-8000-000000000001'),
  0, 'linked coach cannot read a member display preference');
select is((select count(*)::integer from public.nutrition_journal_entries where owner_id = auth.uid()),
  0, 'linked coach may read only its own journal');
select set_config('test.coach_day', day_id::text, true)
from public.add_private_nutrition_journal_manual_entry(
  current_setting('test.today')::date, 0, 'Coach lunch', '', 'lunch', 1, 'serving', null, null, null,
  null, null, '{}', '', ''
);
select is((select count(*)::integer from public.nutrition_journal_days where id = current_setting('test.coach_day')::uuid),
  1, 'coach can keep its own journal');
select throws_ok($$select public.update_private_nutrition_journal_entry(
  current_setting('test.today')::date, current_setting('test.member_day')::uuid,
  current_setting('test.manual_entry')::uuid, 2, 'snack', 5, 'g', null, 'cross owner'
)$$, 'P0002', 'Journal day not found', 'linked coach cannot update a member entry by guessed ids');
select throws_ok($$select public.delete_private_nutrition_journal_entry(
  current_setting('test.today')::date, current_setting('test.member_day')::uuid,
  current_setting('test.manual_entry')::uuid, 2
)$$, 'P0002', 'Journal day not found', 'linked coach cannot delete a member entry by guessed ids');
reset role;
set local role service_role;
select is((select amount from public.nutrition_journal_entries where id = current_setting('test.manual_entry')::uuid),
  0.0001::numeric, 'foreign entry mutation attempts leave the member amount unchanged');
select is((select personal_notes from public.nutrition_journal_entries where id = current_setting('test.manual_entry')::uuid),
  'Updated quantity', 'foreign entry mutation attempts leave the member notes unchanged');
reset role;
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"b7000000-0000-4000-8000-000000000002","role":"authenticated"}';

reset role;
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"b7000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*)::integer from public.nutrition_journal_entries where owner_id = 'b7000000-0000-4000-8000-000000000001'),
  0, 'administrator cannot read another owner journal');
select set_config('test.admin_day', day_id::text, true)
from public.save_private_nutrition_journal_day(
  current_setting('test.today')::date, 0, null, null, 'Reflection only'
);
select is((select entry_count::integer from public.nutrition_journal_days where id = current_setting('test.admin_day')::uuid),
  0, 'note-only day is a complete zero-entry history day');
select set_config('test.admin_entry', entry_id::text, true)
from public.add_private_nutrition_journal_manual_entry(
  current_setting('test.today')::date, 1, 'Admin breakfast', '', 'breakfast', 1, 'serving', null, null, null,
  null, null, '{}', '', ''
);
select is((select count(*)::integer from public.nutrition_journal_days where id = current_setting('test.admin_day')::uuid),
  1, 'administrator can keep its own journal without reading other accounts');
select is(public.delete_private_nutrition_journal_entry(
  current_setting('test.today')::date, current_setting('test.admin_day')::uuid,
  current_setting('test.admin_entry')::uuid, 2
), 3, 'deleting the last entry preserves a day that has a personal reflection');
select is((select entry_count::integer from public.nutrition_journal_days where id = current_setting('test.admin_day')::uuid),
  0, 'last-entry deletion leaves a valid note-only row');
select is((select personal_notes from public.nutrition_journal_days where id = current_setting('test.admin_day')::uuid),
  'Reflection only', 'last-entry deletion preserves the day reflection');

reset role;
set local role authenticated;
set local search_path = public, extensions;
set local request.jwt.claims = '{"sub":"b7000000-0000-4000-8000-000000000004","role":"authenticated"}';
select is((select count(*)::integer from public.nutrition_journal_entries where owner_id = 'b7000000-0000-4000-8000-000000000001'),
  0, 'moderator cannot read another owner journal');
select set_config('test.moderator_day', day_id::text, true)
from public.add_private_nutrition_journal_manual_entry(
  current_setting('test.today')::date, 0, 'Moderator snack', '', 'snack', 1, 'serving', null, null, null,
  null, null, '{}', '', ''
);
select is((select count(*)::integer from public.nutrition_journal_days where id = current_setting('test.moderator_day')::uuid),
  1, 'moderator can keep its own journal without reading other accounts');

reset role;
set local role service_role;
delete from public.coach_members where coach_id = 'b7000000-0000-4000-8000-000000000002'
  and member_id = 'b7000000-0000-4000-8000-000000000001';
delete from public.profiles where id = 'b7000000-0000-4000-8000-000000000001';
select is((select count(*)::integer from public.nutrition_journal_days where owner_id = 'b7000000-0000-4000-8000-000000000001'),
  0, 'profile deletion cascades private journal days');
select is((select count(*)::integer from public.nutrition_journal_entries where owner_id = 'b7000000-0000-4000-8000-000000000001'),
  0, 'profile deletion cascades private journal entries');
select is((select count(*)::integer from public.nutrition_journal_preferences where owner_id = 'b7000000-0000-4000-8000-000000000001'),
  0, 'profile deletion cascades the calorie preference');

reset role;
select * from finish();
rollback;
