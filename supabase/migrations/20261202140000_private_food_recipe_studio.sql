-- Private, self-service nutrition food labels and recipes. This is not a client-sharing,
-- professional-prescription, publishing, photo, or commerce schema.

create or replace function private.valid_nutrition_values(p_values jsonb)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select coalesce(jsonb_typeof(p_values) = 'object', false)
    and not exists (
      select 1
      from jsonb_each(p_values) as entry(key, value)
      where entry.key not in (
        'energy_kcal', 'protein_g', 'carbohydrate_g', 'fiber_g', 'sugar_g',
        'fat_g', 'saturated_fat_g', 'sodium_mg'
      )
      or case
        when entry.value = 'null'::jsonb then false
        when jsonb_typeof(entry.value) <> 'number' then true
        else (entry.value #>> '{}')::numeric < 0
          or (entry.value #>> '{}')::numeric > 1000000
      end
    );
$$;

create or replace function private.valid_nutrition_tags(p_tags text[])
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select p_tags is not null
    and cardinality(p_tags) <= 20
    and not exists (
      select 1
      from unnest(p_tags) as tag
      where tag is null or char_length(btrim(tag)) not between 1 and 50
    );
$$;

revoke all on function private.valid_nutrition_values(jsonb),
  private.valid_nutrition_tags(text[]) from public, anon;
grant execute on function private.valid_nutrition_values(jsonb),
  private.valid_nutrition_tags(text[]) to authenticated;

create table public.nutrition_foods (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  brand text not null default '' check (char_length(brand) <= 120),
  basis_kind text not null check (basis_kind in ('per_100g', 'per_label_serving')),
  basis_amount numeric not null check (basis_amount between 0.0001 and 1000000),
  basis_unit text not null check (basis_unit in ('g', 'ml', 'serving')),
  serving_label text not null default '' check (char_length(serving_label) <= 80),
  serving_mass_g numeric check (serving_mass_g between 0.0001 and 1000000),
  serving_volume_ml numeric check (serving_volume_ml between 0.0001 and 1000000),
  nutrients jsonb not null default '{}'::jsonb
    check (private.valid_nutrition_values(nutrients)),
  allergen_statement text not null default '' check (char_length(allergen_statement) <= 1500),
  dietary_tags text[] not null default '{}' check (private.valid_nutrition_tags(dietary_tags)),
  is_favorite boolean not null default false,
  data_origin text not null default 'user_entered' check (data_origin = 'user_entered'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id),
  check (
    (basis_kind = 'per_100g' and basis_amount = 100 and basis_unit = 'g')
    or basis_kind = 'per_label_serving'
  )
);

create index nutrition_foods_owner_idx on public.nutrition_foods (owner_id, created_at desc);
create index nutrition_foods_favorites_idx on public.nutrition_foods (owner_id, is_favorite)
  where is_favorite;

create table public.nutrition_recipes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  description text not null default '' check (char_length(description) <= 2000),
  instructions text not null default '' check (char_length(instructions) <= 12000),
  servings integer not null check (servings between 1 and 100),
  prep_minutes integer check (prep_minutes between 0 and 1440),
  cook_minutes integer check (cook_minutes between 0 and 1440),
  dietary_tags text[] not null default '{}' check (private.valid_nutrition_tags(dietary_tags)),
  allergen_statement text not null default '' check (char_length(allergen_statement) <= 1500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id)
);

create index nutrition_recipes_owner_idx on public.nutrition_recipes (owner_id, updated_at desc);

create table public.nutrition_recipe_ingredients (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  recipe_id uuid not null,
  food_id uuid references public.nutrition_foods (id) on delete set null,
  amount numeric not null check (amount between 0.0001 and 1000000),
  amount_unit text not null check (amount_unit in ('g', 'ml', 'serving')),
  food_name_snapshot text not null check (char_length(food_name_snapshot) between 1 and 120),
  food_brand_snapshot text not null default '' check (char_length(food_brand_snapshot) <= 120),
  basis_kind_snapshot text not null check (basis_kind_snapshot in ('per_100g', 'per_label_serving')),
  basis_amount_snapshot numeric not null check (basis_amount_snapshot between 0.0001 and 1000000),
  basis_unit_snapshot text not null check (basis_unit_snapshot in ('g', 'ml', 'serving')),
  serving_mass_g_snapshot numeric check (serving_mass_g_snapshot between 0.0001 and 1000000),
  serving_volume_ml_snapshot numeric check (serving_volume_ml_snapshot between 0.0001 and 1000000),
  nutrients_snapshot jsonb not null check (private.valid_nutrition_values(nutrients_snapshot)),
  allergen_statement_snapshot text not null default '' check (char_length(allergen_statement_snapshot) <= 1500),
  dietary_tags_snapshot text[] not null default '{}' check (private.valid_nutrition_tags(dietary_tags_snapshot)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint nutrition_recipe_ingredients_recipe_owner_fk
    foreign key (recipe_id, owner_id)
    references public.nutrition_recipes (id, owner_id) on delete cascade,
  check (
    (basis_kind_snapshot = 'per_100g' and basis_amount_snapshot = 100 and basis_unit_snapshot = 'g')
    or basis_kind_snapshot = 'per_label_serving'
  )
);

create index nutrition_recipe_ingredients_recipe_idx
  on public.nutrition_recipe_ingredients (recipe_id, owner_id, created_at);

create trigger nutrition_foods_set_updated_at
before update on public.nutrition_foods
for each row execute function public.set_updated_at();

create function private.set_nutrition_recipe_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;
revoke all on function private.set_nutrition_recipe_updated_at() from public, anon, authenticated;

drop trigger if exists nutrition_recipes_set_updated_at on public.nutrition_recipes;
create trigger nutrition_recipes_set_updated_at
before update on public.nutrition_recipes
for each row execute function private.set_nutrition_recipe_updated_at();

create trigger nutrition_recipe_ingredients_set_updated_at
before update on public.nutrition_recipe_ingredients
for each row execute function public.set_updated_at();

alter table public.nutrition_foods enable row level security;
alter table public.nutrition_recipes enable row level security;
alter table public.nutrition_recipe_ingredients enable row level security;

create policy "Owners read their own nutrition foods"
on public.nutrition_foods for select to authenticated
using (owner_id = (select auth.uid()));

create policy "Owners create their own nutrition foods"
on public.nutrition_foods for insert to authenticated
with check (owner_id = (select auth.uid()));

create policy "Owners update their own nutrition foods"
on public.nutrition_foods for update to authenticated
using (owner_id = (select auth.uid()))
with check (owner_id = (select auth.uid()));

create policy "Owners delete their own nutrition foods"
on public.nutrition_foods for delete to authenticated
using (owner_id = (select auth.uid()));

create policy "Owners read their own nutrition recipes"
on public.nutrition_recipes for select to authenticated
using (owner_id = (select auth.uid()));

create policy "Owners read their own recipe ingredient snapshots"
on public.nutrition_recipe_ingredients for select to authenticated
using (owner_id = (select auth.uid()));

revoke all on public.nutrition_foods, public.nutrition_recipes,
  public.nutrition_recipe_ingredients from public, anon, authenticated;

grant select, delete on public.nutrition_foods to authenticated;
grant insert (
  owner_id, name, brand, basis_kind, basis_amount, basis_unit, serving_label,
  serving_mass_g, serving_volume_ml, nutrients, allergen_statement, dietary_tags, is_favorite
) on public.nutrition_foods to authenticated;
grant update (
  name, brand, basis_kind, basis_amount, basis_unit, serving_label,
  serving_mass_g, serving_volume_ml, nutrients, allergen_statement, dietary_tags, is_favorite
) on public.nutrition_foods to authenticated;
grant select on public.nutrition_recipes, public.nutrition_recipe_ingredients to authenticated;
grant all on public.nutrition_foods, public.nutrition_recipes,
  public.nutrition_recipe_ingredients to service_role;

create function public.save_private_nutrition_recipe(
  p_recipe_id uuid,
  p_title text,
  p_description text,
  p_instructions text,
  p_servings integer,
  p_prep_minutes integer,
  p_cook_minutes integer,
  p_dietary_tags text[],
  p_allergen_statement text,
  p_ingredients jsonb,
  p_refresh_food_facts boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  recipe_key uuid;
  item jsonb;
  item_id uuid;
  food_key uuid;
  item_amount numeric;
  item_unit text;
  food_row public.nutrition_foods%rowtype;
  old_item public.nutrition_recipe_ingredients%rowtype;
begin
  if caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_title is null or char_length(btrim(p_title)) not between 1 and 120
     or char_length(coalesce(p_description, '')) > 2000
     or char_length(coalesce(p_instructions, '')) > 12000
     or p_servings is null or p_servings not between 1 and 100
     or (p_prep_minutes is not null and p_prep_minutes not between 0 and 1440)
     or (p_cook_minutes is not null and p_cook_minutes not between 0 and 1440)
     or char_length(coalesce(p_allergen_statement, '')) > 1500
     or not private.valid_nutrition_tags(coalesce(p_dietary_tags, '{}'::text[]))
     or p_ingredients is null or jsonb_typeof(p_ingredients) <> 'array'
     or jsonb_array_length(p_ingredients) not between 1 and 100 then
    raise exception 'Invalid recipe details' using errcode = '22023';
  end if;

  if p_recipe_id is null then
    insert into public.nutrition_recipes (
      owner_id, title, description, instructions, servings, prep_minutes,
      cook_minutes, dietary_tags, allergen_statement
    ) values (
      caller, btrim(p_title), coalesce(p_description, ''), coalesce(p_instructions, ''),
      p_servings, p_prep_minutes, p_cook_minutes, coalesce(p_dietary_tags, '{}'::text[]),
      coalesce(p_allergen_statement, '')
    ) returning id into recipe_key;
  else
    update public.nutrition_recipes
      set title = btrim(p_title),
          description = coalesce(p_description, ''),
          instructions = coalesce(p_instructions, ''),
          servings = p_servings,
          prep_minutes = p_prep_minutes,
          cook_minutes = p_cook_minutes,
          dietary_tags = coalesce(p_dietary_tags, '{}'::text[]),
          allergen_statement = coalesce(p_allergen_statement, '')
      where id = p_recipe_id and owner_id = caller
      returning id into recipe_key;
    if recipe_key is null then
      raise exception 'Recipe not found' using errcode = 'P0002';
    end if;
  end if;

  delete from public.nutrition_recipe_ingredients existing
  where existing.recipe_id = recipe_key and existing.owner_id = caller
    and not exists (
      select 1
      from jsonb_array_elements(p_ingredients) submitted(value)
      where nullif(submitted.value->>'id', '') is not null
        and (submitted.value->>'id')::uuid = existing.id
    );

  for item in select value from jsonb_array_elements(p_ingredients) as submitted(value) loop
    if jsonb_typeof(item) <> 'object' then
      raise exception 'Invalid recipe ingredient' using errcode = '22023';
    end if;
    if p_recipe_id is null and nullif(item->>'id', '') is not null then
      raise exception 'New recipes cannot reuse ingredient IDs' using errcode = '22023';
    end if;

    food_key := nullif(item->>'food_id', '')::uuid;
    item_id := nullif(item->>'id', '')::uuid;
    item_amount := nullif(item->>'amount', '')::numeric;
    item_unit := item->>'unit';
    if item_amount is null or item_amount <= 0 or item_amount > 1000000
       or item_unit not in ('g', 'ml', 'serving') then
      raise exception 'Invalid recipe ingredient amount or unit' using errcode = '22023';
    end if;

    if food_key is null then
      if p_recipe_id is null or item_id is null or coalesce(p_refresh_food_facts, false) then
        raise exception 'Choose an owned food before adding or refreshing an ingredient' using errcode = '42501';
      end if;
      select * into old_item from public.nutrition_recipe_ingredients
        where id = item_id and recipe_id = recipe_key and owner_id = caller;
      if not found or old_item.food_id is not null then
        raise exception 'Recipe ingredient not found' using errcode = 'P0002';
      end if;
      update public.nutrition_recipe_ingredients
        set amount = item_amount, amount_unit = item_unit
        where id = item_id and recipe_id = recipe_key and owner_id = caller;
      continue;
    end if;

    select * into food_row
      from public.nutrition_foods
      where id = food_key and owner_id = caller;
    if not found then
      raise exception 'Only your own food entries can be used in recipes' using errcode = '42501';
    end if;

    if item_id is null then
      insert into public.nutrition_recipe_ingredients (
        owner_id, recipe_id, food_id, amount, amount_unit,
        food_name_snapshot, food_brand_snapshot, basis_kind_snapshot,
        basis_amount_snapshot, basis_unit_snapshot, serving_mass_g_snapshot,
        serving_volume_ml_snapshot, nutrients_snapshot,
        allergen_statement_snapshot, dietary_tags_snapshot
      ) values (
        caller, recipe_key, food_row.id, item_amount, item_unit,
        food_row.name, food_row.brand, food_row.basis_kind, food_row.basis_amount,
        food_row.basis_unit, food_row.serving_mass_g, food_row.serving_volume_ml,
        food_row.nutrients, food_row.allergen_statement, food_row.dietary_tags
      );
    else
      select * into old_item from public.nutrition_recipe_ingredients
        where id = item_id and recipe_id = recipe_key and owner_id = caller;
      if not found then
        raise exception 'Recipe ingredient not found' using errcode = 'P0002';
      end if;
      if old_item.food_id = food_row.id and not coalesce(p_refresh_food_facts, false) then
        update public.nutrition_recipe_ingredients
          set amount = item_amount, amount_unit = item_unit
          where id = item_id and recipe_id = recipe_key and owner_id = caller;
      else
        update public.nutrition_recipe_ingredients
          set food_id = food_row.id,
              amount = item_amount,
              amount_unit = item_unit,
              food_name_snapshot = food_row.name,
              food_brand_snapshot = food_row.brand,
              basis_kind_snapshot = food_row.basis_kind,
              basis_amount_snapshot = food_row.basis_amount,
              basis_unit_snapshot = food_row.basis_unit,
              serving_mass_g_snapshot = food_row.serving_mass_g,
              serving_volume_ml_snapshot = food_row.serving_volume_ml,
              nutrients_snapshot = food_row.nutrients,
              allergen_statement_snapshot = food_row.allergen_statement,
              dietary_tags_snapshot = food_row.dietary_tags
          where id = item_id and recipe_id = recipe_key and owner_id = caller;
      end if;
    end if;
  end loop;

  return recipe_key;
end;
$$;

create function public.duplicate_private_nutrition_recipe(p_recipe_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  source_recipe public.nutrition_recipes%rowtype;
  copied_recipe_id uuid;
begin
  if caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select * into source_recipe from public.nutrition_recipes
    where id = p_recipe_id and owner_id = caller
    for update;
  if not found then
    raise exception 'Recipe not found' using errcode = 'P0002';
  end if;
  insert into public.nutrition_recipes (
    owner_id, title, description, instructions, servings, prep_minutes,
    cook_minutes, dietary_tags, allergen_statement
  ) values (
    caller, left(source_recipe.title || ' (copy)', 120), source_recipe.description,
    source_recipe.instructions, source_recipe.servings, source_recipe.prep_minutes,
    source_recipe.cook_minutes, source_recipe.dietary_tags, source_recipe.allergen_statement
  ) returning id into copied_recipe_id;

  insert into public.nutrition_recipe_ingredients (
    owner_id, recipe_id, food_id, amount, amount_unit,
    food_name_snapshot, food_brand_snapshot, basis_kind_snapshot,
    basis_amount_snapshot, basis_unit_snapshot, serving_mass_g_snapshot,
    serving_volume_ml_snapshot, nutrients_snapshot,
    allergen_statement_snapshot, dietary_tags_snapshot
  )
  select caller, copied_recipe_id, food_id, amount, amount_unit,
    food_name_snapshot, food_brand_snapshot, basis_kind_snapshot,
    basis_amount_snapshot, basis_unit_snapshot, serving_mass_g_snapshot,
    serving_volume_ml_snapshot, nutrients_snapshot,
    allergen_statement_snapshot, dietary_tags_snapshot
  from public.nutrition_recipe_ingredients
  where recipe_id = p_recipe_id and owner_id = caller;
  return copied_recipe_id;
end;
$$;

create function public.refresh_private_nutrition_recipe_facts(p_recipe_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  source_recipe public.nutrition_recipes%rowtype;
  refreshed integer;
begin
  if caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select * into source_recipe from public.nutrition_recipes
    where id = p_recipe_id and owner_id = caller
    for update;
  if not found then
    raise exception 'Recipe not found' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.nutrition_recipe_ingredients
    where recipe_id = p_recipe_id and owner_id = caller and food_id is null
  ) then
    raise exception 'Remove deleted food entries before refreshing recipe facts' using errcode = 'P0001';
  end if;

  update public.nutrition_recipe_ingredients as ingredient
    set food_name_snapshot = food.name,
        food_brand_snapshot = food.brand,
        basis_kind_snapshot = food.basis_kind,
        basis_amount_snapshot = food.basis_amount,
        basis_unit_snapshot = food.basis_unit,
        serving_mass_g_snapshot = food.serving_mass_g,
        serving_volume_ml_snapshot = food.serving_volume_ml,
        nutrients_snapshot = food.nutrients,
        allergen_statement_snapshot = food.allergen_statement,
        dietary_tags_snapshot = food.dietary_tags
  from public.nutrition_foods as food
  where ingredient.recipe_id = p_recipe_id
    and ingredient.owner_id = caller
    and ingredient.food_id = food.id
    and food.owner_id = caller;
  get diagnostics refreshed = row_count;
  update public.nutrition_recipes
    set updated_at = now()
    where id = p_recipe_id and owner_id = caller;
  return refreshed;
end;
$$;

create function public.delete_private_nutrition_recipe(p_recipe_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  deleted_count integer;
begin
  if caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  delete from public.nutrition_recipes where id = p_recipe_id and owner_id = caller;
  get diagnostics deleted_count = row_count;
  return deleted_count = 1;
end;
$$;

revoke all on function public.save_private_nutrition_recipe(
  uuid, text, text, text, integer, integer, integer, text[], text, jsonb, boolean
) from public, anon;
revoke all on function public.duplicate_private_nutrition_recipe(uuid),
  public.refresh_private_nutrition_recipe_facts(uuid),
  public.delete_private_nutrition_recipe(uuid) from public, anon;
grant execute on function public.save_private_nutrition_recipe(
  uuid, text, text, text, integer, integer, integer, text[], text, jsonb, boolean
) to authenticated;
grant execute on function public.duplicate_private_nutrition_recipe(uuid),
  public.refresh_private_nutrition_recipe_facts(uuid),
  public.delete_private_nutrition_recipe(uuid) to authenticated;
