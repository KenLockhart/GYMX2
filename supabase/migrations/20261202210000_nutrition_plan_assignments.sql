-- General educational meal plans are reviewed as immutable sanitized snapshots.
-- Recipients read shared versions directly; no editable plan rows or health data are shared.

create table public.nutrition_plan_template_versions (
  id uuid primary key default gen_random_uuid(),
  source_plan_id uuid not null,
  author_id uuid references public.profiles(id) on delete set null,
  source_revision integer not null check (source_revision > 0),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  duration_days integer not null check (duration_days between 1 and 366),
  author_attribution text not null default 'GYMX2 nutrition educator',
  submitter_label text not null default 'Nutrition educator',
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  review_status text not null default 'submitted'
    check (review_status in ('submitted', 'approved', 'rejected')),
  assignment_stopped_at timestamptz,
  assignment_stopped_by uuid references public.profiles(id) on delete set null,
  recalled_at timestamptz,
  recalled_by uuid references public.profiles(id) on delete set null,
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  review_note text not null default '',
  unique (source_plan_id, source_revision),
  check (recalled_at is null or review_status = 'approved'),
  check (recalled_at is null or assignment_stopped_at is not null)
);
create index nutrition_plan_template_versions_author_idx
  on public.nutrition_plan_template_versions(author_id, submitted_at desc, id);
create index nutrition_plan_template_versions_review_idx
  on public.nutrition_plan_template_versions(review_status, submitted_at, id);

create table public.nutrition_plan_template_review_events (
  id bigint generated always as identity primary key,
  version_id uuid not null references public.nutrition_plan_template_versions(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null check (action in (
    'submitted', 'approved', 'rejected', 'assignments_stopped',
    'recalled'
  )),
  note text not null default '' check (char_length(note) <= 1000),
  created_at timestamptz not null default now()
);
create index nutrition_plan_template_review_events_version_idx
  on public.nutrition_plan_template_review_events(version_id, created_at, id);

create table public.nutrition_plan_assignment_requests (
  author_id uuid not null references public.profiles(id) on delete cascade,
  request_id uuid not null,
  version_id uuid not null references public.nutrition_plan_template_versions(id) on delete cascade,
  recipient_ids uuid[] not null check (cardinality(recipient_ids) between 1 and 100),
  created_at timestamptz not null default now(),
  primary key (author_id, request_id)
);

create table public.nutrition_plan_assignments (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.nutrition_plan_template_versions(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  assigned_by uuid references public.profiles(id) on delete set null,
  request_id uuid not null,
  assigned_at timestamptz not null default now(),
  constraint nutrition_plan_assignments_version_recipient_key unique (version_id, recipient_id)
);
create index nutrition_plan_assignments_recipient_idx
  on public.nutrition_plan_assignments(recipient_id, assigned_at desc, id);
create index nutrition_plan_assignments_version_idx
  on public.nutrition_plan_assignments(version_id, assigned_at, id);

create table public.nutrition_resource_preferences (
  owner_id uuid primary key references public.profiles(id) on delete cascade,
  self_reported_country text not null check (self_reported_country in ('US', 'other', 'unknown')),
  updated_at timestamptz not null default now()
);

alter table public.nutrition_plan_template_versions enable row level security;
alter table public.nutrition_plan_template_review_events enable row level security;
alter table public.nutrition_plan_assignment_requests enable row level security;
alter table public.nutrition_plan_assignments enable row level security;
alter table public.nutrition_resource_preferences enable row level security;
revoke all on public.nutrition_plan_template_versions,
  public.nutrition_plan_template_review_events, public.nutrition_plan_assignment_requests,
  public.nutrition_plan_assignments, public.nutrition_resource_preferences
  from public, anon, authenticated;
grant all on public.nutrition_plan_template_versions,
  public.nutrition_plan_template_review_events, public.nutrition_plan_assignment_requests,
  public.nutrition_plan_assignments, public.nutrition_resource_preferences to service_role;
revoke all on sequence public.nutrition_plan_template_review_events_id_seq from public, anon, authenticated;
grant usage, select on sequence public.nutrition_plan_template_review_events_id_seq to service_role;

-- Account-deletion compatibility for the existing credential-deletion trigger. Ordinary
-- credential removal keeps its immediate capability-revocation and audit behavior. During an
-- auth account cascade, profiles may already be absent while their credential child rows are
-- deleted; only in that case remove the obsolete capability row bound to the credential so the
-- existing composite ON DELETE RESTRICT FK does not abort profile deletion. These rows would be
-- deleted by the same profile cascade, and reviewed nutrition snapshots remain independent.
create or replace function private.credential_deleted()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles p where p.id = old.coach_id) then
    delete from public.coach_professional_capabilities c
    where c.coach_id = old.coach_id and c.credential_id = old.id;
    return old;
  end if;

  with invalidated as (
    update public.coach_professional_capabilities
    set status = 'revoked', credential_id = null, credential_revision = null,
        reviewed_by = null, reviewed_at = null,
        review_note = 'Bound credential deleted; capability review is required.',
        updated_at = now()
    where credential_id = old.id and coach_id = old.coach_id and status = 'approved'
    returning id
  )
  insert into public.coach_professional_capability_events (
    capability_id, actor_id, action, note
  )
  select id, (select auth.uid()), 'revoked',
    'Bound credential deleted; capability review is required.'
  from invalidated;
  return old;
end;
$$;
revoke all on function private.credential_deleted() from public, anon, authenticated;

create function private.nutrition_template_has_external_payment_request(p_text text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_text, '') ~* '(paypal[.]me|venmo[.]com|cash[.]app|zelle[.]com|patreon[.]com|ko-fi[.]com|buymeacoffee[.]com|checkout[.]stripe[.]com|buy[.]stripe[.]com)'
    or coalesce(p_text, '') ~* '(^|[^[:alnum:]_])(pay|send|transfer|collect)([[:space:]]+(me|money|payments?))*[[:space:]]+(outside|directly|off[- ]platform|via)($|[^[:alnum:]_])'
    or coalesce(p_text, '') ~* '(^|[^[:alnum:]_])(venmo|cash[[:space:]]*app|paypal|zelle)[[:space:]]*[:@]';
$$;
revoke all on function private.nutrition_template_has_external_payment_request(text)
  from public, anon, authenticated, service_role;

create function private.nutrition_template_author_is_current(p_author_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    join public.coach_professional_capabilities c on c.coach_id = p.id
      and c.capability = 'nutrition_education' and c.status = 'approved'
    join public.coach_credentials cr on cr.id = c.credential_id and cr.coach_id = c.coach_id
      and cr.authorization_revision = c.credential_revision
      and cr.professional_classification = c.classification
      and cr.jurisdiction_country = c.jurisdiction_country
      and cr.jurisdiction_region = c.jurisdiction_region
      and cr.status = 'verified' and (cr.expires_on is null or cr.expires_on >= current_date)
      and cr.jurisdiction_country = 'US'
    where p.id = p_author_id and p.role::text = 'coach'
      and c.jurisdiction_country = 'US'
      and private.is_us_state_code(c.jurisdiction_region)
  );
$$;
revoke all on function private.nutrition_template_author_is_current(uuid)
  from public, anon, authenticated, service_role;

-- Lock order: profile first (role changes/account deletion), then credential (credential
-- edits/deletion), then the exact approved capability row (capability revalidation).
create function private.lock_nutrition_template_author(p_author_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  author_role text;
  capability_key uuid;
  credential_key uuid;
begin
  select p.role::text into author_role
  from public.profiles p where p.id = p_author_id for share;
  if not found or author_role <> 'coach' then return false; end if;

  select c.id, c.credential_id into capability_key, credential_key
  from public.coach_professional_capabilities c
  join public.coach_credentials cr on cr.id = c.credential_id and cr.coach_id = c.coach_id
  where c.coach_id = p_author_id and c.capability = 'nutrition_education' and c.status = 'approved'
    and c.credential_revision = cr.authorization_revision
    and cr.status = 'verified' and (cr.expires_on is null or cr.expires_on >= current_date)
    and cr.jurisdiction_country = 'US' and private.is_us_state_code(cr.jurisdiction_region)
    and c.jurisdiction_country = cr.jurisdiction_country
    and c.jurisdiction_region = cr.jurisdiction_region
  order by cr.id, c.id limit 1;
  if not found or credential_key is null then return false; end if;

  perform 1 from public.coach_credentials cr
  where cr.id = credential_key and cr.coach_id = p_author_id for share;
  if not found then return false; end if;

  perform 1 from public.coach_professional_capabilities c
  where c.id = capability_key and c.coach_id = p_author_id
    and c.capability = 'nutrition_education' and c.status = 'approved'
    and c.credential_id = credential_key for share;
  if not found then return false; end if;

  return private.nutrition_template_author_is_current(p_author_id);
end;
$$;
revoke all on function private.lock_nutrition_template_author(uuid)
  from public, anon, authenticated, service_role;

create function private.guard_nutrition_template_version_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.source_plan_id is distinct from old.source_plan_id
     or (new.author_id is distinct from old.author_id
       and not (old.author_id is not null and new.author_id is null))
     or new.source_revision is distinct from old.source_revision
     or new.title is distinct from old.title
     or new.duration_days is distinct from old.duration_days
     or new.author_attribution is distinct from old.author_attribution
     or new.submitter_label is distinct from old.submitter_label
     or new.snapshot is distinct from old.snapshot
     or new.submitted_at is distinct from old.submitted_at then
    raise exception 'Submitted nutrition plan snapshots are immutable' using errcode = '42501';
  end if;
  if old.recalled_at is not null and new.recalled_at is distinct from old.recalled_at then
    raise exception 'A recalled nutrition plan version cannot be restored' using errcode = '42501';
  end if;
  if old.review_status in ('approved', 'rejected') and new.review_status is distinct from old.review_status then
    raise exception 'A reviewed nutrition plan version cannot be re-reviewed' using errcode = '42501';
  end if;
  if old.review_status is distinct from new.review_status
     and old.review_status = 'submitted' and new.review_status not in ('approved', 'rejected') then
    raise exception 'Invalid nutrition plan review transition' using errcode = '42501';
  end if;
  if old.review_status is distinct from new.review_status and new.reviewed_at is null then
    raise exception 'A review decision must include its recorded time' using errcode = '22023';
  end if;
  if old.assignment_stopped_at is not null and new.assignment_stopped_at is null then
    raise exception 'Stopped nutrition plan assignments cannot be resumed for this version' using errcode = '42501';
  end if;
  if old.recalled_at is null and new.recalled_at is not null
     and (new.assignment_stopped_at is null or new.recalled_by is null) then
    raise exception 'Safety recall must stop new assignments' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_nutrition_template_version_immutable()
  from public, anon, authenticated, service_role;
create trigger nutrition_plan_template_versions_immutable
before update on public.nutrition_plan_template_versions
for each row execute function private.guard_nutrition_template_version_immutable();

create function private.guard_nutrition_template_review_event_append_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE'
     and old.actor_id is not null and new.actor_id is null
     and new.id = old.id and new.version_id = old.version_id
     and new.action = old.action and new.note = old.note
     and new.created_at = old.created_at then
    return new;
  end if;
  raise exception 'Nutrition plan review events are append-only' using errcode = '42501';
end;
$$;
revoke all on function private.guard_nutrition_template_review_event_append_only()
  from public, anon, authenticated, service_role;
create trigger nutrition_plan_template_review_events_append_only
before update or delete on public.nutrition_plan_template_review_events
for each row execute function private.guard_nutrition_template_review_event_append_only();

create function public.submit_nutrition_plan_template_for_review(
  p_plan_id uuid, p_expected_revision integer
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  plan_row public.nutrition_meal_plans%rowtype;
  version_key uuid;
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

  if not private.lock_nutrition_template_author(caller) then
    raise exception 'Current verified US nutrition education access required' using errcode = '42501';
  end if;
  select nullif(left(btrim(p.display_name), 80), '') into submitter_label_value
    from public.profiles p where p.id = caller;
  select nullif(left(btrim(p.display_name), 80), '') into recipient_attribution
    from public.profiles p
    where p.id = caller and exists (
      select 1 from public.coach_profiles_public cp where cp.coach_id = p.id
    );

  -- All author mutations lock this parent row too, so this snapshot cannot mix revisions.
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
          'amount', ingredient_row.amount,
          'amount_unit', ingredient_row.amount_unit,
          'food_name', ingredient_row.food_name_snapshot,
          'food_brand', ingredient_row.food_brand_snapshot,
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
        'slot', meal_row.slot,
        'position', meal_row.position,
        'portions', meal_row.portions,
        'recipe', jsonb_build_object(
          'title', meal_row.recipe_snapshot->>'title',
          'description', coalesce(meal_row.recipe_snapshot->>'description', ''),
          'instructions', coalesce(meal_row.recipe_snapshot->>'instructions', ''),
          'servings', (meal_row.recipe_snapshot->>'servings')::integer,
          'prep_minutes', nullif(meal_row.recipe_snapshot->>'prep_minutes', '')::integer,
          'cook_minutes', nullif(meal_row.recipe_snapshot->>'cook_minutes', '')::integer,
          'dietary_tags', coalesce(meal_row.recipe_snapshot->'dietary_tags', '[]'::jsonb),
          'allergen_statement', coalesce(meal_row.recipe_snapshot->>'allergen_statement', '')
        ),
        'ingredients', ingredients_json
      ));
    end loop;
    days_json := days_json || jsonb_build_array(jsonb_build_object(
      'day_index', day_row.day_index,
      'day_type', day_row.day_type,
      'meals', meals_json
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
    author_attribution, submitter_label, snapshot
  ) values (
    plan_row.id, caller, plan_row.revision, plan_row.title, plan_row.duration_days,
    coalesce(recipient_attribution, 'Your nutrition professional'),
    coalesce(submitter_label_value, 'Nutrition educator'), snapshot_json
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

create function public.list_nutrition_plan_template_versions(
  p_plan_id uuid, p_offset integer default 0, p_limit integer default 50
)
returns table(
  version_id uuid, source_revision integer, title text, review_status text,
  assignment_stopped boolean, recalled boolean, submitted_at timestamptz,
  review_note text, assignment_count bigint, total_count bigint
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
    v.submitted_at, v.review_note,
    (select count(*) from public.nutrition_plan_assignments a where a.version_id = v.id),
    count(*) over ()
  from public.nutrition_plan_template_versions v
  where v.source_plan_id = p_plan_id and v.author_id = caller
  order by v.source_revision desc, v.id offset p_offset limit p_limit;
end;
$$;

create function public.list_linked_member_identities_for_assignment(
  p_offset integer default 0, p_limit integer default 100
)
returns table(id uuid, display_name text, total_count bigint)
language plpgsql stable security definer set search_path = '' as $$
declare caller uuid := (select auth.uid());
begin
  if caller is null or p_offset < 0 or p_limit not between 1 and 100 then
    raise exception 'Invalid linked member page' using errcode = '22023';
  end if;
  if not private.nutrition_template_author_is_current(caller)
     and not private.has_professional_capability(caller, 'fitness_training') then
    raise exception 'Current linked member access required' using errcode = '42501';
  end if;
  return query
  select p.id, p.display_name, count(*) over ()
  from public.coach_members cm
  join public.profiles p on p.id = cm.member_id and p.role::text = 'member'
  where cm.coach_id = caller
  order by p.display_name, p.id offset p_offset limit p_limit;
end;
$$;

create function public.review_nutrition_plan_template_version(
  p_version_id uuid, p_approve boolean,
  p_general_education_confirmed boolean, p_note text
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare caller uuid := (select auth.uid()); version_row public.nutrition_plan_template_versions%rowtype;
begin
  if caller is null then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  perform 1 from public.profiles p where p.id = caller and p.role::text = 'admin' for share;
  if not found then raise exception 'Admin access required' using errcode = '42501'; end if;
  if p_approve is null or (p_approve and p_general_education_confirmed is distinct from true)
     or char_length(coalesce(p_note, '')) > 1000
     or (not p_approve and char_length(btrim(coalesce(p_note, ''))) = 0) then
    raise exception 'Confirm general-education scope and provide any required review note' using errcode = '22023';
  end if;
  select * into version_row from public.nutrition_plan_template_versions
    where id = p_version_id for update;
  if not found or version_row.review_status <> 'submitted' then
    raise exception 'This template version is no longer awaiting review' using errcode = 'P0001';
  end if;
  if p_approve and version_row.author_id = caller then
    raise exception 'Authors cannot approve their own template version' using errcode = '42501';
  end if;
  update public.nutrition_plan_template_versions set
    review_status = case when p_approve then 'approved' else 'rejected' end,
    reviewed_at = clock_timestamp(), review_note = btrim(coalesce(p_note, ''))
  where id = p_version_id;
  insert into public.nutrition_plan_template_review_events(version_id, actor_id, action, note)
    values (p_version_id, caller, case when p_approve then 'approved' else 'rejected' end,
      left(btrim(coalesce(p_note, '')), 1000));
  return true;
end;
$$;

create function public.stop_nutrition_plan_template_assignments(
  p_version_id uuid
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  caller_role text;
  version_row public.nutrition_plan_template_versions%rowtype;
begin
  if caller is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select p.role::text into caller_role from public.profiles p where p.id = caller for share;
  if not found then raise exception 'Account not available' using errcode = '42501'; end if;
  select * into version_row from public.nutrition_plan_template_versions
    where id = p_version_id for update;
  if not found or version_row.review_status <> 'approved' or version_row.recalled_at is not null then
    raise exception 'Approved template version not found' using errcode = 'P0002';
  end if;
  if version_row.author_id is distinct from caller and caller_role <> 'admin' then
    raise exception 'Approved template version not found' using errcode = 'P0002';
  end if;
  if version_row.assignment_stopped_at is null then
    update public.nutrition_plan_template_versions set
      assignment_stopped_at = clock_timestamp(), assignment_stopped_by = caller
    where id = p_version_id;
    insert into public.nutrition_plan_template_review_events(version_id, actor_id, action)
      values (p_version_id, caller, 'assignments_stopped');
  end if;
  return true;
end;
$$;

create function public.recall_nutrition_plan_template_version(
  p_version_id uuid, p_reason text
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare caller uuid := (select auth.uid()); version_row public.nutrition_plan_template_versions%rowtype;
begin
  if caller is null then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  perform 1 from public.profiles p where p.id = caller and p.role::text = 'admin' for share;
  if not found then raise exception 'Admin access required' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 1 and 1000 then
    raise exception 'A safety recall reason is required' using errcode = '22023';
  end if;
  select * into version_row from public.nutrition_plan_template_versions
    where id = p_version_id for update;
  if not found or version_row.review_status <> 'approved' or version_row.recalled_at is not null then
    raise exception 'Approved template version not found or already recalled' using errcode = 'P0002';
  end if;
  update public.nutrition_plan_template_versions set
    assignment_stopped_at = coalesce(assignment_stopped_at, clock_timestamp()),
    assignment_stopped_by = coalesce(assignment_stopped_by, caller),
    recalled_at = clock_timestamp(), recalled_by = caller,
    review_note = left(btrim(p_reason), 1000)
  where id = p_version_id;
  insert into public.nutrition_plan_template_review_events(version_id, actor_id, action, note)
    values (p_version_id, caller, 'recalled', left(btrim(p_reason), 1000));
  return true;
end;
$$;

create function private.remove_deleted_recipient_from_assignment_requests()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.nutrition_plan_assignment_requests r
    where old.id = any(r.recipient_ids);
  return old;
end;
$$;
revoke all on function private.remove_deleted_recipient_from_assignment_requests()
  from public, anon, authenticated, service_role;
create trigger nutrition_assignment_request_cleanup_profile_delete
before delete on public.profiles
for each row execute function private.remove_deleted_recipient_from_assignment_requests();

create function public.assign_nutrition_plan_template(
  p_version_id uuid, p_recipient_ids uuid[], p_request_id uuid
)
returns table(assignment_id uuid, recipient_id uuid, assigned_at timestamptz, created boolean)
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  version_row public.nutrition_plan_template_versions%rowtype;
  canonical_ids uuid[];
  existing_request public.nutrition_plan_assignment_requests%rowtype;
  distinct_count integer;
  profile_count integer;
  link_count integer;
  member_id uuid;
  assignment_key uuid;
  was_created boolean;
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

  -- A committed retry is safe even if a link or credential changed afterward: it performs no
  -- new assignment, and the key can only replay the exact original canonical payload.
  select * into existing_request from public.nutrition_plan_assignment_requests r
    where r.author_id = caller and r.request_id = p_request_id for update;
  if found then
    if existing_request.version_id is distinct from p_version_id
       or existing_request.recipient_ids is distinct from canonical_ids then
      raise exception 'Assignment request key was already used for different recipients or content' using errcode = '23505';
    end if;
    return query select a.id, a.recipient_id, a.assigned_at, false
      from public.nutrition_plan_assignments a
      where a.version_id = p_version_id and a.recipient_id = any(canonical_ids)
      order by a.recipient_id;
    return;
  end if;

  -- Lock order: author profile, credential, capability, version, recipient profiles, then links.
  if not private.lock_nutrition_template_author(caller) then
    raise exception 'Current verified US nutrition education access required' using errcode = '42501';
  end if;

  select * into version_row from public.nutrition_plan_template_versions v
    where v.id = p_version_id and v.author_id = caller for update;
  if not found or version_row.review_status <> 'approved'
     or version_row.assignment_stopped_at is not null or version_row.recalled_at is not null then
    raise exception 'This approved version is not currently available to assign' using errcode = '42501';
  end if;

  perform p.id from public.profiles p where p.id = any(canonical_ids)
    order by p.id for share;
  get diagnostics profile_count = row_count;
  if profile_count <> cardinality(canonical_ids) or exists (
    select 1 from public.profiles p where p.id = any(canonical_ids) and p.role::text <> 'member'
  ) then
    raise exception 'Every recipient must be a current linked member account' using errcode = '42501';
  end if;
  perform cm.member_id from public.coach_members cm
    where cm.coach_id = caller and cm.member_id = any(canonical_ids)
    order by cm.member_id for share;
  get diagnostics link_count = row_count;
  if link_count <> cardinality(canonical_ids) then
    raise exception 'Every recipient must remain linked to you' using errcode = '42501';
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
    return query select a.id, a.recipient_id, a.assigned_at, was_created
      from public.nutrition_plan_assignments a where a.id = assignment_key;
  end loop;
end;
$$;

create function public.list_my_nutrition_plan_assignments(
  p_offset integer default 0, p_limit integer default 50
)
returns table(
  assignment_id uuid, title text, duration_days integer, author_attribution text,
  assigned_at timestamptz, recalled boolean, total_count bigint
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
  select a.id, v.title, v.duration_days, v.author_attribution, a.assigned_at,
    v.recalled_at is not null, count(*) over ()
  from public.nutrition_plan_assignments a
  join public.nutrition_plan_template_versions v on v.id = a.version_id
  where a.recipient_id = caller
  order by a.assigned_at desc, a.id offset p_offset limit p_limit;
end;
$$;

create function public.read_my_nutrition_plan_assignment(p_assignment_id uuid)
returns table(
  assignment_id uuid, title text, duration_days integer, author_attribution text,
  assigned_at timestamptz, recalled boolean, country_state text,
  access_state text, snapshot jsonb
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
  select a.id, v.title, v.duration_days, v.author_attribution, a.assigned_at,
    v.recalled_at is not null, coalesce(country_value, 'not_set'),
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

create function public.get_my_nutrition_resource_country()
returns text language plpgsql stable security definer set search_path = '' as $$
declare caller uuid := (select auth.uid()); country_value text;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select r.self_reported_country into country_value
    from public.nutrition_resource_preferences r where r.owner_id = caller;
  return country_value;
end;
$$;

create function public.set_my_nutrition_resource_country(p_country text)
returns text language plpgsql security definer set search_path = '' as $$
declare caller uuid := (select auth.uid()); saved_country text;
begin
  if caller is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_country is null or p_country not in ('US', 'other', 'unknown') then
    raise exception 'Choose a supported country response' using errcode = '22023';
  end if;
  insert into public.nutrition_resource_preferences(owner_id, self_reported_country)
    values (caller, p_country)
    on conflict (owner_id) do update set
      self_reported_country = excluded.self_reported_country,
      updated_at = clock_timestamp()
    returning self_reported_country into saved_country;
  return saved_country;
end;
$$;

create function public.list_my_nutrition_template_assignment_status(
  p_offset integer default 0, p_limit integer default 50
)
returns table(
  version_id uuid, source_revision integer, title text, review_status text,
  assignment_stopped boolean, recalled boolean, submitted_at timestamptz,
  review_note text, assignment_count bigint, total_count bigint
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
    v.submitted_at, v.review_note,
    (select count(*) from public.nutrition_plan_assignments a where a.version_id = v.id),
    count(*) over ()
  from public.nutrition_plan_template_versions v where v.author_id = caller
  order by v.submitted_at desc, v.id offset p_offset limit p_limit;
end;
$$;

create function public.list_admin_nutrition_plan_template_reviews(
  p_status text default 'submitted', p_offset integer default 0, p_limit integer default 50
)
returns table(
  version_id uuid, title text, duration_days integer, author_attribution text,
  review_status text, submitted_at timestamptz, review_note text,
  assignment_stopped boolean, recalled boolean, total_count bigint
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
    v.recalled_at is not null, count(*) over ()
  from public.nutrition_plan_template_versions v where v.review_status = p_status
  order by v.submitted_at, v.id offset p_offset limit p_limit;
end;
$$;

create function public.read_my_nutrition_template_version(p_version_id uuid)
returns table(
  version_id uuid, title text, duration_days integer, snapshot jsonb,
  review_status text, submitted_at timestamptz, review_note text,
  assignment_stopped boolean, recalled boolean
)
language plpgsql stable security definer set search_path = '' as $$
declare caller uuid := (select auth.uid());
begin
  if caller is null or p_version_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  return query select v.id, v.title, v.duration_days, v.snapshot, v.review_status,
    v.submitted_at, v.review_note, v.assignment_stopped_at is not null, v.recalled_at is not null
  from public.nutrition_plan_template_versions v
  where v.id = p_version_id and v.author_id = caller;
end;
$$;

create function public.read_admin_nutrition_plan_template_version(p_version_id uuid)
returns table(
  version_id uuid, title text, duration_days integer, author_attribution text, snapshot jsonb,
  review_status text, submitted_at timestamptz, review_note text,
  assignment_stopped boolean, recalled boolean
)
language plpgsql stable security definer set search_path = '' as $$
declare caller uuid := (select auth.uid());
begin
  if caller is null or not private.is_admin() then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  return query select v.id, v.title, v.duration_days, v.submitter_label, v.snapshot, v.review_status,
    v.submitted_at, v.review_note, v.assignment_stopped_at is not null, v.recalled_at is not null
  from public.nutrition_plan_template_versions v
  where v.id = p_version_id and v.review_status in ('submitted', 'approved', 'rejected');
end;
$$;

create function public.list_my_nutrition_resource_export(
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
        'author_attribution', v.author_attribution, 'assigned_at', a.assigned_at,
        'recalled', v.recalled_at is not null), count(*) over ()
      from public.nutrition_plan_assignments a
      join public.nutrition_plan_template_versions v on v.id = a.version_id
      where a.recipient_id = caller
      order by a.assigned_at, a.id offset p_offset limit p_limit;
  elsif p_section = 'submitted_templates' then
    return query
      select jsonb_build_object('title', v.title, 'source_revision', v.source_revision,
        'review_status', v.review_status, 'assignment_stopped', v.assignment_stopped_at is not null,
        'recalled', v.recalled_at is not null, 'submitted_at', v.submitted_at,
        'review_note', v.review_note,
        'assignment_count', (select count(*) from public.nutrition_plan_assignments a where a.version_id = v.id)),
        count(*) over ()
      from public.nutrition_plan_template_versions v where v.author_id = caller
      order by v.submitted_at, v.id offset p_offset limit p_limit;
  else
    raise exception 'Unknown nutrition export section' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.submit_nutrition_plan_template_for_review(uuid, integer),
  public.list_nutrition_plan_template_versions(uuid, integer, integer),
  public.list_linked_member_identities_for_assignment(integer, integer),
  public.review_nutrition_plan_template_version(uuid, boolean, boolean, text),
  public.stop_nutrition_plan_template_assignments(uuid),
  public.recall_nutrition_plan_template_version(uuid, text),
  public.assign_nutrition_plan_template(uuid, uuid[], uuid),
  public.list_my_nutrition_plan_assignments(integer, integer),
  public.read_my_nutrition_plan_assignment(uuid),
  public.get_my_nutrition_resource_country(),
  public.set_my_nutrition_resource_country(text),
  public.list_my_nutrition_template_assignment_status(integer, integer),
  public.list_admin_nutrition_plan_template_reviews(text, integer, integer),
  public.read_my_nutrition_template_version(uuid),
  public.read_admin_nutrition_plan_template_version(uuid),
  public.list_my_nutrition_resource_export(text, integer, integer)
  from public, anon;
grant execute on function public.submit_nutrition_plan_template_for_review(uuid, integer),
  public.list_nutrition_plan_template_versions(uuid, integer, integer),
  public.list_linked_member_identities_for_assignment(integer, integer),
  public.review_nutrition_plan_template_version(uuid, boolean, boolean, text),
  public.stop_nutrition_plan_template_assignments(uuid),
  public.recall_nutrition_plan_template_version(uuid, text),
  public.assign_nutrition_plan_template(uuid, uuid[], uuid),
  public.list_my_nutrition_plan_assignments(integer, integer),
  public.read_my_nutrition_plan_assignment(uuid),
  public.get_my_nutrition_resource_country(),
  public.set_my_nutrition_resource_country(text),
  public.list_my_nutrition_template_assignment_status(integer, integer),
  public.list_admin_nutrition_plan_template_reviews(text, integer, integer),
  public.read_my_nutrition_template_version(uuid),
  public.read_admin_nutrition_plan_template_version(uuid),
  public.list_my_nutrition_resource_export(text, integer, integer)
  to authenticated;
