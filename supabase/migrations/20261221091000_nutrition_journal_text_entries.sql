begin;

-- A typed description is a private diary record, not a measured food amount.
-- Keep integer storage bounds, but remove the old 200-row table constraint.
alter table public.nutrition_journal_days
  drop constraint if exists nutrition_journal_days_entry_count_check;
alter table public.nutrition_journal_days
  add constraint nutrition_journal_days_entry_count_check check (entry_count >= 0);

-- New preference rows hide calorie amounts unless the member opts in. Existing
-- rows are deliberately left untouched so saved choices remain in force.
alter table public.nutrition_journal_preferences
  alter column hide_calorie_amounts set default true;

create function public.add_private_nutrition_journal_text_entry(
  p_entry_date date,
  p_expected_revision integer,
  p_description text
)
returns table(entry_id uuid, day_id uuid, revision integer)
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  day_row public.nutrition_journal_days%rowtype;
  clean_description text := btrim(coalesce(p_description, ''));
  inserted_id uuid;
  next_revision integer;
  snapshot jsonb;
begin
  if caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_entry_date is null or p_expected_revision is null or p_expected_revision < 0
     or char_length(clean_description) not between 1 and 120 then
    raise exception 'Invalid journal description' using errcode = '22023';
  end if;
  if p_entry_date is distinct from private.current_nutrition_journal_day() then
    raise exception 'Journal changes are only allowed for today in Eastern Time' using errcode = '22023';
  end if;

  insert into public.nutrition_journal_days(owner_id, entry_date)
  values (caller, p_entry_date) on conflict (owner_id, entry_date) do nothing;
  select * into day_row from public.nutrition_journal_days
    where owner_id = caller and entry_date = p_entry_date for update;
  if not found then raise exception 'Journal day not found' using errcode = 'P0002'; end if;
  if day_row.revision <> p_expected_revision then
    raise exception 'Journal changed; reload and try again' using errcode = '40001';
  end if;

  snapshot := jsonb_build_object(
    'foodId', null,
    'name', clean_description,
    'brand', '',
    'basis', 'per_100g',
    'basisAmount', 100,
    'basisUnit', 'g',
    'servingMassG', null,
    'servingVolumeMl', null,
    'nutrients', jsonb_build_object(
      'energy_kcal', null, 'protein_g', null, 'carbohydrate_g', null,
      'fiber_g', null, 'sugar_g', null, 'fat_g', null,
      'saturated_fat_g', null, 'sodium_mg', null
    ),
    'allergenStatement', '',
    'dietaryTags', '[]'::jsonb,
    'textOnly', true
  );

  insert into public.nutrition_journal_entries(
    day_id, owner_id, entry_type, meal_slot, amount, amount_unit,
    food_snapshot, personal_notes
  ) values (
    day_row.id, caller, 'manual_food', 'snack', 1, 'serving', snapshot, ''
  ) returning id into inserted_id;
  update public.nutrition_journal_days as journal_day
    set entry_count = journal_day.entry_count + 1,
        revision = journal_day.revision + 1, updated_at = clock_timestamp()
    where journal_day.id = day_row.id and journal_day.owner_id = caller
    returning journal_day.revision into next_revision;
  entry_id := inserted_id;
  day_id := day_row.id;
  revision := next_revision;
  return next;
end;
$$;

revoke all on function public.add_private_nutrition_journal_text_entry(date, integer, text)
  from public, anon;
grant execute on function public.add_private_nutrition_journal_text_entry(date, integer, text)
  to authenticated;

commit;
