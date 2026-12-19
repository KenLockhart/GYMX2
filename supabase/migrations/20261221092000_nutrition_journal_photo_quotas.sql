begin;

create table public.nutrition_journal_photo_quota_settings (
  singleton boolean primary key default true check (singleton),
  basic_weekly_limit integer not null default 3 check (basic_weekly_limit between 0 and 1000),
  premium_daily_limit integer not null default 10 check (premium_daily_limit between 0 and 1000),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);

insert into public.nutrition_journal_photo_quota_settings(singleton)
values (true);

create table public.nutrition_journal_photo_analysis_reservations (
  account_id uuid not null references public.profiles(id) on delete cascade,
  request_id uuid not null,
  tier text not null check (tier in ('basic', 'premium')),
  period_kind text not null check (period_kind in ('week', 'day')),
  period_start date not null,
  status text not null check (status in ('reserved', 'processing', 'charged', 'released')),
  admin_override boolean not null default false,
  reserved_until timestamptz,
  provider_started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (account_id, request_id),
  check ((status = 'reserved') = (reserved_until is not null)),
  check ((status in ('processing', 'charged')) = (provider_started_at is not null)),
  check ((status in ('charged', 'released')) = (finished_at is not null))
);
create index nutrition_journal_photo_reservations_period_idx
  on public.nutrition_journal_photo_analysis_reservations
    (account_id, period_kind, period_start, status, admin_override);

alter table public.nutrition_journal_photo_quota_settings enable row level security;
alter table public.nutrition_journal_photo_analysis_reservations enable row level security;
revoke all on public.nutrition_journal_photo_quota_settings,
  public.nutrition_journal_photo_analysis_reservations from public, anon, authenticated, service_role;
grant select, update on public.nutrition_journal_photo_quota_settings to service_role;
grant select, insert, update on public.nutrition_journal_photo_analysis_reservations to service_role;

create function public.reserve_nutrition_journal_photo_analysis(
  p_account_id uuid,
  p_request_id uuid,
  p_tier text,
  p_admin_override boolean default false
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_local_day date;
  v_period_kind text;
  v_period_start date;
  v_limit integer;
  v_used integer;
  v_existing public.nutrition_journal_photo_analysis_reservations%rowtype;
  v_has_existing boolean;
begin
  if p_account_id is null or p_request_id is null or p_tier is null or
    p_tier not in ('basic', 'premium') or p_admin_override is null then
    raise exception 'Invalid photo quota reservation' using errcode = '22023';
  end if;

  -- Serialize every reservation and retry for this account, including retries across period boundaries.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('nutrition-journal-photo:' || p_account_id::text, 0)
  );

  select profile.role::text into v_role
  from public.profiles as profile
  where profile.id = p_account_id;
  if not found then
    raise exception 'Account not found' using errcode = '42501';
  end if;
  if p_admin_override and v_role <> 'admin' then
    raise exception 'Administrator override required' using errcode = '42501';
  end if;
  if not p_admin_override and v_role <> 'member' then
    raise exception 'Active member account required' using errcode = '42501';
  end if;

  v_local_day := (now() at time zone 'America/New_York')::date;
  if p_tier = 'basic' then
    v_period_kind := 'week';
    v_period_start := pg_catalog.date_trunc('week', v_local_day::timestamp)::date;
  else
    v_period_kind := 'day';
    v_period_start := v_local_day;
  end if;

  select case p_tier
    when 'basic' then settings.basic_weekly_limit
    else settings.premium_daily_limit
  end
  into v_limit
  from public.nutrition_journal_photo_quota_settings as settings
  where settings.singleton = true;
  if v_limit is null then
    raise exception 'Photo quota settings are missing' using errcode = '55000';
  end if;

  select * into v_existing
  from public.nutrition_journal_photo_analysis_reservations as reservation
  where reservation.account_id = p_account_id and reservation.request_id = p_request_id
  for update;
  v_has_existing := found;
  if v_has_existing then
    if v_existing.status in ('processing', 'charged') then
      return jsonb_build_object('status', 'already_submitted', 'limit', null, 'remaining', null);
    end if;
    if v_existing.status = 'reserved' and v_existing.reserved_until > now() then
      return jsonb_build_object('status', 'in_progress', 'limit', null, 'remaining', null);
    end if;
  end if;

  v_used := 0;
  if not p_admin_override then
    select count(*)::integer into v_used
    from public.nutrition_journal_photo_analysis_reservations as reservation
    where reservation.account_id = p_account_id
      and reservation.period_kind = v_period_kind
      and reservation.period_start = v_period_start
      and reservation.request_id <> p_request_id
      and not reservation.admin_override
      and (
        reservation.status in ('processing', 'charged') or
        (reservation.status = 'reserved' and reservation.reserved_until > now())
      );
    if v_used >= v_limit then
      return jsonb_build_object('status', 'limited', 'limit', v_limit, 'remaining', 0);
    end if;
  end if;

  if v_has_existing then
    update public.nutrition_journal_photo_analysis_reservations
    set tier = p_tier,
        period_kind = v_period_kind,
        period_start = v_period_start,
        status = 'reserved',
        admin_override = p_admin_override,
        reserved_until = now() + interval '2 minutes',
        provider_started_at = null,
        finished_at = null,
        updated_at = now()
    where account_id = p_account_id and request_id = p_request_id;
  else
    insert into public.nutrition_journal_photo_analysis_reservations(
      account_id, request_id, tier, period_kind, period_start, status, admin_override, reserved_until
    ) values (
      p_account_id, p_request_id, p_tier, v_period_kind, v_period_start,
      'reserved', p_admin_override, now() + interval '2 minutes'
    );
  end if;

  return jsonb_build_object(
    'status', 'reserved',
    'limit', case when p_admin_override then null else v_limit end,
    'remaining', case when p_admin_override then null else greatest(v_limit - v_used - 1, 0) end
  );
end;
$$;

create function public.begin_nutrition_journal_photo_analysis(
  p_account_id uuid,
  p_request_id uuid
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_account_id is null or p_request_id is null then
    raise exception 'Invalid photo analysis request' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('nutrition-journal-photo:' || p_account_id::text, 0)
  );
  update public.nutrition_journal_photo_analysis_reservations
  set status = 'processing',
      reserved_until = null,
      provider_started_at = now(),
      updated_at = now()
  where account_id = p_account_id
    and request_id = p_request_id
    and status = 'reserved'
    and reserved_until > now();
  return found;
end;
$$;

create function public.finish_nutrition_journal_photo_analysis(
  p_account_id uuid,
  p_request_id uuid,
  p_provider_invoked boolean
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  if p_account_id is null or p_request_id is null or p_provider_invoked is null then
    raise exception 'Invalid photo analysis result' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('nutrition-journal-photo:' || p_account_id::text, 0)
  );
  select reservation.status into v_status
  from public.nutrition_journal_photo_analysis_reservations as reservation
  where reservation.account_id = p_account_id and reservation.request_id = p_request_id
  for update;
  if not found then return false; end if;

  if p_provider_invoked then
    if v_status = 'charged' then return true; end if;
    if v_status <> 'processing' then return false; end if;
    update public.nutrition_journal_photo_analysis_reservations
    set status = 'charged', finished_at = now(), updated_at = now()
    where account_id = p_account_id and request_id = p_request_id;
    return true;
  end if;

  if v_status = 'released' then return true; end if;
  if v_status <> 'reserved' then return false; end if;
  update public.nutrition_journal_photo_analysis_reservations
  set status = 'released', reserved_until = null, finished_at = now(), updated_at = now()
  where account_id = p_account_id and request_id = p_request_id;
  return true;
end;
$$;

revoke all on function public.reserve_nutrition_journal_photo_analysis(uuid, uuid, text, boolean),
  public.begin_nutrition_journal_photo_analysis(uuid, uuid),
  public.finish_nutrition_journal_photo_analysis(uuid, uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.reserve_nutrition_journal_photo_analysis(uuid, uuid, text, boolean),
  public.begin_nutrition_journal_photo_analysis(uuid, uuid),
  public.finish_nutrition_journal_photo_analysis(uuid, uuid, boolean)
  to service_role;

comment on table public.nutrition_journal_photo_analysis_reservations is
  'Account-scoped photo quota metadata only; no image, prompt, or provider response is stored. Provider-dispatched requests remain charged after failure.';

commit;
