-- Scoped unpublished-account exception for private nutrition content authoring tests.
-- This does not approve a nutrition credential/capability and is not public discovery.

create table private.nutrition_test_authoring_grants (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  status text not null check (status in ('active', 'revoked')),
  granted_by uuid not null,
  grant_note text not null check (char_length(btrim(grant_note)) between 1 and 500),
  granted_at timestamptz not null default clock_timestamp(),
  revoked_by uuid,
  revoke_note text not null default '',
  revoked_at timestamptz,
  check (
    (status = 'active' and revoked_by is null and revoked_at is null and revoke_note = '')
    or (status = 'revoked' and revoked_by is not null and revoked_at is not null
        and char_length(btrim(revoke_note)) between 1 and 500)
  )
);

create table private.nutrition_test_authoring_events (
  id bigint generated always as identity primary key,
  target_user_id uuid not null,
  actor_id uuid not null,
  action text not null check (action in ('granted', 'revoked')),
  note text not null check (char_length(btrim(note)) between 1 and 500),
  created_at timestamptz not null default clock_timestamp()
);

-- Event actor/target IDs deliberately have no profile foreign keys: account deletion must
-- not block or erase the append-only access audit. The active grant itself cascades with its user.
alter table private.nutrition_test_authoring_grants enable row level security;
alter table private.nutrition_test_authoring_events enable row level security;
revoke all on private.nutrition_test_authoring_grants,
  private.nutrition_test_authoring_events from public, anon, authenticated, service_role;

create function private.guard_nutrition_test_authoring_event()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Nutrition test authoring events are append-only' using errcode = '42501';
end;
$$;
revoke all on function private.guard_nutrition_test_authoring_event()
  from public, anon, authenticated, service_role;
create trigger nutrition_test_authoring_events_append_only
before update or delete on private.nutrition_test_authoring_events
for each row execute function private.guard_nutrition_test_authoring_event();

create function private.has_nutrition_test_authoring_access()
returns boolean language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null and exists (
    select 1
    from private.nutrition_test_authoring_grants g
    join public.profiles p on p.id = g.user_id
    where g.user_id = (select auth.uid())
      and g.status = 'active'
      and p.role::text = 'coach'
      and p.public_page is false
      and not exists (
        select 1 from public.coach_profiles_public cp where cp.coach_id = p.id
      )
  );
$$;
revoke all on function private.has_nutrition_test_authoring_access()
  from public, anon, authenticated, service_role;

create function private.can_author_private_nutrition_content()
returns boolean language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null and (
    private.has_professional_capability((select auth.uid()), 'nutrition_education')
    or private.has_nutrition_test_authoring_access()
  );
$$;
revoke all on function private.can_author_private_nutrition_content()
  from public, anon, authenticated, service_role;
grant execute on function private.can_author_private_nutrition_content() to authenticated;

-- Operator-only functions require an explicit, current Admin actor and an audit note.
-- No authenticated, anonymous, or service-role execution is granted.
create function private.grant_nutrition_test_authoring(
  p_user_id uuid, p_actor_id uuid, p_note text
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare actor_role text; target_role text; target_public_page boolean;
begin
  if p_user_id is null or p_actor_id is null
     or char_length(btrim(coalesce(p_note, ''))) not between 1 and 500 then
    raise exception 'A target, current Admin actor, and grant note are required' using errcode = '22023';
  end if;

  select p.role::text into actor_role
  from public.profiles p where p.id = p_actor_id for share;
  if actor_role is distinct from 'admin' then
    raise exception 'Current Admin actor required' using errcode = '42501';
  end if;

  select p.role::text, p.public_page into target_role, target_public_page
  from public.profiles p where p.id = p_user_id for share;
  if target_role is distinct from 'coach' or target_public_page is distinct from false
     or exists (select 1 from public.coach_profiles_public cp where cp.coach_id = p_user_id) then
    raise exception 'Test authoring is limited to unpublished coach accounts' using errcode = '42501';
  end if;

  insert into private.nutrition_test_authoring_grants(
    user_id, status, granted_by, grant_note, granted_at,
    revoked_by, revoke_note, revoked_at
  ) values (
    p_user_id, 'active', p_actor_id, btrim(p_note), clock_timestamp(), null, '', null
  )
  on conflict (user_id) do update set
    status = 'active', granted_by = excluded.granted_by, grant_note = excluded.grant_note,
    granted_at = excluded.granted_at, revoked_by = null, revoke_note = '', revoked_at = null;

  insert into private.nutrition_test_authoring_events(target_user_id, actor_id, action, note)
    values (p_user_id, p_actor_id, 'granted', btrim(p_note));
  return true;
end;
$$;
revoke all on function private.grant_nutrition_test_authoring(uuid, uuid, text)
  from public, anon, authenticated, service_role;

create function private.revoke_nutrition_test_authoring(
  p_user_id uuid, p_actor_id uuid, p_note text
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare actor_role text; changed_count integer;
begin
  if p_user_id is null or p_actor_id is null
     or char_length(btrim(coalesce(p_note, ''))) not between 1 and 500 then
    raise exception 'A target, current Admin actor, and revocation note are required' using errcode = '22023';
  end if;

  select p.role::text into actor_role
  from public.profiles p where p.id = p_actor_id for share;
  if actor_role is distinct from 'admin' then
    raise exception 'Current Admin actor required' using errcode = '42501';
  end if;

  update private.nutrition_test_authoring_grants
  set status = 'revoked', revoked_by = p_actor_id,
      revoke_note = btrim(p_note), revoked_at = clock_timestamp()
  where user_id = p_user_id and status = 'active';
  get diagnostics changed_count = row_count;
  if changed_count = 0 then return false; end if;

  insert into private.nutrition_test_authoring_events(target_user_id, actor_id, action, note)
    values (p_user_id, p_actor_id, 'revoked', btrim(p_note));
  return true;
end;
$$;
revoke all on function private.revoke_nutrition_test_authoring(uuid, uuid, text)
  from public, anon, authenticated, service_role;

create or replace function public.can_author_private_nutrition_content()
returns boolean language sql stable security definer set search_path = '' as $$
  select private.can_author_private_nutrition_content();
$$;
revoke all on function public.can_author_private_nutrition_content() from public, anon;
grant execute on function public.can_author_private_nutrition_content() to authenticated;

drop policy "Approved nutrition professionals create their own foods" on public.nutrition_foods;
create policy "Nutrition authors create their own foods"
on public.nutrition_foods for insert to authenticated
with check (
  owner_id = (select auth.uid())
  and (select private.can_author_private_nutrition_content())
);

drop policy "Approved nutrition professionals update their own foods" on public.nutrition_foods;
create policy "Nutrition authors update their own foods"
on public.nutrition_foods for update to authenticated
using (
  owner_id = (select auth.uid())
  and (select private.can_author_private_nutrition_content())
)
with check (
  owner_id = (select auth.uid())
  and (select private.can_author_private_nutrition_content())
);

create or replace function public.save_private_nutrition_recipe(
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
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.can_author_private_nutrition_content() then
    raise exception 'Approved nutrition professional access required' using errcode = '42501';
  end if;
  return private.save_private_nutrition_recipe_unchecked(
    p_recipe_id, p_title, p_description, p_instructions, p_servings,
    p_prep_minutes, p_cook_minutes, p_dietary_tags, p_allergen_statement,
    p_ingredients, p_refresh_food_facts
  );
end;
$$;

create or replace function public.duplicate_private_nutrition_recipe(p_recipe_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.can_author_private_nutrition_content() then
    raise exception 'Approved nutrition professional access required' using errcode = '42501';
  end if;
  return private.duplicate_private_nutrition_recipe_unchecked(p_recipe_id);
end;
$$;

create or replace function public.refresh_private_nutrition_recipe_facts(p_recipe_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.can_author_private_nutrition_content() then
    raise exception 'Approved nutrition professional access required' using errcode = '42501';
  end if;
  return private.refresh_private_nutrition_recipe_facts_unchecked(p_recipe_id);
end;
$$;

create or replace function private.require_nutrition_authoring()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.can_author_private_nutrition_content() then
    raise exception 'Approved nutrition professional access required' using errcode = '42501';
  end if;
end;
$$;

