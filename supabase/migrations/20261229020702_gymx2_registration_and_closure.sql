-- GYMX2 registration and membership. The roster, app and Data API use the same decision.
-- Only service-side Stripe reconciliation writes platform_memberships. A checkout attempt,
-- a user role, an invitation code and a manual test row do not authorize the application.
create or replace function private.gymx2_billing_plan(person uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(private.registration_plan(p.id),
    case when p.role = 'coach' then
      case
        when exists (select 1 from public.coach_professional_capabilities c where c.coach_id=p.id and c.capability='nutrition_education' and c.status='approved')
         and exists (select 1 from public.coach_professional_capabilities c where c.coach_id=p.id and c.capability='fitness_training' and c.status='approved') then 'coach_nutritionist'
        when p.requested_professional_classification='nutritionist' then 'nutritionist'
        else 'coach' end
    else 'regular' end)
  from public.profiles p where p.id=person
$$;
revoke all on function private.gymx2_billing_plan(uuid) from public, anon, authenticated;

create or replace function private.gymx2_membership_kind(person uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when m.free_invite_id is null and m.comp_started_at is null and not exists (
      select 1 from public.free_invites f where f.redeemed_by=person
        and f.status='accepted' and (f.stripe_subscription_id is null or f.stripe_subscription_id=m.stripe_subscription_id)
    ) then 'paid'
    when i.status='converted' and i.first_charge_verified_at is not null and i.first_charge_amount_cents>0 then 'paid'
    when i.status='active_comp' and i.created_by is not null
      and i.comp_started_at<=now() and (i.comp_is_lifetime or i.comp_ends_at>now())
      and (i.early_end_at is null or i.early_end_at>now())
      and (i.early_end_notice_sent_at is null or i.early_end_notice_end_at>now())
      then 'invite'
    else null end
  from public.platform_memberships m
  left join public.free_invites i on i.id=m.free_invite_id and i.redeemed_by=m.member_id
    and i.stripe_subscription_id=m.stripe_subscription_id and i.stripe_customer_id=m.stripe_customer_id
  where m.member_id=person and m.status='active' and m.current_period_end>now()
    and nullif(m.stripe_subscription_id,'') is not null and nullif(m.stripe_customer_id,'') is not null
    and not exists (select 1 from public.platform_membership_deletion_locks l where l.member_id=person)
  order by m.current_period_end desc limit 1
$$;
revoke all on function private.gymx2_membership_kind(uuid) from public, anon, authenticated;

create or replace function private.gymx2_access_state(person uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when u.deleted_at is not null or u.banned_until>now()
      or u.raw_app_meta_data->>'gymx2_free_invite_account_closed'='true' then 'closed'
    when p.role='admin' and u.email_confirmed_at is not null then 'admin'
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
revoke all on function private.gymx2_access_state(uuid) from public, anon, authenticated;

-- The only identity information a pending session can request is its own billing state.
create or replace function public.my_gymx2_access()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('state',coalesce(private.gymx2_access_state(auth.uid()),'closed'),
                            'plan',private.gymx2_billing_plan(auth.uid()))
$$;
revoke all on function public.my_gymx2_access() from public, anon;
grant execute on function public.my_gymx2_access() to authenticated;

create or replace function public.admin_registration_roster()
returns table (
  id uuid,email text,display_name text,role public.user_role,coach_requested boolean,
  created_at timestamptz,requested_professional_classification text,requested_professional_region text,
  access_state text,email_verified boolean,registration_plan text
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
  return query
    select a.*,private.gymx2_access_state(a.id),u.email_confirmed_at is not null,
           private.gymx2_billing_plan(a.id)
    from public.admin_list_users() a join auth.users u on u.id=a.id;
end $$;
revoke all on function public.admin_registration_roster() from public, anon;
grant execute on function public.admin_registration_roster() to authenticated;

create or replace function private.has_platform_tier(target_member_id uuid, minimum_tier text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when auth.role()='authenticated' and target_member_id is distinct from auth.uid()
      and not private.is_admin() then false
    when private.gymx2_membership_kind(target_member_id) is null then false
    else exists (
      select 1 from public.platform_memberships m
      where m.member_id=target_member_id and m.status='active' and m.current_period_end>now()
        and (minimum_tier='regular' or (minimum_tier='premium' and m.tier in ('premium','coach','nutritionist','coach_nutritionist'))
          or (minimum_tier in ('coach','nutritionist','coach_nutritionist')
              and private.professional_tier_covers(m.tier,minimum_tier)))
    ) end
$$;

-- Do not grant new database privileges. This is an extra restriction on existing policies.
create or replace function private.gymx2_signed_access()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.gymx2_access_state(auth.uid()) in ('paid','invite','admin'),false)
$$;
revoke all on function private.gymx2_signed_access() from public,anon;
grant execute on function private.gymx2_signed_access() to authenticated;

create or replace function public.gymx2_check_request()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.role() is distinct from 'authenticated' then return; end if;
  if current_setting('request.path',true) in ('/rpc/my_gymx2_access','/rest/v1/rpc/my_gymx2_access') then return; end if;
  if not private.gymx2_signed_access() then
    raise sqlstate 'PT402' using message='GYMX2 membership required';
  end if;
end $$;
revoke all on function public.gymx2_check_request() from public;
grant execute on function public.gymx2_check_request() to anon,authenticated,service_role;


-- Leave settled program receipts with the seller and remove the buyer link only after
-- billing has been stopped and the member's account is actually being deleted.
alter table public.program_checkout_attempts alter column member_id drop not null;
create or replace function private.gymx2_detach_deleted_buyer()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.platform_membership_deletion_locks where member_id=old.id) then
    return old;
  end if;
  if old.role='admin' then raise exception 'Cannot remove an administrator through member closure'; end if;
  if exists(select 1 from public.program_checkout_attempts a where a.member_id=old.id and (
     a.status in ('creating','open','unknown','held') or
     (a.pricing_mode='monthly' and a.stripe_subscription_id is not null
       and coalesce(a.subscription_state,'') not in ('canceled','incomplete_expired')))) then
    raise exception 'Program billing has not been closed';
  end if;
  delete from public.program_access_grants where member_id=old.id;
  update public.program_checkout_attempts set member_id=null,
    provider_request_snapshot='{}'::jsonb where member_id=old.id;
  return old;
end $$;
revoke all on function private.gymx2_detach_deleted_buyer() from public, anon, authenticated;
create trigger gymx2_detach_deleted_buyer before delete on public.profiles
for each row execute function private.gymx2_detach_deleted_buyer();


-- A zero-dollar Stripe invoice is valid only during the verified admin invite lifecycle.
create or replace function public.service_gymx2_comp_invoice(
  person uuid, subscription_ref text, customer_ref text, invite_ref uuid
) returns boolean language sql stable security definer set search_path = '' as $$
  select auth.role()='service_role' and exists (
    select 1 from public.free_invites i
    where i.redeemed_by=person and i.created_by is not null
      and ((i.status='accepted' and i.id=invite_ref
            and (i.stripe_subscription_id is null or i.stripe_subscription_id=subscription_ref)
            and (i.stripe_customer_id is null or i.stripe_customer_id=customer_ref))
       or (i.status='active_comp' and i.stripe_subscription_id=subscription_ref
            and i.stripe_customer_id=customer_ref and (invite_ref is null or i.id=invite_ref)
            and i.comp_started_at<=now() and (i.comp_is_lifetime or i.comp_ends_at>now())
            and (i.early_end_at is null or i.early_end_at>now())
            and (i.early_end_notice_sent_at is null or i.early_end_notice_end_at>now())))
  )
$$;
revoke all on function public.service_gymx2_comp_invoice(uuid,text,text,uuid) from public,anon,authenticated;
grant execute on function public.service_gymx2_comp_invoice(uuid,text,text,uuid) to service_role;

notify pgrst,'reload schema';
