-- Paid programs use independent offer snapshots and access grants. Existing programs with
-- NULL pricing are grandfathered only for the enrollment rows captured below.
alter table public.programs
  add column pricing_mode text,
  add column price_cents integer,
  add column offer_revision integer not null default 0,
  add column audience text not null default 'coach_members',
  add column payment_terms_accepted_at timestamptz;

alter table public.programs
  add constraint programs_paid_offer_check check (
    (pricing_mode is null and price_cents is null and offer_revision = 0
      and payment_terms_accepted_at is null)
    or
    (pricing_mode is not null and price_cents is not null
      and pricing_mode in ('one_time', 'monthly') and price_cents between 1000 and 99999999
      and offer_revision >= 1 and payment_terms_accepted_at is not null)
  ),
  add constraint programs_audience_check check (
    audience in ('everyone', 'coach_members', 'selected_members')
  );

alter table public.videos
  add column paid_program_exclusive boolean not null default false;

create table public.program_legacy_enrollments (
  enrollment_id uuid primary key,
  program_id uuid not null references public.programs(id) on delete cascade,
  member_id uuid not null references public.profiles(id) on delete cascade,
  grandfathered_at timestamptz not null default now(),
  unique (program_id, member_id)
);
insert into public.program_legacy_enrollments (enrollment_id, program_id, member_id)
select e.id, e.program_id, e.member_id
from public.program_enrollments e
join public.programs p on p.id = e.program_id
where p.pricing_mode is null;

create table public.program_audience_members (
  program_id uuid not null references public.programs(id) on delete cascade,
  member_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (program_id, member_id)
);
create index program_audience_members_member_idx
  on public.program_audience_members(member_id, program_id);

create table public.program_checkout_attempts (
  id uuid primary key,
  program_id uuid not null references public.programs(id) on delete restrict,
  member_id uuid not null references public.profiles(id) on delete restrict,
  seller_id uuid not null references public.profiles(id) on delete restrict,
  program_title_snapshot text not null,
  program_description_snapshot text not null,
  platform_owned boolean not null,
  pricing_mode text not null check (pricing_mode in ('one_time', 'monthly')),
  offer_revision integer not null check (offer_revision > 0),
  price_cents integer not null check (price_cents between 1000 and 99999999),
  currency text not null default 'usd' check (currency = 'usd'),
  merchant_account_id text not null check (merchant_account_id like 'acct_%'),
  connected_account_id text,
  livemode boolean not null,
  seller_fee_percent smallint not null check (seller_fee_percent in (0, 10)),
  seller_fee_cents integer not null check (seller_fee_cents >= 0),
  provider_request_snapshot jsonb not null,
  creator_request_key text not null,
  status text not null check (status in ('creating', 'open', 'unknown', 'settled', 'failed', 'expired', 'held')),
  idempotency_key text not null unique,
  stripe_session_id text unique,
  stripe_payment_intent_id text,
  stripe_invoice_id text,
  stripe_subscription_id text unique,
  stripe_customer_id text,
  paid_through timestamptz,
  subscription_state text,
  cancel_at_period_end boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index program_checkout_one_open_per_buyer
  on public.program_checkout_attempts(program_id, member_id)
  where status in ('creating', 'open', 'unknown');
create index program_checkout_payment_intent_idx
  on public.program_checkout_attempts(stripe_payment_intent_id)
  where stripe_payment_intent_id is not null;

create table public.program_access_grants (
  id uuid primary key default gen_random_uuid(),
  program_id uuid not null references public.programs(id) on delete restrict,
  member_id uuid not null references public.profiles(id) on delete restrict,
  source_type text not null check (source_type in ('one_time', 'monthly')),
  status text not null check (status in ('active', 'held')),
  source_attempt_id uuid not null unique references public.program_checkout_attempts(id) on delete restrict,
  offer_revision integer not null check (offer_revision > 0),
  price_cents integer not null check (price_cents between 1000 and 99999999),
  currency text not null default 'usd' check (currency = 'usd'),
  merchant_account_id text not null check (merchant_account_id like 'acct_%'),
  connected_account_id text,
  livemode boolean not null,
  stripe_customer_id text,
  stripe_subscription_id text,
  paid_through timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((source_type = 'one_time' and paid_through is null and stripe_subscription_id is null)
      or (source_type = 'monthly' and stripe_subscription_id is not null))
);
create index program_access_member_idx on public.program_access_grants(member_id, program_id, status);
create unique index program_access_one_subscription
  on public.program_access_grants(stripe_subscription_id)
  where stripe_subscription_id is not null;

create table public.program_payment_records (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.program_checkout_attempts(id) on delete restrict,
  stripe_invoice_id text unique,
  stripe_payment_intent_id text not null unique,
  amount_cents integer not null check (amount_cents >= 1000),
  currency text not null check (currency = 'usd'),
  period_end timestamptz,
  created_at timestamptz not null default now()
);

create table public.program_billing_events (
  stripe_event_id text primary key,
  attempt_id uuid not null references public.program_checkout_attempts(id) on delete restrict,
  event_type text not null,
  stripe_session_id text,
  stripe_payment_intent_id text,
  stripe_subscription_id text,
  stripe_customer_id text,
  created_at timestamptz not null default now()
);

alter table public.program_audience_members enable row level security;
alter table public.program_legacy_enrollments enable row level security;
alter table public.program_checkout_attempts enable row level security;
alter table public.program_access_grants enable row level security;
alter table public.program_payment_records enable row level security;
alter table public.program_billing_events enable row level security;

create policy "Program owners read their selected audience"
on public.program_audience_members for select to authenticated
using (
  exists (select 1 from public.programs p where p.id = program_id and p.coach_id = (select auth.uid()))
  or (select private.is_admin())
);

create policy "Members read their own paid program grants"
on public.program_access_grants for select to authenticated
using (member_id = (select auth.uid()) or (select private.is_admin()));

create policy "Members read their own program checkout attempts"
on public.program_checkout_attempts for select to authenticated
using (member_id = (select auth.uid()) or (select private.is_admin()));

create or replace function private.has_program_paid_access(target_program_id uuid, target_member_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.program_access_grants g
    where g.program_id = target_program_id and g.member_id = target_member_id
      and g.status = 'active'
      and (g.source_type = 'one_time' or g.paid_through > now())
  );
$$;
revoke all on function private.has_program_paid_access(uuid, uuid) from public;
grant execute on function private.has_program_paid_access(uuid, uuid) to authenticated, service_role;

create or replace function private.can_view_program(target_program_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.programs p
    where p.id = target_program_id
      and (
        p.coach_id = (select auth.uid())
        or (select private.is_admin())
        or private.has_program_paid_access(p.id, (select auth.uid()))
        or (p.pricing_mode is null and exists (
          select 1 from public.program_legacy_enrollments l
          join public.program_enrollments e on e.id = l.enrollment_id
          where l.program_id = p.id and e.program_id = p.id and e.member_id = (select auth.uid())
        ))
        or (
          p.published
          and private.has_role((select auth.uid()), 'member')
          and (
            p.audience = 'everyone'
            or (p.audience = 'coach_members' and exists (
              select 1 from public.coach_members cm
              where cm.coach_id = p.coach_id and cm.member_id = (select auth.uid())
            ))
            or (p.audience = 'selected_members' and exists (
              select 1 from public.program_audience_members am
              where am.program_id = p.id and am.member_id = (select auth.uid())
                and exists (select 1 from public.coach_members cm where cm.coach_id = p.coach_id and cm.member_id = am.member_id)
            ))
          )
        )
      )
  );
$$;

create or replace function private.can_view_program_curriculum(target_program_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.programs p
    where p.id = target_program_id and (
      p.coach_id = (select auth.uid())
      or (select private.is_admin())
      or private.has_program_paid_access(p.id, (select auth.uid()))
      or (
        p.pricing_mode is null and exists (
          select 1 from public.program_legacy_enrollments l
          join public.program_enrollments e on e.id = l.enrollment_id
          where l.program_id = p.id and e.program_id = p.id and e.member_id = (select auth.uid())
        )
      )
    )
  );
$$;
revoke all on function private.can_view_program(uuid), private.can_view_program_curriculum(uuid) from public;
grant execute on function private.can_view_program(uuid), private.can_view_program_curriculum(uuid) to authenticated, service_role;

create or replace function private.can_access_paid_program_video(target_video_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.program_days d
    where d.video_id = target_video_id
      and private.can_view_program_curriculum(d.program_id)
  );
$$;
revoke all on function private.can_access_paid_program_video(uuid) from public;
grant execute on function private.can_access_paid_program_video(uuid) to authenticated, service_role;

create or replace function public.authorize_program_video_playback(
  target_program_id uuid, target_day_id uuid, target_video_id uuid, target_viewer_id uuid,
  target_cloudflare_uid text
) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.programs p
    join public.program_days d on d.program_id = p.id
    join public.videos v on v.id = d.video_id and v.coach_id = p.coach_id
    where p.id = target_program_id and d.id = target_day_id and d.video_id = target_video_id
      and v.cloudflare_uid = target_cloudflare_uid
      and v.status = 'ready' and v.paid_program_exclusive
      and (
        p.coach_id = target_viewer_id
        or private.has_role(target_viewer_id, 'admin')
        or (
          private.has_role(target_viewer_id, 'member')
          and exists (
            select 1 from public.program_enrollments e
            where e.program_id = p.id and e.member_id = target_viewer_id
              and d.day_number <= ((now() at time zone 'America/New_York')::date - e.started_on) + 1
              and (
                private.has_program_paid_access(p.id, target_viewer_id)
                or (p.pricing_mode is null and exists (
                  select 1 from public.program_legacy_enrollments l where l.enrollment_id = e.id
                ))
              )
          )
        )
      )
  );
$$;
revoke all on function public.authorize_program_video_playback(uuid, uuid, uuid, uuid, text) from public;
grant execute on function public.authorize_program_video_playback(uuid, uuid, uuid, uuid, text) to service_role;

drop policy "Viewers can read the videos open to them" on public.videos;
create policy "Viewers can read videos open to them or entitled program media"
on public.videos for select to authenticated
using (
  coach_id = (select auth.uid())
  or (select private.is_admin())
  or (status = 'ready' and paid_program_exclusive
      and (select private.can_access_paid_program_video(id)))
  or (
    status = 'ready' and not paid_program_exclusive and (
      (visibility = 'members' and exists (
        select 1 from public.coach_members cm
        where cm.coach_id = videos.coach_id and cm.member_id = (select auth.uid())
      ))
      or private.is_assigned_video(id)
    )
  )
);

drop policy "Coaches, admins and their members see programs" on public.programs;
drop policy "Coaches and admins create owned programs" on public.programs;
drop policy "People who see a program see its days" on public.program_days;
drop policy "Members start programs they can see" on public.program_enrollments;
drop policy "Members complete their own days" on public.program_day_completions;
drop policy "Members undo their own days" on public.program_day_completions;

create policy "Eligible viewers see program cards"
on public.programs for select to authenticated
using ((select private.can_view_program(id)));

create policy "Only entitled viewers see curriculum"
on public.program_days for select to authenticated
using ((select private.can_view_program_curriculum(program_id)));

create policy "Members start only paid programs they own"
on public.program_enrollments for insert to authenticated
with check (
  member_id = (select auth.uid())
  and exists (
    select 1 from public.programs p
    where p.id = program_id and p.pricing_mode is not null and p.published
      and private.has_program_paid_access(p.id, member_id)
  )
  and started_on between ((now() at time zone 'America/New_York')::date - 1) and (now() at time zone 'America/New_York')::date
);

create policy "Members complete entitled unlocked days"
on public.program_day_completions for insert to authenticated
with check (
  member_id = (select auth.uid())
  and exists (
    select 1 from public.program_enrollments e
    join public.program_days d on d.program_id = e.program_id
    where e.id = enrollment_id and e.member_id = (select auth.uid()) and d.id = day_id
      and (select private.can_view_program_curriculum(e.program_id))
      and d.day_number <= ((now() at time zone 'America/New_York')::date - e.started_on) + 1
  )
);
create policy "Members undo entitled unlocked days"
on public.program_day_completions for delete to authenticated
using (
  member_id = (select auth.uid())
  and exists (
    select 1 from public.program_enrollments e
    where e.id = enrollment_id and (select private.can_view_program_curriculum(e.program_id))
  )
);
drop policy "Members leave programs" on public.program_enrollments;
create policy "Members leave legacy programs only"
on public.program_enrollments for delete to authenticated
using (
  member_id = (select auth.uid())
  and exists (select 1 from public.programs p where p.id = program_id and p.pricing_mode is null)
);

-- Selected audiences and billing snapshots are only written by these owner-checked functions or
-- service-role webhook routines. Clients cannot forge grants or enrollments through table grants.
revoke insert on public.programs from authenticated;
revoke update on public.programs from authenticated;
revoke update (title, description, published, intro_video_id, updated_at, pricing_mode, price_cents, offer_revision, audience, payment_terms_accepted_at) on public.programs from authenticated;
revoke insert, update, delete on public.program_audience_members from public, anon, authenticated;
revoke all on public.program_legacy_enrollments, public.program_checkout_attempts,
  public.program_access_grants, public.program_payment_records, public.program_billing_events
  from public, anon, authenticated;
grant select on public.program_audience_members to authenticated;
grant select on public.program_access_grants, public.program_checkout_attempts to authenticated;
grant select, insert, update, delete on public.program_legacy_enrollments,
  public.program_checkout_attempts, public.program_access_grants,
  public.program_payment_records, public.program_billing_events to service_role;
revoke update (paid_program_exclusive) on public.videos from authenticated;

create or replace function private.protect_paid_program_video()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.paid_program_exclusive and auth.role() <> 'service_role' then
      raise exception 'exclusive program uploads must use the verified server path' using errcode = '42501';
    end if;
    if new.paid_program_exclusive and new.visibility <> 'private' then
      raise exception 'exclusive program uploads must be private' using errcode = '23514';
    end if;
    return new;
  end if;
  if old.paid_program_exclusive and (
    not new.paid_program_exclusive or new.cloudflare_uid <> old.cloudflare_uid
    or new.coach_id <> old.coach_id or new.visibility <> 'private'
  ) then
    raise exception 'exclusive program video identity and privacy cannot change' using errcode = '42501';
  end if;
  if not old.paid_program_exclusive and new.paid_program_exclusive
     and auth.role() <> 'service_role' then
    raise exception 'exclusive program uploads must use the verified server path' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger videos_protect_paid_program_media
before insert or update on public.videos
for each row execute function private.protect_paid_program_video();

create or replace function private.protect_program_day_media()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  parent_id uuid;
  parent_program public.programs%rowtype;
  has_paid_access boolean;
begin
  if tg_op = 'UPDATE' and old.program_id is distinct from new.program_id then
    perform 1 from public.programs p
    where p.id in (old.program_id, new.program_id)
    order by p.id
    for update;
    raise exception 'program lessons cannot be moved between Programs' using errcode = '23514';
  end if;
  parent_id := case when tg_op = 'DELETE' then old.program_id else new.program_id end;
  select * into parent_program from public.programs p where p.id = parent_id for update;
  if not found then
    raise exception 'Program is unavailable' using errcode = '23503';
  end if;
  if tg_op <> 'DELETE' and parent_program.pricing_mode is not null and new.video_id is not null
     and not exists (
       select 1 from public.videos v
       where v.id = new.video_id and v.coach_id = parent_program.coach_id
         and v.status = 'ready' and v.paid_program_exclusive and v.visibility = 'private'
     ) then
    raise exception 'paid lessons require a verified private upload' using errcode = '23514';
  end if;
  if tg_op = 'DELETE' or (tg_op = 'UPDATE' and old.video_id is distinct from new.video_id) then
    select exists (select 1 from public.program_access_grants g where g.program_id = parent_id)
      or exists (select 1 from public.program_enrollments e where e.program_id = parent_id)
      or exists (select 1 from public.program_checkout_attempts a where a.program_id = parent_id
        and a.status in ('creating', 'open', 'unknown', 'settled', 'held'))
      into has_paid_access;
    if has_paid_access then
      raise exception 'lesson media cannot be removed after a member has access' using errcode = '23503';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
create trigger program_days_protect_sold_media
before insert or update or delete on public.program_days
for each row execute function private.protect_program_day_media();

create or replace function private.protect_sold_video_delete()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.paid_program_exclusive and exists (
    select 1 from public.program_days d where d.video_id = old.id
  ) then
    raise exception 'a program lesson video cannot be deleted while attached' using errcode = '23503';
  end if;
  return old;
end;
$$;
create trigger videos_protect_sold_program_delete
before delete on public.videos
for each row execute function private.protect_sold_video_delete();

create or replace function private.reject_unpaid_program_start()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  pricing text;
begin
  select p.pricing_mode into pricing from public.programs p where p.id = new.program_id;
  if pricing is null then
    raise exception 'legacy free programs cannot accept new enrollments' using errcode = '42501';
  end if;
  if not private.has_program_paid_access(new.program_id, new.member_id) then
    raise exception 'paid program access is required' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger program_enrollment_requires_paid_access
before insert on public.program_enrollments
for each row execute function private.reject_unpaid_program_start();

create or replace function private.protect_sold_programs()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.program_enrollments e where e.program_id = old.id)
     or exists (select 1 from public.program_access_grants g where g.program_id = old.id) then
    raise exception 'programs with enrollments or purchases cannot be deleted' using errcode = '23503';
  end if;
  return old;
end;
$$;
create trigger programs_protect_enrollments_and_sales
before delete on public.programs
for each row execute function private.protect_sold_programs();

create or replace function private.contains_external_payment_request(value text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(value, '') ~* (
    '(paypal\.me|venmo\.com|cash\.app|zelle\.com|patreon\.com|ko-fi\.com|buymeacoffee\.com|checkout\.stripe\.com|buy\.stripe\.com)'
    || '|(^|[^[:alnum:]_])(pay|send|transfer|collect)([[:space:]]+me)?[[:space:]]+(outside|directly|off[- ]platform|via)([^[:alnum:]_]|$)'
    || '|(^|[^[:alnum:]_])(venmo|cash[[:space:]]*app|paypal|zelle)[[:space:]]*[:@]'
  );
$$;

create or replace function public.create_or_update_program_studio(
  target_program_id uuid,
  target_title text,
  target_description text,
  target_intro_video_id uuid,
  target_pricing_mode text,
  target_price_cents integer,
  target_audience text,
  target_selected_member_ids uuid[],
  target_published boolean,
  payment_terms_accepted boolean
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  actor_role text;
  program_row public.programs%rowtype;
  next_revision integer;
  chosen_ids uuid[] := coalesce(target_selected_member_ids, '{}'::uuid[]);
begin
  select p.role::text into actor_role from public.profiles p where p.id = actor;
  if actor is null or actor_role not in ('coach', 'admin') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if target_title is null or char_length(btrim(target_title)) not between 1 and 120
     or char_length(coalesce(target_description, '')) > 2000 then
    raise exception 'invalid program details' using errcode = '22023';
  end if;
  if private.contains_external_payment_request(target_title || ' ' || coalesce(target_description, '')) then
    raise exception 'external payment instructions are not allowed' using errcode = '22023';
  end if;
  if target_pricing_mode is null or target_pricing_mode not in ('one_time', 'monthly')
     or target_price_cents is null or target_price_cents not between 1000 and 99999999 then
    raise exception 'program price must be at least 1000 USD cents' using errcode = '22023';
  end if;
  if target_audience is null or target_audience not in ('everyone', 'coach_members', 'selected_members') then
    raise exception 'invalid audience' using errcode = '22023';
  end if;
  if cardinality(chosen_ids) > 200 or cardinality(chosen_ids) <> (select count(distinct x) from unnest(chosen_ids) x) then
    raise exception 'invalid selected audience' using errcode = '22023';
  end if;
  if target_audience = 'selected_members' and cardinality(chosen_ids) = 0 then
    raise exception 'select at least one linked member' using errcode = '22023';
  end if;
  if payment_terms_accepted is not true then
    raise exception 'payment terms must be accepted' using errcode = '22023';
  end if;
  if target_program_id is null and target_published is true then
    raise exception 'save a draft before publishing' using errcode = '22023';
  end if;
  if target_intro_video_id is not null and not exists (
    select 1 from public.videos v where v.id = target_intro_video_id
      and v.coach_id = actor and v.status = 'ready' and not v.paid_program_exclusive
  ) then
    raise exception 'intro video is unavailable' using errcode = '22023';
  end if;

  if target_program_id is null then
    insert into public.programs (
      coach_id, title, description, platform_owned, intro_video_id,
      pricing_mode, price_cents, offer_revision, audience, published, payment_terms_accepted_at
    ) values (
      actor, btrim(target_title), coalesce(target_description, ''), actor_role = 'admin', target_intro_video_id,
      target_pricing_mode, target_price_cents, 1, target_audience, false, now()
    ) returning * into program_row;
  else
    select * into program_row from public.programs p where p.id = target_program_id for update;
    if not found or program_row.coach_id <> actor
       or (actor_role = 'admin' and not program_row.platform_owned)
       or (actor_role = 'coach' and program_row.platform_owned) then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    if program_row.pricing_mode is null then
      raise exception 'legacy programs require the legacy editor' using errcode = '22023';
    end if;
    if target_published and not exists (
      select 1 from public.program_days d where d.program_id = target_program_id
    ) then
      raise exception 'add a day before publishing' using errcode = '22023';
    end if;
    next_revision := program_row.offer_revision + case
      when program_row.pricing_mode <> target_pricing_mode or program_row.price_cents <> target_price_cents then 1
      else 0 end;
    update public.programs set
      title = btrim(target_title), description = coalesce(target_description, ''),
      intro_video_id = target_intro_video_id, pricing_mode = target_pricing_mode,
      price_cents = target_price_cents, offer_revision = next_revision,
      audience = target_audience, published = program_row.published, updated_at = now(),
      payment_terms_accepted_at = coalesce(payment_terms_accepted_at, now())
    where id = target_program_id returning * into program_row;
  end if;

  if target_audience = 'selected_members' and exists (
    select 1 from unnest(chosen_ids) requested(member_id)
    where not exists (
      select 1 from public.coach_members cm
      join public.profiles m on m.id = cm.member_id and m.role = 'member'
      where cm.coach_id = actor and cm.member_id = requested.member_id
    )
  ) then
    raise exception 'selected members must be linked members' using errcode = '22023';
  end if;
  delete from public.program_audience_members where program_id = program_row.id;
  if target_audience = 'selected_members' then
    insert into public.program_audience_members(program_id, member_id)
    select program_row.id, requested.member_id from unnest(chosen_ids) requested(member_id);
  end if;
  return program_row.id;
end;
$$;
revoke all on function public.create_or_update_program_studio(uuid, text, text, uuid, text, integer, text, uuid[], boolean, boolean) from public;
grant execute on function public.create_or_update_program_studio(uuid, text, text, uuid, text, integer, text, uuid[], boolean, boolean) to authenticated;

create or replace function public.update_legacy_program(
  target_program_id uuid, target_title text, target_description text,
  target_intro_video_id uuid, target_published boolean
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  p public.programs%rowtype;
begin
  select * into p from public.programs where id = target_program_id for update;
  if not found or p.pricing_mode is not null or p.coach_id <> actor
     or (p.platform_owned and not (select private.is_admin()))
     or (not p.platform_owned and not private.has_role(actor, 'coach')) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if target_title is null or char_length(btrim(target_title)) not between 1 and 120
     or char_length(coalesce(target_description, '')) > 2000
     or private.contains_external_payment_request(target_title || ' ' || coalesce(target_description, '')) then
    raise exception 'invalid program details' using errcode = '22023';
  end if;
  if target_published and not p.published then
    raise exception 'create a paid successor before publishing' using errcode = '22023';
  end if;
  if target_intro_video_id is not null and not exists (
    select 1 from public.videos v where v.id = target_intro_video_id
      and v.coach_id = actor and v.status = 'ready' and not v.paid_program_exclusive
  ) then raise exception 'intro video is unavailable' using errcode = '22023'; end if;
  update public.programs set title = btrim(target_title), description = coalesce(target_description, ''),
    intro_video_id = target_intro_video_id, published = target_published, updated_at = now()
  where id = target_program_id;
  return true;
end;
$$;
revoke all on function public.update_legacy_program(uuid, text, text, uuid, boolean) from public;
grant execute on function public.update_legacy_program(uuid, text, text, uuid, boolean) to authenticated;

create or replace function public.set_program_studio_published(target_program_id uuid, target_published boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  p public.programs%rowtype;
begin
  select * into p from public.programs where id = target_program_id for update;
  if not found or p.coach_id <> actor
     or (p.platform_owned and not (select private.is_admin()))
     or (not p.platform_owned and not private.has_role(actor, 'coach')) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if target_published is null then raise exception 'choose publish state' using errcode = '22023'; end if;
  if target_published then
    if p.pricing_mode is null or p.price_cents is null or p.price_cents < 1000
       or p.payment_terms_accepted_at is null then
      raise exception 'a paid offer and payment agreement are required' using errcode = '22023';
    end if;
    if not exists (select 1 from public.program_days d where d.program_id = p.id) then
      raise exception 'add at least one lesson before publishing' using errcode = '22023';
    end if;
    if exists (
      select 1 from public.program_days d
      left join public.videos v on v.id = d.video_id
      where d.program_id = p.id and d.video_id is not null
        and (v.id is null or v.status <> 'ready' or not v.paid_program_exclusive or v.coach_id <> p.coach_id)
    ) then
      raise exception 'replace unverified lesson videos before publishing' using errcode = '22023';
    end if;
  end if;
  update public.programs set published = target_published, updated_at = now() where id = p.id;
  return true;
end;
$$;
revoke all on function public.set_program_studio_published(uuid, boolean) from public;
grant execute on function public.set_program_studio_published(uuid, boolean) to authenticated;

create or replace function public.get_program_preview_day_count(target_program_ids uuid[])
returns table(program_id uuid, day_count bigint)
language sql stable security definer set search_path = '' as $$
  select d.program_id, count(*)::bigint
  from public.program_days d
  where d.program_id = any(coalesce(target_program_ids, '{}'::uuid[]))
    and private.can_view_program(d.program_id)
  group by d.program_id;
$$;
revoke all on function public.get_program_preview_day_count(uuid[]) from public;
grant execute on function public.get_program_preview_day_count(uuid[]) to authenticated;

create or replace function private.require_paid_program_offer()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' and (new.pricing_mode is null or new.price_cents is null or new.offer_revision < 1) then
    raise exception 'new programs require a paid offer' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and old.pricing_mode is not null
     and (new.pricing_mode is null or new.price_cents is null or new.offer_revision < 1) then
    raise exception 'paid programs cannot become free' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger programs_require_paid_offer
before insert or update of pricing_mode, price_cents, offer_revision on public.programs
for each row execute function private.require_paid_program_offer();

create or replace function public.reserve_program_checkout(
  target_program_id uuid, target_member_id uuid, target_merchant_account_id text,
  target_connected_account_id text, target_livemode boolean, target_site_url text, target_request_key text
)
returns setof public.program_checkout_attempts language plpgsql security definer set search_path = '' as $$
declare
  p public.programs%rowtype;
  account_id text;
  fee_percent smallint;
  fee_cents integer;
  checkout_mode text;
  checkout_metadata jsonb;
  checkout_request jsonb;
  request_snapshot jsonb;
  checkout_line_item jsonb;
  success_url text;
  cancel_url text;
  new_id uuid := gen_random_uuid();
  existing public.program_checkout_attempts%rowtype;
begin
  if target_request_key is null or target_request_key !~ '^[0-9a-fA-F-]{36}$'
     or target_merchant_account_id is null or target_merchant_account_id !~ '^acct_[A-Za-z0-9]+$'
     or target_livemode is null
     or target_site_url is null or target_site_url !~ '^https?://[^/?#]+/?$'
     or not private.has_role(target_member_id, 'member') then
    raise exception 'member account required' using errcode = '42501';
  end if;
  select * into p from public.programs where id = target_program_id for share;
  if not found or not p.published or p.pricing_mode is null or p.price_cents < 1000 then
    raise exception 'program is not available' using errcode = '22023';
  end if;
  if not exists (select 1 from public.program_days d where d.program_id = p.id) then
    raise exception 'program is not available' using errcode = '22023';
  end if;
  if not (
    p.audience = 'everyone'
    or (p.audience = 'coach_members' and exists(select 1 from public.coach_members cm where cm.coach_id = p.coach_id and cm.member_id = target_member_id))
    or (p.audience = 'selected_members' and exists(
      select 1 from public.program_audience_members am
      join public.coach_members cm on cm.coach_id = p.coach_id and cm.member_id = am.member_id
      where am.program_id = p.id and am.member_id = target_member_id
    ))
  ) then raise exception 'program is not available' using errcode = '42501'; end if;
  if private.has_program_paid_access(p.id, target_member_id) then
    raise exception 'program access already active' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.program_checkout_attempts a
    where a.program_id = p.id and a.member_id = target_member_id
      and (a.status = 'held' or (a.pricing_mode = 'one_time' and a.status = 'settled'))
  ) or exists (
    select 1 from public.program_access_grants g
    where g.program_id = p.id and g.member_id = target_member_id and g.status = 'held'
  ) then
    raise exception 'program payment needs reconciliation' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.program_checkout_attempts a
    where a.program_id = p.id and a.member_id = target_member_id and a.pricing_mode = 'monthly'
      and a.stripe_subscription_id is not null
      and (a.subscription_state is null or a.subscription_state not in ('canceled', 'incomplete_expired'))
  ) then
    raise exception 'a program subscription still needs provider reconciliation' using errcode = '22023';
  end if;
  if p.platform_owned then
    if target_connected_account_id is not null then
      raise exception 'platform programs cannot transfer to a connected coach account' using errcode = '22023';
    end if;
    account_id := null;
    fee_percent := 0;
  else
    select pa.stripe_account_id into account_id from public.payout_accounts pa
    where pa.coach_id = p.coach_id and pa.charges_enabled;
    if account_id is null or account_id is distinct from target_connected_account_id then
      raise exception 'payments are not ready' using errcode = '22023';
    end if;
    fee_percent := 10;
  end if;
  fee_cents := round(p.price_cents * fee_percent / 100.0)::integer;

  select * into existing from public.program_checkout_attempts a
  where a.program_id = p.id and a.member_id = target_member_id
    and a.status in ('creating', 'open', 'unknown')
  order by a.created_at desc limit 1;
  if found then return next existing; return; end if;

  checkout_mode := case when p.pricing_mode = 'monthly' then 'subscription' else 'payment' end;
  success_url := rtrim(target_site_url, '/') || '/programs/' || p.id::text || '?checkout=return&session_id={CHECKOUT_SESSION_ID}';
  cancel_url := rtrim(target_site_url, '/') || '/programs/' || p.id::text || '?checkout=cancelled';
  checkout_metadata := jsonb_build_object(
    'kind', case when p.pricing_mode = 'monthly' then 'program_subscription' else 'program_purchase' end,
    'attempt_id', new_id::text,
    'program_id', p.id::text,
    'member_id', target_member_id::text,
    'seller_id', p.coach_id::text,
    'offer_revision', p.offer_revision::text,
    'price_cents', p.price_cents::text,
    'currency', 'usd',
    'merchant_account_id', target_merchant_account_id,
    'connected_account_id', coalesce(account_id, '')
  );
  checkout_line_item := jsonb_build_object(
    'quantity', 1,
    'price_data', jsonb_build_object(
      'currency', 'usd',
      'unit_amount', p.price_cents,
      'product_data', jsonb_build_object('name', p.title, 'description', left(p.description, 500))
    ) || case when p.pricing_mode = 'monthly'
      then jsonb_build_object('recurring', jsonb_build_object('interval', 'month'))
      else '{}'::jsonb end
  );
  checkout_request := jsonb_build_object(
    'mode', checkout_mode,
    'client_reference_id', target_member_id::text,
    'line_items', jsonb_build_array(checkout_line_item),
    'success_url', success_url,
    'cancel_url', cancel_url,
    'allow_promotion_codes', false,
    'metadata', checkout_metadata
  );
  if p.pricing_mode = 'monthly' then
    checkout_request := checkout_request || jsonb_build_object('subscription_data',
      jsonb_build_object('metadata', checkout_metadata)
      || case when account_id is null then '{}'::jsonb else jsonb_build_object(
        'application_fee_percent', fee_percent,
        'transfer_data', jsonb_build_object('destination', account_id)
      ) end
    );
  else
    checkout_request := checkout_request || jsonb_build_object(
      'customer_creation', 'always',
      'payment_intent_data',
      jsonb_build_object('metadata', checkout_metadata)
      || case when account_id is null then '{}'::jsonb else jsonb_build_object(
        'application_fee_amount', fee_cents,
        'transfer_data', jsonb_build_object('destination', account_id)
      ) end
    );
  end if;
  request_snapshot := jsonb_build_object(
    'attempt_id', new_id::text,
    'program_id', p.id::text,
    'member_id', target_member_id::text,
    'seller_id', p.coach_id::text,
    'title', p.title,
    'description', p.description,
    'pricing_mode', p.pricing_mode,
    'checkout_mode', checkout_mode,
    'offer_revision', p.offer_revision,
    'price_cents', p.price_cents,
    'currency', 'usd',
    'merchant_account_id', target_merchant_account_id,
    'connected_account_id', account_id,
    'livemode', target_livemode,
    'seller_fee_percent', fee_percent,
    'seller_fee_cents', fee_cents,
    'idempotency_key', 'program-checkout-' || new_id::text,
    'created_before_provider_request', now(),
    'checkout_request', checkout_request
  );

  insert into public.program_checkout_attempts(
    id, program_id, member_id, seller_id, program_title_snapshot, program_description_snapshot,
    platform_owned, pricing_mode, offer_revision, price_cents, merchant_account_id,
    connected_account_id, livemode, seller_fee_percent, seller_fee_cents, provider_request_snapshot,
    creator_request_key, status, idempotency_key
  ) values (
    new_id, p.id, target_member_id, p.coach_id, p.title, p.description, p.platform_owned,
    p.pricing_mode, p.offer_revision, p.price_cents, target_merchant_account_id,
    account_id, target_livemode, fee_percent, fee_cents, request_snapshot,
    target_request_key,
    'creating', 'program-checkout-' || new_id::text
  ) returning * into existing;
  return next existing;
end;
$$;
revoke all on function public.reserve_program_checkout(uuid, uuid, text, text, boolean, text, text) from public;
grant execute on function public.reserve_program_checkout(uuid, uuid, text, text, boolean, text, text) to service_role;

create or replace function public.bind_program_checkout_session(
  target_attempt_id uuid, target_session_id text, target_checkout_mode text, target_payment_intent_id text,
  target_subscription_id text, target_customer_id text, target_is_paid boolean,
  target_amount_cents integer, target_currency text, target_merchant_account_id text,
  target_connected_account_id text, target_livemode boolean
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  a public.program_checkout_attempts%rowtype;
begin
  select * into a from public.program_checkout_attempts where id = target_attempt_id for update;
  if not found or a.status in ('held', 'failed', 'expired') then return false; end if;
  if target_session_id is null or target_session_id = ''
     or target_checkout_mode is distinct from (case when a.pricing_mode = 'monthly' then 'subscription' else 'payment' end)
     or (a.stripe_session_id is not null and a.stripe_session_id <> target_session_id)
     or (a.stripe_payment_intent_id is not null and target_payment_intent_id is not null and a.stripe_payment_intent_id <> target_payment_intent_id)
     or (a.stripe_subscription_id is not null and target_subscription_id is not null and a.stripe_subscription_id <> target_subscription_id)
     or (a.stripe_customer_id is not null and target_customer_id is not null and a.stripe_customer_id <> target_customer_id) then return false; end if;
  if target_amount_cents is null or target_currency is null
     or a.merchant_account_id is distinct from target_merchant_account_id
     or a.connected_account_id is distinct from target_connected_account_id
     or a.livemode is distinct from target_livemode
     or a.currency is distinct from lower(target_currency)
     or a.price_cents is distinct from target_amount_cents then return false; end if;

  update public.program_checkout_attempts set
    stripe_session_id = target_session_id,
    stripe_payment_intent_id = coalesce(target_payment_intent_id, stripe_payment_intent_id),
    stripe_subscription_id = coalesce(target_subscription_id, stripe_subscription_id),
    stripe_customer_id = coalesce(target_customer_id, stripe_customer_id),
    status = case when target_is_paid and a.pricing_mode = 'one_time' then 'settled'
      when a.status = 'settled' then 'settled' else 'open' end,
    updated_at = now()
  where id = a.id;
  return true;
end;
$$;
revoke all on function public.bind_program_checkout_session(uuid, text, text, text, text, text, boolean, integer, text, text, text, boolean) from public;
grant execute on function public.bind_program_checkout_session(uuid, text, text, text, text, text, boolean, integer, text, text, text, boolean) to service_role;

create or replace function public.bind_program_subscription(
  target_attempt_id uuid, target_subscription_id text, target_customer_id text,
  target_merchant_account_id text, target_connected_account_id text, target_livemode boolean
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  a public.program_checkout_attempts%rowtype;
begin
  select * into a from public.program_checkout_attempts where id = target_attempt_id for update;
  if not found or a.pricing_mode <> 'monthly' or a.status in ('held', 'failed', 'expired')
     or target_subscription_id is null or target_customer_id is null
     or a.merchant_account_id is distinct from target_merchant_account_id
     or a.connected_account_id is distinct from target_connected_account_id
     or a.livemode is distinct from target_livemode
     or (a.stripe_subscription_id is not null and a.stripe_subscription_id is distinct from target_subscription_id)
     or (a.stripe_customer_id is not null and a.stripe_customer_id is distinct from target_customer_id) then
    return false;
  end if;
  update public.program_checkout_attempts set
    stripe_subscription_id = target_subscription_id,
    stripe_customer_id = target_customer_id,
    updated_at = now()
  where id = a.id;
  return true;
end;
$$;
revoke all on function public.bind_program_subscription(uuid, text, text, text, text, boolean) from public;
grant execute on function public.bind_program_subscription(uuid, text, text, text, text, boolean) to service_role;

create or replace function public.sync_program_subscription_lifecycle(
  target_attempt_id uuid, target_subscription_id text, target_customer_id text,
  target_merchant_account_id text, target_connected_account_id text, target_livemode boolean,
  target_status text, target_cancel_at_period_end boolean
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  a public.program_checkout_attempts%rowtype;
begin
  select * into a from public.program_checkout_attempts where id = target_attempt_id for update;
  if not found or a.pricing_mode <> 'monthly'
     or a.stripe_subscription_id is distinct from target_subscription_id
     or a.stripe_customer_id is distinct from target_customer_id
     or a.merchant_account_id is distinct from target_merchant_account_id
     or a.connected_account_id is distinct from target_connected_account_id
     or a.livemode is distinct from target_livemode
     or target_status not in ('incomplete', 'incomplete_expired', 'trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused') then
    return false;
  end if;
  update public.program_checkout_attempts set
    subscription_state = target_status,
    cancel_at_period_end = coalesce(target_cancel_at_period_end, false),
    status = case when a.status = 'held' then 'held'
      when target_status in ('canceled', 'incomplete_expired')
       and not exists (select 1 from public.program_access_grants g where g.source_attempt_id = a.id)
      then 'failed' else status end,
    updated_at = now()
  where id = a.id;
  return true;
end;
$$;
revoke all on function public.sync_program_subscription_lifecycle(uuid, text, text, text, text, boolean, text, boolean) from public;
grant execute on function public.sync_program_subscription_lifecycle(uuid, text, text, text, text, boolean, text, boolean) to service_role;

create or replace function public.mark_program_checkout_unknown(target_attempt_id uuid)
returns boolean language sql security definer set search_path = '' as $$
  update public.program_checkout_attempts set status = 'unknown', updated_at = now()
  where id = target_attempt_id and status = 'creating'
  returning true;
$$;
revoke all on function public.mark_program_checkout_unknown(uuid) from public;
grant execute on function public.mark_program_checkout_unknown(uuid) to service_role;

create or replace function public.mark_program_checkout_expired(target_attempt_id uuid)
returns boolean language sql security definer set search_path = '' as $$
  update public.program_checkout_attempts set status = 'expired', updated_at = now()
  where id = target_attempt_id and status in ('open', 'creating')
  returning true;
$$;
revoke all on function public.mark_program_checkout_expired(uuid) from public;
grant execute on function public.mark_program_checkout_expired(uuid) to service_role;

create or replace function public.grant_program_payment(
  target_attempt_id uuid, target_payment_intent_id text, target_invoice_id text,
  target_customer_id text, target_subscription_id text, target_amount_cents integer,
  target_currency text, target_merchant_account_id text, target_connected_account_id text,
  target_livemode boolean, target_checkout_mode text, target_paid_through timestamptz,
  target_event_id text, target_event_type text
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  a public.program_checkout_attempts%rowtype;
  g public.program_access_grants%rowtype;
  r public.program_payment_records%rowtype;
  expected_mode text;
  program_start date := (now() at time zone 'America/New_York')::date;
begin
  if target_payment_intent_id is null or target_payment_intent_id = ''
     or target_attempt_id is null or target_event_id is null or target_event_type is null then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended(target_payment_intent_id, 0));
  if target_invoice_id is not null then
    perform pg_advisory_xact_lock(hashtextextended('invoice:' || target_invoice_id, 0));
  end if;
  select * into a from public.program_checkout_attempts where id = target_attempt_id for update;
  if not found or a.status in ('held', 'failed', 'expired') then return false; end if;
  if target_amount_cents is null or target_currency is null or target_customer_id is null
     or target_merchant_account_id is null or target_livemode is null
     or a.price_cents is distinct from target_amount_cents
     or a.currency is distinct from lower(target_currency)
     or a.merchant_account_id is distinct from target_merchant_account_id
     or a.connected_account_id is distinct from target_connected_account_id
     or a.livemode is distinct from target_livemode
     or a.stripe_customer_id is distinct from target_customer_id then return false; end if;
  expected_mode := case when a.pricing_mode = 'monthly' then 'subscription' else 'payment' end;
  if target_checkout_mode is distinct from expected_mode or a.stripe_session_id is null then return false; end if;
  if a.pricing_mode = 'one_time' then
    if target_subscription_id is not null or target_invoice_id is not null or target_paid_through is not null
       or a.stripe_payment_intent_id is distinct from target_payment_intent_id then return false; end if;
  else
    if target_subscription_id is null or target_paid_through is null or target_invoice_id is null or target_invoice_id = ''
       or a.stripe_subscription_id is distinct from target_subscription_id then return false; end if;
  end if;
  if exists (select 1 from public.program_access_grants existing_grant
      where existing_grant.source_attempt_id = a.id and existing_grant.status = 'held') then return false; end if;

  select * into r from public.program_payment_records existing_record
  where existing_record.stripe_payment_intent_id = target_payment_intent_id
     or (target_invoice_id is not null and existing_record.stripe_invoice_id = target_invoice_id)
  limit 1;
  if found then
    if r.attempt_id is distinct from a.id or r.stripe_payment_intent_id is distinct from target_payment_intent_id
       or r.stripe_invoice_id is distinct from target_invoice_id
       or r.amount_cents is distinct from target_amount_cents or r.currency is distinct from lower(target_currency)
       or r.period_end is distinct from target_paid_through then return false; end if;
    select * into g from public.program_access_grants existing_grant where existing_grant.source_attempt_id = a.id;
    if not found or g.status <> 'active' then return false; end if;
    if exists (select 1 from public.program_billing_events e where e.stripe_event_id = target_event_id) then
      return exists (select 1 from public.program_billing_events e
        where e.stripe_event_id = target_event_id and e.attempt_id = a.id and e.event_type = target_event_type);
    end if;
    insert into public.program_billing_events(stripe_event_id, attempt_id, event_type)
    values (target_event_id, a.id, target_event_type);
    return true;
  end if;

  if exists (select 1 from public.program_billing_events e where e.stripe_event_id = target_event_id) then
    return false;
  end if;
  insert into public.program_billing_events(stripe_event_id, attempt_id, event_type)
  values (target_event_id, a.id, target_event_type);

  if a.pricing_mode = 'one_time' then
    insert into public.program_payment_records(attempt_id, stripe_invoice_id, stripe_payment_intent_id, amount_cents, currency)
    values (a.id, null, target_payment_intent_id, target_amount_cents, lower(target_currency))
    on conflict do nothing;
    insert into public.program_access_grants(
      program_id, member_id, source_type, status, source_attempt_id, offer_revision,
      price_cents, currency, merchant_account_id, connected_account_id, livemode, stripe_customer_id
    ) values (
      a.program_id, a.member_id, 'one_time', 'active', a.id, a.offer_revision,
      a.price_cents, a.currency, a.merchant_account_id, a.connected_account_id, a.livemode, target_customer_id
    ) on conflict (source_attempt_id) do update set
      updated_at = now()
    where public.program_access_grants.status = 'active';
  else
    insert into public.program_payment_records(attempt_id, stripe_invoice_id, stripe_payment_intent_id, amount_cents, currency, period_end)
    values (a.id, target_invoice_id, target_payment_intent_id, target_amount_cents, lower(target_currency), target_paid_through)
    on conflict do nothing;
    insert into public.program_access_grants(
      program_id, member_id, source_type, status, source_attempt_id, offer_revision,
      price_cents, currency, merchant_account_id, connected_account_id, livemode, stripe_customer_id,
      stripe_subscription_id, paid_through
    ) values (
      a.program_id, a.member_id, 'monthly', 'active', a.id, a.offer_revision,
      a.price_cents, a.currency, a.merchant_account_id, a.connected_account_id, a.livemode,
      target_customer_id, target_subscription_id, target_paid_through
    ) on conflict (source_attempt_id) do update set
      paid_through = greatest(public.program_access_grants.paid_through, excluded.paid_through),
      updated_at = now()
    where public.program_access_grants.status = 'active';
  end if;
  select * into g from public.program_access_grants where source_attempt_id = a.id;
  if not found or g.status <> 'active' then return false; end if;
  update public.program_checkout_attempts set
    stripe_payment_intent_id = target_payment_intent_id,
    stripe_invoice_id = coalesce(target_invoice_id, stripe_invoice_id),
    stripe_customer_id = target_customer_id,
    stripe_subscription_id = coalesce(target_subscription_id, stripe_subscription_id),
    paid_through = case when a.pricing_mode = 'monthly' then greatest(coalesce(paid_through, target_paid_through), target_paid_through) else null end,
    subscription_state = case when a.pricing_mode = 'monthly' then coalesce(subscription_state, 'active') else subscription_state end,
    status = 'settled', updated_at = now()
  where id = a.id;

  insert into public.program_enrollments(program_id, member_id, started_on)
  values (a.program_id, a.member_id, program_start)
  on conflict (program_id, member_id) do nothing;
  return true;
end;
$$;
revoke all on function public.grant_program_payment(uuid, text, text, text, text, integer, text, text, text, boolean, text, timestamptz, text, text) from public;
grant execute on function public.grant_program_payment(uuid, text, text, text, text, integer, text, text, text, boolean, text, timestamptz, text, text) to service_role;

create or replace function public.hold_program_payment(
  target_attempt_id uuid, target_session_id text, target_payment_intent_id text,
  target_subscription_id text, target_customer_id text, target_amount_cents integer,
  target_currency text, target_merchant_account_id text, target_connected_account_id text,
  target_livemode boolean, target_event_id text, target_event_type text
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  a public.program_checkout_attempts%rowtype;
begin
  if target_attempt_id is null
     or target_session_id is null or target_session_id = ''
     or target_payment_intent_id is null or target_payment_intent_id = ''
     or target_customer_id is null or target_customer_id = ''
     or target_amount_cents is null or target_currency is null
     or target_merchant_account_id is null or target_livemode is null
     or target_event_id is null or target_event_id = '' or target_event_type is null then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended(target_payment_intent_id, 0));
  select * into a from public.program_checkout_attempts where id = target_attempt_id for update;
  if not found or a.merchant_account_id is distinct from target_merchant_account_id
     or a.connected_account_id is distinct from target_connected_account_id
     or a.livemode is distinct from target_livemode
     or a.price_cents is distinct from target_amount_cents
     or a.currency is distinct from lower(target_currency)
     or (a.stripe_session_id is not null and a.stripe_session_id is distinct from target_session_id)
     or (a.stripe_customer_id is not null and a.stripe_customer_id is distinct from target_customer_id)
     or (a.pricing_mode = 'one_time' and (
       target_subscription_id is not null
       or a.stripe_subscription_id is not null
       or (a.stripe_payment_intent_id is not null and a.stripe_payment_intent_id is distinct from target_payment_intent_id)
     ))
     or (a.pricing_mode = 'monthly' and (
       target_subscription_id is null or target_subscription_id = ''
       or (a.stripe_subscription_id is not null and a.stripe_subscription_id is distinct from target_subscription_id)
     ))
     or (
       a.stripe_payment_intent_id is not null
       and a.stripe_payment_intent_id is distinct from target_payment_intent_id
       and not exists (
         select 1 from public.program_payment_records r
         where r.attempt_id = a.id and r.stripe_payment_intent_id = target_payment_intent_id
       )
       and not (
         a.pricing_mode = 'monthly'
         and (a.stripe_subscription_id is null or a.stripe_subscription_id = target_subscription_id)
       )
     ) then
    return false;
  end if;
  if exists (select 1 from public.program_billing_events e where e.stripe_event_id = target_event_id) then
    return exists (select 1 from public.program_billing_events e
      where e.stripe_event_id = target_event_id and e.attempt_id = a.id and e.event_type = target_event_type
        and e.stripe_session_id is not distinct from target_session_id
        and e.stripe_payment_intent_id is not distinct from target_payment_intent_id
        and e.stripe_subscription_id is not distinct from target_subscription_id
        and e.stripe_customer_id is not distinct from target_customer_id);
  end if;
  insert into public.program_billing_events(
    stripe_event_id, attempt_id, event_type, stripe_session_id, stripe_payment_intent_id,
    stripe_subscription_id, stripe_customer_id
  ) values (
    target_event_id, a.id, target_event_type, target_session_id, target_payment_intent_id,
    target_subscription_id, target_customer_id
  );
  update public.program_checkout_attempts set
    stripe_session_id = coalesce(stripe_session_id, target_session_id),
    stripe_payment_intent_id = coalesce(stripe_payment_intent_id, target_payment_intent_id),
    stripe_subscription_id = coalesce(stripe_subscription_id, target_subscription_id),
    stripe_customer_id = coalesce(stripe_customer_id, target_customer_id),
    status = 'held', updated_at = now()
  where id = a.id;
  update public.program_access_grants set status = 'held', updated_at = now()
  where source_attempt_id = a.id;
  return true;
end;
$$;
revoke all on function public.hold_program_payment(uuid, text, text, text, text, integer, text, text, text, boolean, text, text) from public;
grant execute on function public.hold_program_payment(uuid, text, text, text, text, integer, text, text, text, boolean, text, text) to service_role;

create or replace function public.ensure_program_enrollment(target_program_id uuid, target_member_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  enrollment public.program_enrollments%rowtype;
begin
  if not private.has_role(target_member_id, 'member')
     or not private.has_program_paid_access(target_program_id, target_member_id) then
    raise exception 'paid program access required' using errcode = '42501';
  end if;
  insert into public.program_enrollments(program_id, member_id, started_on)
  values(target_program_id, target_member_id, (now() at time zone 'America/New_York')::date)
  on conflict(program_id, member_id) do update set program_id = excluded.program_id
  returning * into enrollment;
  return enrollment.id;
end;
$$;
revoke all on function public.ensure_program_enrollment(uuid, uuid) from public;
grant execute on function public.ensure_program_enrollment(uuid, uuid) to service_role;

-- Reject recognizable payment solicitations in server-authored program copy and day text.
create or replace function private.reject_external_program_payments()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'programs' then
    if private.contains_external_payment_request(new.title || ' ' || coalesce(new.description, '')) then
      raise exception 'external payment instructions are not allowed' using errcode = '22023';
    end if;
  else
    if private.contains_external_payment_request(new.title || ' ' || coalesce(new.instructions, '')) then
      raise exception 'external payment instructions are not allowed' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;
create trigger programs_no_external_payment_copy
before insert or update of title, description on public.programs
for each row execute function private.reject_external_program_payments();
create trigger program_days_no_external_payment_copy
before insert or update of title, instructions, video_id on public.program_days
for each row execute function private.reject_external_program_payments();
