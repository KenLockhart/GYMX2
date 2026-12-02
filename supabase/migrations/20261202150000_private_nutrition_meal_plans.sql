-- Owner-only meal plans and grocery lists built from immutable private recipe facts.

create table public.nutrition_meal_plans (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  duration_days integer not null check (duration_days between 1 and 366),
  revision integer not null default 1 check (revision > 0),
  is_template boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id)
);
create index nutrition_meal_plans_owner_idx
  on public.nutrition_meal_plans (owner_id, updated_at desc);

create table public.nutrition_meal_plan_days (
  plan_id uuid not null,
  owner_id uuid not null,
  day_index integer not null check (day_index between 1 and 366),
  day_type text not null default 'rest' check (day_type in ('training', 'rest')),
  primary key (plan_id, day_index),
  unique (plan_id, owner_id, day_index),
  foreign key (plan_id, owner_id)
    references public.nutrition_meal_plans (id, owner_id) on delete cascade
);

create table public.nutrition_plan_meals (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null,
  owner_id uuid not null,
  day_index integer not null check (day_index between 1 and 366),
  slot text not null check (slot in (
    'breakfast', 'lunch', 'dinner', 'snack', 'pre_workout', 'post_workout'
  )),
  position integer not null check (position between 1 and 1000),
  recipe_id uuid references public.nutrition_recipes (id) on delete set null,
  portions numeric not null check (portions between 0.01 and 1000),
  recipe_snapshot jsonb not null check (
    jsonb_typeof(recipe_snapshot) = 'object'
    and char_length(coalesce(recipe_snapshot->>'title', '')) between 1 and 120
    and coalesce((recipe_snapshot->>'servings')::integer between 1 and 100, false)
  ),
  created_at timestamptz not null default now(),
  unique (id, owner_id),
  constraint nutrition_plan_meals_order_unique
    unique (plan_id, day_index, slot, position) deferrable initially deferred,
  foreign key (plan_id, owner_id, day_index)
    references public.nutrition_meal_plan_days (plan_id, owner_id, day_index) on delete cascade,
  foreign key (plan_id, owner_id)
    references public.nutrition_meal_plans (id, owner_id) on delete cascade
);
create index nutrition_plan_meals_owner_plan_idx
  on public.nutrition_plan_meals (owner_id, plan_id, day_index, slot, position);

create table public.nutrition_plan_meal_ingredients (
  id uuid primary key default gen_random_uuid(),
  meal_id uuid not null,
  owner_id uuid not null,
  source_ingredient_id uuid not null,
  source_food_id uuid,
  amount numeric not null check (amount between 0.0001 and 1000000),
  amount_unit text not null check (amount_unit in ('g', 'ml', 'serving')),
  food_name_snapshot text not null check (char_length(food_name_snapshot) between 1 and 120),
  food_brand_snapshot text not null default '' check (char_length(food_brand_snapshot) <= 120),
  food_facts_snapshot jsonb not null check (jsonb_typeof(food_facts_snapshot) = 'object'),
  created_at timestamptz not null default now(),
  unique (meal_id, source_ingredient_id),
  foreign key (meal_id, owner_id)
    references public.nutrition_plan_meals (id, owner_id) on delete cascade
);
create index nutrition_plan_meal_ingredients_meal_idx
  on public.nutrition_plan_meal_ingredients (meal_id, owner_id);

create table public.nutrition_grocery_lists (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null,
  owner_id uuid not null,
  generation integer not null check (generation > 0),
  source_revision integer not null check (source_revision > 0),
  revision integer not null default 1 check (revision > 0),
  first_day integer not null check (first_day between 1 and 366),
  last_day integer not null check (last_day between first_day and 366),
  household_scale numeric not null check (household_scale between 0.1 and 100),
  created_at timestamptz not null default now(),
  unique (plan_id, generation),
  unique (id, owner_id),
  foreign key (plan_id, owner_id)
    references public.nutrition_meal_plans (id, owner_id) on delete cascade
);
create index nutrition_grocery_lists_owner_idx
  on public.nutrition_grocery_lists (owner_id, plan_id, generation desc);

create table public.nutrition_grocery_items (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null,
  owner_id uuid not null,
  origin text not null check (origin in ('generated', 'manual')),
  category text not null default 'other' check (category in (
    'produce', 'protein', 'dairy', 'grains', 'pantry', 'frozen', 'other'
  )),
  name text not null check (char_length(btrim(name)) between 1 and 160),
  brand text not null default '' check (char_length(brand) <= 120),
  amount numeric check (amount is null or amount between 0.0001 and 100000000),
  amount_unit text check (amount_unit is null or amount_unit in ('g', 'ml', 'serving')),
  source_food_id uuid,
  source_ingredient_id uuid,
  food_facts_snapshot jsonb,
  checked boolean not null default false,
  created_at timestamptz not null default now(),
  foreign key (list_id, owner_id)
    references public.nutrition_grocery_lists (id, owner_id) on delete cascade,
  check (
    (origin = 'generated' and amount is not null and amount_unit is not null
      and source_ingredient_id is not null and food_facts_snapshot is not null)
    or (origin = 'manual' and source_ingredient_id is null and food_facts_snapshot is null)
  ),
  check (origin = 'generated' or ((amount is null) = (amount_unit is null)))
);
create index nutrition_grocery_items_owner_list_idx
  on public.nutrition_grocery_items (owner_id, list_id, category, created_at);

alter table public.nutrition_meal_plans enable row level security;
alter table public.nutrition_meal_plan_days enable row level security;
alter table public.nutrition_plan_meals enable row level security;
alter table public.nutrition_plan_meal_ingredients enable row level security;
alter table public.nutrition_grocery_lists enable row level security;
alter table public.nutrition_grocery_items enable row level security;

create policy "Owners read private nutrition meal plans" on public.nutrition_meal_plans
  for select to authenticated using (owner_id = (select auth.uid()));
create policy "Owners read private nutrition meal plan days" on public.nutrition_meal_plan_days
  for select to authenticated using (owner_id = (select auth.uid()));
create policy "Owners read private nutrition plan meals" on public.nutrition_plan_meals
  for select to authenticated using (owner_id = (select auth.uid()));
create policy "Owners read private nutrition plan meal ingredients" on public.nutrition_plan_meal_ingredients
  for select to authenticated using (owner_id = (select auth.uid()));
create policy "Owners read private nutrition grocery lists" on public.nutrition_grocery_lists
  for select to authenticated using (owner_id = (select auth.uid()));
create policy "Owners read private nutrition grocery items" on public.nutrition_grocery_items
  for select to authenticated using (owner_id = (select auth.uid()));

revoke all on public.nutrition_meal_plans, public.nutrition_meal_plan_days,
  public.nutrition_plan_meals, public.nutrition_plan_meal_ingredients,
  public.nutrition_grocery_lists, public.nutrition_grocery_items
  from public, anon, authenticated;
grant select on public.nutrition_meal_plans, public.nutrition_meal_plan_days,
  public.nutrition_plan_meals, public.nutrition_plan_meal_ingredients,
  public.nutrition_grocery_lists, public.nutrition_grocery_items to authenticated;
grant all on public.nutrition_meal_plans, public.nutrition_meal_plan_days,
  public.nutrition_plan_meals, public.nutrition_plan_meal_ingredients,
  public.nutrition_grocery_lists, public.nutrition_grocery_items to service_role;

create function public.create_private_nutrition_meal_plan(
  p_title text, p_duration_days integer, p_is_template boolean default false
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare caller uuid := (select auth.uid()); plan_key uuid;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_title is null or char_length(btrim(p_title)) not between 1 and 120
     or p_duration_days is null or p_duration_days not between 1 and 366 then
    raise exception 'Invalid meal plan details' using errcode = '22023';
  end if;
  insert into public.nutrition_meal_plans(owner_id, title, duration_days, is_template)
    values (caller, btrim(p_title), p_duration_days, coalesce(p_is_template, false))
    returning id into plan_key;
  insert into public.nutrition_meal_plan_days(plan_id, owner_id, day_index)
    select plan_key, caller, day from generate_series(1, p_duration_days) as day;
  return plan_key;
end;
$$;

create function public.update_private_nutrition_meal_plan(
  p_plan_id uuid, p_expected_revision integer, p_title text,
  p_duration_days integer, p_is_template boolean
)
returns integer language plpgsql security definer set search_path = '' as $$
declare caller uuid := (select auth.uid()); plan_row public.nutrition_meal_plans%rowtype;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_expected_revision is null or p_title is null
     or char_length(btrim(p_title)) not between 1 and 120
     or p_duration_days is null or p_duration_days not between 1 and 366
     or p_is_template is null then
    raise exception 'Invalid meal plan details' using errcode = '22023';
  end if;
  select * into plan_row from public.nutrition_meal_plans
    where id = p_plan_id and owner_id = caller for update;
  if not found then raise exception 'Meal plan not found' using errcode = 'P0002'; end if;
  if plan_row.revision <> p_expected_revision then
    raise exception 'Meal plan changed in another tab; reload and try again' using errcode = '40001';
  end if;
  if p_duration_days < plan_row.duration_days and exists (
    select 1 from public.nutrition_plan_meals
    where plan_id = p_plan_id and owner_id = caller and day_index > p_duration_days
  ) then
    raise exception 'Move or remove meals beyond the new duration before shortening this plan' using errcode = '23514';
  end if;
  update public.nutrition_meal_plans set title = btrim(p_title), duration_days = p_duration_days,
    is_template = p_is_template, revision = revision + 1, updated_at = clock_timestamp()
    where id = p_plan_id and owner_id = caller returning revision into plan_row.revision;
  insert into public.nutrition_meal_plan_days(plan_id, owner_id, day_index)
    select p_plan_id, caller, day from generate_series(1, p_duration_days) as day
    on conflict (plan_id, day_index) do nothing;
  delete from public.nutrition_meal_plan_days
    where plan_id = p_plan_id and owner_id = caller and day_index > p_duration_days;
  return plan_row.revision;
end;
$$;

create function public.set_private_nutrition_meal_day_type(
  p_plan_id uuid, p_expected_revision integer, p_day_index integer, p_day_type text
)
returns integer language plpgsql security definer set search_path = '' as $$
declare caller uuid := (select auth.uid()); current_revision integer;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_expected_revision is null or p_day_type is null or p_day_type not in ('training', 'rest') then
    raise exception 'Invalid day type' using errcode = '22023';
  end if;
  select revision into current_revision from public.nutrition_meal_plans
    where id = p_plan_id and owner_id = caller for update;
  if not found then raise exception 'Meal plan not found' using errcode = 'P0002'; end if;
  if current_revision <> p_expected_revision then
    raise exception 'Meal plan changed in another tab; reload and try again' using errcode = '40001';
  end if;
  update public.nutrition_meal_plan_days set day_type = p_day_type
    where plan_id = p_plan_id and owner_id = caller and day_index = p_day_index;
  if not found then raise exception 'Plan day not found' using errcode = 'P0002'; end if;
  update public.nutrition_meal_plans set revision = revision + 1, updated_at = clock_timestamp()
    where id = p_plan_id and owner_id = caller returning revision into current_revision;
  return current_revision;
end;
$$;

create function public.add_private_nutrition_plan_meal(
  p_plan_id uuid, p_recipe_id uuid, p_expected_revision integer,
  p_day_index integer, p_slot text, p_portions numeric
)
returns table(meal_id uuid, plan_revision integer)
language plpgsql security definer set search_path = '' as $$
declare caller uuid := (select auth.uid()); plan_row public.nutrition_meal_plans%rowtype;
  recipe_row public.nutrition_recipes%rowtype; new_meal uuid; new_position integer; meal_count integer;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_expected_revision is null or p_day_index is null or p_slot is null
     or p_slot not in ('breakfast','lunch','dinner','snack','pre_workout','post_workout')
     or p_portions is null or p_portions not between 0.01 and 1000 then
    raise exception 'Invalid meal details' using errcode = '22023';
  end if;
  select * into plan_row from public.nutrition_meal_plans
    where id = p_plan_id and owner_id = caller for update;
  if not found then raise exception 'Meal plan not found' using errcode = 'P0002'; end if;
  if plan_row.revision <> p_expected_revision then
    raise exception 'Meal plan changed in another tab; reload and try again' using errcode = '40001';
  end if;
  if p_day_index not between 1 and plan_row.duration_days then
    raise exception 'Choose a day within this plan' using errcode = '22023';
  end if;
  select * into recipe_row from public.nutrition_recipes
    where id = p_recipe_id and owner_id = caller for share;
  if not found then raise exception 'Choose one of your saved recipes' using errcode = '42501'; end if;
  select count(*) into meal_count from public.nutrition_plan_meals
    where plan_id = p_plan_id and owner_id = caller;
  if meal_count >= 1000 then raise exception 'This plan has reached its 1,000 meal limit' using errcode = '54000'; end if;
  select coalesce(max(position), 0) + 1 into new_position from public.nutrition_plan_meals
    where plan_id = p_plan_id and owner_id = caller and day_index = p_day_index and slot = p_slot;
  insert into public.nutrition_plan_meals(
    plan_id, owner_id, day_index, slot, position, recipe_id, portions, recipe_snapshot
  ) values (
    p_plan_id, caller, p_day_index, p_slot, new_position, recipe_row.id, p_portions,
    jsonb_build_object('title', recipe_row.title, 'description', recipe_row.description,
      'instructions', recipe_row.instructions, 'servings', recipe_row.servings,
      'prep_minutes', recipe_row.prep_minutes, 'cook_minutes', recipe_row.cook_minutes,
      'dietary_tags', recipe_row.dietary_tags, 'allergen_statement', recipe_row.allergen_statement)
  ) returning id into new_meal;
  insert into public.nutrition_plan_meal_ingredients(
    meal_id, owner_id, source_ingredient_id, source_food_id, amount, amount_unit,
    food_name_snapshot, food_brand_snapshot, food_facts_snapshot
  )
  select new_meal, caller, ingredient.id, ingredient.food_id, ingredient.amount,
    ingredient.amount_unit, ingredient.food_name_snapshot, ingredient.food_brand_snapshot,
    jsonb_build_object('basis_kind', ingredient.basis_kind_snapshot,
      'basis_amount', ingredient.basis_amount_snapshot, 'basis_unit', ingredient.basis_unit_snapshot,
      'serving_mass_g', ingredient.serving_mass_g_snapshot,
      'serving_volume_ml', ingredient.serving_volume_ml_snapshot,
      'nutrients', ingredient.nutrients_snapshot,
      'allergen_statement', ingredient.allergen_statement_snapshot,
      'dietary_tags', ingredient.dietary_tags_snapshot)
  from public.nutrition_recipe_ingredients ingredient
  where ingredient.recipe_id = recipe_row.id and ingredient.owner_id = caller;
  update public.nutrition_meal_plans set revision = revision + 1, updated_at = clock_timestamp()
    where id = p_plan_id and owner_id = caller returning revision into plan_revision;
  meal_id := new_meal;
  return next;
end;
$$;

create function public.update_private_nutrition_plan_meal_portions(
  p_plan_id uuid, p_meal_id uuid, p_expected_revision integer, p_portions numeric
)
returns integer language plpgsql security definer set search_path = '' as $$
declare caller uuid := (select auth.uid()); current_revision integer;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_expected_revision is null or p_portions is null or p_portions not between 0.01 and 1000 then
    raise exception 'Invalid meal portions' using errcode = '22023';
  end if;
  select revision into current_revision from public.nutrition_meal_plans
    where id = p_plan_id and owner_id = caller for update;
  if not found then raise exception 'Meal plan not found' using errcode = 'P0002'; end if;
  if current_revision <> p_expected_revision then
    raise exception 'Meal plan changed in another tab; reload and try again' using errcode = '40001';
  end if;
  update public.nutrition_plan_meals set portions = p_portions
    where id = p_meal_id and plan_id = p_plan_id and owner_id = caller;
  if not found then raise exception 'Meal not found' using errcode = 'P0002'; end if;
  update public.nutrition_meal_plans set revision = revision + 1, updated_at = clock_timestamp()
    where id = p_plan_id and owner_id = caller returning revision into current_revision;
  return current_revision;
end;
$$;

create function public.move_private_nutrition_plan_meal(
  p_plan_id uuid, p_meal_id uuid, p_expected_revision integer,
  p_target_day integer, p_target_slot text, p_target_position integer
)
returns integer language plpgsql security definer set search_path = '' as $$
declare caller uuid := (select auth.uid()); plan_row public.nutrition_meal_plans%rowtype;
  meal_row public.nutrition_plan_meals%rowtype; ids uuid[]; item_id uuid; i integer; target_count integer;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_expected_revision is null or p_target_day is null or p_target_position is null
     or p_target_slot is null
     or p_target_slot not in ('breakfast','lunch','dinner','snack','pre_workout','post_workout') then
    raise exception 'Invalid meal move' using errcode = '22023';
  end if;
  select * into plan_row from public.nutrition_meal_plans
    where id = p_plan_id and owner_id = caller for update;
  if not found then raise exception 'Meal plan not found' using errcode = 'P0002'; end if;
  if plan_row.revision <> p_expected_revision then
    raise exception 'Meal plan changed in another tab; reload and try again' using errcode = '40001';
  end if;
  if p_target_day not between 1 and plan_row.duration_days then
    raise exception 'Choose a day within this plan' using errcode = '22023';
  end if;
  select * into meal_row from public.nutrition_plan_meals
    where id = p_meal_id and plan_id = p_plan_id and owner_id = caller for update;
  if not found then raise exception 'Meal not found' using errcode = 'P0002'; end if;
  if meal_row.day_index = p_target_day and meal_row.slot = p_target_slot then
    select array_agg(id order by position, id) into ids from public.nutrition_plan_meals
      where plan_id = p_plan_id and owner_id = caller and day_index = p_target_day
        and slot = p_target_slot and id <> p_meal_id;
    ids := coalesce(ids, '{}'::uuid[]);
    target_count := cardinality(ids) + 1;
    if p_target_position not between 1 and target_count then raise exception 'Invalid meal order' using errcode = '22023'; end if;
    ids := ids[1:p_target_position - 1] || array[p_meal_id] || ids[p_target_position:];
  else
    select array_agg(id order by position, id) into ids from public.nutrition_plan_meals
      where plan_id = p_plan_id and owner_id = caller and day_index = meal_row.day_index
        and slot = meal_row.slot and id <> p_meal_id;
    ids := coalesce(ids, '{}'::uuid[]);
    for i in 1..cardinality(ids) loop
      update public.nutrition_plan_meals set position = i where id = ids[i] and owner_id = caller;
    end loop;
    select array_agg(id order by position, id) into ids from public.nutrition_plan_meals
      where plan_id = p_plan_id and owner_id = caller and day_index = p_target_day and slot = p_target_slot;
    ids := coalesce(ids, '{}'::uuid[]);
    target_count := cardinality(ids) + 1;
    if p_target_position not between 1 and target_count then raise exception 'Invalid meal order' using errcode = '22023'; end if;
    ids := ids[1:p_target_position - 1] || array[p_meal_id] || ids[p_target_position:];
  end if;
  for i in 1..cardinality(ids) loop
    item_id := ids[i];
    update public.nutrition_plan_meals set position = i,
      day_index = case when item_id = p_meal_id then p_target_day else day_index end,
      slot = case when item_id = p_meal_id then p_target_slot else slot end
      where id = item_id and plan_id = p_plan_id and owner_id = caller;
  end loop;
  update public.nutrition_meal_plans set revision = revision + 1, updated_at = clock_timestamp()
    where id = p_plan_id and owner_id = caller returning revision into plan_row.revision;
  return plan_row.revision;
end;
$$;

create function public.delete_private_nutrition_plan_meal(
  p_plan_id uuid, p_meal_id uuid, p_expected_revision integer
)
returns integer language plpgsql security definer set search_path = '' as $$
declare caller uuid := (select auth.uid()); meal_row public.nutrition_plan_meals%rowtype;
  ids uuid[]; i integer; current_revision integer;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_expected_revision is null then raise exception 'Invalid revision' using errcode = '22023'; end if;
  select revision into current_revision from public.nutrition_meal_plans
    where id = p_plan_id and owner_id = caller for update;
  if not found then raise exception 'Meal plan not found' using errcode = 'P0002'; end if;
  if current_revision <> p_expected_revision then raise exception 'Meal plan changed in another tab; reload and try again' using errcode = '40001'; end if;
  select * into meal_row from public.nutrition_plan_meals
    where id = p_meal_id and plan_id = p_plan_id and owner_id = caller for update;
  if not found then raise exception 'Meal not found' using errcode = 'P0002'; end if;
  delete from public.nutrition_plan_meals where id = p_meal_id and owner_id = caller;
  select array_agg(id order by position, id) into ids from public.nutrition_plan_meals
    where plan_id = p_plan_id and owner_id = caller and day_index = meal_row.day_index and slot = meal_row.slot;
  for i in 1..coalesce(cardinality(ids), 0) loop
    update public.nutrition_plan_meals set position = i where id = ids[i] and owner_id = caller;
  end loop;
  update public.nutrition_meal_plans set revision = revision + 1, updated_at = clock_timestamp()
    where id = p_plan_id and owner_id = caller returning revision into current_revision;
  return current_revision;
end;
$$;

create function public.refresh_private_nutrition_plan_meal(
  p_plan_id uuid, p_meal_id uuid, p_expected_revision integer
)
returns integer language plpgsql security definer set search_path = '' as $$
declare caller uuid := (select auth.uid()); plan_row public.nutrition_meal_plans%rowtype;
  meal_row public.nutrition_plan_meals%rowtype; recipe_row public.nutrition_recipes%rowtype;
  current_revision integer;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_expected_revision is null then raise exception 'Invalid plan revision' using errcode = '22023'; end if;
  select * into plan_row from public.nutrition_meal_plans
    where id = p_plan_id and owner_id = caller for update;
  if not found then raise exception 'Meal plan not found' using errcode = 'P0002'; end if;
  if plan_row.revision <> p_expected_revision then raise exception 'Meal plan changed in another tab; reload and try again' using errcode = '40001'; end if;
  select * into meal_row from public.nutrition_plan_meals
    where id = p_meal_id and plan_id = p_plan_id and owner_id = caller for update;
  if not found or meal_row.recipe_id is null then raise exception 'The source recipe is no longer available to refresh' using errcode = 'P0002'; end if;
  select * into recipe_row from public.nutrition_recipes
    where id = meal_row.recipe_id and owner_id = caller for share;
  if not found then raise exception 'The source recipe is no longer available to refresh' using errcode = 'P0002'; end if;
  update public.nutrition_plan_meals set recipe_snapshot = jsonb_build_object(
    'title', recipe_row.title, 'description', recipe_row.description,
    'instructions', recipe_row.instructions, 'servings', recipe_row.servings,
    'prep_minutes', recipe_row.prep_minutes, 'cook_minutes', recipe_row.cook_minutes,
    'dietary_tags', recipe_row.dietary_tags, 'allergen_statement', recipe_row.allergen_statement
  ) where id = p_meal_id and owner_id = caller;
  delete from public.nutrition_plan_meal_ingredients where meal_id = p_meal_id and owner_id = caller;
  insert into public.nutrition_plan_meal_ingredients(
    meal_id, owner_id, source_ingredient_id, source_food_id, amount, amount_unit,
    food_name_snapshot, food_brand_snapshot, food_facts_snapshot
  )
  select p_meal_id, caller, ingredient.id, ingredient.food_id, ingredient.amount,
    ingredient.amount_unit, ingredient.food_name_snapshot, ingredient.food_brand_snapshot,
    jsonb_build_object('basis_kind', ingredient.basis_kind_snapshot,
      'basis_amount', ingredient.basis_amount_snapshot, 'basis_unit', ingredient.basis_unit_snapshot,
      'serving_mass_g', ingredient.serving_mass_g_snapshot,
      'serving_volume_ml', ingredient.serving_volume_ml_snapshot,
      'nutrients', ingredient.nutrients_snapshot,
      'allergen_statement', ingredient.allergen_statement_snapshot,
      'dietary_tags', ingredient.dietary_tags_snapshot)
  from public.nutrition_recipe_ingredients ingredient
  where ingredient.recipe_id = recipe_row.id and ingredient.owner_id = caller;
  update public.nutrition_meal_plans set revision = revision + 1, updated_at = clock_timestamp()
    where id = p_plan_id and owner_id = caller returning revision into current_revision;
  return current_revision;
end;
$$;

create function public.duplicate_private_nutrition_meal_plan(
  p_plan_id uuid, p_title text, p_is_template boolean default false
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare caller uuid := (select auth.uid()); source_plan public.nutrition_meal_plans%rowtype;
  copied_plan uuid; source_meal public.nutrition_plan_meals%rowtype; copied_meal uuid;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_title is null or char_length(btrim(p_title)) not between 1 and 120 then
    raise exception 'Enter a title between 1 and 120 characters' using errcode = '22023';
  end if;
  select * into source_plan from public.nutrition_meal_plans
    where id = p_plan_id and owner_id = caller for share;
  if not found then raise exception 'Meal plan not found' using errcode = 'P0002'; end if;
  insert into public.nutrition_meal_plans(owner_id, title, duration_days, is_template)
    values (caller, btrim(p_title), source_plan.duration_days, coalesce(p_is_template, false))
    returning id into copied_plan;
  insert into public.nutrition_meal_plan_days(plan_id, owner_id, day_index, day_type)
    select copied_plan, caller, day_index, day_type from public.nutrition_meal_plan_days
    where plan_id = p_plan_id and owner_id = caller;
  for source_meal in select * from public.nutrition_plan_meals
    where plan_id = p_plan_id and owner_id = caller order by day_index, slot, position
  loop
    insert into public.nutrition_plan_meals(
      plan_id, owner_id, day_index, slot, position, recipe_id, portions, recipe_snapshot
    ) values (copied_plan, caller, source_meal.day_index, source_meal.slot,
      source_meal.position, source_meal.recipe_id, source_meal.portions, source_meal.recipe_snapshot)
    returning id into copied_meal;
    insert into public.nutrition_plan_meal_ingredients(
      meal_id, owner_id, source_ingredient_id, source_food_id, amount, amount_unit,
      food_name_snapshot, food_brand_snapshot, food_facts_snapshot
    ) select copied_meal, caller, source_ingredient_id, source_food_id, amount, amount_unit,
      food_name_snapshot, food_brand_snapshot, food_facts_snapshot
      from public.nutrition_plan_meal_ingredients
      where meal_id = source_meal.id and owner_id = caller;
  end loop;
  return copied_plan;
end;
$$;

create function public.delete_private_nutrition_meal_plan(p_plan_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare caller uuid := (select auth.uid()); deleted_count integer;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  delete from public.nutrition_meal_plans where id = p_plan_id and owner_id = caller;
  get diagnostics deleted_count = row_count;
  return deleted_count = 1;
end;
$$;

create function public.generate_private_nutrition_grocery_list(
  p_plan_id uuid, p_expected_revision integer, p_first_day integer,
  p_last_day integer, p_household_scale numeric
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare caller uuid := (select auth.uid()); plan_row public.nutrition_meal_plans%rowtype;
  list_key uuid; next_generation integer;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_expected_revision is null or p_first_day is null or p_last_day is null
     or p_household_scale is null or p_household_scale not between 0.1 and 100 then
    raise exception 'Invalid grocery list range or household scale' using errcode = '22023';
  end if;
  select * into plan_row from public.nutrition_meal_plans
    where id = p_plan_id and owner_id = caller for update;
  if not found then raise exception 'Meal plan not found' using errcode = 'P0002'; end if;
  if plan_row.revision <> p_expected_revision then raise exception 'Meal plan changed; reload before generating groceries' using errcode = '40001'; end if;
  if p_first_day < 1 or p_last_day < p_first_day or p_last_day > plan_row.duration_days then
    raise exception 'Choose days within this plan' using errcode = '22023';
  end if;
  select coalesce(max(generation), 0) + 1 into next_generation
    from public.nutrition_grocery_lists where plan_id = p_plan_id and owner_id = caller;
  insert into public.nutrition_grocery_lists(
    plan_id, owner_id, generation, source_revision, first_day, last_day, household_scale
  ) values (p_plan_id, caller, next_generation, plan_row.revision,
    p_first_day, p_last_day, p_household_scale) returning id into list_key;
  insert into public.nutrition_grocery_items(
    list_id, owner_id, origin, category, name, brand, amount, amount_unit,
    source_food_id, source_ingredient_id, food_facts_snapshot
  )
  select list_key, caller, 'generated', 'other', ingredient.food_name_snapshot,
    ingredient.food_brand_snapshot,
    sum(ingredient.amount * meal.portions / (meal.recipe_snapshot->>'servings')::numeric * p_household_scale),
    ingredient.amount_unit, ingredient.source_food_id,
    (array_agg(ingredient.source_ingredient_id order by ingredient.source_ingredient_id))[1],
    ingredient.food_facts_snapshot
  from public.nutrition_plan_meals meal
  join public.nutrition_plan_meal_ingredients ingredient
    on ingredient.meal_id = meal.id and ingredient.owner_id = caller
  where meal.plan_id = p_plan_id and meal.owner_id = caller
    and meal.day_index between p_first_day and p_last_day
  group by coalesce(ingredient.source_food_id, ingredient.source_ingredient_id),
    ingredient.source_food_id,
    ingredient.food_name_snapshot, ingredient.food_brand_snapshot,
    ingredient.amount_unit, ingredient.food_facts_snapshot;
  return list_key;
end;
$$;

create function public.set_private_nutrition_grocery_item_checked(
  p_list_id uuid, p_item_id uuid, p_checked boolean
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare caller uuid := (select auth.uid()); changed integer;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_checked is null then raise exception 'Choose a checklist state' using errcode = '22023'; end if;
  perform 1 from public.nutrition_grocery_lists where id = p_list_id and owner_id = caller for update;
  if not found then raise exception 'Grocery list not found' using errcode = 'P0002'; end if;
  update public.nutrition_grocery_items set checked = p_checked
    where id = p_item_id and list_id = p_list_id and owner_id = caller;
  get diagnostics changed = row_count;
  if changed = 0 then raise exception 'Grocery item not found' using errcode = 'P0002'; end if;
  update public.nutrition_grocery_lists set revision = revision + 1
    where id = p_list_id and owner_id = caller;
  return true;
end;
$$;

create function public.add_private_nutrition_grocery_item(
  p_list_id uuid, p_name text, p_amount numeric, p_amount_unit text, p_category text
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare caller uuid := (select auth.uid()); item_key uuid;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_name is null or char_length(btrim(p_name)) not between 1 and 160
     or (p_amount is not null and p_amount not between 0.0001 and 100000000)
     or (p_amount_unit is not null and p_amount_unit not in ('g','ml','serving'))
     or ((p_amount is null) <> (p_amount_unit is null))
     or p_category not in ('produce','protein','dairy','grains','pantry','frozen','other') then
    raise exception 'Invalid grocery item' using errcode = '22023';
  end if;
  perform 1 from public.nutrition_grocery_lists
    where id = p_list_id and owner_id = caller for update;
  if not found then raise exception 'Grocery list not found' using errcode = 'P0002'; end if;
  insert into public.nutrition_grocery_items(
    list_id, owner_id, origin, category, name, amount, amount_unit
  ) values (p_list_id, caller, 'manual', p_category, btrim(p_name), p_amount, p_amount_unit)
  returning id into item_key;
  update public.nutrition_grocery_lists set revision = revision + 1
    where id = p_list_id and owner_id = caller;
  return item_key;
end;
$$;

create function public.update_private_nutrition_grocery_item(
  p_list_id uuid, p_item_id uuid, p_name text, p_amount numeric,
  p_amount_unit text, p_category text
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare caller uuid := (select auth.uid()); changed integer;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_name is null or char_length(btrim(p_name)) not between 1 and 160
     or (p_amount is not null and p_amount not between 0.0001 and 100000000)
     or (p_amount_unit is not null and p_amount_unit not in ('g','ml','serving'))
     or ((p_amount is null) <> (p_amount_unit is null))
     or p_category not in ('produce','protein','dairy','grains','pantry','frozen','other') then
    raise exception 'Invalid grocery item' using errcode = '22023';
  end if;
  perform 1 from public.nutrition_grocery_lists where id = p_list_id and owner_id = caller for update;
  if not found then raise exception 'Grocery list not found' using errcode = 'P0002'; end if;
  update public.nutrition_grocery_items set name = btrim(p_name), amount = p_amount,
    amount_unit = p_amount_unit, category = p_category
    where id = p_item_id and list_id = p_list_id and owner_id = caller and origin = 'manual';
  get diagnostics changed = row_count;
  if changed = 0 then raise exception 'Manual grocery item not found' using errcode = 'P0002'; end if;
  update public.nutrition_grocery_lists set revision = revision + 1
    where id = p_list_id and owner_id = caller;
  return true;
end;
$$;

create function public.set_private_nutrition_grocery_item_category(
  p_list_id uuid, p_item_id uuid, p_category text
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare caller uuid := (select auth.uid()); changed integer;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_category is null or p_category not in ('produce','protein','dairy','grains','pantry','frozen','other') then
    raise exception 'Invalid grocery category' using errcode = '22023';
  end if;
  perform 1 from public.nutrition_grocery_lists where id = p_list_id and owner_id = caller for update;
  if not found then raise exception 'Grocery list not found' using errcode = 'P0002'; end if;
  update public.nutrition_grocery_items set category = p_category
    where id = p_item_id and list_id = p_list_id and owner_id = caller;
  get diagnostics changed = row_count;
  if changed = 0 then raise exception 'Grocery item not found' using errcode = 'P0002'; end if;
  update public.nutrition_grocery_lists set revision = revision + 1
    where id = p_list_id and owner_id = caller;
  return true;
end;
$$;

create function public.delete_private_nutrition_grocery_item(p_list_id uuid, p_item_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare caller uuid := (select auth.uid()); deleted_count integer;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  perform 1 from public.nutrition_grocery_lists where id = p_list_id and owner_id = caller for update;
  if not found then raise exception 'Grocery list not found' using errcode = 'P0002'; end if;
  delete from public.nutrition_grocery_items
    where id = p_item_id and list_id = p_list_id and owner_id = caller and origin = 'manual';
  get diagnostics deleted_count = row_count;
  if deleted_count > 0 then
    update public.nutrition_grocery_lists set revision = revision + 1
      where id = p_list_id and owner_id = caller;
  end if;
  return deleted_count = 1;
end;
$$;

revoke all on function public.create_private_nutrition_meal_plan(text, integer, boolean),
  public.update_private_nutrition_meal_plan(uuid, integer, text, integer, boolean),
  public.set_private_nutrition_meal_day_type(uuid, integer, integer, text),
  public.add_private_nutrition_plan_meal(uuid, uuid, integer, integer, text, numeric),
  public.update_private_nutrition_plan_meal_portions(uuid, uuid, integer, numeric),
  public.move_private_nutrition_plan_meal(uuid, uuid, integer, integer, text, integer),
  public.delete_private_nutrition_plan_meal(uuid, uuid, integer),
  public.refresh_private_nutrition_plan_meal(uuid, uuid, integer),
  public.duplicate_private_nutrition_meal_plan(uuid, text, boolean),
  public.delete_private_nutrition_meal_plan(uuid),
  public.generate_private_nutrition_grocery_list(uuid, integer, integer, integer, numeric),
  public.set_private_nutrition_grocery_item_checked(uuid, uuid, boolean),
  public.add_private_nutrition_grocery_item(uuid, text, numeric, text, text),
  public.update_private_nutrition_grocery_item(uuid, uuid, text, numeric, text, text),
  public.set_private_nutrition_grocery_item_category(uuid, uuid, text),
  public.delete_private_nutrition_grocery_item(uuid, uuid) from public, anon;
grant execute on function public.create_private_nutrition_meal_plan(text, integer, boolean),
  public.update_private_nutrition_meal_plan(uuid, integer, text, integer, boolean),
  public.set_private_nutrition_meal_day_type(uuid, integer, integer, text),
  public.add_private_nutrition_plan_meal(uuid, uuid, integer, integer, text, numeric),
  public.update_private_nutrition_plan_meal_portions(uuid, uuid, integer, numeric),
  public.move_private_nutrition_plan_meal(uuid, uuid, integer, integer, text, integer),
  public.delete_private_nutrition_plan_meal(uuid, uuid, integer),
  public.refresh_private_nutrition_plan_meal(uuid, uuid, integer),
  public.duplicate_private_nutrition_meal_plan(uuid, text, boolean),
  public.delete_private_nutrition_meal_plan(uuid),
  public.generate_private_nutrition_grocery_list(uuid, integer, integer, integer, numeric),
  public.set_private_nutrition_grocery_item_checked(uuid, uuid, boolean),
  public.add_private_nutrition_grocery_item(uuid, text, numeric, text, text),
  public.update_private_nutrition_grocery_item(uuid, uuid, text, numeric, text, text),
  public.set_private_nutrition_grocery_item_category(uuid, uuid, text),
  public.delete_private_nutrition_grocery_item(uuid, uuid) to authenticated;
