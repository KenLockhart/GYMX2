-- Private owner-only manual food, saved-source food/recipe, water, and reflection journal.
-- This does not read from or write to the legacy aggregate nutrition_logs table.

create function private.nutrition_journal_day_for(p_at timestamptz)
returns date
language sql stable set search_path = ''
as $$ select (p_at at time zone 'America/New_York')::date; $$;

create function private.current_nutrition_journal_day()
returns date
language sql stable set search_path = ''
as $$ select private.nutrition_journal_day_for(statement_timestamp()); $$;

revoke all on function private.nutrition_journal_day_for(timestamptz),
  private.current_nutrition_journal_day() from public, anon, authenticated;

create table public.nutrition_journal_days (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  entry_date date not null,
  revision integer not null default 0 check (revision between 0 and 2147483646),
  entry_count integer not null default 0 check (entry_count between 0 and 200),
  hunger smallint check (hunger between 1 and 5),
  energy smallint check (energy between 1 and 5),
  personal_notes text not null default '' check (char_length(personal_notes) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, entry_date),
  unique (id, owner_id)
);
create index nutrition_journal_days_owner_date_idx
  on public.nutrition_journal_days (owner_id, entry_date desc, id desc);

create table public.nutrition_journal_entries (
  id uuid primary key default gen_random_uuid(),
  day_id uuid not null,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  entry_type text not null check (entry_type in ('food', 'manual_food', 'recipe', 'water')),
  meal_slot text check (meal_slot in ('breakfast', 'lunch', 'dinner', 'snack')),
  source_food_id uuid,
  source_recipe_id uuid,
  amount numeric,
  amount_unit text,
  water_ml numeric,
  food_snapshot jsonb,
  recipe_snapshot jsonb,
  personal_notes text not null default '' check (char_length(personal_notes) <= 500),
  created_at timestamptz not null default now(),
  constraint nutrition_journal_entries_day_owner_fk
    foreign key (day_id, owner_id)
    references public.nutrition_journal_days (id, owner_id) on delete cascade,
  constraint nutrition_journal_entries_snapshot_shape check (
    coalesce(case entry_type
      when 'food' then
        meal_slot is not null and source_food_id is not null and source_recipe_id is null
        and amount is not null and amount between 0.0001 and 1000000
        and amount_unit is not null and amount_unit in ('g', 'ml', 'serving')
        and water_ml is null and food_snapshot is not null
        and jsonb_typeof(food_snapshot) = 'object' and recipe_snapshot is null
      when 'manual_food' then
        meal_slot is not null and source_food_id is null and source_recipe_id is null
        and amount is not null and amount between 0.0001 and 1000000
        and amount_unit is not null and amount_unit in ('g', 'ml', 'serving')
        and water_ml is null and food_snapshot is not null
        and jsonb_typeof(food_snapshot) = 'object' and food_snapshot ? 'foodId'
        and food_snapshot->'foodId' = 'null'::jsonb and recipe_snapshot is null
      when 'recipe' then
        meal_slot is not null and source_food_id is null and source_recipe_id is not null
        and amount is not null and amount between 0.0001 and 1000
        and amount_unit is not null and amount_unit = 'serving'
        and water_ml is null and food_snapshot is null and recipe_snapshot is not null
        and jsonb_typeof(recipe_snapshot) = 'object'
        and jsonb_typeof(recipe_snapshot->'ingredients') = 'array'
      when 'water' then
        meal_slot is null and source_food_id is null and source_recipe_id is null
        and amount is null and amount_unit is null
        and water_ml is not null and water_ml between 0.0001 and 10000
        and food_snapshot is null and recipe_snapshot is null
      else false
    end, false)
  )
);
create index nutrition_journal_entries_day_idx
  on public.nutrition_journal_entries (day_id, owner_id, created_at, id);

create table public.nutrition_journal_preferences (
  owner_id uuid primary key references public.profiles (id) on delete cascade,
  hide_calorie_amounts boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.nutrition_journal_days enable row level security;
alter table public.nutrition_journal_entries enable row level security;
alter table public.nutrition_journal_preferences enable row level security;

create policy "Owners read their private nutrition journal days"
on public.nutrition_journal_days for select to authenticated
using (owner_id = (select auth.uid()));
create policy "Owners read their private nutrition journal entries"
on public.nutrition_journal_entries for select to authenticated
using (owner_id = (select auth.uid()));
create policy "Owners read their private nutrition journal preferences"
on public.nutrition_journal_preferences for select to authenticated
using (owner_id = (select auth.uid()));

revoke all on public.nutrition_journal_days, public.nutrition_journal_entries,
  public.nutrition_journal_preferences from public, anon, authenticated;
grant select on public.nutrition_journal_days, public.nutrition_journal_entries,
  public.nutrition_journal_preferences to authenticated;
grant all on public.nutrition_journal_days, public.nutrition_journal_entries,
  public.nutrition_journal_preferences to service_role;

create function public.set_nutrition_journal_calorie_visibility(p_hide_calories boolean)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare caller uuid := (select auth.uid());
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_hide_calories is null then raise exception 'Invalid journal preference' using errcode = '22023'; end if;
  insert into public.nutrition_journal_preferences(owner_id, hide_calorie_amounts)
  values (caller, p_hide_calories)
  on conflict (owner_id) do update
    set hide_calorie_amounts = excluded.hide_calorie_amounts,
        updated_at = clock_timestamp();
  return p_hide_calories;
end;
$$;

-- Member-entered food facts are snapshots only. This function never writes to the food catalog.
create function public.add_private_nutrition_journal_manual_entry(
  p_entry_date date,
  p_expected_revision integer,
  p_name text,
  p_brand text,
  p_meal_slot text,
  p_amount numeric,
  p_amount_unit text,
  p_basis_kind text,
  p_basis_amount numeric,
  p_basis_unit text,
  p_serving_mass_g numeric,
  p_serving_volume_ml numeric,
  p_nutrients jsonb,
  p_allergen_statement text,
  p_personal_notes text
)
returns table(entry_id uuid, day_id uuid, revision integer)
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  day_row public.nutrition_journal_days%rowtype;
  clean_name text := btrim(coalesce(p_name, ''));
  clean_brand text := btrim(coalesce(p_brand, ''));
  clean_allergen text := btrim(coalesce(p_allergen_statement, ''));
  clean_notes text := btrim(coalesce(p_personal_notes, ''));
  nutrient_values jsonb := coalesce(p_nutrients, '{}'::jsonb);
  snapshot_basis text := coalesce(p_basis_kind, 'per_100g');
  snapshot_basis_amount numeric := coalesce(p_basis_amount, 100);
  snapshot_basis_unit text := coalesce(p_basis_unit, 'g');
  snapshot_nutrients jsonb;
  snapshot jsonb;
  inserted_id uuid;
  next_revision integer;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_entry_date is null or p_expected_revision is null or p_expected_revision < 0
     or char_length(clean_name) not between 1 and 120 or char_length(clean_brand) > 120
     or p_meal_slot is null or p_meal_slot not in ('breakfast', 'lunch', 'dinner', 'snack')
     or p_amount is null or p_amount < 0.0001 or p_amount > 1000000
     or p_amount_unit is null or p_amount_unit not in ('g', 'ml', 'serving')
     or char_length(clean_allergen) > 500 or char_length(clean_notes) > 500
     or (p_serving_mass_g is not null and p_serving_mass_g not between 0.0001 and 1000000)
     or (p_serving_volume_ml is not null and p_serving_volume_ml not between 0.0001 and 1000000)
     or (p_basis_kind is not null and p_basis_kind not in ('per_100g', 'per_label_serving'))
     or (p_basis_unit is not null and p_basis_unit not in ('g', 'ml', 'serving'))
     or (p_basis_amount is not null and p_basis_amount not between 0.0001 and 1000000)
     or (p_basis_kind = 'per_label_serving' and (p_basis_amount is null or p_basis_unit is null))
     or (snapshot_basis = 'per_100g' and (snapshot_basis_amount <> 100 or snapshot_basis_unit <> 'g'))
     or not private.valid_nutrition_values(nutrient_values) then
    raise exception 'Invalid manual journal food' using errcode = '22023';
  end if;
  if p_entry_date is distinct from private.current_nutrition_journal_day() then
    raise exception 'Journal changes are only allowed for today in Eastern Time' using errcode = '22023';
  end if;
  if p_basis_kind is null and nutrient_values <> '{}'::jsonb then
    raise exception 'Choose a label basis for nutrition facts' using errcode = '22023';
  end if;
  if snapshot_basis = 'per_label_serving'
     and p_amount_unit = 'serving' and snapshot_basis_unit = 'g' and p_serving_mass_g is null then
    raise exception 'Serving mass is needed to calculate this label' using errcode = '22023';
  end if;
  if snapshot_basis = 'per_label_serving'
     and p_amount_unit = 'serving' and snapshot_basis_unit = 'ml' and p_serving_volume_ml is null then
    raise exception 'Serving volume is needed to calculate this label' using errcode = '22023';
  end if;

  snapshot_nutrients := jsonb_build_object(
    'energy_kcal', coalesce(nutrient_values->'energy_kcal', 'null'::jsonb),
    'protein_g', coalesce(nutrient_values->'protein_g', 'null'::jsonb),
    'carbohydrate_g', coalesce(nutrient_values->'carbohydrate_g', 'null'::jsonb),
    'fiber_g', coalesce(nutrient_values->'fiber_g', 'null'::jsonb),
    'sugar_g', coalesce(nutrient_values->'sugar_g', 'null'::jsonb),
    'fat_g', coalesce(nutrient_values->'fat_g', 'null'::jsonb),
    'saturated_fat_g', coalesce(nutrient_values->'saturated_fat_g', 'null'::jsonb),
    'sodium_mg', coalesce(nutrient_values->'sodium_mg', 'null'::jsonb)
  );
  snapshot := jsonb_build_object(
    'foodId', null, 'name', clean_name, 'brand', clean_brand,
    'basis', snapshot_basis, 'basisAmount', snapshot_basis_amount,
    'basisUnit', snapshot_basis_unit, 'servingMassG', p_serving_mass_g,
    'servingVolumeMl', p_serving_volume_ml, 'nutrients', snapshot_nutrients,
    'allergenStatement', clean_allergen, 'dietaryTags', '[]'::jsonb
  );

  insert into public.nutrition_journal_days(owner_id, entry_date)
  values (caller, p_entry_date) on conflict (owner_id, entry_date) do nothing;
  select * into day_row from public.nutrition_journal_days
    where owner_id = caller and entry_date = p_entry_date for update;
  if not found then raise exception 'Journal day not found' using errcode = 'P0002'; end if;
  if day_row.revision <> p_expected_revision then
    raise exception 'Journal changed; reload and try again' using errcode = '40001';
  end if;
  if day_row.entry_count >= 200 then
    raise exception 'This journal day has reached its 200-entry limit' using errcode = '54000';
  end if;
  insert into public.nutrition_journal_entries(
    day_id, owner_id, entry_type, meal_slot, amount, amount_unit,
    food_snapshot, personal_notes
  ) values (
    day_row.id, caller, 'manual_food', p_meal_slot, p_amount, p_amount_unit,
    snapshot, clean_notes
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

create function public.add_private_nutrition_journal_entry(
  p_entry_date date,
  p_expected_revision integer,
  p_entry_type text,
  p_source_id uuid,
  p_meal_slot text,
  p_amount numeric,
  p_amount_unit text,
  p_water_ml numeric,
  p_personal_notes text
)
returns table(entry_id uuid, day_id uuid, revision integer)
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  day_row public.nutrition_journal_days%rowtype;
  food_row public.nutrition_foods%rowtype;
  recipe_row public.nutrition_recipes%rowtype;
  food_snapshot jsonb;
  recipe_snapshot jsonb;
  ingredient_count integer;
  inserted_id uuid;
  next_revision integer;
  clean_notes text := btrim(coalesce(p_personal_notes, ''));
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_entry_date is null or p_expected_revision is null or p_expected_revision < 0
     or char_length(clean_notes) > 500 or p_entry_type is null
     or p_entry_type not in ('food', 'recipe', 'water') then
    raise exception 'Invalid journal entry' using errcode = '22023';
  end if;
  if p_entry_date is distinct from private.current_nutrition_journal_day() then
    raise exception 'Journal changes are only allowed for today in Eastern Time' using errcode = '22023';
  end if;
  if p_entry_type in ('food', 'recipe') then
    if p_meal_slot is null or p_meal_slot not in ('breakfast', 'lunch', 'dinner', 'snack')
       or p_amount is null or p_amount < 0.0001 or p_amount > 1000000
       or p_amount_unit is null or p_amount_unit not in ('g', 'ml', 'serving')
       or p_water_ml is not null or p_source_id is null then
      raise exception 'Invalid food or recipe entry' using errcode = '22023';
    end if;
    if p_entry_type = 'recipe' and (p_amount > 1000 or p_amount_unit <> 'serving') then
      raise exception 'Recipe portions must be positive servings within the supported range' using errcode = '22023';
    end if;
  elsif p_source_id is not null or p_meal_slot is not null or p_amount is not null
      or p_amount_unit is not null or p_water_ml is null
      or p_water_ml < 0.0001 or p_water_ml > 10000 then
    raise exception 'Water must be a positive amount up to 10,000 mL' using errcode = '22023';
  end if;

  insert into public.nutrition_journal_days(owner_id, entry_date)
  values (caller, p_entry_date) on conflict (owner_id, entry_date) do nothing;
  select * into day_row from public.nutrition_journal_days
    where owner_id = caller and entry_date = p_entry_date for update;
  if not found then raise exception 'Journal day not found' using errcode = 'P0002'; end if;
  if day_row.revision <> p_expected_revision then
    raise exception 'Journal changed; reload and try again' using errcode = '40001';
  end if;
  if day_row.entry_count >= 200 then
    raise exception 'This journal day has reached its 200-entry limit' using errcode = '54000';
  end if;

  if p_entry_type = 'food' then
    select * into food_row from public.nutrition_foods
      where id = p_source_id and owner_id = caller for share;
    if not found then
      raise exception 'Choose one of your own saved foods' using errcode = '42501';
    end if;
    food_snapshot := jsonb_build_object(
      'foodId', food_row.id, 'name', food_row.name, 'brand', food_row.brand,
      'basis', food_row.basis_kind, 'basisAmount', food_row.basis_amount,
      'basisUnit', food_row.basis_unit, 'servingMassG', food_row.serving_mass_g,
      'servingVolumeMl', food_row.serving_volume_ml, 'nutrients', food_row.nutrients,
      'allergenStatement', food_row.allergen_statement, 'dietaryTags', food_row.dietary_tags
    );
  elsif p_entry_type = 'recipe' then
    select * into recipe_row from public.nutrition_recipes
      where id = p_source_id and owner_id = caller for share;
    if not found then
      raise exception 'Choose one of your own saved recipes' using errcode = '42501';
    end if;
    perform ingredient.id from public.nutrition_recipe_ingredients ingredient
      where ingredient.recipe_id = recipe_row.id and ingredient.owner_id = caller
      order by ingredient.id for share;
    select count(*) into ingredient_count from public.nutrition_recipe_ingredients ingredient
      where ingredient.recipe_id = recipe_row.id and ingredient.owner_id = caller;
    if ingredient_count not between 1 and 100 then
      raise exception 'Choose a recipe with saved ingredients' using errcode = '22023';
    end if;
    select jsonb_build_object(
      'id', recipe_row.id, 'title', recipe_row.title, 'description', recipe_row.description,
      'instructions', recipe_row.instructions, 'servings', recipe_row.servings,
      'prepMinutes', recipe_row.prep_minutes, 'cookMinutes', recipe_row.cook_minutes,
      'dietaryTags', recipe_row.dietary_tags, 'allergenStatement', recipe_row.allergen_statement,
      'ingredients', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', ingredient.id, 'amount', ingredient.amount, 'unit', ingredient.amount_unit,
          'food', jsonb_build_object(
            'foodId', ingredient.food_id, 'name', ingredient.food_name_snapshot,
            'brand', ingredient.food_brand_snapshot, 'basis', ingredient.basis_kind_snapshot,
            'basisAmount', ingredient.basis_amount_snapshot, 'basisUnit', ingredient.basis_unit_snapshot,
            'servingMassG', ingredient.serving_mass_g_snapshot,
            'servingVolumeMl', ingredient.serving_volume_ml_snapshot,
            'nutrients', ingredient.nutrients_snapshot,
            'allergenStatement', ingredient.allergen_statement_snapshot,
            'dietaryTags', ingredient.dietary_tags_snapshot
          )
        ) order by ingredient.id)
        from public.nutrition_recipe_ingredients ingredient
        where ingredient.recipe_id = recipe_row.id and ingredient.owner_id = caller
      ), '[]'::jsonb)
    ) into recipe_snapshot;
  end if;

  insert into public.nutrition_journal_entries(
    day_id, owner_id, entry_type, meal_slot, source_food_id, source_recipe_id,
    amount, amount_unit, water_ml, food_snapshot, recipe_snapshot, personal_notes
  ) values (
    day_row.id, caller, p_entry_type,
    case when p_entry_type = 'water' then null else p_meal_slot end,
    case when p_entry_type = 'food' then p_source_id else null end,
    case when p_entry_type = 'recipe' then p_source_id else null end,
    case when p_entry_type = 'water' then null else p_amount end,
    case when p_entry_type = 'water' then null else p_amount_unit end,
    case when p_entry_type = 'water' then p_water_ml else null end,
    food_snapshot, recipe_snapshot, clean_notes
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

create function public.save_private_nutrition_journal_day(
  p_entry_date date,
  p_expected_revision integer,
  p_hunger smallint,
  p_energy smallint,
  p_personal_notes text
)
returns table(day_id uuid, revision integer)
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  day_row public.nutrition_journal_days%rowtype;
  next_revision integer;
  clean_notes text := btrim(coalesce(p_personal_notes, ''));
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_entry_date is null or p_expected_revision is null or p_expected_revision < 0
     or (p_hunger is not null and p_hunger not between 1 and 5)
     or (p_energy is not null and p_energy not between 1 and 5)
     or char_length(clean_notes) > 1000 then
    raise exception 'Invalid journal details' using errcode = '22023';
  end if;
  if p_entry_date is distinct from private.current_nutrition_journal_day() then
    raise exception 'Journal changes are only allowed for today in Eastern Time' using errcode = '22023';
  end if;
  select * into day_row from public.nutrition_journal_days
    where owner_id = caller and entry_date = p_entry_date for update;
  if not found then
    if p_expected_revision <> 0 then
      raise exception 'Journal changed; reload and try again' using errcode = '40001';
    end if;
    if p_hunger is null and p_energy is null and clean_notes = '' then
      day_id := null; revision := 0; return next; return;
    end if;
    insert into public.nutrition_journal_days(owner_id, entry_date) values (caller, p_entry_date);
    select * into day_row from public.nutrition_journal_days
      where owner_id = caller and entry_date = p_entry_date for update;
  end if;
  if day_row.revision <> p_expected_revision then
    raise exception 'Journal changed; reload and try again' using errcode = '40001';
  end if;
  update public.nutrition_journal_days as journal_day
    set hunger = p_hunger, energy = p_energy, personal_notes = clean_notes,
        revision = journal_day.revision + 1, updated_at = clock_timestamp()
    where journal_day.id = day_row.id and journal_day.owner_id = caller
    returning journal_day.revision into next_revision;
  if day_row.entry_count = 0 and p_hunger is null and p_energy is null and clean_notes = '' then
    delete from public.nutrition_journal_days where id = day_row.id and owner_id = caller;
    day_id := null; revision := 0;
  else
    day_id := day_row.id; revision := next_revision;
  end if;
  return next;
end;
$$;

create function public.update_private_nutrition_journal_entry(
  p_entry_date date,
  p_day_id uuid,
  p_entry_id uuid,
  p_expected_revision integer,
  p_meal_slot text,
  p_amount numeric,
  p_amount_unit text,
  p_water_ml numeric,
  p_personal_notes text
)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  day_row public.nutrition_journal_days%rowtype;
  entry_row public.nutrition_journal_entries%rowtype;
  next_revision integer;
  clean_notes text := btrim(coalesce(p_personal_notes, ''));
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_entry_date is null or p_day_id is null or p_entry_id is null
     or p_expected_revision is null or p_expected_revision < 0
     or char_length(clean_notes) > 500 then
    raise exception 'Invalid journal entry' using errcode = '22023';
  end if;
  if p_entry_date is distinct from private.current_nutrition_journal_day() then
    raise exception 'Journal changes are only allowed for today in Eastern Time' using errcode = '22023';
  end if;
  select * into day_row from public.nutrition_journal_days
    where id = p_day_id and owner_id = caller and entry_date = p_entry_date for update;
  if not found then raise exception 'Journal day not found' using errcode = 'P0002'; end if;
  if day_row.revision <> p_expected_revision then
    raise exception 'Journal changed; reload and try again' using errcode = '40001';
  end if;
  select * into entry_row from public.nutrition_journal_entries
    where id = p_entry_id and day_id = day_row.id and owner_id = caller for update;
  if not found then raise exception 'Journal entry not found' using errcode = 'P0002'; end if;

  if entry_row.entry_type = 'water' then
    if p_meal_slot is not null or p_amount is not null or p_amount_unit is not null
       or p_water_ml is null or p_water_ml < 0.0001 or p_water_ml > 10000 then
      raise exception 'Water must be a positive amount up to 10,000 mL' using errcode = '22023';
    end if;
    update public.nutrition_journal_entries
      set water_ml = p_water_ml, personal_notes = clean_notes
      where id = entry_row.id and owner_id = caller;
  else
    if p_meal_slot is null or p_meal_slot not in ('breakfast', 'lunch', 'dinner', 'snack')
       or p_amount is null or p_amount < 0.0001 or p_amount > 1000000
       or p_amount_unit is null or p_amount_unit not in ('g', 'ml', 'serving')
       or p_water_ml is not null
       or (entry_row.entry_type = 'recipe' and (p_amount > 1000 or p_amount_unit <> 'serving')) then
      raise exception 'Invalid food or recipe quantity' using errcode = '22023';
    end if;
    update public.nutrition_journal_entries
      set meal_slot = p_meal_slot, amount = p_amount, amount_unit = p_amount_unit,
          personal_notes = clean_notes
      where id = entry_row.id and owner_id = caller;
  end if;
  update public.nutrition_journal_days as journal_day
    set revision = journal_day.revision + 1, updated_at = clock_timestamp()
    where journal_day.id = day_row.id and journal_day.owner_id = caller
    returning journal_day.revision into next_revision;
  return next_revision;
end;
$$;

create function public.delete_private_nutrition_journal_entry(
  p_entry_date date,
  p_day_id uuid,
  p_entry_id uuid,
  p_expected_revision integer
)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  day_row public.nutrition_journal_days%rowtype;
  next_revision integer;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_entry_date is null or p_day_id is null or p_entry_id is null
     or p_expected_revision is null or p_expected_revision < 0 then
    raise exception 'Invalid journal entry' using errcode = '22023';
  end if;
  if p_entry_date is distinct from private.current_nutrition_journal_day() then
    raise exception 'Journal changes are only allowed for today in Eastern Time' using errcode = '22023';
  end if;
  select * into day_row from public.nutrition_journal_days
    where id = p_day_id and owner_id = caller and entry_date = p_entry_date for update;
  if not found then raise exception 'Journal day not found' using errcode = 'P0002'; end if;
  if day_row.revision <> p_expected_revision then
    raise exception 'Journal changed; reload and try again' using errcode = '40001';
  end if;
  delete from public.nutrition_journal_entries
    where id = p_entry_id and day_id = day_row.id and owner_id = caller;
  if not found then raise exception 'Journal entry not found' using errcode = 'P0002'; end if;
  update public.nutrition_journal_days as journal_day
    set entry_count = journal_day.entry_count - 1,
        revision = journal_day.revision + 1, updated_at = clock_timestamp()
    where journal_day.id = day_row.id and journal_day.owner_id = caller
    returning journal_day.revision into next_revision;
  if day_row.entry_count = 1 and day_row.hunger is null and day_row.energy is null and day_row.personal_notes = '' then
    delete from public.nutrition_journal_days where id = day_row.id and owner_id = caller;
    return 0;
  end if;
  return next_revision;
end;
$$;

revoke all on function public.set_nutrition_journal_calorie_visibility(boolean),
  public.save_private_nutrition_journal_day(date, integer, smallint, smallint, text),
  public.add_private_nutrition_journal_entry(date, integer, text, uuid, text, numeric, text, numeric, text),
  public.add_private_nutrition_journal_manual_entry(date, integer, text, text, text, numeric, text, text, numeric, text, numeric, numeric, jsonb, text, text),
  public.update_private_nutrition_journal_entry(date, uuid, uuid, integer, text, numeric, text, numeric, text),
  public.delete_private_nutrition_journal_entry(date, uuid, uuid, integer)
from public, anon;
grant execute on function public.set_nutrition_journal_calorie_visibility(boolean),
  public.save_private_nutrition_journal_day(date, integer, smallint, smallint, text),
  public.add_private_nutrition_journal_entry(date, integer, text, uuid, text, numeric, text, numeric, text),
  public.add_private_nutrition_journal_manual_entry(date, integer, text, text, text, numeric, text, text, numeric, text, numeric, numeric, jsonb, text, text),
  public.update_private_nutrition_journal_entry(date, uuid, uuid, integer, text, numeric, text, numeric, text),
  public.delete_private_nutrition_journal_entry(date, uuid, uuid, integer)
to authenticated;
