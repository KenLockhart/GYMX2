-- A Nutritionist-only professional still has the internal `coach` profile role. Do not use that
-- implementation role as evidence of a fitness capability when a rejected Nutritionist comp is
-- being closed. Recheck actual Admin/Owner, fitness capability, and registered plan evidence at
-- every closure boundary.
create or replace function private.free_invite_nutritionist_closure_is_protected(target_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select target_user_id is not null and (
    exists (
      select 1 from private.site_owner so where so.user_id = target_user_id
    ) or exists (
      select 1 from public.profiles p where p.id = target_user_id and p.role = 'admin'
    ) or exists (
      select 1 from public.coach_professional_capabilities c
      where c.coach_id = target_user_id and c.capability = 'fitness_training'
        and c.status in ('requested', 'approved', 'needs_info')
    ) or exists (
      select 1 from public.coach_activations a
      where a.coach_id = target_user_id and a.plan in ('coach', 'coach_nutritionist')
    )
  );
$$;
revoke all on function private.free_invite_nutritionist_closure_is_protected(uuid)
  from public, anon, authenticated, service_role;

create or replace function private.free_invite_nutritionist_closure_binding_matches(
  target_user_id uuid,
  target_invite_id uuid,
  target_subscription_id text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select target_user_id is not null and target_invite_id is not null
    and target_subscription_id is not null and exists (
      select 1
      from public.free_invites i
      join public.platform_memberships pm
        on pm.member_id = target_user_id
       and pm.free_invite_id = i.id
       and pm.stripe_subscription_id = target_subscription_id
      where i.id = target_invite_id and i.redeemed_by = target_user_id
        and i.role = 'nutritionist' and i.status in ('active_comp', 'converted', 'ended')
        and i.stripe_subscription_id = target_subscription_id
        and (i.grant_kind = 'existing' or exists (
          select 1 from public.free_invite_professional_applicants a
          where a.invite_id = i.id and a.user_id = target_user_id and a.role = 'nutritionist'
        ))
        and pm.tier = 'nutritionist'
    );
$$;
revoke all on function private.free_invite_nutritionist_closure_binding_matches(uuid, uuid, text)
  from public, anon, authenticated, service_role;

create or replace function public.service_close_free_invite_nutritionist_account(target_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite_row public.free_invites%rowtype;
  closure_row public.free_invite_account_closures%rowtype;
  existing_closure boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(hashtextextended(target_user_id::text, 1901));

  -- This check intentionally precedes the idempotent existing-closure return. A user who has
  -- since gained real fitness/Admin/Owner identity must not be re-banned or have a comp canceled
  -- by a stale pending/closed Nutritionist rejection.
  if private.free_invite_nutritionist_closure_is_protected(target_user_id) then
    select * into closure_row from public.free_invite_account_closures
    where user_id = target_user_id for update;
    if found and closure_row.status in ('pending_cancel', 'closed') then
      return jsonb_build_object(
        'outcome', 'protected_pending_review', 'invite_id', closure_row.invite_id,
        'user_id', target_user_id, 'email', closure_row.email_normalized,
        'stripe_subscription_id', closure_row.stripe_subscription_id,
        'role', 'nutritionist'
      );
    end if;
    return jsonb_build_object('outcome', 'not_applicable');
  end if;

  select * into closure_row from public.free_invite_account_closures
  where user_id = target_user_id for update;
  existing_closure := found;
  if existing_closure and closure_row.status in ('pending_cancel', 'closed') then
    if not private.free_invite_nutritionist_closure_binding_matches(
      target_user_id, closure_row.invite_id, closure_row.stripe_subscription_id
    ) then
      return jsonb_build_object(
        'outcome', 'stale_pending_review', 'invite_id', closure_row.invite_id,
        'user_id', target_user_id, 'email', closure_row.email_normalized,
        'stripe_subscription_id', closure_row.stripe_subscription_id,
        'role', 'nutritionist'
      );
    end if;
    return jsonb_build_object(
      'outcome', closure_row.status, 'invite_id', closure_row.invite_id,
      'user_id', target_user_id, 'email', closure_row.email_normalized,
      'stripe_subscription_id', closure_row.stripe_subscription_id,
      'role', 'nutritionist'
    );
  end if;
  select i.* into invite_row from public.free_invites i
  join public.platform_memberships pm
    on pm.member_id = target_user_id
   and pm.free_invite_id = i.id
   and pm.stripe_subscription_id = i.stripe_subscription_id
   and pm.tier = 'nutritionist'
   and pm.status not in ('canceled', 'incomplete_expired')
  where i.redeemed_by = target_user_id and i.role = 'nutritionist'
    and i.status in ('active_comp', 'converted') and i.stripe_subscription_id is not null
    and (i.grant_kind = 'existing' or exists (
      select 1 from public.free_invite_professional_applicants a
      where a.invite_id = i.id and a.user_id = target_user_id and a.role = 'nutritionist'
    ))
  order by i.comp_started_at desc limit 1 for update of i, pm;
  if not found then
    return jsonb_build_object('outcome', 'not_applicable');
  end if;
  if existing_closure and closure_row.status = 'reopened' then
    update public.free_invite_account_closures set
      invite_id = invite_row.id, email_normalized = invite_row.email_normalized,
      status = 'pending_cancel', requested_at = now(), closed_at = null,
      reopened_at = null, reopened_by = null,
      stripe_subscription_id = invite_row.stripe_subscription_id
    where user_id = target_user_id;
  else
    insert into public.free_invite_account_closures(
      user_id, invite_id, email_normalized, reason, status, stripe_subscription_id
    ) values (
      target_user_id, invite_row.id, invite_row.email_normalized,
      'nutritionist_credential_rejected', 'pending_cancel', invite_row.stripe_subscription_id
    );
  end if;
  insert into public.free_invite_audit_events(invite_id, action, target_user_id, metadata)
  values (invite_row.id, 'close_account', target_user_id,
    jsonb_build_object('reason', 'nutritionist_credential_rejected', 'phase', 'pending_cancel'));
  return jsonb_build_object(
    'outcome', 'pending_cancel', 'invite_id', invite_row.id, 'user_id', target_user_id,
    'email', invite_row.email_normalized, 'stripe_subscription_id', invite_row.stripe_subscription_id,
    'role', 'nutritionist'
  );
end;
$$;
revoke all on function public.service_close_free_invite_nutritionist_account(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.service_close_free_invite_nutritionist_account(uuid) to service_role;

drop function if exists public.service_complete_free_invite_nutritionist_closure(uuid, text);
create function public.service_complete_free_invite_nutritionist_closure(
  target_user_id uuid,
  target_invite_id uuid,
  target_subscription_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  closure_row public.free_invite_account_closures%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(hashtextextended(target_user_id::text, 1901));
  select * into closure_row from public.free_invite_account_closures
  where user_id = target_user_id for update;
  if not found then return false; end if;

  -- The same current-identity protection runs before the already-closed shortcut. A changed
  -- protected identity remains a review hold and cannot be finalized through a stale worker row.
  if private.free_invite_nutritionist_closure_is_protected(target_user_id) then
    return false;
  end if;
  if closure_row.invite_id is distinct from target_invite_id
     or closure_row.stripe_subscription_id is distinct from target_subscription_id then
    return false;
  end if;
  if closure_row.status = 'closed' then
    return closure_row.stripe_subscription_id = target_subscription_id
      and private.free_invite_nutritionist_closure_binding_matches(
        target_user_id, closure_row.invite_id, target_subscription_id
      );
  end if;
  if closure_row.status <> 'pending_cancel'
     or closure_row.stripe_subscription_id is distinct from target_subscription_id then
    return false;
  end if;
  if not private.free_invite_nutritionist_closure_binding_matches(
    target_user_id, closure_row.invite_id, target_subscription_id
  ) then
    return false;
  end if;

  update public.free_invite_account_closures set status = 'closed', closed_at = now()
  where user_id = target_user_id;
  -- Preserve the original comp interval. Lifetime has a NULL comp_ends_at, while a timed
  -- existing-account comp may start in the future at its next billing boundary. A credential
  -- closure ends access now through membership status, but it must not rewrite either promise.
  -- Converted grants also keep their conversion classification and invoice evidence intact.
  update public.free_invites set
    status = case when status = 'active_comp' then 'ended' else status end,
    ended_at = now()
  where id = closure_row.invite_id and status in ('active_comp', 'converted');
  update public.platform_memberships set status = 'canceled',
    current_period_end = least(current_period_end, now()), cancel_at = now()
  where member_id = target_user_id and stripe_subscription_id = target_subscription_id
    and free_invite_id = closure_row.invite_id;
  update finance.free_invite_comp_evidence set status = 'ended'
  where invite_id = closure_row.invite_id and status = 'active';
  insert into public.free_invite_audit_events(invite_id, action, target_user_id, metadata)
  values (closure_row.invite_id, 'close_account', target_user_id,
    jsonb_build_object('reason', 'nutritionist_credential_rejected', 'phase', 'closed'));
  return true;
end;
$$;
revoke all on function public.service_complete_free_invite_nutritionist_closure(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.service_complete_free_invite_nutritionist_closure(uuid, uuid, text) to service_role;

create or replace function public.service_list_pending_free_invite_account_closures(target_limit integer default 50)
returns setof jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  return query
  select jsonb_build_object(
    'user_id', c.user_id, 'invite_id', c.invite_id, 'email', c.email_normalized,
    'stripe_subscription_id', c.stripe_subscription_id, 'role', i.role, 'status', c.status
  )
  from public.free_invite_account_closures c
  join public.free_invites i on i.id = c.invite_id
  where c.status = 'pending_cancel'
    and i.role = 'nutritionist'
    and private.free_invite_nutritionist_closure_binding_matches(
      c.user_id, c.invite_id, c.stripe_subscription_id
    )
    and not private.free_invite_nutritionist_closure_is_protected(c.user_id)
  order by c.requested_at, c.user_id
  limit greatest(1, least(coalesce(target_limit, 50), 100));
end;
$$;
revoke all on function public.service_list_pending_free_invite_account_closures(integer)
  from public, anon, authenticated, service_role;
grant execute on function public.service_list_pending_free_invite_account_closures(integer) to service_role;

create or replace function public.service_revalidate_free_invite_nutritionist_closure(
  target_user_id uuid,
  target_invite_id uuid,
  target_subscription_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  closure_row public.free_invite_account_closures%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service access required' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(hashtextextended(target_user_id::text, 1901));
  select * into closure_row from public.free_invite_account_closures
  where user_id = target_user_id for update;
  if not found or closure_row.invite_id is distinct from target_invite_id
     or closure_row.stripe_subscription_id is distinct from target_subscription_id
     or closure_row.status not in ('pending_cancel', 'closed') then
    return jsonb_build_object('outcome', 'stale_pending_review');
  end if;
  if private.free_invite_nutritionist_closure_is_protected(target_user_id) then
    return jsonb_build_object(
      'outcome', 'protected_pending_review', 'invite_id', closure_row.invite_id,
      'user_id', target_user_id, 'stripe_subscription_id', closure_row.stripe_subscription_id,
      'role', 'nutritionist'
    );
  end if;
  if not private.free_invite_nutritionist_closure_binding_matches(
    target_user_id, target_invite_id, target_subscription_id
  ) then
    return jsonb_build_object(
      'outcome', 'stale_pending_review', 'invite_id', closure_row.invite_id,
      'user_id', target_user_id, 'stripe_subscription_id', closure_row.stripe_subscription_id,
      'role', 'nutritionist'
    );
  end if;
  return jsonb_build_object(
    'outcome', closure_row.status, 'invite_id', closure_row.invite_id,
    'user_id', target_user_id, 'stripe_subscription_id', closure_row.stripe_subscription_id,
    'role', 'nutritionist'
  );
end;
$$;
revoke all on function public.service_revalidate_free_invite_nutritionist_closure(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.service_revalidate_free_invite_nutritionist_closure(uuid, uuid, text)
  to service_role;

comment on function private.free_invite_nutritionist_closure_is_protected(uuid) is
  'True for current site owners, Admins, or real fitness/Combined identities; nutritionist-only internal coach role is not fitness evidence.';
