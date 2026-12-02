-- Private, product-specific interest requests for two legacy display-only Gear items.
-- This migration adds no order, checkout, fulfillment, notification, or catalog behavior.

create table private.armory_waitlist_requests (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null check (item_id in (
    'c40fc99b-48b9-4cce-8541-4cc253195a7b'::uuid,
    '380965b4-ad9f-46c9-a93a-5f73ac3638e7'::uuid
  )),
  contact_name text not null check (char_length(btrim(contact_name)) between 1 and 100),
  email text not null check (
    char_length(email) between 3 and 254 and email = lower(btrim(email)) and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  ),
  phone text not null check (phone ~ '^\+?[1-9][0-9]{6,14}$'),
  created_at timestamptz not null default now(),
  unique (item_id, email)
);

create index armory_waitlist_requests_item_created_idx
  on private.armory_waitlist_requests (item_id, created_at desc);

create table private.armory_waitlist_rate_buckets (
  ip_hash text primary key check (ip_hash ~ '^[0-9a-f]{64}$'),
  window_started_at timestamptz not null,
  request_count smallint not null check (request_count between 1 and 5)
);

alter table private.armory_waitlist_requests enable row level security;
alter table private.armory_waitlist_rate_buckets enable row level security;
revoke all on private.armory_waitlist_requests, private.armory_waitlist_rate_buckets
  from public, anon, authenticated, service_role;

create function public.submit_armory_waitlist_request(
  target_item_id uuid,
  target_contact_name text,
  target_email text,
  target_phone text,
  target_ip_hash text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_name text := btrim(regexp_replace(coalesce(target_contact_name, ''), '[[:space:]]+', ' ', 'g'));
  normalized_email text := lower(btrim(coalesce(target_email, '')));
  normalized_phone text := coalesce(target_phone, '');
  active_window timestamptz;
  request_count smallint;
  inserted_id uuid;
begin
  if target_item_id not in (
    'c40fc99b-48b9-4cce-8541-4cc253195a7b'::uuid,
    '380965b4-ad9f-46c9-a93a-5f73ac3638e7'::uuid
  ) then
    return 'unavailable';
  end if;
  if char_length(normalized_name) not between 1 and 100
    or char_length(normalized_email) not between 3 and 254
    or normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or normalized_phone !~ '^\+?[1-9][0-9]{6,14}$'
    or coalesce(target_ip_hash, '') !~ '^[0-9a-f]{64}$' then
    return 'invalid';
  end if;

  -- Lock the product row and prove it is still a public Gear preview before accepting PII.
  perform item.id
  from public.armory_items item
  where item.id = target_item_id and item.kind = 'preview' and item.category = 'gear'
  for share;
  if not found or not exists (
    select 1 from public.public_armory_catalog public_item
    where public_item.id = target_item_id
      and public_item.kind = 'preview'
      and public_item.category = 'gear'
      and public_item.required_membership_tier = 'everyone'
  ) then
    return 'unavailable';
  end if;

  -- Serialize client retries and expire old hashes even if the request is a duplicate.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(target_ip_hash, 0));
  delete from private.armory_waitlist_rate_buckets
    where window_started_at < now() - interval '2 hours';

  -- The same address/item retry is idempotent and does not spend the rate budget.
  if exists (
    select 1 from private.armory_waitlist_requests request
    where request.item_id = target_item_id and request.email = normalized_email
  ) then
    return 'duplicate';
  end if;

  -- Read the rate bucket only after acquiring the same per-IP transaction lock.
  select bucket.window_started_at, bucket.request_count
    into active_window, request_count
  from private.armory_waitlist_rate_buckets bucket
  where bucket.ip_hash = target_ip_hash
  for update;
  if found and active_window > now() - interval '1 hour' and request_count >= 5 then
    return 'limited';
  end if;

  insert into private.armory_waitlist_requests (item_id, contact_name, email, phone)
  values (target_item_id, normalized_name, normalized_email, normalized_phone)
  on conflict (item_id, email) do nothing
  returning id into inserted_id;
  if inserted_id is null then
    return 'duplicate';
  end if;

  insert into private.armory_waitlist_rate_buckets (ip_hash, window_started_at, request_count)
  values (target_ip_hash, now(), 1)
  on conflict (ip_hash) do update set
    window_started_at = case
      when private.armory_waitlist_rate_buckets.window_started_at <= now() - interval '1 hour' then now()
      else private.armory_waitlist_rate_buckets.window_started_at
    end,
    request_count = case
      when private.armory_waitlist_rate_buckets.window_started_at <= now() - interval '1 hour' then 1
      else private.armory_waitlist_rate_buckets.request_count + 1
    end;
  return 'saved';
end;
$$;
revoke all on function public.submit_armory_waitlist_request(uuid, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.submit_armory_waitlist_request(uuid, text, text, text, text)
  to service_role;

create function public.list_armory_waitlist_requests()
returns table (
  request_id uuid,
  item_id uuid,
  item_title text,
  contact_name text,
  email text,
  phone text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not coalesce((select private.is_admin()), false) then
    raise exception 'Admin required' using errcode = '42501';
  end if;
  return query
    select request.id, request.item_id, item.title, request.contact_name, request.email,
      request.phone, request.created_at
    from private.armory_waitlist_requests request
    left join public.armory_items item on item.id = request.item_id
    order by request.created_at desc, request.id desc;
end;
$$;
revoke all on function public.list_armory_waitlist_requests() from public, anon, service_role;
grant execute on function public.list_armory_waitlist_requests() to authenticated;

