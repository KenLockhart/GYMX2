-- Food libraries and recipes are professional authoring tools. Keep the existing
-- private-library read/delete behavior, while requiring a current verified
-- nutrition education capability for every write path.

create or replace function public.can_author_private_nutrition_content()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and private.has_professional_capability(
      (select auth.uid()), 'nutrition_education'
    );
$$;
revoke all on function public.can_author_private_nutrition_content() from public, anon;
grant execute on function public.can_author_private_nutrition_content() to authenticated;

drop policy "Owners create their own nutrition foods" on public.nutrition_foods;
create policy "Approved nutrition professionals create their own foods"
on public.nutrition_foods for insert to authenticated
with check (
  owner_id = (select auth.uid())
  and (select private.has_professional_capability((select auth.uid()), 'nutrition_education'))
);

drop policy "Owners update their own nutrition foods" on public.nutrition_foods;
create policy "Approved nutrition professionals update their own foods"
on public.nutrition_foods for update to authenticated
using (
  owner_id = (select auth.uid())
  and (select private.has_professional_capability((select auth.uid()), 'nutrition_education'))
)
with check (
  owner_id = (select auth.uid())
  and (select private.has_professional_capability((select auth.uid()), 'nutrition_education'))
);

-- Move the reviewed implementations out of the exposed schema without changing
-- their business logic. The public RPCs below are the only callable entrypoints.
alter function public.save_private_nutrition_recipe(
  uuid, text, text, text, integer, integer, integer, text[], text, jsonb, boolean
) set schema private;
alter function private.save_private_nutrition_recipe(
  uuid, text, text, text, integer, integer, integer, text[], text, jsonb, boolean
) rename to save_private_nutrition_recipe_unchecked;

alter function public.duplicate_private_nutrition_recipe(uuid) set schema private;
alter function private.duplicate_private_nutrition_recipe(uuid)
  rename to duplicate_private_nutrition_recipe_unchecked;

alter function public.refresh_private_nutrition_recipe_facts(uuid) set schema private;
alter function private.refresh_private_nutrition_recipe_facts(uuid)
  rename to refresh_private_nutrition_recipe_facts_unchecked;

revoke all on function private.save_private_nutrition_recipe_unchecked(
  uuid, text, text, text, integer, integer, integer, text[], text, jsonb, boolean
) from public, anon, authenticated, service_role;
revoke all on function private.duplicate_private_nutrition_recipe_unchecked(uuid),
  private.refresh_private_nutrition_recipe_facts_unchecked(uuid)
  from public, anon, authenticated, service_role;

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
begin
  if auth.uid() is null
     or not (select private.has_professional_capability((select auth.uid()), 'nutrition_education')) then
    raise exception 'Approved nutrition professional access required' using errcode = '42501';
  end if;
  return private.save_private_nutrition_recipe_unchecked(
    p_recipe_id, p_title, p_description, p_instructions, p_servings,
    p_prep_minutes, p_cook_minutes, p_dietary_tags, p_allergen_statement,
    p_ingredients, p_refresh_food_facts
  );
end;
$$;

create function public.duplicate_private_nutrition_recipe(p_recipe_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null
     or not (select private.has_professional_capability((select auth.uid()), 'nutrition_education')) then
    raise exception 'Approved nutrition professional access required' using errcode = '42501';
  end if;
  return private.duplicate_private_nutrition_recipe_unchecked(p_recipe_id);
end;
$$;

create function public.refresh_private_nutrition_recipe_facts(p_recipe_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null
     or not (select private.has_professional_capability((select auth.uid()), 'nutrition_education')) then
    raise exception 'Approved nutrition professional access required' using errcode = '42501';
  end if;
  return private.refresh_private_nutrition_recipe_facts_unchecked(p_recipe_id);
end;
$$;

revoke all on function public.save_private_nutrition_recipe(
  uuid, text, text, text, integer, integer, integer, text[], text, jsonb, boolean
) from public, anon;
revoke all on function public.duplicate_private_nutrition_recipe(uuid),
  public.refresh_private_nutrition_recipe_facts(uuid)
  from public, anon;
grant execute on function public.save_private_nutrition_recipe(
  uuid, text, text, text, integer, integer, integer, text[], text, jsonb, boolean
) to authenticated;
grant execute on function public.duplicate_private_nutrition_recipe(uuid),
  public.refresh_private_nutrition_recipe_facts(uuid)
  to authenticated;
-- Meal-plan structure is authored only by a currently approved nutrition professional.
-- Grocery-list operations and owner deletion remain separate owner-scoped capabilities.
create function private.require_nutrition_authoring()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null
     or not (select private.has_professional_capability((select auth.uid()), 'nutrition_education')) then
    raise exception 'Approved nutrition professional access required' using errcode = '42501';
  end if;
end;
$$;
revoke all on function private.require_nutrition_authoring() from public, anon, authenticated, service_role;

alter function public.create_private_nutrition_meal_plan(text, integer, boolean) set schema private;
alter function private.create_private_nutrition_meal_plan(text, integer, boolean)
  rename to create_private_nutrition_meal_plan_unchecked;
alter function public.update_private_nutrition_meal_plan(uuid, integer, text, integer, boolean) set schema private;
alter function private.update_private_nutrition_meal_plan(uuid, integer, text, integer, boolean)
  rename to update_private_nutrition_meal_plan_unchecked;
alter function public.set_private_nutrition_meal_day_type(uuid, integer, integer, text) set schema private;
alter function private.set_private_nutrition_meal_day_type(uuid, integer, integer, text)
  rename to set_private_nutrition_meal_day_type_unchecked;
alter function public.add_private_nutrition_plan_meal(uuid, uuid, integer, integer, text, numeric) set schema private;
alter function private.add_private_nutrition_plan_meal(uuid, uuid, integer, integer, text, numeric)
  rename to add_private_nutrition_plan_meal_unchecked;
alter function public.update_private_nutrition_plan_meal_portions(uuid, uuid, integer, numeric) set schema private;
alter function private.update_private_nutrition_plan_meal_portions(uuid, uuid, integer, numeric)
  rename to update_private_nutrition_plan_meal_portions_unchecked;
alter function public.move_private_nutrition_plan_meal(uuid, uuid, integer, integer, text, integer) set schema private;
alter function private.move_private_nutrition_plan_meal(uuid, uuid, integer, integer, text, integer)
  rename to move_private_nutrition_plan_meal_unchecked;
alter function public.delete_private_nutrition_plan_meal(uuid, uuid, integer) set schema private;
alter function private.delete_private_nutrition_plan_meal(uuid, uuid, integer)
  rename to delete_private_nutrition_plan_meal_unchecked;
alter function public.refresh_private_nutrition_plan_meal(uuid, uuid, integer) set schema private;
alter function private.refresh_private_nutrition_plan_meal(uuid, uuid, integer)
  rename to refresh_private_nutrition_plan_meal_unchecked;
alter function public.duplicate_private_nutrition_meal_plan(uuid, text, boolean) set schema private;
alter function private.duplicate_private_nutrition_meal_plan(uuid, text, boolean)
  rename to duplicate_private_nutrition_meal_plan_unchecked;

revoke all on function private.create_private_nutrition_meal_plan_unchecked(text, integer, boolean),
  private.update_private_nutrition_meal_plan_unchecked(uuid, integer, text, integer, boolean),
  private.set_private_nutrition_meal_day_type_unchecked(uuid, integer, integer, text),
  private.add_private_nutrition_plan_meal_unchecked(uuid, uuid, integer, integer, text, numeric),
  private.update_private_nutrition_plan_meal_portions_unchecked(uuid, uuid, integer, numeric),
  private.move_private_nutrition_plan_meal_unchecked(uuid, uuid, integer, integer, text, integer),
  private.delete_private_nutrition_plan_meal_unchecked(uuid, uuid, integer),
  private.refresh_private_nutrition_plan_meal_unchecked(uuid, uuid, integer),
  private.duplicate_private_nutrition_meal_plan_unchecked(uuid, text, boolean)
  from public, anon, authenticated, service_role;

create function public.create_private_nutrition_meal_plan(
  p_title text, p_duration_days integer, p_is_template boolean default false
)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_nutrition_authoring();
  return private.create_private_nutrition_meal_plan_unchecked(p_title, p_duration_days, p_is_template);
end;
$$;

create function public.update_private_nutrition_meal_plan(
  p_plan_id uuid, p_expected_revision integer, p_title text,
  p_duration_days integer, p_is_template boolean
)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_nutrition_authoring();
  return private.update_private_nutrition_meal_plan_unchecked(
    p_plan_id, p_expected_revision, p_title, p_duration_days, p_is_template
  );
end;
$$;

create function public.set_private_nutrition_meal_day_type(
  p_plan_id uuid, p_expected_revision integer, p_day_index integer, p_day_type text
)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_nutrition_authoring();
  return private.set_private_nutrition_meal_day_type_unchecked(
    p_plan_id, p_expected_revision, p_day_index, p_day_type
  );
end;
$$;

create function public.add_private_nutrition_plan_meal(
  p_plan_id uuid, p_recipe_id uuid, p_expected_revision integer,
  p_day_index integer, p_slot text, p_portions numeric
)
returns table(meal_id uuid, plan_revision integer)
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_nutrition_authoring();
  return query select * from private.add_private_nutrition_plan_meal_unchecked(
    p_plan_id, p_recipe_id, p_expected_revision, p_day_index, p_slot, p_portions
  );
end;
$$;

create function public.update_private_nutrition_plan_meal_portions(
  p_plan_id uuid, p_meal_id uuid, p_expected_revision integer, p_portions numeric
)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_nutrition_authoring();
  return private.update_private_nutrition_plan_meal_portions_unchecked(
    p_plan_id, p_meal_id, p_expected_revision, p_portions
  );
end;
$$;

create function public.move_private_nutrition_plan_meal(
  p_plan_id uuid, p_meal_id uuid, p_expected_revision integer,
  p_target_day integer, p_target_slot text, p_target_position integer
)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_nutrition_authoring();
  return private.move_private_nutrition_plan_meal_unchecked(
    p_plan_id, p_meal_id, p_expected_revision,
    p_target_day, p_target_slot, p_target_position
  );
end;
$$;

create function public.delete_private_nutrition_plan_meal(
  p_plan_id uuid, p_meal_id uuid, p_expected_revision integer
)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_nutrition_authoring();
  return private.delete_private_nutrition_plan_meal_unchecked(
    p_plan_id, p_meal_id, p_expected_revision
  );
end;
$$;

create function public.refresh_private_nutrition_plan_meal(
  p_plan_id uuid, p_meal_id uuid, p_expected_revision integer
)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_nutrition_authoring();
  return private.refresh_private_nutrition_plan_meal_unchecked(
    p_plan_id, p_meal_id, p_expected_revision
  );
end;
$$;

create function public.duplicate_private_nutrition_meal_plan(
  p_plan_id uuid, p_title text, p_is_template boolean default false
)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_nutrition_authoring();
  return private.duplicate_private_nutrition_meal_plan_unchecked(
    p_plan_id, p_title, p_is_template
  );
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
  public.duplicate_private_nutrition_meal_plan(uuid, text, boolean)
  from public, anon;
grant execute on function public.create_private_nutrition_meal_plan(text, integer, boolean),
  public.update_private_nutrition_meal_plan(uuid, integer, text, integer, boolean),
  public.set_private_nutrition_meal_day_type(uuid, integer, integer, text),
  public.add_private_nutrition_plan_meal(uuid, uuid, integer, integer, text, numeric),
  public.update_private_nutrition_plan_meal_portions(uuid, uuid, integer, numeric),
  public.move_private_nutrition_plan_meal(uuid, uuid, integer, integer, text, integer),
  public.delete_private_nutrition_plan_meal(uuid, uuid, integer),
  public.refresh_private_nutrition_plan_meal(uuid, uuid, integer),
  public.duplicate_private_nutrition_meal_plan(uuid, text, boolean)
  to authenticated;
