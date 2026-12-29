-- A single, operator-approved, non-renewing Coach invite. No seeded identity or
-- public setter. Code rotation preserves the original invite and its recipient.
create table private.deferred_coach_invite (
  singleton boolean primary key default true check (singleton),
  invite_id uuid unique not null references public.free_invites(id) on delete cascade,
  email_normalized text not null check (email_normalized = lower(trim(email_normalized))),
  approved_at timestamptz not null default now()
);
revoke all on private.deferred_coach_invite from public, anon, authenticated, service_role;

create function private.is_deferred_coach_invite(i public.free_invites)
returns boolean language sql stable security definer set search_path = '' as $$
  select i.role='coach' and i.grant_kind='signup' and i.duration_months=6
    and not i.is_lifetime and not i.comp_is_lifetime and i.created_by is not null
    and i.stripe_subscription_id is null and i.stripe_customer_id is null
    and i.stripe_coupon_id is null and i.stripe_schedule_id is null
    and i.email_normalized=lower(trim(i.email))
    and exists (select 1 from private.deferred_coach_invite d
      where d.invite_id=i.id and d.email_normalized=i.email_normalized)
$$;
revoke all on function private.is_deferred_coach_invite(public.free_invites) from public,anon,authenticated,service_role;

-- The signup action calls this only after rate-limited invite validation. Recheck
-- the current code here and lock the same generation in the account transaction.
create function public.service_deferred_coach_claim(target_code_hash text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id',i.id,'generation',i.code_generation)
  from public.free_invites i
  where auth.role()='service_role' and i.code_hash=target_code_hash
    and i.status='pending' and i.expires_at>now() and i.redeemed_by is null
    and private.is_deferred_coach_invite(i)
$$;
revoke all on function public.service_deferred_coach_claim(text) from public,anon,authenticated;
grant execute on function public.service_deferred_coach_claim(text) to service_role;

-- User-editable metadata can never select this path. Existing card-backed
-- redemption guards, subscription records and house grants remain independent.
create function private.bind_deferred_coach_invite()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  claim jsonb := new.raw_app_meta_data->'gymx2_deferred_coach';
  inv public.free_invites%rowtype;
begin
  select * into inv from public.free_invites i
    where i.id=(claim->>'id')::uuid and i.code_generation=(claim->>'generation')::integer
      and i.email_normalized=lower(trim(new.email)) and private.is_deferred_coach_invite(i)
    for update;
  if not found then raise exception 'Invitation unavailable'; end if;

  if tg_op='INSERT' then
    if inv.status<>'pending' or inv.redeemed_by is not null or inv.code_hash is null
      or inv.expires_at is null or inv.expires_at<=now() or new.email_confirmed_at is not null
      or new.raw_app_meta_data ? 'free_invite_redemption_id'
      or new.raw_user_meta_data->>'account_type' is distinct from 'coach'
      or new.raw_user_meta_data->>'coach_requested' is distinct from 'true'
      or exists (select 1 from public.free_invite_redemptions r
        where r.invite_id=inv.id and r.state not in ('cancelled','failed'))
    then raise exception 'Invitation unavailable'; end if;
    update public.free_invites set status='accepted', accepted_at=now(), redeemed_by=new.id,
      code_hash=null where id=inv.id;
    insert into public.free_invite_customer_exclusions(user_id,first_invite_id) values(new.id,inv.id);
    insert into public.free_invite_professional_applicants(user_id,invite_id,role)
      values(new.id,inv.id,'coach');
    insert into public.free_invite_audit_events(invite_id,action,target_user_id,metadata)
      values(inv.id,'redeem',new.id,'{"role":"coach","duration_months":6,"card_deferred":true}');
  elsif inv.status='accepted' and inv.redeemed_by=new.id and inv.comp_started_at is null then
    update public.free_invites set status='active_comp', comp_started_at=now(),
      comp_ends_at=now()+interval '6 months', comp_monthly_value_cents=monthly_price_cents
      where id=inv.id;
    insert into public.free_invite_audit_events(invite_id,action,target_user_id,metadata)
      values(inv.id,'comp_start',new.id,jsonb_build_object('card_deferred',true,
        'comp_ends_at',now()+interval '6 months'));
  end if;
  return new;
end;
$$;
revoke all on function private.bind_deferred_coach_invite() from public,anon,authenticated,service_role;
create trigger gymx2_deferred_coach_signup after insert on auth.users
  for each row when (new.raw_app_meta_data ? 'gymx2_deferred_coach')
  execute function private.bind_deferred_coach_invite();
create trigger gymx2_deferred_coach_verification after update of email_confirmed_at on auth.users
  for each row when (old.email_confirmed_at is null and new.email_confirmed_at is not null
    and new.raw_app_meta_data ? 'gymx2_deferred_coach')
  execute function private.bind_deferred_coach_invite();

-- Check the date on every request, even if the scheduled close job is late.
create function private.deferred_coach_end(person uuid)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select i.comp_ends_at from private.deferred_coach_invite d
  join public.free_invites i on i.id=d.invite_id
  join auth.users u on u.id=i.redeemed_by
  where i.redeemed_by=person and u.email_confirmed_at is not null and u.deleted_at is null
    and (u.banned_until is null or u.banned_until<=now())
    and lower(trim(u.email))=d.email_normalized and i.status='active_comp'
    and private.is_deferred_coach_invite(i) and private.gymx2_billing_plan(person)='coach'
    and i.comp_started_at<=now() and i.comp_ends_at>now()
    and i.comp_ends_at<=i.comp_started_at+interval '6 months'
    and (i.early_end_at is null or i.early_end_at>now())
    and (i.early_end_notice_sent_at is null or i.early_end_notice_end_at>now())
    and not exists(select 1 from public.platform_membership_deletion_locks l where l.member_id=person)
$$;
revoke all on function private.deferred_coach_end(uuid) from public,anon,authenticated,service_role;

create function public.service_deferred_coach_end(person uuid)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select private.deferred_coach_end(person) where auth.role()='service_role'
$$;
revoke all on function public.service_deferred_coach_end(uuid) from public,anon,authenticated;
grant execute on function public.service_deferred_coach_end(uuid) to service_role;

create function public.service_expire_deferred_coach_invite()
returns void language sql security definer set search_path = '' as $$
  with ended as (
    update public.free_invites i set status='ended',ended_at=comp_ends_at
    where auth.role()='service_role' and i.status='active_comp' and i.comp_ends_at<=now()
      and private.is_deferred_coach_invite(i)
    returning i.id,i.redeemed_by
  )
  insert into public.free_invite_audit_events(invite_id,action,target_user_id,metadata)
    select id,'end',redeemed_by,'{"reason":"deferred_coach_term_ended"}' from ended
$$;
revoke all on function public.service_expire_deferred_coach_invite() from public,anon,authenticated;
grant execute on function public.service_expire_deferred_coach_invite() to service_role;

-- Retain existing entitlement rules except for the single verified grant.
create or replace function private.gymx2_access_state(person uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when u.deleted_at is not null or u.banned_until>now()
      or u.raw_app_meta_data->>'gymx2_free_invite_account_closed'='true' then 'closed'
    when p.role='admin' and u.email_confirmed_at is not null then 'admin'
    when private.gymx2_house_tier(person) is not null then
      case when u.email_confirmed_at is null then 'verify' else 'house' end
    when private.deferred_coach_end(person) is not null then 'invite'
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

create or replace function private.has_platform_tier(target_member_id uuid, minimum_tier text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when auth.role()='authenticated' and target_member_id is distinct from auth.uid()
      and not private.is_admin() then false
    when private.gymx2_house_tier(target_member_id) is not null then
      minimum_tier = 'regular' or (minimum_tier='premium' and private.gymx2_house_tier(target_member_id)<>'regular') or private.professional_tier_covers(
        private.gymx2_house_tier(target_member_id), minimum_tier)
    when private.deferred_coach_end(target_member_id) is not null then
      minimum_tier in ('regular','premium','coach')
    when private.gymx2_membership_kind(target_member_id) is null then false
    else exists (
      select 1 from public.platform_memberships m
      where m.member_id=target_member_id and m.status='active' and m.current_period_end>now()
        and (minimum_tier='regular' or (minimum_tier='premium' and m.tier in ('premium','coach','nutritionist','coach_nutritionist'))
          or (minimum_tier in ('coach','nutritionist','coach_nutritionist')
              and private.professional_tier_covers(m.tier,minimum_tier)))
    ) end
$$;

create or replace function private.coach_membership_paid(target_coach_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with plan as (select private.registration_plan(target_coach_id) as value)
  select plan.value is not null
    and not exists (
      select 1 from public.platform_membership_deletion_locks pdl
      where pdl.member_id = target_coach_id
    )
    and (
      (plan.value='coach' and private.deferred_coach_end(target_coach_id) is not null)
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
$$;

create or replace function public.service_has_pending_free_invite_billing(target_user_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  return exists (
    select 1
    from public.free_invites i
    left join public.free_invite_redemptions r on r.invite_id = i.id
    where i.redeemed_by = target_user_id
      -- Stop blocking ordinary paid checkout at the precise expiry boundary.
      and not (i.status='active_comp' and private.is_deferred_coach_invite(i)
        and i.comp_ends_at is not null and i.comp_ends_at<=now())
      and (
        (i.status = 'accepted' and (i.grant_kind = 'existing' or r.state = 'account_created'))
        or (i.status = 'active_comp' and (
          i.stripe_customer_id is null or i.stripe_subscription_id is null
          or not exists (
            select 1 from public.platform_memberships pm
            where pm.member_id = i.redeemed_by
              and pm.free_invite_id = i.id
              and pm.stripe_customer_id = i.stripe_customer_id
              and pm.stripe_subscription_id = i.stripe_subscription_id
          )
        ))
        or (i.status in ('active_comp', 'converted') and i.user_cancel_requested_at is not null
          and (case when i.comp_is_lifetime then coalesce(i.early_end_at,
            case when i.early_end_notice_sent_at is not null then i.early_end_notice_end_at end,
            i.comp_ends_at) else least(i.comp_ends_at, coalesce(i.early_end_at,
            case when i.early_end_notice_sent_at is not null then i.early_end_notice_end_at end,
            i.comp_ends_at)) end) <= now()
          and exists (
            select 1 from public.platform_memberships pm
            where pm.member_id = i.redeemed_by
              and pm.free_invite_id = i.id
              and pm.stripe_subscription_id = i.stripe_subscription_id
              and pm.status not in ('canceled', 'incomplete_expired')
          ))
      )
  ) or exists (
    select 1 from public.free_invite_account_closures c
    where c.user_id = target_user_id and c.status in ('pending_cancel', 'closed')
  );
end;
$$;

notify pgrst, 'reload schema';
