begin;
set local search_path = public, extensions;
select no_plan();

insert into auth.users (id, email, raw_user_meta_data) values
  ('d7000000-0000-4000-8000-000000000001', 'journal-text@example.test', '{"display_name":"Journal Text"}');
select set_config('test.today', private.current_nutrition_journal_day()::text, true);

set local role authenticated;
set local request.jwt.claims = '{"sub":"d7000000-0000-4000-8000-000000000001","role":"authenticated"}';

select set_config('test.day_id', day_id::text, true)
from public.add_private_nutrition_journal_text_entry(
  current_setting('test.today')::date, 0, 'Breakfast tea'
);

do $$
declare
  expected_revision integer;
begin
  for expected_revision in 1..200 loop
    perform public.add_private_nutrition_journal_text_entry(
      current_setting('test.today')::date,
      expected_revision,
      'Journal description ' || expected_revision
    );
  end loop;
end;
$$;

select is((select entry_count::integer from public.nutrition_journal_days
  where id = current_setting('test.day_id')::uuid), 201,
  'typed descriptions can exceed the former 200-entry day limit');
select is((select revision from public.nutrition_journal_days
  where id = current_setting('test.day_id')::uuid), 201,
  'each typed description advances the journal revision');
select is((select count(*)::integer from public.nutrition_journal_entries
  where day_id = current_setting('test.day_id')::uuid
    and food_snapshot->'textOnly' = 'true'::jsonb), 201,
  'typed descriptions are stored as text-only journal snapshots');
select throws_ok($$select public.add_private_nutrition_journal_text_entry(
  current_setting('test.today')::date, 201, '   '
)$$, '22023', 'Invalid journal description', 'blank descriptions are rejected');

reset role;
select * from finish();
rollback;
