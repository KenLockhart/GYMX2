-- An organization-owned account has a permanent, non-billable grant tied to
-- its existing profile ID. Changing names, email aliases or roles cannot create one.
-- Only a database operator can record or revoke a grant. Do not seed identities here.
create table public.gymx2_house_accounts (
  member_id uuid primary key references public.profiles(id) on delete cascade,
  tier text not null check (tier in ('coach','nutritionist','coach_nutritionist','regular')),
  granted_at timestamptz not null default now(),
  granted_by text not null default current_user,
  grant_reason text not null check (length(trim(grant_reason)) > 0),
  revoked_at timestamptz
);
alter table public.gymx2_house_accounts enable row level security;
revoke all on table public.gymx2_house_accounts from public, anon, authenticated, service_role;
grant select on table public.gymx2_house_accounts to service_role;

create or replace function private.gymx2_house_tier(person uuid)
returns text language sql stable security definer set search_path = '' as $$
  select h.tier from public.gymx2_house_accounts h where h.member_id=person
  and h.revoked_at is null and not exists (
    select 1 from public.platform_membership_deletion_locks l where l.member_id=person
  )
$$;
revoke all on function private.gymx2_house_tier(uuid) from public, anon, authenticated;

create or replace function private.gymx2_access_state(person uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when u.deleted_at is not null or u.banned_until>now()
      or u.raw_app_meta_data->>'gymx2_free_invite_account_closed'='true' then 'closed'
    when p.role='admin' and u.email_confirmed_at is not null then 'admin'
    when private.gymx2_house_tier(person) is not null then
      case when u.email_confirmed_at is null then 'verify' else 'house' end
    when k.kind is null then 'pending'
    when u.email_confirmed_at is null then 'verify'
    when p.role='coach' and not exists (
      select 1 from public.platform_memberships m where m.member_id=p.id and m.status='active'
        and m.current_period_end>now() and private.professional_tier_covers(m.tier,private.gymx2_billing_plan(p.id))
    ) then 'pending'
    else k.kind end
  from public.profiles p join auth.users u on u.id=p.id
  cross join lateral (select private.gymx2_membership_kind(p.id) as kind) k
  where p.id=person
$$;

create or replace function private.gymx2_signed_access()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.gymx2_access_state(auth.uid()) in ('paid','invite','admin','house'),false)
$$;

create or replace function private.has_platform_tier(target_member_id uuid, minimum_tier text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when auth.role()='authenticated' and target_member_id is distinct from auth.uid()
      and not private.is_admin() then false
    when private.gymx2_house_tier(target_member_id) is not null then
      minimum_tier = 'regular' or (minimum_tier='premium' and private.gymx2_house_tier(target_member_id)<>'regular') or private.professional_tier_covers(
        private.gymx2_house_tier(target_member_id), minimum_tier)
    when private.gymx2_membership_kind(target_member_id) is null then false
    else exists (
      select 1 from public.platform_memberships m
      where m.member_id=target_member_id and m.status='active' and m.current_period_end>now()
        and (minimum_tier='regular' or (minimum_tier='premium' and m.tier in ('premium','coach','nutritionist','coach_nutritionist'))
          or (minimum_tier in ('coach','nutritionist','coach_nutritionist')
              and private.professional_tier_covers(m.tier,minimum_tier)))
    ) end
$$;

-- An internal account can never create a new platform checkout, including on a different tier.
CREATE OR REPLACE FUNCTION public.reserve_platform_checkout(target_member_id uuid, target_tier text, target_customer_id text DEFAULT NULL::text, target_customer_email text DEFAULT NULL::text)
 RETURNS TABLE(outcome text, request_id uuid, stripe_session_id text, expires_at timestamp with time zone, existing_tier text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  pending public.platform_checkout_attempts%rowtype;
  new_request_id uuid;
  new_expiry timestamptz;
begin
  if target_tier not in ('regular', 'premium', 'coach', 'nutritionist', 'coach_nutritionist') then
    raise exception 'Invalid platform tier';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(target_member_id::text, 0));

  if exists (
    select 1 from public.platform_membership_deletion_locks pdl
    where pdl.member_id = target_member_id
  ) then
    return query select 'account_deleting'::text, null::uuid, null::text, null::timestamptz, null::text;
    return;
  end if;

  if exists (
    select 1
    from public.platform_memberships pm
    where pm.member_id = target_member_id
      and pm.status not in ('canceled', 'incomplete_expired')
  ) then
    return query select 'subscription_pending'::text, null::uuid, null::text, null::timestamptz, null::text;
    return;
  end if;

  if private.gymx2_house_tier(target_member_id) is not null or
     private.has_platform_tier(target_member_id, target_tier) then
    return query select 'already_entitled'::text, null::uuid, null::text, null::timestamptz, null::text;
    return;
  end if;

  select * into pending
  from public.platform_checkout_attempts pca
  where pca.member_id = target_member_id
  for update;

  if found then
    -- An expired reservation cannot be discarded here: its Stripe session may have completed and
    -- charged while webhook delivery was delayed. The server must retrieve and verify that exact
    -- session, then release this request only after confirming expiry or reconciling completion.
    return query
      select 'pending'::text, pending.request_id, pending.stripe_session_id,
             pending.expires_at, pending.tier;
    return;
  end if;

  new_request_id := gen_random_uuid();
  -- Leave one hour of headroom below Stripe's 24-hour Checkout ceiling so creation latency cannot
  -- produce a session that outlives the reservation that authorizes it.
  new_expiry := now() + interval '23 hours';
  insert into public.platform_checkout_attempts (
    member_id, tier, request_id, stripe_customer_id, customer_email, expires_at
  ) values (
    target_member_id, target_tier, new_request_id, target_customer_id,
    target_customer_email, new_expiry
  );

  return query
    select 'reserved'::text, new_request_id, null::text, new_expiry, target_tier;
end;
$function$;
notify pgrst,'reload schema';
