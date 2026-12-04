-- A separately audited test-only assignment lane for unpublished, uncredentialed demo coaches.
-- It does not change professional capabilities, private authoring scope, discovery, or health access.

begin;

alter table public.nutrition_plan_template_versions
  add column is_test_resource boolean not null default false;

create table private.nutrition_test_assignment_recipient_allowlist (
  author_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  status text not null check (status in ('active', 'revoked')),
  granted_by uuid not null,
  grant_note text not null check (char_length(btrim(grant_note)) between 1 and 500),
  granted_at timestamptz not null default clock_timestamp(),
  revoked_by uuid,
  revoke_note text not null default '',
  revoked_at timestamptz,
  primary key (author_id, recipient_id),
  check (
    (status = 'active' and revoked_by is null and revoked_at is null and revoke_note = '')
    or (status = 'revoked' and revoked_by is not null and revoked_at is not null
        and char_length(btrim(revoke_note)) between 1 and 500)
  )
);
create index nutrition_test_assignment_allowlist_active_idx
  on private.nutrition_test_assignment_recipient_allowlist(author_id, recipient_id)
  where status = 'active';

create table private.nutrition_test_assignment_recipient_events (
  id bigint generated always as identity primary key,
  author_id uuid not null,
  recipient_id uuid not null,
  actor_id uuid not null,
  action text not null check (action in ('granted', 'revoked')),
  note text not null check (char_length(btrim(note)) between 1 and 500),
  created_at timestamptz not null default clock_timestamp()
);
-- Event IDs are deliberately not foreign keys, so deleting either account cannot erase or block audit.

alter table private.nutrition_test_assignment_recipient_allowlist enable row level security;
alter table private.nutrition_test_assignment_recipient_events enable row level security;
revoke all on private.nutrition_test_assignment_recipient_allowlist,
  private.nutrition_test_assignment_recipient_events from public, anon, authenticated, service_role;
revoke all on sequence private.nutrition_test_assignment_recipient_events_id_seq
  from public, anon, authenticated, service_role;

create function private.guard_nutrition_test_assignment_event_append_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Nutrition test assignment events are append-only' using errcode = '42501';
end;
$$;
revoke all on function private.guard_nutrition_test_assignment_event_append_only()
  from public, anon, authenticated, service_role;
create trigger nutrition_test_assignment_events_append_only
before update or delete on private.nutrition_test_assignment_recipient_events
for each row execute function private.guard_nutrition_test_assignment_event_append_only();

create function private.nutrition_test_assignment_author_is_current(p_author_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    join private.nutrition_test_authoring_grants g on g.user_id = p.id and g.status = 'active'
    where p.id = p_author_id and p.role::text = 'coach' and p.public_page is false
      and not exists (select 1 from public.coach_profiles_public cp where cp.coach_id = p.id)
  );
$$;
revoke all on function private.nutrition_test_assignment_author_is_current(uuid)
  from public, anon, authenticated, service_role;

create function private.lock_nutrition_test_assignment_author(p_author_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare author_role text; author_public_page boolean;
begin
  select p.role::text, p.public_page into author_role, author_public_page
  from public.profiles p where p.id = p_author_id for share;
  if not found or author_role <> 'coach' or author_public_page is distinct from false
     or exists (select 1 from public.coach_profiles_public cp where cp.coach_id = p_author_id) then
    return false;
  end if;
  perform 1 from private.nutrition_test_authoring_grants g
    where g.user_id = p_author_id and g.status = 'active' for share;
  return found;
end;
$$;
revoke all on function private.lock_nutrition_test_assignment_author(uuid)
  from public, anon, authenticated, service_role;

create function private.nutrition_test_assignment_pair_is_current(
  p_author_id uuid, p_recipient_id uuid
)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.nutrition_test_assignment_author_is_current(p_author_id)
    and exists (
      select 1
      from private.nutrition_test_assignment_recipient_allowlist a
      join public.profiles m on m.id = a.recipient_id and m.role::text = 'member'
      join public.coach_members cm on cm.coach_id = a.author_id and cm.member_id = a.recipient_id
      join public.platform_test_entitlements e on e.member_id = a.recipient_id
        and e.tier in ('regular', 'premium') and e.revoked_at is null
      where a.author_id = p_author_id and a.recipient_id = p_recipient_id and a.status = 'active'
    );
$$;
revoke all on function private.nutrition_test_assignment_pair_is_current(uuid, uuid)
  from public, anon, authenticated, service_role;

create function private.lock_nutrition_test_author_has_eligible_recipient(p_author_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare candidate record;
begin
  -- Lock in the same profile -> entitlement -> pair -> link order as assignment writes.
  for candidate in
    select a.recipient_id from private.nutrition_test_assignment_recipient_allowlist a
    where a.author_id = p_author_id and a.status = 'active' order by a.recipient_id
  loop
    perform 1 from public.profiles m where m.id = candidate.recipient_id and m.role::text = 'member' for share;
    if not found then continue; end if;
    perform 1 from public.platform_test_entitlements e
      where e.member_id = candidate.recipient_id and e.tier in ('regular', 'premium')
        and e.revoked_at is null for share;
    if not found then continue; end if;
    perform 1 from private.nutrition_test_assignment_recipient_allowlist a
      where a.author_id = p_author_id and a.recipient_id = candidate.recipient_id
        and a.status = 'active' for share;
    if not found then continue; end if;
    perform 1 from public.coach_members cm
      where cm.coach_id = p_author_id and cm.member_id = candidate.recipient_id for share;
    if found and private.nutrition_test_assignment_pair_is_current(p_author_id, candidate.recipient_id) then
      return true;
    end if;
  end loop;
  return false;
end;
$$;
revoke all on function private.lock_nutrition_test_author_has_eligible_recipient(uuid)
  from public, anon, authenticated, service_role;

create function private.grant_nutrition_test_assignment_recipient(
  p_author_id uuid, p_recipient_id uuid, p_actor_id uuid, p_note text
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare actor_role text; author_role text; recipient_role text; wrote_row boolean := false;
begin
  if p_author_id is null or p_recipient_id is null or p_actor_id is null
     or char_length(btrim(coalesce(p_note, ''))) not between 1 and 500 then
    raise exception 'A coach, test member, current Admin actor, and audit note are required' using errcode = '22023';
  end if;
  select p.role::text into actor_role from public.profiles p where p.id = p_actor_id for share;
  if actor_role is distinct from 'admin' then
    raise exception 'Current Admin actor required' using errcode = '42501';
  end if;
  select p.role::text into author_role from public.profiles p
    where p.id = p_author_id and p.public_page is false
      and not exists (select 1 from public.coach_profiles_public cp where cp.coach_id = p.id)
    for share;
  if author_role is distinct from 'coach' then
    raise exception 'Test author must remain an unpublished coach' using errcode = '42501';
  end if;
  perform 1 from private.nutrition_test_authoring_grants g
    where g.user_id = p_author_id and g.status = 'active' for share;
  if not found then raise exception 'Active test authoring grant required' using errcode = '42501'; end if;
  select p.role::text into recipient_role from public.profiles p
    where p.id = p_recipient_id for share;
  if recipient_role is distinct from 'member' then
    raise exception 'Test recipient must remain a member' using errcode = '42501';
  end if;
  perform 1 from public.platform_test_entitlements e
    where e.member_id = p_recipient_id and e.tier in ('regular', 'premium')
      and e.revoked_at is null for share;
  if not found then raise exception 'An active platform test entitlement is required' using errcode = '42501'; end if;
  -- If the pair already exists, lock it before the member link; assignment uses the same order.
  perform 1 from private.nutrition_test_assignment_recipient_allowlist a
    where a.author_id = p_author_id and a.recipient_id = p_recipient_id for update;
  perform 1 from public.coach_members cm
    where cm.coach_id = p_author_id and cm.member_id = p_recipient_id for share;
  if not found then raise exception 'The exact coach/member link is required' using errcode = '42501'; end if;

  insert into private.nutrition_test_assignment_recipient_allowlist(
    author_id, recipient_id, status, granted_by, grant_note, granted_at,
    revoked_by, revoke_note, revoked_at
  ) values (
    p_author_id, p_recipient_id, 'active', p_actor_id, btrim(p_note), clock_timestamp(),
    null, '', null
  ) on conflict (author_id, recipient_id) do update set
    status = 'active', granted_by = excluded.granted_by, grant_note = excluded.grant_note,
    granted_at = excluded.granted_at, revoked_by = null, revoke_note = '', revoked_at = null
  where private.nutrition_test_assignment_recipient_allowlist.status = 'revoked'
  returning true into wrote_row;
  if coalesce(wrote_row, false) then
    insert into private.nutrition_test_assignment_recipient_events(
      author_id, recipient_id, actor_id, action, note
    ) values (p_author_id, p_recipient_id, p_actor_id, 'granted', btrim(p_note));
  end if;
  return true;
end;
$$;
revoke all on function private.grant_nutrition_test_assignment_recipient(uuid, uuid, uuid, text)
  from public, anon, authenticated, service_role;

create function private.revoke_nutrition_test_assignment_recipient(
  p_author_id uuid, p_recipient_id uuid, p_actor_id uuid, p_note text
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare actor_role text; changed_count integer;
begin
  if p_author_id is null or p_recipient_id is null or p_actor_id is null
     or char_length(btrim(coalesce(p_note, ''))) not between 1 and 500 then
    raise exception 'A coach, test member, current Admin actor, and revocation note are required' using errcode = '22023';
  end if;
  select p.role::text into actor_role from public.profiles p where p.id = p_actor_id for share;
  if actor_role is distinct from 'admin' then
    raise exception 'Current Admin actor required' using errcode = '42501';
  end if;
  -- Lock any surviving linked principals before the pair row; account deletion cascades the pair.
  perform 1 from public.profiles p where p.id = p_author_id for share;
  perform 1 from private.nutrition_test_authoring_grants g where g.user_id = p_author_id for share;
  perform 1 from public.profiles p where p.id = p_recipient_id for share;
  update private.nutrition_test_assignment_recipient_allowlist a
  set status = 'revoked', revoked_by = p_actor_id,
      revoke_note = btrim(p_note), revoked_at = clock_timestamp()
  where a.author_id = p_author_id and a.recipient_id = p_recipient_id and a.status = 'active';
  get diagnostics changed_count = row_count;
  if changed_count = 0 then return false; end if;
  insert into private.nutrition_test_assignment_recipient_events(
    author_id, recipient_id, actor_id, action, note
  ) values (p_author_id, p_recipient_id, p_actor_id, 'revoked', btrim(p_note));
  return true;
end;
$$;
revoke all on function private.revoke_nutrition_test_assignment_recipient(uuid, uuid, uuid, text)
  from public, anon, authenticated, service_role;

create function public.get_my_nutrition_template_authoring_access()
returns text language plpgsql stable security definer set search_path = '' as $$
declare caller uuid := (select auth.uid());
begin
  if caller is null then return 'none'; end if;
  if private.nutrition_template_author_is_current(caller) then return 'approved'; end if;
  if private.nutrition_test_assignment_author_is_current(caller) and exists (
    select 1 from private.nutrition_test_assignment_recipient_allowlist a
    join public.profiles m on m.id = a.recipient_id and m.role::text = 'member'
    join public.coach_members cm on cm.coach_id = a.author_id and cm.member_id = a.recipient_id
    join public.platform_test_entitlements e on e.member_id = a.recipient_id
      and e.tier in ('regular', 'premium') and e.revoked_at is null
    where a.author_id = caller and a.status = 'active'
  ) then return 'test_only'; end if;
  return 'none';
end;
$$;
revoke all on function public.get_my_nutrition_template_authoring_access() from public, anon;
grant execute on function public.get_my_nutrition_template_authoring_access() to authenticated;

create function public.list_nutrition_template_assignment_recipients(
  p_version_id uuid, p_offset integer default 0, p_limit integer default 100
)
returns table(id uuid, display_name text, total_count bigint)
language plpgsql stable security definer set search_path = '' as $$
declare caller uuid := (select auth.uid()); test_lane boolean;
begin
  if caller is null or p_version_id is null or p_offset < 0 or p_limit not between 1 and 100 then
    raise exception 'Invalid template recipient page' using errcode = '22023';
  end if;
  select v.is_test_resource into test_lane from public.nutrition_plan_template_versions v
  where v.id = p_version_id and v.author_id = caller and v.review_status = 'approved'
    and v.assignment_stopped_at is null and v.recalled_at is null;
  if not found then raise exception 'Available owned template version required' using errcode = '42501'; end if;
  if test_lane then
    if not private.nutrition_test_assignment_author_is_current(caller) then
      raise exception 'Current test authoring grant required' using errcode = '42501';
    end if;
    return query
    select m.id, m.display_name, count(*) over ()
    from private.nutrition_test_assignment_recipient_allowlist a
    join public.profiles m on m.id = a.recipient_id and m.role::text = 'member'
    join public.coach_members cm on cm.coach_id = a.author_id and cm.member_id = a.recipient_id
    join public.platform_test_entitlements e on e.member_id = a.recipient_id
      and e.tier in ('regular', 'premium') and e.revoked_at is null
    where a.author_id = caller and a.status = 'active'
    order by m.display_name, m.id offset p_offset limit p_limit;
  else
    if not private.nutrition_template_author_is_current(caller) then
      raise exception 'Current verified US nutrition education access required' using errcode = '42501';
    end if;
    return query
    select m.id, m.display_name, count(*) over ()
    from public.coach_members cm
    join public.profiles m on m.id = cm.member_id and m.role::text = 'member'
    where cm.coach_id = caller
    order by m.display_name, m.id offset p_offset limit p_limit;
  end if;
end;
$$;
revoke all on function public.list_nutrition_template_assignment_recipients(uuid, integer, integer)
  from public, anon;
grant execute on function public.list_nutrition_template_assignment_recipients(uuid, integer, integer)
  to authenticated;

create function private.guard_nutrition_template_test_lane_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.is_test_resource is distinct from old.is_test_resource then
    raise exception 'Nutrition template lane is immutable' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_nutrition_template_test_lane_immutable()
  from public, anon, authenticated, service_role;
create trigger nutrition_plan_template_test_lane_immutable
before update on public.nutrition_plan_template_versions
for each row execute function private.guard_nutrition_template_test_lane_immutable();

create function private.create_nutrition_template_version(
  p_plan_id uuid, p_expected_revision integer
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  plan_row public.nutrition_meal_plans%rowtype;
  version_key uuid;
  test_lane boolean := false;
  day_row record;
  meal_row record;
  ingredient_row record;
  days_json jsonb := '[]'::jsonb;
  meals_json jsonb;
  ingredients_json jsonb;
  snapshot_json jsonb;
  submitter_label_value text;
  recipient_attribution text;
  day_count integer;
  meal_count integer;
  ingredient_count integer;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if private.lock_nutrition_template_author(caller) then
    test_lane := false;
  elsif private.lock_nutrition_test_assignment_author(caller)
     and private.lock_nutrition_test_author_has_eligible_recipient(caller) then
    test_lane := true;
  else
    raise exception 'Current verified nutrition access or scoped test-author access required' using errcode = '42501';
  end if;

  select nullif(left(btrim(p.display_name), 80), '') into submitter_label_value
    from public.profiles p where p.id = caller;
  if test_lane then
    recipient_attribution := 'GYMX2 test account';
  else
    select nullif(left(btrim(p.display_name), 80), '') into recipient_attribution
      from public.profiles p where p.id = caller and exists (
        select 1 from public.coach_profiles_public cp where cp.coach_id = p.id
      );
  end if;

  select * into plan_row from public.nutrition_meal_plans
    where id = p_plan_id and owner_id = caller for update;
  if not found or not plan_row.is_template then
    raise exception 'Choose one of your own saved templates' using errcode = '42501';
  end if;
  if p_expected_revision is null or p_expected_revision <> plan_row.revision then
    raise exception 'Meal plan changed; reload and submit the current revision' using errcode = '40001';
  end if;

  select count(*) into day_count from public.nutrition_meal_plan_days
    where plan_id = plan_row.id and owner_id = caller;
  select count(*) into meal_count from public.nutrition_plan_meals
    where plan_id = plan_row.id and owner_id = caller;
  select count(*) into ingredient_count
    from public.nutrition_plan_meals m
    join public.nutrition_plan_meal_ingredients i on i.meal_id = m.id and i.owner_id = caller
    where m.plan_id = plan_row.id and m.owner_id = caller;
  if day_count <> plan_row.duration_days or day_count > 366
     or meal_count > 1000 or ingredient_count > 10000 then
    raise exception 'Template is incomplete or exceeds the reviewed content limits' using errcode = '54000';
  end if;

  for day_row in
    select d.day_index, d.day_type from public.nutrition_meal_plan_days d
    where d.plan_id = plan_row.id and d.owner_id = caller order by d.day_index
  loop
    meals_json := '[]'::jsonb;
    for meal_row in
      select m.id, m.slot, m.position, m.portions, m.recipe_snapshot
      from public.nutrition_plan_meals m
      where m.plan_id = plan_row.id and m.owner_id = caller and m.day_index = day_row.day_index
      order by case m.slot when 'breakfast' then 1 when 'lunch' then 2 when 'dinner' then 3
        when 'snack' then 4 when 'pre_workout' then 5 else 6 end, m.position, m.id
    loop
      ingredients_json := '[]'::jsonb;
      for ingredient_row in
        select i.amount, i.amount_unit, i.food_name_snapshot, i.food_brand_snapshot, i.food_facts_snapshot
        from public.nutrition_plan_meal_ingredients i
        where i.meal_id = meal_row.id and i.owner_id = caller
        order by i.food_name_snapshot, i.food_brand_snapshot, i.amount_unit, i.amount
      loop
        if private.nutrition_template_has_external_payment_request(ingredient_row.food_name_snapshot)
           or private.nutrition_template_has_external_payment_request(ingredient_row.food_brand_snapshot)
           or private.nutrition_template_has_external_payment_request(coalesce(ingredient_row.food_facts_snapshot->>'allergen_statement', '')) then
          raise exception 'Remove off-platform payment or contact requests before review' using errcode = '22023';
        end if;
        ingredients_json := ingredients_json || jsonb_build_array(jsonb_build_object(
          'amount', ingredient_row.amount, 'amount_unit', ingredient_row.amount_unit,
          'food_name', ingredient_row.food_name_snapshot, 'food_brand', ingredient_row.food_brand_snapshot,
          'facts', ingredient_row.food_facts_snapshot
        ));
      end loop;
      if private.nutrition_template_has_external_payment_request(coalesce(meal_row.recipe_snapshot->>'title', ''))
         or private.nutrition_template_has_external_payment_request(coalesce(meal_row.recipe_snapshot->>'description', ''))
         or private.nutrition_template_has_external_payment_request(coalesce(meal_row.recipe_snapshot->>'instructions', ''))
         or private.nutrition_template_has_external_payment_request(coalesce(meal_row.recipe_snapshot->>'allergen_statement', '')) then
        raise exception 'Remove off-platform payment or contact requests before review' using errcode = '22023';
      end if;
      meals_json := meals_json || jsonb_build_array(jsonb_build_object(
        'slot', meal_row.slot, 'position', meal_row.position, 'portions', meal_row.portions,
        'recipe', jsonb_build_object(
          'title', meal_row.recipe_snapshot->>'title',
          'description', coalesce(meal_row.recipe_snapshot->>'description', ''),
          'instructions', coalesce(meal_row.recipe_snapshot->>'instructions', ''),
          'servings', (meal_row.recipe_snapshot->>'servings')::integer,
          'prep_minutes', nullif(meal_row.recipe_snapshot->>'prep_minutes', '')::integer,
          'cook_minutes', nullif(meal_row.recipe_snapshot->>'cook_minutes', '')::integer,
          'dietary_tags', coalesce(meal_row.recipe_snapshot->'dietary_tags', '[]'::jsonb),
          'allergen_statement', coalesce(meal_row.recipe_snapshot->>'allergen_statement', '')
        ), 'ingredients', ingredients_json
      ));
    end loop;
    days_json := days_json || jsonb_build_array(jsonb_build_object(
      'day_index', day_row.day_index, 'day_type', day_row.day_type, 'meals', meals_json
    ));
  end loop;
  if private.nutrition_template_has_external_payment_request(plan_row.title) then
    raise exception 'Remove off-platform payment or contact requests before review' using errcode = '22023';
  end if;
  snapshot_json := jsonb_build_object('title', plan_row.title,
    'duration_days', plan_row.duration_days, 'days', days_json);
  if octet_length(convert_to(snapshot_json::text, 'UTF8')) > 1048576 then
    raise exception 'Template snapshot exceeds the 1 MiB review limit' using errcode = '54000';
  end if;

  insert into public.nutrition_plan_template_versions(
    source_plan_id, author_id, source_revision, title, duration_days,
    author_attribution, submitter_label, snapshot, is_test_resource
  ) values (
    plan_row.id, caller, plan_row.revision, plan_row.title, plan_row.duration_days,
    case when test_lane then 'GYMX2 test account'
      else coalesce(recipient_attribution, 'Your nutrition professional') end,
    coalesce(submitter_label_value, 'Nutrition educator'), snapshot_json, test_lane
  ) on conflict (source_plan_id, source_revision) do nothing
  returning id into version_key;
  if version_key is null then
    select v.id into version_key from public.nutrition_plan_template_versions v
      where v.source_plan_id = plan_row.id and v.source_revision = plan_row.revision
        and v.author_id = caller;
    if version_key is null then
      raise exception 'This plan revision has already been submitted' using errcode = '23505';
    end if;
    return version_key;
  end if;
  insert into public.nutrition_plan_template_review_events(version_id, actor_id, action)
    values (version_key, caller, 'submitted');
  return version_key;
end;
$$;
revoke all on function private.create_nutrition_template_version(uuid, integer)
  from public, anon, authenticated, service_role;

create or replace function public.submit_nutrition_plan_template_for_review(
  p_plan_id uuid, p_expected_revision integer
)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  return private.create_nutrition_template_version(p_plan_id, p_expected_revision);
end;
$$;

drop function public.assign_nutrition_plan_template(uuid, uuid[], uuid);
create function public.assign_nutrition_plan_template(
  p_version_id uuid, p_recipient_ids uuid[], p_request_id uuid
)
returns table(
  assignment_id uuid, recipient_id uuid, assigned_at timestamptz,
  created boolean, is_test_resource boolean
)
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  version_row public.nutrition_plan_template_versions%rowtype;
  canonical_ids uuid[];
  existing_request public.nutrition_plan_assignment_requests%rowtype;
  distinct_count integer;
  profile_count integer;
  entitlement_count integer;
  allowlist_count integer;
  link_count integer;
  member_id uuid;
  assignment_key uuid;
  was_created boolean;
  test_lane boolean;
begin
  if caller is null or p_version_id is null or p_request_id is null
     or p_recipient_ids is null or cardinality(p_recipient_ids) not between 1 and 100
     or array_position(p_recipient_ids, null) is not null then
    raise exception 'Choose between 1 and 100 linked members' using errcode = '22023';
  end if;
  select count(distinct recipients.recipient_id),
    array_agg(distinct recipients.recipient_id order by recipients.recipient_id)
    into distinct_count, canonical_ids
    from unnest(p_recipient_ids) as recipients(recipient_id);
  if distinct_count <> cardinality(p_recipient_ids) then
    raise exception 'Choose each linked member only once' using errcode = '22023';
  end if;

  -- A committed exact retry returns only existing receipts and never creates missing rows.
  select * into existing_request from public.nutrition_plan_assignment_requests r
    where r.author_id = caller and r.request_id = p_request_id for update;
  if found then
    if existing_request.version_id is distinct from p_version_id
       or existing_request.recipient_ids is distinct from canonical_ids then
      raise exception 'Assignment request key was already used for different recipients or content' using errcode = '23505';
    end if;
    return query select a.id, a.recipient_id, a.assigned_at, false, v.is_test_resource
      from public.nutrition_plan_assignments a
      join public.nutrition_plan_template_versions v on v.id = a.version_id
      where a.version_id = p_version_id and a.recipient_id = any(canonical_ids)
      order by a.recipient_id;
    return;
  end if;

  -- Determine the immutable lane before locking the author. The version row is locked and rechecked below.
  select v.is_test_resource into test_lane from public.nutrition_plan_template_versions v
    where v.id = p_version_id and v.author_id = caller;
  if not found then raise exception 'Owned template version not found' using errcode = '42501'; end if;
  if test_lane then
    if not private.lock_nutrition_test_assignment_author(caller) then
      raise exception 'Current unpublished test authoring access required' using errcode = '42501';
    end if;
  elsif not private.lock_nutrition_template_author(caller) then
    raise exception 'Current verified US nutrition education access required' using errcode = '42501';
  end if;

  select * into version_row from public.nutrition_plan_template_versions v
    where v.id = p_version_id and v.author_id = caller for update;
  if not found or version_row.is_test_resource is distinct from test_lane
     or version_row.review_status <> 'approved'
     or version_row.assignment_stopped_at is not null or version_row.recalled_at is not null then
    raise exception 'This approved version is not currently available to assign' using errcode = '42501';
  end if;

  -- All recipients are validated before any request or assignment row is written.
  perform p.id from public.profiles p where p.id = any(canonical_ids)
    order by p.id for share;
  get diagnostics profile_count = row_count;
  if profile_count <> cardinality(canonical_ids) or exists (
    select 1 from public.profiles p where p.id = any(canonical_ids) and p.role::text <> 'member'
  ) then
    raise exception 'Every recipient must be a current linked member account' using errcode = '42501';
  end if;

  if test_lane then
    perform e.member_id from public.platform_test_entitlements e
      where e.member_id = any(canonical_ids) and e.tier in ('regular', 'premium')
        and e.revoked_at is null order by e.member_id for share;
    get diagnostics entitlement_count = row_count;
    if entitlement_count <> cardinality(canonical_ids) then
      raise exception 'Every test recipient must have an active platform test entitlement' using errcode = '42501';
    end if;
    perform a.recipient_id from private.nutrition_test_assignment_recipient_allowlist a
      where a.author_id = caller and a.recipient_id = any(canonical_ids) and a.status = 'active'
      order by a.recipient_id for share;
    get diagnostics allowlist_count = row_count;
    if allowlist_count <> cardinality(canonical_ids) then
      raise exception 'Every test recipient must be on your exact approved test pair' using errcode = '42501';
    end if;
  end if;

  perform cm.member_id from public.coach_members cm
    where cm.coach_id = caller and cm.member_id = any(canonical_ids)
    order by cm.member_id for share;
  get diagnostics link_count = row_count;
  if link_count <> cardinality(canonical_ids) then
    raise exception 'Every recipient must remain linked to you' using errcode = '42501';
  end if;

  -- Recheck the full current eligibility tuple after taking the locks above.
  if test_lane and exists (
    select 1 from unnest(canonical_ids) as ids(recipient_id)
    where not private.nutrition_test_assignment_pair_is_current(caller, ids.recipient_id)
  ) then
    raise exception 'A test recipient is no longer eligible' using errcode = '42501';
  end if;

  insert into public.nutrition_plan_assignment_requests(author_id, request_id, version_id, recipient_ids)
    values (caller, p_request_id, p_version_id, canonical_ids)
    on conflict (author_id, request_id) do nothing;
  select * into existing_request from public.nutrition_plan_assignment_requests r
    where r.author_id = caller and r.request_id = p_request_id for update;
  if existing_request.version_id is distinct from p_version_id
     or existing_request.recipient_ids is distinct from canonical_ids then
    raise exception 'Assignment request key was already used for different recipients or content' using errcode = '23505';
  end if;

  foreach member_id in array canonical_ids loop
    assignment_key := null;
    insert into public.nutrition_plan_assignments(version_id, recipient_id, assigned_by, request_id)
      values (p_version_id, member_id, caller, p_request_id)
      on conflict on constraint nutrition_plan_assignments_version_recipient_key
      do nothing returning id into assignment_key;
    was_created := assignment_key is not null;
    if assignment_key is null then
      select a.id into assignment_key from public.nutrition_plan_assignments a
        where a.version_id = p_version_id and a.recipient_id = member_id;
    end if;
    return query select a.id, a.recipient_id, a.assigned_at, was_created, version_row.is_test_resource
      from public.nutrition_plan_assignments a where a.id = assignment_key;
  end loop;
end;
$$;

drop function public.list_nutrition_plan_template_versions(uuid, integer, integer);
create function public.list_nutrition_plan_template_versions(
  p_plan_id uuid, p_offset integer default 0, p_limit integer default 50
)
returns table(
  version_id uuid, source_revision integer, title text, review_status text,
  assignment_stopped boolean, recalled boolean, submitted_at timestamptz,
  review_note text, is_test_resource boolean, assignment_count bigint, total_count bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare caller uuid := (select auth.uid());
begin
  if caller is null or p_offset < 0 or p_limit not between 1 and 100 then
    raise exception 'Invalid template status request' using errcode = '22023';
  end if;
  return query
  select v.id, v.source_revision, v.title, v.review_status,
    v.assignment_stopped_at is not null, v.recalled_at is not null,
    v.submitted_at, v.review_note, v.is_test_resource,
    (select count(*) from public.nutrition_plan_assignments a where a.version_id = v.id),
    count(*) over ()
  from public.nutrition_plan_template_versions v
  where v.source_plan_id = p_plan_id and v.author_id = caller
  order by v.source_revision desc, v.id offset p_offset limit p_limit;
end;
$$;

drop function public.list_my_nutrition_template_assignment_status(integer, integer);
create function public.list_my_nutrition_template_assignment_status(
  p_offset integer default 0, p_limit integer default 50
)
returns table(
  version_id uuid, source_revision integer, title text, review_status text,
  assignment_stopped boolean, recalled boolean, submitted_at timestamptz,
  review_note text, is_test_resource boolean, assignment_count bigint, total_count bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare caller uuid := (select auth.uid());
begin
  if caller is null or p_offset < 0 or p_limit not between 1 and 100 then
    raise exception 'Invalid template status request' using errcode = '22023';
  end if;
  return query
  select v.id, v.source_revision, v.title, v.review_status,
    v.assignment_stopped_at is not null, v.recalled_at is not null,
    v.submitted_at, v.review_note, v.is_test_resource,
    (select count(*) from public.nutrition_plan_assignments a where a.version_id = v.id),
    count(*) over ()
  from public.nutrition_plan_template_versions v where v.author_id = caller
  order by v.submitted_at desc, v.id offset p_offset limit p_limit;
end;
$$;

drop function public.list_admin_nutrition_plan_template_reviews(text, integer, integer);
create function public.list_admin_nutrition_plan_template_reviews(
  p_status text default 'submitted', p_offset integer default 0, p_limit integer default 50
)
returns table(
  version_id uuid, title text, duration_days integer, author_attribution text,
  review_status text, submitted_at timestamptz, review_note text,
  assignment_stopped boolean, recalled boolean, is_test_resource boolean, total_count bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare caller uuid := (select auth.uid());
begin
  if caller is null or not private.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_status not in ('submitted', 'approved', 'rejected') or p_offset < 0 or p_limit not between 1 and 50 then
    raise exception 'Invalid review queue request' using errcode = '22023';
  end if;
  return query
  select v.id, v.title, v.duration_days, v.submitter_label, v.review_status,
    v.submitted_at, v.review_note, v.assignment_stopped_at is not null,
    v.recalled_at is not null, v.is_test_resource, count(*) over ()
  from public.nutrition_plan_template_versions v where v.review_status = p_status
  order by v.submitted_at, v.id offset p_offset limit p_limit;
end;
$$;

drop function public.read_my_nutrition_template_version(uuid);
create function public.read_my_nutrition_template_version(p_version_id uuid)
returns table(
  version_id uuid, title text, duration_days integer, snapshot jsonb,
  review_status text, submitted_at timestamptz, review_note text,
  assignment_stopped boolean, recalled boolean, is_test_resource boolean, can_assign boolean
)
language plpgsql stable security definer set search_path = '' as $$
declare caller uuid := (select auth.uid());
begin
  if caller is null or p_version_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  return query select v.id, v.title, v.duration_days, v.snapshot, v.review_status,
    v.submitted_at, v.review_note, v.assignment_stopped_at is not null,
    v.recalled_at is not null, v.is_test_resource,
    case when v.review_status = 'approved' and v.assignment_stopped_at is null and v.recalled_at is null
      then case when v.is_test_resource
        then private.nutrition_test_assignment_author_is_current(caller) and exists (
          select 1 from private.nutrition_test_assignment_recipient_allowlist a
          where a.author_id = caller and a.status = 'active'
            and private.nutrition_test_assignment_pair_is_current(caller, a.recipient_id)
        )
        else private.nutrition_template_author_is_current(caller)
      end
      else false
    end
  from public.nutrition_plan_template_versions v
  where v.id = p_version_id and v.author_id = caller;
end;
$$;

drop function public.read_admin_nutrition_plan_template_version(uuid);
create function public.read_admin_nutrition_plan_template_version(p_version_id uuid)
returns table(
  version_id uuid, title text, duration_days integer, author_attribution text, snapshot jsonb,
  review_status text, submitted_at timestamptz, review_note text,
  assignment_stopped boolean, recalled boolean, is_test_resource boolean
)
language plpgsql stable security definer set search_path = '' as $$
declare caller uuid := (select auth.uid());
begin
  if caller is null or not private.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  return query select v.id, v.title, v.duration_days, v.submitter_label, v.snapshot, v.review_status,
    v.submitted_at, v.review_note, v.assignment_stopped_at is not null,
    v.recalled_at is not null, v.is_test_resource
  from public.nutrition_plan_template_versions v
  where v.id = p_version_id and v.review_status in ('submitted', 'approved', 'rejected');
end;
$$;

drop function public.list_my_nutrition_plan_assignments(integer, integer);
create function public.list_my_nutrition_plan_assignments(
  p_offset integer default 0, p_limit integer default 50
)
returns table(
  assignment_id uuid, title text, duration_days integer, author_attribution text,
  assigned_at timestamptz, recalled boolean, is_test_resource boolean, total_count bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare caller uuid := (select auth.uid()); caller_role text;
begin
  if caller is null or p_offset < 0 or p_limit not between 1 and 100 then
    raise exception 'Invalid assigned plan request' using errcode = '22023';
  end if;
  select p.role::text into caller_role from public.profiles p where p.id = caller;
  if caller_role is null then raise exception 'Account not available' using errcode = '42501'; end if;
  if caller_role = 'member' and not private.has_platform_tier(caller, 'regular') then
    raise exception 'Current platform membership required' using errcode = '42501';
  end if;
  return query
  select a.id, v.title, v.duration_days,
    case when v.is_test_resource then 'GYMX2 test account' else v.author_attribution end,
    a.assigned_at, v.recalled_at is not null, v.is_test_resource, count(*) over ()
  from public.nutrition_plan_assignments a
  join public.nutrition_plan_template_versions v on v.id = a.version_id
  where a.recipient_id = caller
  order by a.assigned_at desc, a.id offset p_offset limit p_limit;
end;
$$;

drop function public.read_my_nutrition_plan_assignment(uuid);
create function public.read_my_nutrition_plan_assignment(p_assignment_id uuid)
returns table(
  assignment_id uuid, title text, duration_days integer, author_attribution text,
  assigned_at timestamptz, recalled boolean, is_test_resource boolean,
  country_state text, access_state text, snapshot jsonb
)
language plpgsql stable security definer set search_path = '' as $$
declare caller uuid := (select auth.uid()); caller_role text; country_value text;
begin
  if caller is null or p_assignment_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select p.role::text into caller_role from public.profiles p where p.id = caller;
  if caller_role is null then raise exception 'Account not available' using errcode = '42501'; end if;
  select r.self_reported_country into country_value
    from public.nutrition_resource_preferences r where r.owner_id = caller;
  return query
  select a.id, v.title, v.duration_days,
    case when v.is_test_resource then 'GYMX2 test account' else v.author_attribution end,
    a.assigned_at, v.recalled_at is not null, v.is_test_resource,
    coalesce(country_value, 'not_set'),
    case
      when caller_role = 'member' and not private.has_platform_tier(caller, 'regular') then 'membership_required'
      when v.recalled_at is not null then 'recalled'
      when country_value is null then 'country_required'
      when country_value <> 'US' then 'country_unavailable'
      else 'available'
    end,
    case when v.recalled_at is null and country_value = 'US'
      and (caller_role <> 'member' or private.has_platform_tier(caller, 'regular'))
      then v.snapshot else null end
  from public.nutrition_plan_assignments a
  join public.nutrition_plan_template_versions v on v.id = a.version_id
  where a.id = p_assignment_id and a.recipient_id = caller;
end;
$$;

create or replace function public.list_my_nutrition_resource_export(
  p_section text, p_offset integer default 0, p_limit integer default 100
)
returns table(row_data jsonb, total_count bigint)
language plpgsql stable security definer set search_path = '' as $$
declare caller uuid := (select auth.uid());
begin
  if caller is null or p_offset < 0 or p_limit not between 1 and 100 then
    raise exception 'Invalid nutrition export request' using errcode = '22023';
  end if;
  if p_section = 'country' then
    return query select jsonb_build_object('self_reported_country', r.self_reported_country,
      'updated_at', r.updated_at), 1::bigint
      from public.nutrition_resource_preferences r where r.owner_id = caller;
  elsif p_section = 'received_assignments' then
    return query
      select jsonb_build_object('title', v.title, 'duration_days', v.duration_days,
        'author_attribution', case when v.is_test_resource then 'GYMX2 test account' else v.author_attribution end,
        'assigned_at', a.assigned_at, 'recalled', v.recalled_at is not null,
        'is_test_resource', v.is_test_resource), count(*) over ()
      from public.nutrition_plan_assignments a
      join public.nutrition_plan_template_versions v on v.id = a.version_id
      where a.recipient_id = caller
      order by a.assigned_at, a.id offset p_offset limit p_limit;
  elsif p_section = 'submitted_templates' then
    return query
      select jsonb_build_object('title', v.title, 'source_revision', v.source_revision,
        'review_status', v.review_status, 'assignment_stopped', v.assignment_stopped_at is not null,
        'recalled', v.recalled_at is not null, 'is_test_resource', v.is_test_resource,
        'submitted_at', v.submitted_at, 'review_note', v.review_note,
        'assignment_count', (select count(*) from public.nutrition_plan_assignments a where a.version_id = v.id)),
        count(*) over ()
      from public.nutrition_plan_template_versions v where v.author_id = caller
      order by v.submitted_at, v.id offset p_offset limit p_limit;
  else
    raise exception 'Unknown nutrition export section' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.assign_nutrition_plan_template(uuid, uuid[], uuid),
  public.list_nutrition_plan_template_versions(uuid, integer, integer),
  public.list_my_nutrition_template_assignment_status(integer, integer),
  public.list_admin_nutrition_plan_template_reviews(text, integer, integer),
  public.read_my_nutrition_template_version(uuid),
  public.read_admin_nutrition_plan_template_version(uuid),
  public.list_my_nutrition_plan_assignments(integer, integer),
  public.read_my_nutrition_plan_assignment(uuid),
  public.list_my_nutrition_resource_export(text, integer, integer)
  from public, anon;
grant execute on function public.assign_nutrition_plan_template(uuid, uuid[], uuid),
  public.list_nutrition_plan_template_versions(uuid, integer, integer),
  public.list_my_nutrition_template_assignment_status(integer, integer),
  public.list_admin_nutrition_plan_template_reviews(text, integer, integer),
  public.read_my_nutrition_template_version(uuid),
  public.read_admin_nutrition_plan_template_version(uuid),
  public.list_my_nutrition_plan_assignments(integer, integer),
  public.read_my_nutrition_plan_assignment(uuid),
  public.list_my_nutrition_resource_export(text, integer, integer)
  to authenticated;

commit;


