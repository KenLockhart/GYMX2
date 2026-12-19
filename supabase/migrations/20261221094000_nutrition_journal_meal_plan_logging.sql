begin;

-- Each completed plan meal points to the private journal entry created for it.
-- This is separate from the legacy Track tables and leaves plan snapshots untouched.
create table public.nutrition_plan_meal_completions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  source_kind text not null check (source_kind in ('assigned', 'personal')),
  source_id uuid not null,
  source_meal_id uuid,
  source_revision integer not null check (source_revision > 0),
  entry_date date not null,
  source_day_index integer not null check (source_day_index between 1 and 366),
  meal_slot text not null check (meal_slot in (
    'breakfast', 'lunch', 'dinner', 'snack', 'pre_workout', 'post_workout'
  )),
  meal_position integer not null check (meal_position between 1 and 1000),
  journal_day_id uuid not null,
  journal_entry_id uuid not null unique,
  created_at timestamptz not null default now(),
  constraint nutrition_plan_meal_completions_occurrence_key unique (
    owner_id, source_kind, source_id, source_revision, entry_date,
    source_day_index, meal_slot, meal_position
  ),
  constraint nutrition_plan_meal_completions_meal_identity check (
    (source_kind = 'assigned' and source_meal_id is null) or
    (source_kind = 'personal' and source_meal_id is not null)
  ),
  constraint nutrition_plan_meal_completions_journal_day_fk
    foreign key (journal_day_id, owner_id)
    references public.nutrition_journal_days(id, owner_id) on delete cascade,
  constraint nutrition_plan_meal_completions_journal_entry_fk
    foreign key (journal_entry_id)
    references public.nutrition_journal_entries(id) on delete cascade,
  constraint nutrition_plan_meal_completions_source_meal_fk
    foreign key (source_meal_id, owner_id)
    references public.nutrition_plan_meals(id, owner_id) on delete cascade
);

-- Personal plan revisions are optimistic write versions, not meal identities. Keep the same
-- planned meal completed across title-only saves while still allowing a replaced meal row to log.
create unique index nutrition_plan_meal_completions_personal_occurrence_key
  on public.nutrition_plan_meal_completions(owner_id, source_id, entry_date, source_meal_id)
  where source_kind = 'personal';

create index nutrition_plan_meal_completions_owner_date_idx
  on public.nutrition_plan_meal_completions(owner_id, entry_date, source_kind, source_id);

alter table public.nutrition_plan_meal_completions enable row level security;
create policy "Owners read their nutrition plan meal completions"
  on public.nutrition_plan_meal_completions for select to authenticated
  using (owner_id = (select auth.uid()));
revoke all on public.nutrition_plan_meal_completions from public, anon, authenticated;
grant select on public.nutrition_plan_meal_completions to authenticated;
grant all on public.nutrition_plan_meal_completions to service_role;

create function public.list_my_nutrition_plan_meal_completions(
  p_source_kind text,
  p_source_id uuid,
  p_source_revision integer default null
)
returns table(day_index integer, meal_slot text, meal_position integer)
language plpgsql stable security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  caller_role text;
  country_value text;
  current_source_revision integer;
begin
  if caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_source_kind is null or p_source_kind not in ('assigned', 'personal') or p_source_id is null then
    raise exception 'Invalid meal plan completion request' using errcode = '22023';
  end if;

  if p_source_kind = 'assigned' then
    select p.role::text into caller_role
      from public.profiles p where p.id = caller;
    select r.self_reported_country into country_value
      from public.nutrition_resource_preferences r where r.owner_id = caller;
    select v.source_revision into current_source_revision
      from public.nutrition_plan_assignments a
      join public.nutrition_plan_template_versions v on v.id = a.version_id
      where a.id = p_source_id and a.recipient_id = caller
        and v.review_status = 'approved' and v.recalled_at is null;
    if not found or country_value is distinct from 'US' or
       (caller_role = 'member' and not private.has_platform_tier(caller, 'regular')) or
       (p_source_revision is not null and p_source_revision <> current_source_revision) then
      return;
    end if;
  else
    if p_source_revision is null then return; end if;
    select p.revision into current_source_revision
      from public.nutrition_meal_plans p
      where p.id = p_source_id and p.owner_id = caller;
    if not found or current_source_revision <> p_source_revision then return; end if;
  end if;

  if p_source_kind = 'assigned' then
    return query
      select c.source_day_index, c.meal_slot, c.meal_position
      from public.nutrition_plan_meal_completions c
      where c.owner_id = caller and c.source_kind = 'assigned'
        and c.source_id = p_source_id and c.source_revision = current_source_revision
        and c.entry_date = private.current_nutrition_journal_day()
      order by c.source_day_index, c.meal_slot, c.meal_position;
  else
    return query
      select m.day_index, m.slot, m.position
      from public.nutrition_plan_meal_completions c
      join public.nutrition_plan_meals m
        on m.id = c.source_meal_id and m.owner_id = c.owner_id and m.plan_id = c.source_id
      where c.owner_id = caller and c.source_kind = 'personal'
        and c.source_id = p_source_id
        and c.entry_date = private.current_nutrition_journal_day()
      order by m.day_index, m.slot, m.position;
  end if;
end;
$$;

create function public.mark_my_nutrition_plan_meal_eaten(
  p_source_kind text,
  p_source_id uuid,
  p_source_meal_id uuid,
  p_source_revision integer,
  p_entry_date date,
  p_day_index integer,
  p_meal_slot text,
  p_meal_position integer
)
returns table(entry_id uuid, journal_day_id uuid, revision integer, created boolean)
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  caller_role text;
  country_value text;
  source_revision_value integer;
  snapshot_value jsonb;
  review_status_value text;
  recalled_at_value timestamptz;
  snapshot_day jsonb;
  meal_title text;
  journal_slot text;
  entry_date_value date;
  journal_day public.nutrition_journal_days%rowtype;
  existing_entry_id uuid;
  written_entry_id uuid;
  written_day_id uuid;
  written_revision integer;
begin
  if caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_source_kind is null or p_source_kind not in ('assigned', 'personal') or p_source_id is null or p_entry_date is null or
     (p_source_kind = 'assigned' and p_source_meal_id is not null) or
     (p_source_kind = 'personal' and p_source_meal_id is null) or
     p_day_index is null or p_day_index not between 1 and 366 or
     p_meal_slot is null or p_meal_slot not in (
       'breakfast', 'lunch', 'dinner', 'snack', 'pre_workout', 'post_workout'
     ) or p_meal_position is null or p_meal_position not between 1 and 1000 then
    raise exception 'Invalid meal plan completion request' using errcode = '22023';
  end if;
  if p_entry_date is distinct from private.current_nutrition_journal_day() then
    raise exception 'Journal changes are only allowed for today in Eastern Time' using errcode = '22023';
  end if;

  if p_source_kind = 'assigned' then
    select p.role::text, v.source_revision, v.snapshot, v.review_status, v.recalled_at
      into caller_role, source_revision_value, snapshot_value, review_status_value, recalled_at_value
      from public.nutrition_plan_assignments a
      join public.nutrition_plan_template_versions v on v.id = a.version_id
      join public.profiles p on p.id = caller
      where a.id = p_source_id and a.recipient_id = caller
      for share of a, v, p;
    if not found then
      raise exception 'Assigned meal plan not found' using errcode = 'P0002';
    end if;
    -- Re-read gates and country under the current transaction. Existing assignments
    -- remain readable when new assignments stop, but recalls and unavailable access block logging.
    if review_status_value <> 'approved' or recalled_at_value is not null or
       (caller_role = 'member' and not private.has_platform_tier(caller, 'regular')) then
      raise exception 'Assigned meal plan is unavailable' using errcode = '42501';
    end if;
    select r.self_reported_country into country_value
      from public.nutrition_resource_preferences r
      where r.owner_id = caller for share;
    if country_value is distinct from 'US' then
      raise exception 'Assigned meal plan is unavailable' using errcode = '42501';
    end if;
    if p_source_revision is not null and p_source_revision <> source_revision_value then
      raise exception 'Assigned meal plan changed' using errcode = '40001';
    end if;
    if jsonb_typeof(snapshot_value->'days') <> 'array' then
      raise exception 'Assigned meal plan is unavailable' using errcode = '42501';
    end if;
    select day_row.value into snapshot_day
      from jsonb_array_elements(snapshot_value->'days') as day_row(value)
      where day_row.value->>'day_index' = p_day_index::text;
    if not found or jsonb_typeof(snapshot_day->'meals') <> 'array' then
      raise exception 'Assigned meal not found' using errcode = 'P0002';
    end if;
    select nullif(btrim(meal_row.value->'recipe'->>'title'), '') into meal_title
      from jsonb_array_elements(snapshot_day->'meals') as meal_row(value)
      where meal_row.value->>'slot' = p_meal_slot
        and meal_row.value->>'position' = p_meal_position::text
      limit 1;
    if not found or meal_title is null or char_length(meal_title) not between 1 and 120 then
      raise exception 'Assigned meal not found' using errcode = 'P0002';
    end if;
  else
    if p_source_revision is null then
      raise exception 'A current plan revision is required' using errcode = '22023';
    end if;
    select p.revision into source_revision_value
      from public.nutrition_meal_plans p
      where p.id = p_source_id and p.owner_id = caller
      for share;
    if not found then
      raise exception 'Private meal plan not found' using errcode = 'P0002';
    end if;
    if source_revision_value <> p_source_revision then
      raise exception 'Private meal plan changed' using errcode = '40001';
    end if;
    select nullif(btrim(m.recipe_snapshot->>'title'), '') into meal_title
      from public.nutrition_plan_meals m
      where m.id = p_source_meal_id and m.plan_id = p_source_id and m.owner_id = caller
        and m.day_index = p_day_index and m.slot = p_meal_slot
        and m.position = p_meal_position
      for share;
    if not found or meal_title is null or char_length(meal_title) not between 1 and 120 then
      raise exception 'Private meal not found' using errcode = 'P0002';
    end if;
  end if;

  journal_slot := case p_meal_slot
    when 'pre_workout' then 'snack'
    when 'post_workout' then 'snack'
    else p_meal_slot
  end;
  entry_date_value := p_entry_date;
  insert into public.nutrition_journal_days(owner_id, entry_date)
    values (caller, entry_date_value)
    on conflict (owner_id, entry_date) do nothing;
  select * into journal_day
    from public.nutrition_journal_days d
    where d.owner_id = caller and d.entry_date = entry_date_value
    for update;
  if not found then
    raise exception 'Journal day not found' using errcode = 'P0002';
  end if;

  -- Serializing on the journal day makes retries and concurrent button submits share one entry.
  if p_source_kind = 'personal' then
    select c.journal_entry_id into existing_entry_id
      from public.nutrition_plan_meal_completions c
      where c.owner_id = caller and c.source_kind = 'personal'
        and c.source_id = p_source_id and c.source_meal_id = p_source_meal_id
        and c.entry_date = entry_date_value;
  else
    select c.journal_entry_id into existing_entry_id
      from public.nutrition_plan_meal_completions c
      where c.owner_id = caller and c.source_kind = 'assigned'
        and c.source_id = p_source_id and c.source_revision = source_revision_value
        and c.entry_date = entry_date_value and c.source_day_index = p_day_index
        and c.meal_slot = p_meal_slot and c.meal_position = p_meal_position;
  end if;
  if found then
    return query select existing_entry_id, journal_day.id, journal_day.revision, false;
    return;
  end if;

  -- The existing journal RPC validates today's date, enforces the entry cap, locks the day,
  -- writes an unknown-facts plain-language record, and advances its revision atomically.
  select journal_write.entry_id, journal_write.day_id, journal_write.revision
    into written_entry_id, written_day_id, written_revision
    from public.add_private_nutrition_journal_manual_entry(
      entry_date_value, journal_day.revision, meal_title, '', journal_slot, 1, 'serving',
      null, null, null, null, null, '{}'::jsonb, '', ''
    ) as journal_write;

  insert into public.nutrition_plan_meal_completions(
    owner_id, source_kind, source_id, source_meal_id, source_revision, entry_date,
    source_day_index, meal_slot, meal_position, journal_day_id, journal_entry_id
  ) values (
    caller, p_source_kind, p_source_id, p_source_meal_id, source_revision_value, entry_date_value,
    p_day_index, p_meal_slot, p_meal_position, written_day_id, written_entry_id
  );

  return query select written_entry_id, written_day_id, written_revision, true;
end;
$$;

revoke all on function public.list_my_nutrition_plan_meal_completions(text, uuid, integer)
  from public, anon;
grant execute on function public.list_my_nutrition_plan_meal_completions(text, uuid, integer)
  to authenticated;
revoke all on function public.mark_my_nutrition_plan_meal_eaten(text, uuid, uuid, integer, date, integer, text, integer)
  from public, anon;
grant execute on function public.mark_my_nutrition_plan_meal_eaten(text, uuid, uuid, integer, date, integer, text, integer)
  to authenticated;

commit;
