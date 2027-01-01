-- Only the Stripe reconciliation service can record a scheduled retry. Keep
-- evidence outside the client API, bound to one previously paid subscription
-- and the exact revision returned by the existing subscription synchronizer.
create table private.platform_renewal_retries (
  membership_id uuid primary key references public.platform_memberships(id) on delete cascade,
  revision bigint not null,
  paid_tier text not null check (paid_tier in ('regular','premium','coach','nutritionist','coach_nutritionist')),
  paid_invoice text not null check (paid_invoice ~ '^in_[A-Za-z0-9]+$'),
  open_invoice text not null check (open_invoice ~ '^in_[A-Za-z0-9]+$' and open_invoice <> paid_invoice),
  paid_through timestamptz not null,
  next_attempt timestamptz not null check (next_attempt > paid_through),
  verified_at timestamptz not null default now()
);
alter table private.platform_renewal_retries enable row level security;
revoke all on private.platform_renewal_retries from public, anon, authenticated, service_role;

-- A missing proof never changes the semantics of sync_platform_membership.
-- Updating the subscription increments its revision, retiring the old proof
-- even when a provider leaves the final exhausted invoice marked past_due.
create function public.sync_platform_renewal_retry(
  target_member_id uuid, target_tier text, target_subscription_id text,
  target_customer_id text, target_price_id text, target_status text,
  target_current_period_end timestamptz, target_cancel_at_period_end boolean,
  target_event_created bigint, target_event_id text, target_checkout_request_id uuid,
  target_expected_revision bigint, target_retry jsonb
) returns text language plpgsql security definer set search_path='' as $$
declare
  result text;
  through_date timestamptz := (target_retry->>'paid_through')::timestamptz;
  next_date timestamptz := (target_retry->>'next_attempt')::timestamptz;
begin
  if target_status is distinct from 'past_due' or target_expected_revision is null
      or through_date is null or through_date > now() or not isfinite(through_date)
      or next_date is null or not isfinite(next_date) or next_date <= now()
      or next_date > target_current_period_end
      or (target_retry->>'amount_paid')::bigint is null or (target_retry->>'amount_paid')::bigint <= 0
      or (target_retry->>'amount_remaining')::bigint is null or (target_retry->>'amount_remaining')::bigint <= 0
      or target_retry->>'billing_reason' is distinct from 'subscription_cycle' then
    raise exception 'Invalid renewal evidence';
  end if;

  if not exists (
    select 1 from public.platform_memberships m
    where m.stripe_subscription_id=target_subscription_id and m.member_id=target_member_id
      and m.stripe_customer_id=target_customer_id and m.state_revision=target_expected_revision
      and m.status in ('active','past_due')
  ) then return 'conflict'; end if;
  result := public.sync_platform_membership(target_member_id,target_tier,target_subscription_id,
    target_customer_id,target_price_id,target_status,target_current_period_end,target_cancel_at_period_end,
    target_event_created,target_event_id,target_checkout_request_id,target_expected_revision);
  if result <> 'applied' then return result; end if;

  insert into private.platform_renewal_retries
    (membership_id,revision,paid_tier,paid_invoice,open_invoice,paid_through,next_attempt)
  select m.id,m.state_revision,target_retry->>'paid_tier',target_retry->>'paid_invoice',
    target_retry->>'open_invoice',through_date,next_date
  from public.platform_memberships m where m.stripe_subscription_id=target_subscription_id
    and m.member_id=target_member_id and m.stripe_customer_id=target_customer_id
    and m.state_revision=target_expected_revision+1 and m.status='past_due'
  on conflict(membership_id) do update set revision=excluded.revision,paid_tier=excluded.paid_tier,
    paid_invoice=excluded.paid_invoice,open_invoice=excluded.open_invoice,paid_through=excluded.paid_through,
    next_attempt=excluded.next_attempt,verified_at=now();
  if not found then raise exception 'Renewal revision conflict'; end if;
  return result;
end;
$$;
revoke all on function public.sync_platform_renewal_retry(uuid,text,text,text,text,text,timestamptz,boolean,bigint,text,uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.sync_platform_renewal_retry(uuid,text,text,text,text,text,timestamptz,boolean,bigint,text,uuid,bigint,jsonb) to service_role;

-- This is the sole authority for the temporary tier. No extension into
-- another unpaid period, and no trial, unconverted comp or deletion lock.
create function private.gymx2_renewal_window(person uuid)
returns table(tier text, retry_until timestamptz)
language sql stable security definer set search_path='' as $$
  select r.paid_tier,r.next_attempt
  from public.platform_memberships m
  join private.platform_renewal_retries r on r.membership_id=m.id and r.revision=m.state_revision
  join auth.users u on u.id=m.member_id
  where m.member_id=person and m.status='past_due'
    and r.paid_through<=now() and r.next_attempt>now() and r.next_attempt<=m.current_period_end
    and (m.cancel_at is null or m.cancel_at>now())
    and u.email_confirmed_at is not null and u.deleted_at is null
    and (u.banned_until is null or u.banned_until<=now())
    and (u.raw_app_meta_data->>'gymx2_free_invite_account_closed') is distinct from 'true'
    and not exists (select 1 from public.platform_membership_deletion_locks l where l.member_id=person)
    and not exists (select 1 from public.platform_memberships a where a.member_id=person
                    and a.status='active' and a.current_period_end>now())
    and ((m.free_invite_id is null and m.comp_started_at is null)
      or exists (select 1 from public.free_invites i where i.id=m.free_invite_id
        and i.redeemed_by=person and i.stripe_subscription_id=m.stripe_subscription_id
        and i.stripe_customer_id=m.stripe_customer_id and i.status='converted'
        and i.first_charge_verified_at is not null and i.first_charge_amount_cents>0))
  order by r.paid_through desc, r.verified_at desc limit 1;
$$;
revoke all on function private.gymx2_renewal_window(uuid) from public,anon,authenticated;

create function public.service_gymx2_renewal_access(person uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select to_jsonb(w) from private.gymx2_renewal_window(person) w;
$$;
revoke all on function public.service_gymx2_renewal_access(uuid) from public,anon,authenticated;
grant execute on function public.service_gymx2_renewal_access(uuid) to service_role;

CREATE OR REPLACE FUNCTION private.gymx2_access_state(person uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when u.deleted_at is not null or u.banned_until>now()
      or u.raw_app_meta_data->>'gymx2_free_invite_account_closed'='true' then 'closed'
    when p.role='admin' and u.email_confirmed_at is not null then 'admin'
    when private.gymx2_house_tier(person) is not null then
      case when u.email_confirmed_at is null then 'verify' else 'house' end
    when private.deferred_coach_end(person) is not null then 'invite'
    when k.kind is null and exists (
      select 1 from private.gymx2_renewal_window(p.id) w
      where p.role<>'coach' or private.professional_tier_covers(w.tier,private.gymx2_billing_plan(p.id))
    ) then 'retry'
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
$function$;

CREATE OR REPLACE FUNCTION private.has_platform_tier(target_member_id uuid, minimum_tier text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when auth.role()='authenticated' and target_member_id is distinct from auth.uid()
      and not private.is_admin() then false
    when private.gymx2_house_tier(target_member_id) is not null then
      minimum_tier = 'regular' or (minimum_tier='premium' and private.gymx2_house_tier(target_member_id)<>'regular') or private.professional_tier_covers(
        private.gymx2_house_tier(target_member_id), minimum_tier)
    when private.deferred_coach_end(target_member_id) is not null then
      minimum_tier in ('regular','premium','coach')
    when private.gymx2_membership_kind(target_member_id) is null then exists (
      select 1 from private.gymx2_renewal_window(target_member_id) w
      where minimum_tier='regular' or (minimum_tier='premium' and w.tier<>'regular')
        or (minimum_tier in ('coach','nutritionist','coach_nutritionist')
          and private.professional_tier_covers(w.tier,minimum_tier))
    )
    else exists (
      select 1 from public.platform_memberships m
      where m.member_id=target_member_id and m.status='active' and m.current_period_end>now()
        and (minimum_tier='regular' or (minimum_tier='premium' and m.tier in ('premium','coach','nutritionist','coach_nutritionist'))
          or (minimum_tier in ('coach','nutritionist','coach_nutritionist')
              and private.professional_tier_covers(m.tier,minimum_tier)))
    ) end
$function$;

CREATE OR REPLACE FUNCTION private.gymx2_signed_access()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(private.gymx2_access_state(auth.uid()) in ('paid','retry','invite','admin','house'),false)
$function$;

CREATE OR REPLACE FUNCTION private.coach_membership_paid(target_coach_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with plan as (select private.registration_plan(target_coach_id) as value)
  select plan.value is not null
    and not exists (
      select 1 from public.platform_membership_deletion_locks pdl
      where pdl.member_id = target_coach_id
    )
    and (
      (plan.value='coach' and private.deferred_coach_end(target_coach_id) is not null)
      or exists (select 1 from private.gymx2_renewal_window(target_coach_id) w
                 where private.professional_tier_covers(w.tier,plan.value))
      or exists (
        select 1 from public.platform_memberships pm
        where pm.member_id = target_coach_id
          and private.professional_tier_covers(pm.tier, plan.value)
          and pm.status = 'active'
          and pm.current_period_end > now()
      )
      or exists (
        select 1 from public.platform_test_entitlements pte
        where pte.member_id = target_coach_id
          and private.professional_tier_covers(pte.tier, plan.value)
          and pte.revoked_at is null
      )
    )
  from plan;
$function$;

CREATE OR REPLACE FUNCTION private.has_current_nutrition_membership(target_coach_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with activation as (
    select a.plan
    from public.coach_activations a
    where a.coach_id = target_coach_id
  )
  select case
    when not exists (select 1 from activation) then true
    when (select plan from activation) = 'coach' then
      not exists (
        select 1
        from public.platform_membership_deletion_locks pdl
        where pdl.member_id = target_coach_id
      )
      and (
        exists (
          select 1
          from public.platform_memberships pm
          where pm.member_id = target_coach_id
            and pm.tier = 'coach_nutritionist'
            and pm.status = 'active'
            and pm.current_period_end > now()
        )
        or exists (select 1 from private.gymx2_renewal_window(target_coach_id) w
                   where w.tier='coach_nutritionist')
        or exists (
          select 1
          from public.platform_test_entitlements pte
          where pte.member_id = target_coach_id
            and pte.tier = 'coach_nutritionist'
            and pte.revoked_at is null
        )
      )
    when (select plan from activation) in ('nutritionist', 'coach_nutritionist') then
      private.coach_in_good_standing(target_coach_id)
    else false
  end;
$function$;

CREATE OR REPLACE FUNCTION private.gymx2_support_target(support_id uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select s.target_id from private.gymx2_owner_sessions s
  where s.id=support_id and s.actor_id=auth.uid() and s.login_id=private.gymx2_owner_login()
    and s.ended_at is null and s.expires_at>now()
    and private.gymx2_access_state(s.target_id) in ('paid','retry','invite','house','admin','pending','verify')
    and not exists (select 1 from public.platform_membership_deletion_locks l where l.member_id=s.target_id)
$function$;

CREATE OR REPLACE FUNCTION public.gymx2_owner_support_edit(support_id uuid, target_user_id uuid, expected_updated_at timestamp with time zone, changes jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p public.profiles%rowtype; updated public.profiles%rowtype; fields text[]; item record;
begin
  perform 1 from private.gymx2_owner_sessions s where s.id=support_id and s.actor_id=auth.uid() for update;
  if target_user_id is null or private.gymx2_support_target(support_id) is distinct from target_user_id then
    raise exception 'Invalid support session' using errcode='42501';
  end if;
  select * into p from public.profiles where id=target_user_id for update;
  if not found or p.role='admin' or private.gymx2_access_state(target_user_id) not in ('paid','retry','house','invite')
     or p.updated_at is distinct from expected_updated_at or changes is null or jsonb_typeof(changes)<>'object' then
    return false;
  end if;
  for item in select key,value from jsonb_each(changes) loop
    if item.key not in ('display_name','bio','locale','website_url','instagram_url','youtube_url','tiktok_url','x_url','experience','focus')
      or jsonb_typeof(item.value) not in ('string','null')
      or (item.key in ('experience','focus') and p.role<>'member') then
      raise exception 'Unsupported profile change' using errcode='42501';
    end if;
    if item.key like '%_url' and item.value<>'null'::jsonb and
       (length(changes->>item.key)>300 or changes->>item.key !~ '^https://[^[:space:]]+$') then return false; end if;
  end loop;
  updated:=jsonb_populate_record(p,changes);
  if updated.display_name is null or char_length(btrim(updated.display_name)) not between 1 and 80
     or updated.bio is null or char_length(updated.bio)>1000 or updated.locale is null
     or updated.locale not in ('en','es') then return false; end if;
  select array_agg(key order by key) into fields from jsonb_object_keys(changes) as k(key)
    where to_jsonb(p)->key is distinct from to_jsonb(updated)->key;
  if fields is null then return true; end if;
  update public.profiles set display_name=updated.display_name,bio=updated.bio,locale=updated.locale,
    website_url=updated.website_url,instagram_url=updated.instagram_url,youtube_url=updated.youtube_url,
    tiktok_url=updated.tiktok_url,x_url=updated.x_url,experience=updated.experience,focus=updated.focus
    where id=target_user_id and role<>'admin';
  if not found then return false; end if;
  insert into private.gymx2_owner_edits(support_id,fields) values (support_id,fields);
  return true;
end $function$;

CREATE OR REPLACE FUNCTION private.sharing_audience_classes(p_user_id uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  account_role text;
  coach_requested boolean;
  classes text[] := array[]::text[];
  coach_ok boolean := false;
  nutrition_ok boolean := false;
  activation_gate_open boolean := false;
begin
  if p_user_id is null or not coalesce(private.gymx2_access_state(p_user_id) in ('paid','retry','invite','house'), false)
    then return classes; end if;
  select p.role::text, p.coach_requested into account_role, coach_requested
  from public.profiles p where p.id = p_user_id;
  if not found or account_role in ('admin', 'moderator') then return classes; end if;
  if account_role = 'member'
    and (select private.has_platform_tier(p_user_id, 'regular'))
    and (not coach_requested or (select private.registration_plan(p_user_id)) is null) then
    classes := array_append(classes, 'member');
  elsif account_role = 'coach' then
    select not exists (
      select 1 from public.coach_activations a
      where a.coach_id = p_user_id and a.activated_at is null
    ) into activation_gate_open;
    if activation_gate_open then
      coach_ok := (select private.has_professional_capability(p_user_id, 'fitness_training'));
      nutrition_ok := (select private.has_professional_capability(p_user_id, 'nutrition_education'));
    end if;
    if coach_ok then classes := array_append(classes, 'coach'); end if;
    if nutrition_ok then classes := array_append(classes, 'nutritionist'); end if;
    if coach_ok and nutrition_ok then classes := array_append(classes, 'dual'); end if;
  end if;
  if exists (
    select 1 from public.affiliates a
    where a.user_id = p_user_id and a.status::text = 'approved' and a.removed_at is null
  ) then
    classes := array_append(classes, 'affiliate');
  end if;
  return classes;
end;
$function$;

-- Recover missing webhook deliveries and load existing retries after rollout.
-- The cron follows the oldest outstanding checks, not a fixed list of users.
create function public.service_due_platform_renewals()
returns table(member_id uuid,stripe_customer_id text,stripe_subscription_id text)
language sql stable security definer set search_path='' as $$
  select m.member_id,m.stripe_customer_id,m.stripe_subscription_id
  from public.platform_memberships m
  left join private.platform_renewal_retries r on r.membership_id=m.id and r.revision=m.state_revision
  where m.status='past_due' and m.current_period_end>now()
    and not exists (select 1 from public.platform_membership_deletion_locks l where l.member_id=m.member_id)
    and ((r.membership_id is null and m.updated_at < now()-interval '4 minutes')
         or r.next_attempt<=now() or r.verified_at<now()-interval '2 hours')
  order by m.updated_at,m.id limit 50;
$$;
revoke all on function public.service_due_platform_renewals() from public,anon,authenticated;
grant execute on function public.service_due_platform_renewals() to service_role;
