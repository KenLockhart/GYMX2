-- Auth may deliver server-owned app metadata after inserting the user. Accept
-- that order and the original order under the same single-invite lock.
create or replace function private.bind_deferred_coach_invite()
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

  if tg_op='INSERT' or inv.status='pending' then
    if inv.status<>'pending' or inv.redeemed_by is not null or inv.code_hash is null
      or inv.expires_at is null or inv.expires_at<=now() or new.deleted_at is not null
      or (tg_op='INSERT' and new.email_confirmed_at is not null)
      or (new.email_confirmed_at is not null and new.email_confirmed_at not between inv.sent_at and now())
      or new.raw_app_meta_data ? 'free_invite_redemption_id'
      or new.raw_user_meta_data->>'account_type' is distinct from 'coach'
      or new.raw_user_meta_data->>'coach_requested' is distinct from 'true'
      or exists (select 1 from public.free_invite_redemptions r
        where r.invite_id=inv.id and r.state not in ('cancelled','failed'))
    then raise exception 'Invitation unavailable'; end if;
    update public.free_invites set status='accepted', accepted_at=now(), redeemed_by=new.id,
      code_hash=null where id=inv.id returning * into inv;
    insert into public.free_invite_customer_exclusions(user_id,first_invite_id) values(new.id,inv.id);
    insert into public.free_invite_professional_applicants(user_id,invite_id,role)
      values(new.id,inv.id,'coach');
    insert into public.free_invite_audit_events(invite_id,action,target_user_id,metadata)
      values(inv.id,'redeem',new.id,'{"role":"coach","duration_months":6,"card_deferred":true}');
  end if;
  if new.email_confirmed_at is not null and inv.status='accepted'
     and inv.redeemed_by=new.id and inv.comp_started_at is null then
    update public.free_invites set status='active_comp', comp_started_at=new.email_confirmed_at,
      comp_ends_at=new.email_confirmed_at+interval '6 months', comp_monthly_value_cents=monthly_price_cents
      where id=inv.id;
    insert into public.free_invite_audit_events(invite_id,action,target_user_id,metadata)
      values(inv.id,'comp_start',new.id,jsonb_build_object('card_deferred',true,
        'comp_ends_at',new.email_confirmed_at+interval '6 months'));
  end if;
  return new;
end;
$$;
revoke all on function private.bind_deferred_coach_invite() from public,anon,authenticated,service_role;

create trigger gymx2_deferred_coach_claim_added after update of raw_app_meta_data on auth.users
  for each row when (new.raw_app_meta_data ? 'gymx2_deferred_coach'
    and (old.raw_app_meta_data->'gymx2_deferred_coach') is null)
  execute function private.bind_deferred_coach_invite();

-- Only the active, card-free Coach invite can have a conflicting paid session.
-- The scheduled job must also verify the Stripe metadata and unpaid status.
create function public.service_deferred_coach_checkout()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('member_id',c.member_id,'request_id',c.request_id,
                            'stripe_session_id',c.stripe_session_id)
  from private.deferred_coach_invite d
  join public.free_invites i on i.id=d.invite_id
  join public.platform_checkout_attempts c on c.member_id=i.redeemed_by
  where auth.role()='service_role' and private.deferred_coach_end(c.member_id) is not null
    and c.tier='coach' and c.stripe_session_id is not null
    and c.created_at>=i.sent_at and c.created_at<i.comp_ends_at
    and (c.customer_email is null or lower(trim(c.customer_email))=d.email_normalized)
    and not exists(select 1 from public.platform_memberships m where m.member_id=c.member_id)
$$;
revoke all on function public.service_deferred_coach_checkout() from public,anon,authenticated;
grant execute on function public.service_deferred_coach_checkout() to service_role;
notify pgrst,'reload schema';
